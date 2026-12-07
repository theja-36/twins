"""ADR-030: the control channel with TWINS (registry channels, verification, bounded history import), the local egress proxy setting and forward origin.
Fake TDLib transport and a recording control client; nothing here touches Telegram or the network."""
import unittest
from fakes import CHAT, OTHER_CHAT, POISON, Env, make_env, tdmsg
from twins_capture.config import ConfigError, load_config
from twins_capture.control import Controller, parse_tasks
from twins_capture.mapping import map_message
from twins_capture.service import EXIT_BLOCKED, run_service
from twins_capture.session import Session
from twins_capture.tdlib import CaptureError, FloodWait

CH1 = "11111111-1111-4111-8111-111111111111"
CH2 = "22222222-2222-4222-8222-222222222222"


class FakeControl(object):
    def __init__(self, replies=None):
        self.replies, self.status_calls, self.reports = list(replies or []), [], []

    def tasks(self, status):
        self.status_calls.append(dict(status))
        return self.replies.pop(0) if self.replies else {"watch": [], "tasks": []}

    def report(self, payload):
        self.reports.append(dict(payload))
        return 200


def ready_session(env):
    s = Session(env.transport, env.cfg, env.sink, env.log, env.state, env.clock, env.clock.sleep)
    s.ensure_ready(None)
    return s


class ControlConfig(unittest.TestCase):
    def test_control_on_makes_the_allowlist_optional_and_keeps_its_channels(self):
        e = Env()
        try:
            cfg = load_config(make_env(e.session_dir, e.state_dir, TWINS_CAPTURE_CONTROL="on", TWINS_TELEGRAM_ALLOWED_CHAT_IDS=""))
            self.assertTrue(cfg.control)
            self.assertEqual(cfg.chat_ids, frozenset())
            cfg = load_config(make_env(e.session_dir, e.state_dir, TWINS_CAPTURE_CONTROL="on"))
            self.assertEqual(cfg.env_chat_ids, frozenset([CHAT]))
            with self.assertRaises(ConfigError):
                load_config(make_env(e.session_dir, e.state_dir, TWINS_CAPTURE_CONTROL="yes"))
            with self.assertRaises(ConfigError):  # control off: the allowlist is still required, as before
                load_config(make_env(e.session_dir, e.state_dir, TWINS_TELEGRAM_ALLOWED_CHAT_IDS=""))
        finally:
            e.close()

    def test_socks5_proxy_must_be_internal(self):
        e = Env()
        try:
            self.assertEqual(load_config(make_env(e.session_dir, e.state_dir, TWINS_TELEGRAM_SOCKS5="egress:1080")).socks5, ("egress", 1080))
            self.assertEqual(load_config(make_env(e.session_dir, e.state_dir, TWINS_TELEGRAM_SOCKS5="10.0.30.2:1080")).socks5, ("10.0.30.2", 1080))
            for bad in ("proxy.example.com:1080", "8.8.8.8:1080", "egress", "egress:0", "egress:99999"):
                with self.assertRaises(ConfigError):
                    load_config(make_env(e.session_dir, e.state_dir, TWINS_TELEGRAM_SOCKS5=bad))
        finally:
            e.close()

    def test_proxy_is_added_right_after_the_tdlib_parameters(self):
        e = Env()
        try:
            e.cfg.socks5 = ("egress", 1080)
            ready_session(e)
            kinds = [r["@type"] for r in e.transport.sent]
            self.assertEqual(kinds[kinds.index("setTdlibParameters") + 1], "addProxy")
            sent = [r for r in e.transport.sent if r["@type"] == "addProxy"][0]
            proxy = sent["proxy"]  # TDLib 1.8.68 shape (the flat one was refused with 400 on the owner's first start, 21 Nov 2026)
            self.assertEqual((proxy["@type"], proxy["server"], proxy["port"], sent["enable"], proxy["type"]["@type"]), ("proxy", "egress", 1080, True, "proxyTypeSocks5"))
            self.assertEqual(sorted(k for k in sent if not k.startswith("@")), ["enable", "proxy"])
        finally:
            e.close()


