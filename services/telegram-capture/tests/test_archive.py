"""5 Dec 2026: the ARCHIVE job (a resumable import of up to two years of one followed channel for the signal-history learning).
Fake TDLib transport and a recording control client; nothing here touches Telegram or the network."""
import unittest
from fakes import OTHER_CHAT, Env, tdmsg
from twins_capture.control import ARCHIVE_PAGES_PER_ROUND, Controller, parse_tasks
from twins_capture.session import Session
from twins_capture.tdlib import FloodWait

CH2 = "22222222-2222-4222-8222-222222222222"
JOB = "33333333-3333-4333-8333-333333333333"


class FakeControl(object):
    def __init__(self, replies=None, cont=True, stop_after=None):
        self.replies, self.reports, self.pages, self.cont, self.stop_after = list(replies or []), [], [], cont, stop_after

    def tasks(self, status):
        return self.replies.pop(0) if self.replies else {"watch": [], "tasks": []}

    def report(self, payload):
        self.reports.append(dict(payload))
        return 200

    def archive(self, payload):
        self.pages.append(payload)
        go = self.cont and (self.stop_after is None or len(self.pages) < self.stop_after)
        return 200, {"continue": go}


def ready_session(env):
    s = Session(env.transport, env.cfg, env.sink, env.log, env.state, env.clock, env.clock.sleep)
    s.ensure_ready(None)
    return s


def task(oldest, newest, cursor=0, **over):
    t = {"channelId": CH2, "kind": "ARCHIVE", "jobId": JOB, "chatId": str(OTHER_CHAT), "fromMessageId": cursor, "oldestDate": oldest, "newestDate": newest}
    t.update(over)
    return t


class ArchiveTasks(unittest.TestCase):
    def test_parse_accepts_a_valid_archive_task_and_drops_malformed_ones(self):
        now = 1_760_000_000
        ok = task(now - 700 * 86400, now)
        bad = [task(now - 800 * 86400, now), task(now, now - 1), task(now - 86400, now, cursor=-1), task(now - 86400, now, jobId="nope"), task(now - 86400, now, chatId="12345"), task(now - 86400, now, cursor=True)]
        _watch, tasks = parse_tasks({"watch": [], "tasks": [ok] + bad})
        self.assertEqual(tasks, [{"channelId": CH2, "kind": "ARCHIVE", "jobId": JOB, "chatId": OTHER_CHAT, "fromMessageId": 0, "oldestDate": now - 700 * 86400, "newestDate": now}])


