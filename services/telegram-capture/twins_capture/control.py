"""ADR-030: the capture client's CONTROL channel with TWINS (GET /internal/capture/tasks, POST /internal/capture/results; same internal token as ingest).
TWINS never talks to Telegram: every Telegram request is made here, inside the allowlists of tdlib.py, and only what an administrator asked in the Integration Hub is done:
  - the watched channels = the allowlist from the environment (always) + the registry's ACTIVE channels (TWINS' answer, at most 50);
  - VERIFY: can the authorised account read this channel? (by chat id, or a PUBLIC @username via searchPublicChat). Read-only: getChat / getSupergroup only; the account never joins,
    posts or marks anything as read. The chat id being checked is allowed for that check alone;
  - BACKFILL: a bounded history import (at most 500 messages and 30 days, the administrator's request), through the same read_window / api_history path as the history pilot.
  - ARCHIVE (5 Dec 2026): a resumable import of up to two years of ONE followed channel for the signal-history learning. Each control round reads at most ARCHIVE_PAGES_PER_ROUND pages
    (50 messages each, the request layer's cap) with a pause between pages, posts each page to POST /internal/capture/archive (stored as historical records, never as live messages) and stops
    when TWINS says so; TWINS keeps the cursor, so the next round (or a restart) continues from the oldest message reached. A flood-wait is told to TWINS with Telegram's wait and then raised.
Results carry fixed outcome codes, ids, the channel title and counts only: never message text, a phone number, a code or a session. A flood-wait is told to TWINS and then raised, so the
supervisor stops exactly as before (it never works around a flood-wait)."""
import datetime
import http.client
import json
import re
import urllib.parse
import time
import uuid
from .mapping import build_archive_payload, build_history_payload, map_message, server_message_id
from .tdlib import CaptureError, FloodWait

CONTROL_INTERVAL_SECONDS = 30
REQUEST_TIMEOUT = 15
BACKFILL_MAX_MESSAGES = 500
BACKFILL_MAX_DAYS = 30
BACKFILL_MAX_PAGES = 14  # a runaway guard: 500 messages at 50 per page, plus TDLib's short first pages
MAX_WATCH = 50
_CHAT = re.compile(r"^-100[0-9]{9,13}\Z")
_USERNAME = re.compile(r"^[A-Za-z][A-Za-z0-9_]{3,31}\Z")
_UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\Z")
_MEMBER_OK = ("chatMemberStatusMember", "chatMemberStatusAdministrator", "chatMemberStatusCreator")
TASKS_PATH = "/internal/capture/tasks"
RESULTS_PATH = "/internal/capture/results"
ARCHIVE_PATH = "/internal/capture/archive"
ARCHIVE_PAGES_PER_ROUND = 10       # at most 500 messages per 30-second control round
ARCHIVE_PAGE_PAUSE_SECONDS = 1.0   # the client's own pace between two history requests (Telegram's flood-wait still decides)
ARCHIVE_MAX_DAYS = 730


class ControlError(Exception):
    """TWINS did not answer the control call as expected (status only, never a body)."""

    def __init__(self, status):
        Exception.__init__(self, "control call failed")
        self.status = status


class HttpControl(object):
    """The two control calls over the same internal host as the ingest endpoint. No redirects are followed."""

    def __init__(self, scheme, host, port, token):
        self._scheme, self._host, self._port, self._token = scheme, host, port, token

    def _call(self, method, path, body=None):
        cls = http.client.HTTPSConnection if self._scheme == "https" else http.client.HTTPConnection
        conn = cls(self._host, self._port, timeout=REQUEST_TIMEOUT)
        try:
            headers = {"authorization": "Bearer " + self._token}
            data = None
            if body is not None:
                data = json.dumps(body).encode("utf-8")
                headers["content-type"] = "application/json"
                headers["content-length"] = str(len(data))
            conn.request(method, path, body=data, headers=headers)
            response = conn.getresponse()
            raw = response.read(262144)
            return response.status, raw
        finally:
            conn.close()

    def tasks(self, status):
        query = urllib.parse.urlencode({k: v for k, v in status.items() if v is not None})
        code, raw = self._call("GET", TASKS_PATH + ("?" + query if query else ""))
        if code != 200:
            raise ControlError(code)
        try:
            return json.loads(raw.decode("utf-8"))
        except ValueError:
            raise ControlError(code)

    def report(self, payload):
        code, _raw = self._call("POST", RESULTS_PATH, payload)
        return code

    def archive(self, payload):
        """One archive page. Returns (status, reply object or None)."""
        code, raw = self._call("POST", ARCHIVE_PATH, payload)
        try:
            return code, json.loads(raw.decode("utf-8")) if raw else None
        except ValueError:
            return code, None


