"""Regression for the 21 Nov 2026 failure of `telegram-capture login` / `start` on the owner's machine.

What happened: Docker created the two named volumes (TDLib session database, client state) root-owned with mode 0755, because the image had no such folders and
runs as the non-root user `node`. The client rightly refused the session directory, but (1) it logged only {"reason": "error"}, hiding the cause, (2) it exited
76 ("authorization failure"), and (3) under `restart: unless-stopped` it exited at once, so the container restarted in a tight loop, and (4) the Integration
Hub was never told (it kept showing NOT_CONNECTED). These tests pin the fixed behaviour, plus the recovery of an interrupted login. Nothing contacts Telegram."""
import contextlib
import io
import json
import os
import signal
import tempfile
import unittest
from unittest import mock

import main as entry
from fakes import Clock, Env, FakeTransport, make_env, tdmsg  # noqa: F401
from twins_capture.service import EXIT_AUTH, EXIT_OK, EXIT_SETUP, FATAL_HOLD_SECONDS, run_service
from twins_capture.session import AuthFailure, Session, check_session_dir, check_state_dir
from twins_capture.tdlib import CaptureError, tdlib_error_token

PHONE, CODE, PASSWORD = "+15550001111", "24680", "pw-not-logged"


class RecordingController(object):
    def __init__(self):
        self.reports = []

    def status(self, auth, **kw):
        self.reports.append((auth, kw.get("error")))
        return None


def alerts(env_or_lines):
    lines = env_or_lines.logs() if hasattr(env_or_lines, "logs") else env_or_lines
    return [r for r in lines if r.get("event") == "capture.alert"]


def never_stop():
    calls = {"n": 0}

    def should_stop():
        calls["n"] += 1
        return calls["n"] > 5000  # a supervisor that never stops on its own fails the assertions instead of hanging the suite
    return should_stop


class DirectoryReasons(unittest.TestCase):
    """Each refusal names its cause."""

    def test_each_refusal_has_its_own_reason(self):
        with tempfile.TemporaryDirectory() as tmp:
            for check, what in ((check_session_dir, "session"), (check_state_dir, "state")):
                path = os.path.join(tmp, what)
                check(path)
                self.assertEqual(os.stat(path).st_mode & 0o777, 0o700)
                os.chmod(path, 0o755)  # what Docker gives a new named volume when the image has no folder there
                with self.assertRaises(CaptureError) as ctx:
                    check(path)
                self.assertEqual(ctx.exception.reason, "%s_dir_not_private" % what)
                os.chmod(path, 0o700)
                with mock.patch("os.getuid", return_value=os.getuid() + 1):  # a root-owned volume seen by the `node` user
                    with self.assertRaises(CaptureError) as ctx:
                        check(path)
                self.assertEqual(ctx.exception.reason, "%s_dir_wrong_owner" % what)
                link = os.path.join(tmp, what + "-link")
                os.symlink(path, link)
                with self.assertRaises(CaptureError) as ctx:
                    check(link)
                self.assertEqual(ctx.exception.reason, "%s_dir_is_link" % what)

    def test_no_capture_error_is_ever_a_bare_error(self):
        self.assertEqual(CaptureError("x").reason, "unexpected_error")
        for name in ("main.py",) + tuple(os.path.join("twins_capture", f) for f in os.listdir(os.path.join(os.path.dirname(entry.__file__), "twins_capture")) if f.endswith(".py")):
            with open(os.path.join(os.path.dirname(entry.__file__), name)) as handle:
                source = handle.read()
            self.assertNotIn('getattr(error, "reason", "error")', source, name)
            self.assertNotIn('alert("error"', source, name)