class Tasks(unittest.TestCase):
    def test_malformed_tasks_are_dropped_never_guessed(self):
        watch, tasks = parse_tasks({"watch": [{"chatId": str(CHAT)}, {"chatId": "-42"}, {"chatId": 5}, "x"],
                                    "tasks": [{"channelId": CH1, "kind": "VERIFY", "chatId": str(OTHER_CHAT)}, {"channelId": "nope", "kind": "VERIFY", "chatId": str(CHAT)},
                                              {"channelId": CH2, "kind": "VERIFY", "username": "bad name"}, {"channelId": CH2, "kind": "BACKFILL", "chatId": str(CHAT), "maxMessages": 900, "maxDays": 3},
                                              {"channelId": CH2, "kind": "DELETE", "chatId": str(CHAT)}]})
        self.assertEqual(watch, frozenset([CHAT]))
        self.assertEqual([(t["channelId"], t["kind"]) for t in tasks], [(CH1, "VERIFY")])

    def test_watched_channels_are_the_allowlist_plus_the_registry(self):
        e = Env()
        try:
            s = ready_session(e)
            c = Controller(FakeControl([{"watch": [{"chatId": str(OTHER_CHAT)}], "tasks": []}]), e.poster, e.cfg, e.log, e.clock, "capture-2")
            c.tick(s, force=True)
            self.assertEqual(e.cfg.chat_ids, frozenset([CHAT, OTHER_CHAT]))
            self.assertEqual(c.client.status_calls[0]["auth"], "READY")
            c.tick(s)  # within 30 s: no second call
            self.assertEqual(len(c.client.status_calls), 1)
        finally:
            e.close()


class Verification(unittest.TestCase):
    def run_verify(self, task, **transport_kwargs):
        e = Env(**transport_kwargs)
        try:
            s = ready_session(e)
            if "public" in transport_kwargs.get("extra", {}):
                pass
            ctl = FakeControl([{"watch": [], "tasks": [task]}])
            Controller(ctl, e.poster, e.cfg, e.log, e.clock, "capture-2").tick(s, force=True)
            return ctl.reports, s, e
        finally:
            e.close()

    def test_by_chat_id_a_member_channel_is_ok_with_its_title(self):
        reports, s, _ = self.run_verify({"channelId": CH1, "kind": "VERIFY", "chatId": str(OTHER_CHAT)})
        self.assertEqual(reports, [{"kind": "VERIFY", "channelId": CH1, "outcome": "OK", "chatId": str(OTHER_CHAT), "title": "T", "isChannel": True, "isMember": True, "hasProtectedContent": False}])
        self.assertEqual(s.probe, frozenset())  # allowed for the check alone
        with self.assertRaises(CaptureError):
            s.request("getChat", chat_id=OTHER_CHAT)

    def test_not_a_member_and_protected_content_are_refused(self):
        self.assertEqual(self.run_verify({"channelId": CH1, "kind": "VERIFY", "chatId": str(OTHER_CHAT)}, member="chatMemberStatusLeft")[0][0]["outcome"], "NOT_A_MEMBER")
        self.assertEqual(self.run_verify({"channelId": CH1, "kind": "VERIFY", "chatId": str(OTHER_CHAT)}, protected=True)[0][0]["outcome"], "PROTECTED_CONTENT")

    def test_a_group_the_admin_selected_is_ok_and_a_basic_group_is_refused(self):  # T2 (owner decision 3 Dec 2026)
        reports, _, _ = self.run_verify({"channelId": CH1, "kind": "VERIFY", "chatId": str(OTHER_CHAT)}, is_channel=False)
        self.assertEqual(reports[0]["outcome"], "OK")
        self.assertIs(reports[0]["isChannel"], False)
        self.assertEqual(self.run_verify({"channelId": CH1, "kind": "VERIFY", "chatId": str(OTHER_CHAT)}, chat_type="chatTypeBasicGroup")[0][0]["outcome"], "NOT_A_CHANNEL")
        self.assertEqual(self.run_verify({"channelId": CH1, "kind": "VERIFY", "chatId": str(OTHER_CHAT)}, is_channel=False, member="chatMemberStatusLeft")[0][0]["outcome"], "NOT_A_MEMBER")

    def test_by_public_username_and_an_unknown_username(self):
        e = Env()
        try:
            e.transport.public = {"marketwire": OTHER_CHAT}
            s = ready_session(e)
            ctl = FakeControl([{"watch": [], "tasks": [{"channelId": CH1, "kind": "VERIFY", "username": "marketwire"}, {"channelId": CH2, "kind": "VERIFY", "username": "nobodyhere"}]}])
            Controller(ctl, e.poster, e.cfg, e.log, e.clock, "capture-2").tick(s, force=True)
            self.assertEqual((ctl.reports[0]["outcome"], ctl.reports[0]["chatId"]), ("OK", str(OTHER_CHAT)))
            self.assertEqual(ctl.reports[1], {"kind": "VERIFY", "channelId": CH2, "outcome": "NOT_FOUND"})
            self.assertNotIn(POISON, str(ctl.reports))
        finally:
            e.close()

    def test_a_flood_wait_is_reported_then_raised(self):
        e = Env()
        try:
            e.transport.errors["getSupergroup"] = (429, "Too Many Requests: retry after 120")
            s = ready_session(e)
            ctl = FakeControl([{"watch": [], "tasks": [{"channelId": CH1, "kind": "VERIFY", "chatId": str(OTHER_CHAT)}]}])
            with self.assertRaises(FloodWait):
                Controller(ctl, e.poster, e.cfg, e.log, e.clock, "capture-2").tick(s, force=True)
            self.assertEqual(ctl.reports, [{"kind": "VERIFY", "channelId": CH1, "outcome": "FLOOD_WAIT"}])
        finally:
            e.close()