def parse_tasks(reply):
    """TWINS' answer, validated: (watch chat ids, tasks). Anything malformed is dropped, never guessed."""
    watch, tasks = set(), []
    if not isinstance(reply, dict):
        return frozenset(), []
    for item in (reply.get("watch") or [])[:MAX_WATCH]:
        chat = item.get("chatId") if isinstance(item, dict) else None
        if isinstance(chat, str) and _CHAT.match(chat):
            watch.add(int(chat))
    for item in (reply.get("tasks") or [])[:20]:
        if not isinstance(item, dict) or not isinstance(item.get("channelId"), str) or not _UUID.match(item["channelId"]) or item.get("kind") not in ("VERIFY", "BACKFILL", "ARCHIVE"):
            continue
        if item["kind"] == "ARCHIVE":
            chat = item.get("chatId") if isinstance(item.get("chatId"), str) and _CHAT.match(item["chatId"]) else None
            job, cur, lo, hi = item.get("jobId"), item.get("fromMessageId"), item.get("oldestDate"), item.get("newestDate")
            ints = all(isinstance(v, int) and not isinstance(v, bool) for v in (cur, lo, hi))
            if chat is None or not isinstance(job, str) or not _UUID.match(job) or not ints or cur < 0 or not 0 < lo < hi or hi - lo > (ARCHIVE_MAX_DAYS + 1) * 86400:
                continue
            tasks.append({"channelId": item["channelId"], "kind": "ARCHIVE", "jobId": job, "chatId": int(chat), "fromMessageId": cur, "oldestDate": lo, "newestDate": hi})
            continue
        chat = item.get("chatId") if isinstance(item.get("chatId"), str) and _CHAT.match(item["chatId"]) else None
        username = item.get("username") if isinstance(item.get("username"), str) and _USERNAME.match(item["username"]) else None
        if chat is None and username is None:
            continue
        task = {"channelId": item["channelId"], "kind": item["kind"], "chatId": int(chat) if chat else None, "username": username}
        if item["kind"] == "BACKFILL":
            m, d = item.get("maxMessages"), item.get("maxDays")
            if not (isinstance(m, int) and 1 <= m <= BACKFILL_MAX_MESSAGES and isinstance(d, int) and 1 <= d <= BACKFILL_MAX_DAYS and chat is not None):
                continue
            task["maxMessages"], task["maxDays"] = m, d
        tasks.append(task)
    return frozenset(watch), tasks


