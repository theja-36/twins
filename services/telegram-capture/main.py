#!/usr/bin/env python3
"""TWINS Telegram user-capture client. Commands (exactly these):
  run           the service: read-only capture of the approved channel(s) -> internal ingest endpoint. Never logs in, never prompts.
  login         one-time, interactive (the OWNER, in their own terminal): creates the encrypted session. Prompts for phone, code, password.
  logout        invalidates the session on Telegram's side and deletes the local TDLib database.
  check-config  validates the environment only (prints which rule failed, never a value). No Telegram, no network.
  history       read-only, bounded history pilot: `history --chat <id> --dry-run`, then `history --chat <id> --import --from-ts T --to-id N --expect-count K`.
Everything is configured through environment variables (see twins_capture/config.py). Run as: python3 -E -s -B main.py <command>"""
import argparse
import getpass
import os
import shutil
import signal
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from twins_capture.config import ConfigError, load_config  # noqa: E402
from twins_capture.control import Controller, HttpControl  # noqa: E402
from twins_capture.history import run_history  # noqa: E402
from twins_capture.liveguard import enforce_live_trading_guard  # noqa: E402
from twins_capture.ingest import HttpPoster, Sink, egress_is_restricted  # noqa: E402
from twins_capture.safelog import SafeLogger  # noqa: E402
from twins_capture.service import EXIT_AUTH, EXIT_BLOCKED, EXIT_CONFIG, EXIT_OK, alert_fields, check_setup, exit_code_for, run_service, setup_fault  # noqa: E402
from twins_capture.session import Session, check_session_dir, check_state_dir  # noqa: E402
from twins_capture.state import State, StateError  # noqa: E402
from twins_capture.tdlib import CaptureError, FloodWait, TdTransport  # noqa: E402


class TerminalIO(object):
    def prompt_phone(self):
        return input("Phone number in international format (e.g. +91...): ").strip()

    def prompt_code(self):
        return getpass.getpass("Login code shown in your Telegram app (input hidden; press Enter with no code if you have none, to be sent a new one): ").strip()

    def prompt_password(self):
        return getpass.getpass("Two-step verification password (input hidden; press Enter with nothing to start again from the phone number): ")


def _interrupt(*_):
    raise KeyboardInterrupt()


def _record_login(command, state, result):
    if command == "login":
        try:
            state.record_login(result)
        except (OSError, StateError):
            pass  # the state directory itself was refused (already logged); the outcome is still in the log


def owner_session(command, cfg, transport, sink, log, state, io, clock, sleep):
    """`login` (interactive, the owner) or `logout`. Ctrl-C, a closed terminal or a stop signal interrupts cleanly: TDLib is always closed first (its
    database stays consistent), and the next `login` resumes from where TDLib is (an empty code asks Telegram for a new one)."""
    try:
        check_setup(cfg, transport, log)
        session = Session(transport, cfg, sink, log, state, clock, sleep)
        try:
            session.ensure_ready(io if command == "login" else None)
            if command == "login":
                if cfg.chat_ids:
                    session.resolve_chats()
                log.log("capture.login_ok", count=len(cfg.chat_ids))
                _record_login(command, state, "login_ok")
            else:
                session.request("logOut")
                real = os.path.realpath(cfg.session_dir)
                if os.path.basename(real) and os.path.exists(real):
                    shutil.rmtree(real)
                log.log("capture.logged_out")
        finally:
            session.close()
    except (KeyboardInterrupt, EOFError):
        log.alert("%s_interrupted" % command)
        _record_login(command, state, "%s_interrupted" % command)
        return EXIT_AUTH
    except FloodWait as error:
        state.set_blocked(error.seconds)
        log.alert("flood_wait", **alert_fields(error))
        _record_login(command, state, "flood_wait")
        return EXIT_BLOCKED
    except CaptureError as error:
        log.alert(error.reason, **alert_fields(error))  # e.g. login_code_not_accepted + tdlib_error PHONE_CODE_INVALID; never the code itself
        _record_login(command, state, error.reason)
        return exit_code_for(error)
    return EXIT_OK


