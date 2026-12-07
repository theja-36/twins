"""The supervisor: starts a session, restarts it after transient failures with capped backoff (max 5 minutes), and STOPS (with an alert,
without any automatic retry or re-login) on flood-wait, authorization failure, protected content, an unusable channel, a refusing endpoint or
an unrestricted egress. Under a container restart policy (unless-stopped) a fatal stop must not become a tight restart loop against Telegram:
after the alert and a graceful TDLib close the process HOLDS for FATAL_HOLD_SECONDS (a stop signal ends the hold at once) before exiting."""
from .ingest import Backoff, IngestFatal
from .session import AuthFailure, ChatUnavailable, Recoverable, Session, check_session_dir, check_state_dir
from .tdlib import CaptureError, FloodWait, LOG_STREAM_EMPTY, verify_library

EXIT_OK = 0
EXIT_BLOCKED = 75      # flood-wait: blocked_until recorded, do not run again before then
EXIT_AUTH = 76         # authorization failure: the owner must log in again (login mode)
EXIT_CHAT = 77         # channel unusable (not found / not a member / protected content)
EXIT_INGEST = 78       # the internal endpoint refuses us
EXIT_EGRESS = 79       # the Telegram-only egress restriction is not in force (fail-closed self-test)
EXIT_SETUP = 80        # the container cannot run the client safely: session/state directory not private or not owned, TDLib missing, too old or not pinned
EXIT_ERROR = 1         # any other error (its reason is logged; never a bare "error")
EXIT_CONFIG = 2
SETUP_REASONS = ("session_dir_", "state_dir_", "tdlib_")
HEALTHY_AFTER_SECONDS = 60
FATAL_HOLD_SECONDS = 900  # 15 minutes: bounds how often a restarted container can re-contact Telegram after a fatal condition


def prepare_transport(transport, log):
    transport.execute({"@type": "setLogVerbosityLevel", "new_verbosity_level": 0})
    transport.execute({"@type": "setLogStream", "log_stream": LOG_STREAM_EMPTY})
    version, commit = verify_library(transport)
    log.log("capture.library_verified", version=version[:20])
    return version, commit


def _hold(seconds, clock, sleep, should_stop):
    end = clock() + seconds
    while not should_stop() and clock() < end:
        sleep(1.0)


def _tell(controller, auth, **kw):
    """ADR-030: best-effort status for the Integration Hub (codes only). Never raises."""
    if controller is not None:
        controller.status(auth, **kw)


def alert_fields(error):
    """What may be logged about an error: Telegram's numeric code and TDLib's error identifier, nothing else."""
    fields = {}
    if isinstance(getattr(error, "code", None), int) and not isinstance(error.code, bool):
        fields["error_code"] = error.code
    if getattr(error, "tdlib_error", None):
        fields["tdlib_error"] = error.tdlib_error
    return fields


def exit_code_for(error):
    if isinstance(error, FloodWait):
        return EXIT_BLOCKED
    if isinstance(error, AuthFailure):
        return EXIT_AUTH
    if isinstance(error, ChatUnavailable):
        return EXIT_CHAT
    if error.reason.startswith(SETUP_REASONS):
        return EXIT_SETUP
    return EXIT_ERROR


def check_setup(cfg, transport, log):
    """Everything that must hold before a TDLib client exists: private, owned session and state directories; the pinned library. Raises CaptureError with its reason."""
    check_session_dir(cfg.session_dir)
    check_state_dir(cfg.state_dir)
    return prepare_transport(transport, log)