class ServiceSetupFault(unittest.TestCase):
    """`run` (under a restart policy): a refused directory or library stops with its reason, tells the Hub, holds 15 minutes and never touches TDLib."""

    def run_with_bad_session_dir(self, mode=0o755, uid_offset=0):
        env = Env()
        os.makedirs(env.session_dir, mode=0o700)
        os.chmod(env.session_dir, mode)
        controller = RecordingController()
        t0 = env.clock()
        with mock.patch("os.getuid", return_value=os.getuid() + uid_offset):
            code = run_service(env.cfg, env.transport, env.sink, env.log, env.state, env.clock, env.clock.sleep, never_stop(), controller=controller)
        return env, controller, code, env.clock() - t0

    def test_a_root_owned_world_readable_volume_is_reported_held_and_never_reaches_telegram(self):
        for mode, offset, reason in ((0o755, 0, "session_dir_not_private"), (0o700, 1, "session_dir_wrong_owner")):
            env, controller, code, held = self.run_with_bad_session_dir(mode, offset)
            self.assertEqual(code, EXIT_SETUP)
            self.assertEqual([a["reason"] for a in alerts(env)], [reason])
            self.assertEqual(controller.reports, [("ERROR", reason.upper())])  # the Hub shows ERROR + the code instead of NOT_CONNECTED
            self.assertGreaterEqual(held, FATAL_HOLD_SECONDS)  # no tight restart loop
            self.assertEqual(env.transport.client_ids, 0)  # no TDLib client, no Telegram contact
            self.assertEqual(env.transport.executed, [])  # the library was not even asked for its version
            env.close()

    def test_tdlib_refusing_the_proxy_setting_stops_once_with_its_reason_instead_of_retrying_forever(self):
        env = Env()
        env.cfg.socks5 = ("egress", 1080)
        env.transport.errors["addProxy"] = (400, "Proxy must be non-empty")  # what TDLib 1.8.68 answered the old flat request on the owner's machine
        controller = RecordingController()
        t0 = env.clock()
        code = run_service(env.cfg, env.transport, env.sink, env.log, env.state, env.clock, env.clock.sleep, never_stop(), controller=controller)
        self.assertEqual(code, EXIT_SETUP)
        self.assertEqual([(a["reason"], a.get("error_code")) for a in alerts(env)], [("tdlib_proxy_refused", 400)])
        self.assertEqual(controller.reports, [("ERROR", "TDLIB_PROXY_REFUSED")])
        self.assertEqual(env.transport.client_ids, 1)  # one attempt, no restart loop
        self.assertTrue(env.transport.closed_delivered)  # TDLib closed before the hold
        self.assertGreaterEqual(env.clock() - t0, FATAL_HOLD_SECONDS)
        self.assertNotIn("capture.session_restart", [r["event"] for r in env.logs()])
        env.close()

    def test_a_stop_signal_ends_the_setup_hold_at_once(self):
        env = Env()
        os.makedirs(env.session_dir, mode=0o700)
        os.chmod(env.session_dir, 0o755)
        calls = {"n": 0}

        def should_stop():
            calls["n"] += 1
            return calls["n"] > 3
        t0 = env.clock()
        self.assertEqual(run_service(env.cfg, env.transport, env.sink, env.log, env.state, env.clock, env.clock.sleep, should_stop), EXIT_SETUP)
        self.assertLess(env.clock() - t0, 60)
        env.close()

    def test_a_missing_library_holds_in_run_mode(self):
        with tempfile.TemporaryDirectory() as tmp:
            env = make_env(os.path.join(tmp, "db"), os.path.join(tmp, "st"), TWINS_TDJSON=os.path.join(tmp, "missing.so"), LIVE_TRADING="false", TRADING_MODE="paper")
            held = []
            out = io.StringIO()
            with signal_guard(), contextlib.redirect_stdout(out), mock.patch("twins_capture.service._hold", side_effect=lambda seconds, *a: held.append(seconds)):
                code = entry.main(["run"], env)
            self.assertEqual(code, EXIT_SETUP)
            self.assertEqual([a["reason"] for a in alerts(parse(out))], ["tdlib_library_missing"])
            self.assertIn(FATAL_HOLD_SECONDS, held)


class signal_guard(object):
    """main() installs signal handlers; the test process gets its own back."""

    def __enter__(self):
        self.saved = {s: signal.getsignal(s) for s in (signal.SIGTERM, signal.SIGINT)}

    def __exit__(self, *exc):
        for s, h in self.saved.items():
            signal.signal(s, h)


def parse(stream):
    return [json.loads(line) for line in stream.getvalue().splitlines() if line.startswith("{")]


class EntryPointReasons(unittest.TestCase):
    """`login` reports the directory problem by name, with a setup exit code, before TDLib is even loaded."""

    def test_login_with_the_root_owned_volume_names_the_cause(self):
        with tempfile.TemporaryDirectory() as tmp:
            session_dir = os.path.join(tmp, "db")
            os.makedirs(session_dir, mode=0o700)
            os.chmod(session_dir, 0o755)
            env = make_env(session_dir, os.path.join(tmp, "st"), TWINS_TDJSON=os.path.join(tmp, "not-loaded.so"), LIVE_TRADING="false", TRADING_MODE="paper")
            out = io.StringIO()
            with signal_guard(), contextlib.redirect_stdout(out):
                code = entry.main(["login"], env)
            self.assertEqual(code, EXIT_SETUP)
            lines = parse(out)
            self.assertEqual([a["reason"] for a in alerts(lines)], ["session_dir_not_private"])
            self.assertNotIn('"reason": "error"', out.getvalue())


class ScriptedIO(object):
    def __init__(self, codes, phone=PHONE, password=PASSWORD):
        self.codes, self.phone, self.password, self.asked = list(codes), phone, password, []

    def prompt_phone(self):
        self.asked.append("phone")
        return self.phone

    def prompt_code(self):
        self.asked.append("code")
        value = self.codes.pop(0)
        if isinstance(value, BaseException):
            raise value
        return value

    def prompt_password(self):
        self.asked.append("password")
        return self.password