def _iso(ts):
    return datetime.datetime.fromtimestamp(ts, datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


# TG-02b (Phase C): a failed history import names its cause with ONE of these fixed codes instead of a bare "ERROR". Only codes are sent to the API: never text, never
# TDLib's free-form message. INGEST_HTTP_<status> (the internal API refused a batch) is kept as before.
BACKFILL_ERROR_CODES = (
    "FLOOD_WAIT", "TELEGRAM_TIMEOUT", "CONNECTION_STALE", "AUTH_FAILED", "CHAT_NOT_FOUND", "NOT_A_CHANNEL", "NOT_A_MEMBER", "PROTECTED_CONTENT",
    "CHAT_NOT_APPROVED", "REQUEST_NOT_ALLOWED", "WINDOW_OUT_OF_BOUNDS", "TELEGRAM_BAD_REQUEST", "TELEGRAM_ACCESS_DENIED", "TELEGRAM_ERROR",
    "INGEST_UNREACHABLE", "CAPTURE_ERROR", "UNEXPECTED_ERROR",
)
_CHAT_REASONS = {"chat_not_found": "CHAT_NOT_FOUND", "not_a_channel": "NOT_A_CHANNEL", "not_a_broadcast_channel": "NOT_A_CHANNEL", "not_a_member": "NOT_A_MEMBER", "protected_content": "PROTECTED_CONTENT"}


def backfill_error_code(error):
    """The fixed code for an exception raised while READING the history window (the ingest side is classified where it is posted)."""
    from .session import AuthFailure  # (session imports this module's siblings; imported lazily like history)
    if isinstance(error, FloodWait):
        return "FLOOD_WAIT"
    if isinstance(error, AuthFailure):
        return "AUTH_FAILED"
    if isinstance(error, CaptureError):
        reason = getattr(error, "reason", None)
        if reason in _CHAT_REASONS:
            return _CHAT_REASONS[reason]
        if reason == "telegram_timeout":
            return "TELEGRAM_TIMEOUT"
        if reason == "connection_stale":
            return "CONNECTION_STALE"
        if reason == "chat_not_approved":
            return "CHAT_NOT_APPROVED"
        if reason == "request_not_allowed":
            return "REQUEST_NOT_ALLOWED"
        if reason == "telegram_error":
            if error.code == 400:
                return "TELEGRAM_BAD_REQUEST"
            if error.code == 403:
                return "TELEGRAM_ACCESS_DENIED"
            if error.code == 404:
                return "CHAT_NOT_FOUND"
            return "TELEGRAM_ERROR"
        if str(error).startswith("internal error: history window exceeds"):
            return "WINDOW_OUT_OF_BOUNDS"
        return "CAPTURE_ERROR"
    if isinstance(error, (OSError, http.client.HTTPException)):
        return "INGEST_UNREACHABLE"
    return "UNEXPECTED_ERROR"


class Controller(object):
    """Driven by the session's update loop (`tick`). Holds no secret beyond the internal token inside `client`."""

    def __init__(self, client, poster, cfg, log, clock, version, sleep=None):
        self.client, self.poster, self.cfg, self.log, self.clock, self.version = client, poster, cfg, log, clock, version
        self.sleep = sleep if sleep is not None else time.sleep
        self._next = 0.0

    def status(self, auth, flood_until=None, error=None, watching=0):
        """Best-effort status report (the Hub shows it). A failure here never stops the capture."""
        try:
            return self.client.tasks({"auth": auth, "floodUntil": str(int(flood_until)) if flood_until else None, "error": error, "version": self.version, "watching": str(watching)})
        except (ControlError, OSError, http.client.HTTPException):
            return None

    def tick(self, session, force=False):
        if not force and self.clock() < self._next:
            return
        self._next = self.clock() + CONTROL_INTERVAL_SECONDS
        reply = self.status("READY", watching=len(self.cfg.chat_ids))
        if reply is None:
            self.log.log("capture.control_unavailable", level="warn")
            return
        watch, tasks = parse_tasks(reply)
        before = self.cfg.chat_ids
        self.cfg.chat_ids = frozenset(set(self.cfg.env_chat_ids) | set(watch))
        if self.cfg.chat_ids != before:
            self.log.log("capture.watch_updated", count=len(self.cfg.chat_ids))
        for task in tasks:
            if task["kind"] == "VERIFY":
                self._report(dict(self.verify(session, task), kind="VERIFY", channelId=task["channelId"]))
            elif task["kind"] == "ARCHIVE":
                self.archive(session, task)
            else:
                self.backfill(session, task)

    def _report(self, payload):
        try:
            code = self.client.report(payload)
        except (OSError, http.client.HTTPException):
            code = 0
        self.log.log("capture.control_result", kind=str(payload.get("kind")), state=str(payload.get("outcome") or payload.get("state")), status=code)  # allowlisted, content-free fields only

    def verify(self, session, task):
        """Read-only check that the authorised account can read the channel. Returns the result fields (no text)."""
        chat_id = task["chatId"]
        try:
            if chat_id is None:
                chat = session.request("searchPublicChat", username=task["username"])
                chat_id = chat.get("id") if isinstance(chat, dict) else None
                if not isinstance(chat_id, int) or isinstance(chat_id, bool):
                    return {"outcome": "NOT_FOUND"}
                session.probe = frozenset([chat_id])
                chat = session.request("getChat", chat_id=chat_id)
            else:
                session.probe = frozenset([chat_id])
                chat = session.find_chat(chat_id)
            out = {"chatId": str(chat_id)}
            title = chat.get("title") if isinstance(chat, dict) else None
            if isinstance(title, str) and 0 < len(title) <= 128:
                out["title"] = title
            chat_type = chat.get("type") if isinstance(chat.get("type"), dict) else {}
            supergroup_id = chat_type.get("supergroup_id")
            if chat_type.get("@type") != "chatTypeSupergroup" or not isinstance(supergroup_id, int):
                return dict(out, outcome="NOT_A_CHANNEL", isChannel=False)
            supergroup = session.request("getSupergroup", supergroup_id=supergroup_id)
            if not isinstance(supergroup, dict):
                return dict(out, outcome="NOT_A_CHANNEL", isChannel=False)
            # T2 (3 Dec 2026): a broadcast channel or a group (supergroup) the administrator selected; basic groups are refused above
            status = supergroup.get("status") if isinstance(supergroup.get("status"), dict) else {}
            member = status.get("@type") in _MEMBER_OK
            protected = chat.get("has_protected_content") is True
            out.update(isChannel=supergroup.get("is_channel") is True, isMember=member, hasProtectedContent=protected)
            if not member:
                return dict(out, outcome="NOT_A_MEMBER")
            if protected:
                return dict(out, outcome="PROTECTED_CONTENT")  # the channel's owner forbids saving its content: TWINS does not collect it
            return dict(out, outcome="OK")
        except FloodWait:
            self._report({"kind": "VERIFY", "channelId": task["channelId"], "outcome": "FLOOD_WAIT"})
            raise
        except CaptureError as error:
            if getattr(error, "reason", None) == "chat_not_found" or error.code in (400, 404):
                return {"outcome": "NOT_FOUND"}
            if error.code == 403:
                return {"outcome": "ACCESS_DENIED"}
            return {"outcome": "ERROR"}
        finally:
            session.probe = frozenset()

    def backfill(self, session, task):
        """Bounded history import of one verified channel (newest first, at most maxMessages and maxDays), posted as api_history batches. Stops on the first problem."""
        from .history import IMPORT_BATCH_SIZE, read_window, summarize  # (history imports the session module)
        chat_id = task["chatId"]
        self._report({"kind": "BACKFILL", "channelId": task["channelId"], "state": "RUNNING"})
        session.probe = frozenset([chat_id])
        try:
            now = int(self.clock())
            messages, _pages = read_window(session, chat_id, now, max_messages=task["maxMessages"], max_days=task["maxDays"], hard_max_messages=BACKFILL_MAX_MESSAGES, hard_max_days=BACKFILL_MAX_DAYS, max_pages=BACKFILL_MAX_PAGES)
            report, importable = summarize(messages)
            sent = duplicates = 0
            batch_id, observed = str(uuid.uuid4()), _iso(now)
            for i in range(0, len(importable), IMPORT_BATCH_SIZE):
                chunk = importable[i:i + IMPORT_BATCH_SIZE]
                try:
                    status, _retry, counts = self.poster.post_detail(build_history_payload(chat_id, observed, chunk, batch_id))
                except (OSError, http.client.HTTPException):
                    self._report({"kind": "BACKFILL", "channelId": task["channelId"], "state": "FAILED", "read": report["total"], "sent": sent, "code": "INGEST_UNREACHABLE"})
                    return
                if not 200 <= status < 300:
                    self._report({"kind": "BACKFILL", "channelId": task["channelId"], "state": "FAILED", "read": report["total"], "sent": sent, "code": "INGEST_HTTP_%d" % status})
                    return
                sent += len(chunk)
                duplicates += counts.get("duplicates", 0) if isinstance(counts, dict) and isinstance(counts.get("duplicates"), int) else 0
            self._report({"kind": "BACKFILL", "channelId": task["channelId"], "state": "DONE", "read": report["total"], "sent": sent, "skipped": report["no_text"], "duplicates": duplicates})
        except FloodWait:
            self._report({"kind": "BACKFILL", "channelId": task["channelId"], "state": "FAILED", "code": "FLOOD_WAIT"})
            raise
        except (CaptureError, OSError, http.client.HTTPException) as error:
            code = backfill_error_code(error)
            extra = {"tdlib_error": error.tdlib_error} if isinstance(error, CaptureError) and getattr(error, "tdlib_error", None) else {}
            self.log.log("capture.backfill_failed", level="warn", reason=code, **extra)  # TDLib's own upper-case identifier, when there is one, goes to the log only
            self._report({"kind": "BACKFILL", "channelId": task["channelId"], "state": "FAILED", "code": code})
        except Exception:
            self._report({"kind": "BACKFILL", "channelId": task["channelId"], "state": "FAILED", "code": "UNEXPECTED_ERROR"})  # never left RUNNING
            raise
        finally:
            session.probe = frozenset()


    def archive(self, session, task):
        """At most ARCHIVE_PAGES_PER_ROUND pages of one archive job, oldest-ward from TWINS' cursor. Stops when TWINS answers `continue: false`, at the start of the window or channel,
        or on the first problem (told to TWINS with a fixed code; a flood-wait also carries Telegram's wait and is raised, exactly like a backfill)."""
        from .history import read_archive_page  # (history imports the session module)
        chat_id, cursor = task["chatId"], task["fromMessageId"] << 20 if task["fromMessageId"] else 0
        problem = {"kind": "ARCHIVE", "channelId": task["channelId"], "jobId": task["jobId"]}
        session.probe = frozenset([chat_id])
        try:
            for page_no in range(1, ARCHIVE_PAGES_PER_ROUND + 1):
                if page_no > 1:
                    self.sleep(ARCHIVE_PAGE_PAUSE_SECONDS)
                page, next_cursor, reached_start, raw = read_archive_page(session, chat_id, cursor, task["oldestDate"], task["newestDate"])
                mapped, skipped = [], 0
                for message in page:
                    m, _reason = map_message(message)
                    if m is None:
                        skipped += 1
                    else:
                        mapped.append(m)
                dates = [m["date"] for m in page if isinstance(m.get("date"), int)]
                body = build_archive_payload(task, page_no, mapped, raw, skipped, next_cursor, reached_start, min(dates) if dates else None, max(dates) if dates else None)
                try:
                    status, reply = self.client.archive(body)
                except (OSError, http.client.HTTPException):
                    self._report(dict(problem, state="FAILED", code="INGEST_UNREACHABLE"))
                    return
                if not 200 <= status < 300:
                    self._report(dict(problem, state="FAILED", code="INGEST_HTTP_%d" % status if 100 <= status < 600 else "INGEST_HTTP_ERROR"))
                    return
                self.log.log("capture.archive_page", kind="ARCHIVE", count=len(mapped), status=status)  # counts only
                if reached_start or not isinstance(reply, dict) or reply.get("continue") is not True or next_cursor == cursor:
                    return
                cursor = next_cursor
        except FloodWait as error:
            self._report(dict(problem, state="FLOOD_WAIT", code="FLOOD_WAIT", retryAfterSeconds=int(getattr(error, "seconds", 0) or 0)))
            raise
        except (CaptureError, OSError, http.client.HTTPException) as error:
            code = backfill_error_code(error)
            self.log.log("capture.archive_failed", level="warn", reason=code)
            self._report(dict(problem, state="FAILED", code=code))
        finally:
            session.probe = frozenset()


__all__ = ["Controller", "ControlError", "HttpControl", "parse_tasks", "server_message_id", "CONTROL_INTERVAL_SECONDS", "BACKFILL_ERROR_CODES", "backfill_error_code", "ARCHIVE_PAGES_PER_ROUND"]