class Backfill(unittest.TestCase):
    def test_bounded_import_posts_api_history_batches_and_reports_counts(self):
        e = Env()
        try:
            now = int(e.clock())
            e.transport.history = [tdmsg(OTHER_CHAT, i, "headline %d" % i, date=now - i * 600) for i in range(1, 131)]  # 130 messages over 21 hours
            s = ready_session(e)
            ctl = FakeControl([{"watch": [], "tasks": [{"channelId": CH2, "kind": "BACKFILL", "chatId": str(OTHER_CHAT), "maxMessages": 120, "maxDays": 3}]}])
            Controller(ctl, e.poster, e.cfg, e.log, e.clock, "capture-2").tick(s, force=True)
            self.assertEqual([len(b["messages"]) for b in e.poster.bodies], [50, 50, 20])
            self.assertTrue(all(b["captureMethod"] == "api_history" and b["chat"]["id"] == OTHER_CHAT for b in e.poster.bodies))
            self.assertEqual(ctl.reports[0], {"kind": "BACKFILL", "channelId": CH2, "state": "RUNNING"})
            self.assertEqual(ctl.reports[1], {"kind": "BACKFILL", "channelId": CH2, "state": "DONE", "read": 120, "sent": 120, "skipped": 0, "duplicates": 0})
            self.assertTrue(all(r["limit"] <= 50 for r in e.transport.history_requests))  # the per-request hard cap holds
        finally:
            e.close()

    def test_a_flood_wait_fails_the_import_and_stops(self):
        e = Env()
        try:
            e.transport.errors["getChatHistory"] = (429, "retry after 60")
            s = ready_session(e)
            ctl = FakeControl([{"watch": [], "tasks": [{"channelId": CH2, "kind": "BACKFILL", "chatId": str(OTHER_CHAT), "maxMessages": 10, "maxDays": 1}]}])
            with self.assertRaises(FloodWait):
                Controller(ctl, e.poster, e.cfg, e.log, e.clock, "capture-2").tick(s, force=True)
            self.assertEqual(ctl.reports[-1], {"kind": "BACKFILL", "channelId": CH2, "state": "FAILED", "code": "FLOOD_WAIT"})
            self.assertEqual(e.poster.bodies, [])
        finally:
            e.close()

    # TG-02b (Phase C): a failed import names its cause with a fixed code, never a bare "ERROR".
    def _failed_import(self, setup):
        e = Env()
        try:
            now = int(e.clock())
            e.transport.history = [tdmsg(OTHER_CHAT, i, "headline %d" % i, date=now - i * 600) for i in range(1, 6)]
            setup(e)
            s = ready_session(e)
            ctl = FakeControl([{"watch": [], "tasks": [{"channelId": CH2, "kind": "BACKFILL", "chatId": str(OTHER_CHAT), "maxMessages": 10, "maxDays": 1}]}])
            Controller(ctl, e.poster, e.cfg, e.log, e.clock, "capture-2").tick(s, force=True)
            return ctl.reports[-1]
        finally:
            e.close()

    def test_telegram_errors_get_specific_codes(self):
        for code, expected in ((400, "TELEGRAM_BAD_REQUEST"), (403, "TELEGRAM_ACCESS_DENIED"), (404, "CHAT_NOT_FOUND"), (500, "TELEGRAM_ERROR")):
            def setup(e, code=code):
                e.transport.errors["getChatHistory"] = (code, "CHANNEL_PRIVATE")
            last = self._failed_import(setup)
            self.assertEqual(last["state"], "FAILED")
            self.assertEqual(last["code"], expected)

    def test_an_unreachable_ingest_endpoint_is_named(self):
        last = self._failed_import(lambda e: e.poster.statuses.append(OSError("connection refused")))
        self.assertEqual((last["state"], last["code"], last["sent"]), ("FAILED", "INGEST_UNREACHABLE", 0))

    def test_an_ingest_refusal_keeps_its_http_status(self):
        last = self._failed_import(lambda e: e.poster.statuses.append(503))
        self.assertEqual(last["code"], "INGEST_HTTP_503")

    def test_every_mapped_code_is_a_fixed_identifier_the_api_accepts(self):
        import re
        from twins_capture.control import BACKFILL_ERROR_CODES, backfill_error_code
        from twins_capture.session import AuthFailure, ChatUnavailable, Recoverable
        for code in BACKFILL_ERROR_CODES:
            self.assertRegex(code, r"^[A-Z0-9_]{2,60}$")
        cases = [
            (FloodWait(30), "FLOOD_WAIT"), (AuthFailure("session_unauthorized"), "AUTH_FAILED"), (ChatUnavailable("not_a_member"), "NOT_A_MEMBER"),
            (ChatUnavailable("protected_content"), "PROTECTED_CONTENT"), (Recoverable("t", reason="telegram_timeout"), "TELEGRAM_TIMEOUT"),
            (Recoverable("s", reason="connection_stale"), "CONNECTION_STALE"), (CaptureError("x", reason="chat_not_approved"), "CHAT_NOT_APPROVED"),
            (CaptureError("x", reason="request_not_allowed"), "REQUEST_NOT_ALLOWED"), (CaptureError("internal error: history window exceeds the hard bounds"), "WINDOW_OUT_OF_BOUNDS"),
            (CaptureError("other"), "CAPTURE_ERROR"), (OSError("x"), "INGEST_UNREACHABLE"), (ValueError("x"), "UNEXPECTED_ERROR"),
        ]
        for error, expected in cases:
            got = backfill_error_code(error)
            self.assertEqual(got, expected)
            self.assertIn(got, BACKFILL_ERROR_CODES)
            self.assertNotEqual(got, "ERROR")

    def test_an_unexpected_exception_is_reported_then_raised_never_left_running(self):
        e = Env()
        try:
            now = int(e.clock())
            e.transport.history = [tdmsg(OTHER_CHAT, 1, "headline", date=now - 60)]
            e.poster.statuses.append(ValueError("boom"))
            s = ready_session(e)
            ctl = FakeControl([{"watch": [], "tasks": [{"channelId": CH2, "kind": "BACKFILL", "chatId": str(OTHER_CHAT), "maxMessages": 10, "maxDays": 1}]}])
            with self.assertRaises(ValueError):
                Controller(ctl, e.poster, e.cfg, e.log, e.clock, "capture-2").tick(s, force=True)
            self.assertEqual(ctl.reports[-1], {"kind": "BACKFILL", "channelId": CH2, "state": "FAILED", "code": "UNEXPECTED_ERROR"})
        finally:
            e.close()