class LoginRecovery(unittest.TestCase):
    def owner(self, env, io_):
        return entry.owner_session("login", env.cfg, env.transport, env.sink, env.log, env.state, io_, env.clock, env.clock.sleep)

    def assert_nothing_secret_logged(self, env):
        text = env.stream.getvalue()
        for secret in (PHONE, CODE, PASSWORD):
            self.assertNotIn(secret, text)

    def test_ctrl_c_or_a_closed_terminal_at_the_code_prompt_interrupts_cleanly(self):
        for interruption in (KeyboardInterrupt(), EOFError()):
            env = Env(ready=False)  # TDLib waits for a code
            code = self.owner(env, ScriptedIO([interruption]))
            self.assertEqual(code, EXIT_AUTH)
            self.assertEqual([a["reason"] for a in alerts(env)], ["login_interrupted"])
            self.assertTrue(env.transport.closed_delivered)  # TDLib closed first: its database stays consistent for the next login
            self.assertNotIn("checkAuthenticationCode", [r["@type"] for r in env.transport.sent])
            env.close()

    def test_the_next_login_resumes_an_interrupted_one_and_can_ask_for_a_new_code(self):
        env = Env(ready=False)
        self.assertEqual(self.owner(env, ScriptedIO([KeyboardInterrupt()])), EXIT_AUTH)
        # the next run: TDLib is still waiting for the (possibly expired) code; Enter with no code asks Telegram for a new one
        env.transport = FakeTransport(env.clock, ready=False)
        io_ = ScriptedIO(["", CODE])
        self.assertEqual(self.owner(env, io_), EXIT_OK)
        self.assertEqual(io_.asked, ["code", "phone", "code"])
        sent = [r["@type"] for r in env.transport.sent if r["@type"] in ("setAuthenticationPhoneNumber", "checkAuthenticationCode")]
        self.assertEqual(sent, ["setAuthenticationPhoneNumber", "checkAuthenticationCode"])
        self.assertIn("capture.login_restart", [r["event"] for r in env.logs()])
        self.assertIn("capture.login_ok", [r["event"] for r in env.logs()])
        self.assert_nothing_secret_logged(env)
        env.close()

    def test_an_empty_code_right_after_the_phone_number_is_not_a_loop(self):
        env = Env(ready=False)
        env.transport.auth_after_params = "authorizationStateWaitPhoneNumber"
        io_ = ScriptedIO([""])
        session = Session(env.transport, env.cfg, env.sink, env.log, env.state, env.clock, env.clock.sleep)
        with self.assertRaises(AuthFailure) as ctx:
            session.ensure_ready(io_)
        self.assertEqual(ctx.exception.reason, "login_code_not_given")
        self.assertEqual(io_.asked, ["phone", "code"])
        env.close()

    def test_a_refused_code_names_telegrams_error_and_never_the_code(self):
        env = Env(ready=False)
        env.transport.errors["checkAuthenticationCode"] = (400, "PHONE_CODE_INVALID")
        self.assertEqual(self.owner(env, ScriptedIO([CODE])), EXIT_AUTH)
        self.assertEqual([(a["reason"], a.get("tdlib_error"), a.get("error_code")) for a in alerts(env)], [("login_code_not_accepted", "PHONE_CODE_INVALID", 400)])
        self.assertTrue(env.transport.closed_delivered)
        self.assert_nothing_secret_logged(env)
        env.close()

    def test_the_login_outcome_is_recorded_as_a_code_only(self):
        for io_, setup, expected in ((ScriptedIO([KeyboardInterrupt()]), None, "login_interrupted"),
                                     (ScriptedIO([CODE]), ("checkAuthenticationCode", (400, "PHONE_CODE_EXPIRED")), "login_code_not_accepted"),
                                     (ScriptedIO([CODE]), None, "login_ok")):
            env = Env(ready=False)
            if setup:
                env.transport.errors[setup[0]] = setup[1]
            self.owner(env, io_)
            with open(os.path.join(env.state_dir, "login.json")) as handle:
                record = json.load(handle)
            self.assertEqual(record["result"], expected)
            self.assertEqual(sorted(record), ["result", "ts"])
            self.assertEqual(os.stat(os.path.join(env.state_dir, "login.json")).st_mode & 0o777, 0o600)
            env.close()

    def test_tdlib_error_text_is_kept_only_when_it_is_an_identifier(self):
        self.assertEqual(tdlib_error_token("PHONE_CODE_EXPIRED"), "PHONE_CODE_EXPIRED")
        for text in ("Invalid code 24680", "phone +1555", "", None, "x" * 80, "PHONE CODE"):
            self.assertIsNone(tdlib_error_token(text))

    def test_two_step_password_is_asked_once_and_never_logged(self):
        env = Env(ready=False)
        original, asked = env.transport.push_state, {"password": False}

        def push(state):  # the account has two-step verification: the first "ready" after the code is a password prompt
            if state == "authorizationStateReady" and not asked["password"]:
                asked["password"], state = True, "authorizationStateWaitPassword"
            original(state)
        env.transport.push_state = push
        io_ = ScriptedIO([CODE])
        self.assertEqual(self.owner(env, io_), EXIT_OK)
        self.assertEqual(io_.asked, ["code", "password"])
        self.assert_nothing_secret_logged(env)
        env.close()


if __name__ == "__main__":
    unittest.main()
