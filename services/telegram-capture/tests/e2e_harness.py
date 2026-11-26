"""ADR-030 end-to-end harness (NOT a unit test: run by tests/integration/telegram/captureEndToEnd.test.ts). The REAL capture client modules (config, controller, session, HTTP poster and
control client, mapping) against a scripted fake TDLib, talking REAL HTTP to a TWINS API started by the test (internal ingest + control endpoints, real database). Nothing contacts Telegram.

Steps, each driven by what TWINS answers (the harness never decides what is approved):
  1. control tick: TWINS lists the pending verifications -> the client verifies (getChat / getSupergroup, or searchPublicChat for an @username) and reports -> TWINS marks them ACTIVE;
  2. control tick: TWINS answers the watch list (the ACTIVE chats) -> the client watches exactly those;
  3. live updates for the watched chats (and one for an unregistered chat, which must not be sent): a signal message, a news message with media and a forward origin, then an EDIT of the
     news message (read with getMessage) -> each is POSTed to the internal ingest endpoint;
  4. control tick after the administrator requested a history import -> the client imports it (getChatHistory, bounded) and reports DONE.
Prints ONE line of JSON: counts and states only (never text)."""
import json
import os
import sys
import tempfile

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from fakes import Clock, FakeTransport, tdmsg  # noqa: E402
from twins_capture.config import load_config  # noqa: E402
from twins_capture.control import Controller, HttpControl  # noqa: E402
from twins_capture.ingest import HttpPoster, Sink  # noqa: E402
from twins_capture.safelog import SafeLogger  # noqa: E402
from twins_capture.session import Session  # noqa: E402
from twins_capture.state import State  # noqa: E402

import io  # noqa: E402


def main():
    step = sys.argv[1]
    signal_chat, news_chat, stranger = int(os.environ["E2E_SIGNAL_CHAT"]), int(os.environ["E2E_NEWS_CHAT"]), int(os.environ["E2E_STRANGER_CHAT"])
    now = int(os.environ["E2E_NOW"])
    tmp = tempfile.mkdtemp(prefix="twins-e2e-")
    env = {
        "TWINS_TELEGRAM_API_ID": "12345", "TWINS_TELEGRAM_API_HASH": "0123456789abcdef0123456789abcdef", "TWINS_TELEGRAM_SESSION_DB_KEY": "ab" * 32,
        "TWINS_CAPTURE_INGEST_TOKEN": os.environ["E2E_TOKEN"], "TWINS_CAPTURE_INGEST_URL": os.environ["E2E_INGEST_URL"], "TWINS_CAPTURE_CONTROL": "on",
        "TWINS_TELEGRAM_SESSION_DIR": os.path.join(tmp, "db"), "TWINS_CAPTURE_STATE_DIR": os.path.join(tmp, "state"),
    }
    cfg = load_config(env)
    clock = Clock(float(now))
    stream = io.StringIO()
    log = SafeLogger(stream, clock=clock)
    transport = FakeTransport(clock)
    transport.public = {os.environ["E2E_NEWS_USERNAME"]: news_chat}
    poster = HttpPoster(cfg.ingest[0], cfg.ingest[1], cfg.ingest[2], cfg.ingest[3], cfg.token)
    sink = Sink(poster, log, clock, rng=lambda: 0.0)
    session = Session(transport, cfg, sink, log, State(cfg.state_dir, clock=clock), clock, clock.sleep)
    session.ensure_ready(None)
    controller = Controller(HttpControl(cfg.ingest[0], cfg.ingest[1], cfg.ingest[2], cfg.token), poster, cfg, log, clock, "capture-e2e")
    session.controller = controller
    out = {"step": step}
    if step == "verify":
        controller.tick(session, force=True)          # verifications
        controller.tick(session, force=True)          # the watch list that results
        out["watching"] = sorted(str(c) for c in cfg.chat_ids)
    elif step == "live":
        controller.tick(session, force=True)          # learn the watch list
        out["watching"] = sorted(str(c) for c in cfg.chat_ids)
        signal = tdmsg(signal_chat, 101, "BUY NIFTY 24500 CE 27 NOV 2026 ABOVE 120 SL 90 TGT 150", date=now - 300)
        news = tdmsg(news_chat, 201, "RBI keeps the repo rate unchanged\nThe Monetary Policy Committee voted to hold.", date=now - 3600, ctype="messagePhoto")
        news["forward_info"] = {"@type": "messageForwardInfo", "date": now - 7200, "origin": {"@type": "messageOriginChannel", "chat_id": -1009999999999, "message_id": 55 << 20}}
        noise = tdmsg(stranger, 301, "BUY BANKNIFTY 51000 PE", date=now - 60)
        for m in (signal, news, noise):
            transport.inbox.append({"@type": "updateNewMessage", "message": m})
        edited = tdmsg(news_chat, 201, "RBI keeps the repo rate unchanged at 5.5%\nThe MPC voted 5-1 to hold.", date=now - 3600, edit=now - 600, ctype="messagePhoto")
        transport.messages[(news_chat, 201 << 20)] = edited
        transport.inbox.append({"@type": "updateMessageEdited", "chat_id": news_chat, "message_id": 201 << 20})
        for _ in range(10):
            session.pump(0.0)
            while session._actions:
                session._handle_action(session._actions.popleft())
        sink.pump()
        out["queued"] = len(sink)
    elif step == "backfill":
        transport.history = [tdmsg(news_chat, 400 + i, "Market brief number %d\nDetails follow." % i, date=now - 600 * (i + 1)) for i in range(12)]
        controller.tick(session, force=True)
        out["historyRequests"] = len(transport.history_requests)
    out["sentRequests"] = sorted({r["@type"] for r in transport.sent if r["@type"] not in ("getOption", "setTdlibParameters")})
    events = [json.loads(line) for line in stream.getvalue().splitlines() if line]
    out["controlResults"] = [e.get("state") for e in events if e.get("event") == "capture.control_result"]
    out["delivered"] = len([e for e in events if e.get("event") == "capture.delivered"])
    out["rejected"] = len([e for e in events if e.get("event") in ("capture.rejected_payload", "capture.alert")])
    sys.stdout.write(json.dumps(out) + "\n")


if __name__ == "__main__":
    main()