class ArchivePaging(unittest.TestCase):
    def _env(self, n=180, step=3600):
        e = Env()
        now = int(e.clock())
        e.transport.history = [tdmsg(OTHER_CHAT, i, "BUY NIFTY 24500 CE @ 120 SL 90 TGT 150 call %d" % i, date=now - (n + 1 - i) * step, edit=(now - (n + 1 - i) * step + 30 if i % 17 == 0 else 0)) for i in range(1, n + 1)]
        return e, now

    def test_pages_oldest_ward_within_the_window_and_stops_at_its_start(self):
        e, now = self._env()
        try:
            s = ready_session(e)
            ctl, slept = FakeControl([{"watch": [], "tasks": [task(now - 120 * 3600 - 1, now - 10 * 3600)]}]), []
            Controller(ctl, e.poster, e.cfg, e.log, e.clock, "capture-2", sleep=slept.append).tick(s, force=True)
            ids = [m["id"] for p in ctl.pages for m in p["messages"]]
            self.assertEqual(ids, sorted(ids, reverse=True))                      # newest first, never repeated
            self.assertEqual(len(ids), len(set(ids)))
            self.assertEqual((max(ids), min(ids)), (171, 61))                      # exactly the window: messages 61..171
            self.assertTrue(ctl.pages[-1]["reachedStart"])
            self.assertFalse(any(p["reachedStart"] for p in ctl.pages[:-1]))
            self.assertTrue(all(r["limit"] <= 50 for r in e.transport.history_requests))
            self.assertEqual(slept, [1.0] * (len(ctl.pages) - 1))               # the client's own pace between pages
            self.assertEqual(e.poster.bodies, [])                                  # never the live ingest path
            edited = [m for p in ctl.pages for m in p["messages"] if "editDate" in m]
            self.assertTrue(edited and all(m["editDate"] > m["date"] for m in edited))
            self.assertTrue(all(set(m) <= {"id", "date", "text", "editDate", "replyToMessageId", "views", "forwards"} for p in ctl.pages for m in p["messages"]))
        finally:
            e.close()

    def test_resumes_from_the_cursor_twins_kept_and_honours_continue_false(self):
        e, now = self._env()
        try:
            s = ready_session(e)
            ctl = FakeControl([{"watch": [], "tasks": [task(now - 300 * 3600, now, cursor=100)]}], stop_after=1)
            Controller(ctl, e.poster, e.cfg, e.log, e.clock, "capture-2", sleep=lambda _s: None).tick(s, force=True)
            self.assertEqual(e.transport.history_requests[0]["from_message_id"], 100 << 20)
            self.assertEqual(len(ctl.pages), 1)                                    # TWINS said stop
            ids = [m["id"] for m in ctl.pages[0]["messages"]]
            self.assertEqual(ids[0], 99)                                           # the cursor message itself is not read twice
            self.assertEqual(ctl.pages[0]["nextCursor"], min(ids))
        finally:
            e.close()

    def test_a_round_reads_at_most_the_page_budget(self):
        e, now = self._env(n=900, step=600)
        try:
            s = ready_session(e)
            ctl = FakeControl([{"watch": [], "tasks": [task(now - 700 * 86400, now)]}])
            Controller(ctl, e.poster, e.cfg, e.log, e.clock, "capture-2", sleep=lambda _s: None).tick(s, force=True)
            self.assertEqual(len(ctl.pages), ARCHIVE_PAGES_PER_ROUND)
            self.assertTrue(900 - ARCHIVE_PAGES_PER_ROUND * 50 < ctl.pages[-1]["nextCursor"] <= 900 - ARCHIVE_PAGES_PER_ROUND * 49)  # 50 per request; the cursor message, when TDLib repeats it, is dropped
        finally:
            e.close()

    def test_a_flood_wait_is_reported_with_telegrams_wait_and_raised(self):
        e, now = self._env()
        try:
            e.transport.errors["getChatHistory"] = (429, "Too Many Requests: retry after 45")
            s = ready_session(e)
            ctl = FakeControl([{"watch": [], "tasks": [task(now - 300 * 3600, now)]}])
            with self.assertRaises(FloodWait):
                Controller(ctl, e.poster, e.cfg, e.log, e.clock, "capture-2", sleep=lambda _s: None).tick(s, force=True)
            self.assertEqual(ctl.reports, [{"kind": "ARCHIVE", "channelId": CH2, "jobId": JOB, "state": "FLOOD_WAIT", "code": "FLOOD_WAIT", "retryAfterSeconds": 45}])
            self.assertEqual(ctl.pages, [])
        finally:
            e.close()

    def test_an_unreachable_api_stops_the_round_with_a_code(self):
        e, now = self._env()
        try:
            s = ready_session(e)
            ctl = FakeControl([{"watch": [], "tasks": [task(now - 300 * 3600, now)]}])
            ctl.archive = lambda payload: (503, None)
            Controller(ctl, e.poster, e.cfg, e.log, e.clock, "capture-2", sleep=lambda _s: None).tick(s, force=True)
            self.assertEqual(ctl.reports[-1], {"kind": "ARCHIVE", "channelId": CH2, "jobId": JOB, "state": "FAILED", "code": "INGEST_HTTP_503"})
        finally:
            e.close()


if __name__ == "__main__":
    unittest.main()