def history_main(argv, env, log):
    parser = argparse.ArgumentParser(prog="main.py history", description="Read-only, bounded history pilot (50 messages or 7 days, whichever is smaller).")
    parser.add_argument("--chat", type=int, required=True, help="the approved channel id (must be in TWINS_TELEGRAM_ALLOWED_CHAT_IDS)")
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--dry-run", action="store_true", help="read from Telegram and report counts only; never contacts the ingest endpoint")
    mode.add_argument("--import", dest="do_import", action="store_true", help="import the window confirmed by a dry-run (needs the three parameters below)")
    parser.add_argument("--from-ts", type=int, help="import only: lower date bound printed by the dry-run")
    parser.add_argument("--to-id", type=int, help="import only: newest message id printed by the dry-run")
    parser.add_argument("--expect-count", type=int, help="import only: number of importable messages confirmed by the dry-run")
    args = parser.parse_args(argv)
    given = [args.from_ts, args.to_id, args.expect_count]
    if args.do_import and any(v is None for v in given):
        parser.error("--import needs --from-ts, --to-id and --expect-count from a confirmed dry-run")
    if args.dry_run and any(v is not None for v in given):
        parser.error("--dry-run takes no window parameters")
    try:
        cfg = load_config(env)
    except ConfigError as error:
        sys.stderr.write("configuration error: %s\n" % error)
        return EXIT_CONFIG
    try:
        transport = TdTransport(cfg.tdjson)
        poster = HttpPoster(cfg.ingest[0], cfg.ingest[1], cfg.ingest[2], cfg.ingest[3], cfg.token)
        return run_history({"chat": args.chat, "dry_run": args.dry_run, "from_ts": args.from_ts, "to_id": args.to_id, "expect_count": args.expect_count},
                           cfg, transport, poster, log, State(cfg.state_dir), time.time, time.sleep, egress_check=egress_is_restricted)
    except CaptureError as error:
        log.alert(error.reason, **alert_fields(error))
        return exit_code_for(error)


def main(argv, env):
    enforce_live_trading_guard("capture", env)  # first statement of every command, before configuration is even read
    log = SafeLogger()
    if argv and argv[0] == "history":
        return history_main(argv[1:], env, log)
    command = argv[0] if len(argv) == 1 else None
    if command not in ("run", "login", "logout", "check-config"):
        sys.stderr.write("usage: main.py run|login|logout|check-config\n")
        return EXIT_CONFIG
    try:
        cfg = load_config(env)
    except ConfigError as error:
        sys.stderr.write("configuration error: %s\n" % error)
        return EXIT_CONFIG
    if command == "check-config":
        log.log("capture.config_ok", count=len(cfg.chat_ids))
        return EXIT_OK
    state = State(cfg.state_dir)
    stop = {"flag": False}
    if command == "run":  # the service stops gracefully at its next check
        signal.signal(signal.SIGTERM, lambda *_: stop.__setitem__("flag", True))
        signal.signal(signal.SIGINT, lambda *_: stop.__setitem__("flag", True))
    else:  # login/logout wait at a prompt: Ctrl-C and a stop signal must interrupt it (a flag would leave the prompt waiting forever)
        signal.signal(signal.SIGTERM, _interrupt)
    try:
        if command != "run":  # cheap local checks first: a refused directory is named in the log, before TDLib is even loaded
            check_session_dir(cfg.session_dir)
            check_state_dir(cfg.state_dir)
        poster = HttpPoster(cfg.ingest[0], cfg.ingest[1], cfg.ingest[2], cfg.ingest[3], cfg.token)
        sink = Sink(poster, log, time.time)
        if command == "run":
            # ADR-030: with TWINS_CAPTURE_CONTROL=on the channels and tasks come from the Integration Hub (same internal host and token as ingest)
            controller = Controller(HttpControl(cfg.ingest[0], cfg.ingest[1], cfg.ingest[2], cfg.token), poster, cfg, log, time.time, "capture-2") if cfg.control else None
            try:
                transport = TdTransport(cfg.tdjson)
            except CaptureError as error:  # a missing or unloadable library holds and tells the Hub, like every setup fault (never a tight restart loop)
                return setup_fault(error, log, controller, time.time, time.sleep, lambda: stop["flag"])
            return run_service(cfg, transport, sink, log, state, time.time, time.sleep, lambda: stop["flag"], egress_check=egress_is_restricted, controller=controller)
        return owner_session(command, cfg, TdTransport(cfg.tdjson), sink, log, state, TerminalIO(), time.time, time.sleep)
    except FloodWait as error:
        state.set_blocked(error.seconds)
        log.alert("flood_wait")
        return EXIT_BLOCKED
    except (KeyboardInterrupt, EOFError):
        log.alert("%s_interrupted" % command)
        return EXIT_AUTH
    except CaptureError as error:
        log.alert(error.reason, **alert_fields(error))  # the precise reason (e.g. session_dir_wrong_owner), never a bare "error"
        return exit_code_for(error)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:], os.environ))