class SupervisorStatus(unittest.TestCase):
    def test_flood_wait_and_missing_login_are_reported_to_twins(self):
        e = Env()
        try:
            e.transport.errors["getSupergroup"] = (429, "retry after 30")
            ctl = FakeControl()
            code = run_service(e.cfg, e.transport, e.sink, e.log, e.state, e.clock, e.clock.sleep, lambda: False, controller=Controller(ctl, e.poster, e.cfg, e.log, e.clock, "capture-2"))
            self.assertEqual(code, EXIT_BLOCKED)
            self.assertEqual((ctl.status_calls[-1]["auth"], ctl.status_calls[-1]["error"]), ("FLOOD_WAIT", "FLOOD_WAIT"))
        finally:
            e.close()
        e = Env(ready=False)
        try:
            ctl = FakeControl()
            run_service(e.cfg, e.transport, e.sink, e.log, e.state, e.clock, e.clock.sleep, lambda: False, controller=Controller(ctl, e.poster, e.cfg, e.log, e.clock, "capture-2"))
            self.assertEqual(ctl.status_calls[-1]["auth"], "WAITING_FOR_LOGIN")
        finally:
            e.close()


class ForwardOrigin(unittest.TestCase):
    def test_forward_origin_is_kept_without_any_name(self):
        m = tdmsg(CHAT, 7, "forwarded news")
        m["forward_info"] = {"@type": "messageForwardInfo", "date": 1_759_999_000, "origin": {"@type": "messageOriginChannel", "chat_id": OTHER_CHAT, "message_id": 9 << 20, "author_signature": "Someone"}}
        out, _ = map_message(m)
        self.assertEqual(out["forward"], {"kind": "channel", "chatId": OTHER_CHAT, "messageId": 9, "date": 1_759_999_000})
        m["forward_info"] = {"@type": "messageForwardInfo", "date": 1_759_999_000, "origin": {"@type": "messageOriginHiddenUser", "sender_name": "A Person"}}
        out, _ = map_message(m)
        self.assertEqual(out["forward"], {"kind": "hidden_user", "date": 1_759_999_000})
        self.assertNotIn("Person", str(out))


if __name__ == "__main__":
    unittest.main()