def run_service(cfg, transport, sink, log, state, clock, sleep, should_stop, backoff=None, egress_check=None, controller=None):
    try:
        check_session_dir(cfg.session_dir)
        check_state_dir(cfg.state_dir)
    except CaptureError as error:
        return setup_fault(error, log, controller, clock, sleep, should_stop)
    blocked = state.blocked_until()
    if clock() < blocked:
        log.alert("flood_block_active", blocked_until=int(blocked))
        _hold(FATAL_HOLD_SECONDS, clock, sleep, should_stop)
        return EXIT_BLOCKED
    if egress_check is not None and not egress_check():
        state.record_alert("egress_unrestricted")
        log.alert("egress_unrestricted")
        _hold(FATAL_HOLD_SECONDS, clock, sleep, should_stop)
        return EXIT_EGRESS
    try:
        prepare_transport(transport, log)
    except CaptureError as error:
        return setup_fault(error, log, controller, clock, sleep, should_stop)
    backoff = backoff or Backoff()
    attempt = 0
    while not should_stop():
        session = Session(transport, cfg, sink, log, state, clock, sleep)
        session.controller = controller
        started = clock()
        fatal = None
        clean = False
        try:
            session.ensure_ready(None)
            session.resolve_chats()  # the environment allowlist's channels (registry channels were verified when they were added)
            if controller is not None:
                controller.tick(session, force=True)
            log.log("capture.started", count=len(cfg.chat_ids))
            session.run(should_stop)
            clean = True
        except FloodWait as error:
            until = state.set_blocked(error.seconds)
            log.alert("flood_wait", blocked_until=until, delay_s=min(int(error.seconds), 10 ** 6))
            state.record_alert("flood_wait")
            _tell(controller, "FLOOD_WAIT", flood_until=until, error="FLOOD_WAIT")
            fatal = EXIT_BLOCKED
        except AuthFailure as error:
            state.record_alert(error.reason)
            log.alert(error.reason, **alert_fields(error))
            _tell(controller, "WAITING_FOR_LOGIN" if error.reason == "login_required" else "LOGGED_OUT" if error.reason in ("session_ended", "session_unauthorized") else "ERROR", error=error.reason.upper()[:60])
            fatal = EXIT_AUTH
        except ChatUnavailable as error:
            state.record_alert(error.reason)
            log.alert(error.reason)
            _tell(controller, "ERROR", error=error.reason.upper()[:60])
            fatal = EXIT_CHAT
        except IngestFatal as error:
            state.record_alert(error.reason)
            log.alert(error.reason, status=error.status)
            _tell(controller, "ERROR", error=error.reason.upper()[:60])
            fatal = EXIT_INGEST
        except CaptureError as error:  # Recoverable, or an unexpected Telegram error code: restart with capped backoff, never faster
            if error.reason.startswith(SETUP_REASONS):  # e.g. TDLib refused its parameters or the proxy: a retry cannot help; stop, tell the Hub, hold
                state.record_alert(error.reason)
                log.alert(error.reason, **alert_fields(error))
                _tell(controller, "ERROR", error=error.reason.upper()[:60])
                fatal = EXIT_SETUP
            else:
                if clock() - started >= HEALTHY_AFTER_SECONDS:
                    backoff.reset()
                attempt += 1
                delay = backoff.next_delay()
                log.log("capture.session_restart", level="warn", reason=error.reason, error_code=error.code if isinstance(error.code, int) else 0, attempt=attempt, delay_s=delay,
                        **({"tdlib_error": error.tdlib_error} if error.tdlib_error else {}))
                sleep(delay)
        finally:
            session.close()  # TDLib is closed FIRST (waits for its Closed state), only then may the process hold or exit
        if fatal is not None:
            _hold(FATAL_HOLD_SECONDS, clock, sleep, should_stop)
            return fatal
        if clean:
            return EXIT_OK
    return EXIT_OK


def setup_fault(error, log, controller, clock, sleep, should_stop):
    """A container that cannot run the client safely (e.g. its session volume is root-owned and world-readable) stops with the precise reason, tells the
    Integration Hub (ERROR + the reason as its code) and HOLDS like every other fatal stop, so a restart policy cannot turn it into a tight loop. No TDLib
    client exists yet and Telegram is never contacted."""
    log.alert(error.reason, **alert_fields(error))
    _tell(controller, "ERROR", error=error.reason.upper()[:60])
    _hold(FATAL_HOLD_SECONDS, clock, sleep, should_stop)
    return EXIT_SETUP
