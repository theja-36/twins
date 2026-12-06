import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { validateIngestBody } from "../../../apps/api/src/internalIngestValidation";

/**
 * Static safety checks for the Telegram user-capture client (services/telegram-capture) and a runner for its Python unit tests.
 * No Telegram, no native TDLib, no external network: the Python tests use a scripted fake transport and a loopback HTTP server.
 */
const DIR = "services/telegram-capture";
const MODULES = ["config", "safelog", "tdlib", "mapping", "ingest", "state", "session", "service", "history", "liveguard", "control"].map((m) => `${DIR}/twins_capture/${m}.py`);
const MAIN = `${DIR}/main.py`;
const sources = Object.fromEntries([...MODULES, MAIN].map((f) => [f, readFileSync(f, "utf8")])) as Record<string, string>;
const all = Object.values(sources).join("\n");
const tdlib = sources[`${DIR}/twins_capture/tdlib.py`] ?? "";

/** The exact TDLib request types the client may send (reviewed). Changing this list is a reviewed change. */
const EXPECTED_REQUESTS = [
  "checkAuthenticationCode", "checkAuthenticationPassword", "close", "getChat", "getChatHistory", "getMessage", "getOption", "getSupergroup",
  "loadChats", "logOut", "setAuthenticationPhoneNumber", "setLogStream", "setLogVerbosityLevel", "setTdlibParameters",
  "searchPublicChat", "addProxy", // ADR-030 (reviewed): resolve a PUBLIC @username to verify a registered channel (read-only); route traffic through the local egress allowlist proxy
].sort();
const NESTED_TYPES = ["chatListArchive", "chatListMain", "logStreamEmpty", "proxy", "proxyTypeSocks5"];
const sorted = (xs: Iterable<string>) => [...new Set(xs)].sort();
const matches = (rx: RegExp, text: string) => [...text.matchAll(rx)].map((m) => m[1] as string);

describe("capture client: exact TDLib request allowlist", () => {
  it("ALLOWED_REQUESTS in the source is exactly the reviewed list", () => {
    const block = /ALLOWED_REQUESTS = frozenset\(\s*\{([\s\S]*?)\}\s*\)/.exec(tdlib)?.[1] ?? "";
    expect(sorted(matches(/"([A-Za-z]+)"/g, block))).toEqual(EXPECTED_REQUESTS);
    expect(EXPECTED_REQUESTS).toHaveLength(16); // 13 + getChatHistory (history pilot) + searchPublicChat and addProxy (ADR-030)
  });
  it("every request the code can send is on the list, and every listed request is used", () => {
    const used = sorted([
      ...matches(/\.request\(\s*"([A-Za-z]+)"/g, all).filter((x) => x !== "POST"), // `conn.request("POST", ...)` is the HTTP method, not TDLib
      ...matches(/\._setup_request\(\s*"[a-z_]+",\s*"([A-Za-z]+)"/g, all), // start-up settings (setTdlibParameters, addProxy) go through _setup_request(reason, type, ...)
      ...matches(/\breq\([^"\n]*"([A-Za-z]+)"/g, all),
      ...matches(/\{"@type":\s*"([A-Za-z]+)"/g, all),
      ...matches(/"((?:set|check)Authentication[A-Za-z]*)"/g, sources[`${DIR}/twins_capture/session.py`] ?? ""),
    ].filter((x) => !NESTED_TYPES.includes(x)));
    expect(used).toEqual(EXPECTED_REQUESTS);
  });
  it("only allowed '@type' literals appear in dictionary literals", () => {
    for (const literal of sorted(matches(/"@type"\s*:\s*"([A-Za-z]+)"/g, all))) expect([...EXPECTED_REQUESTS, ...NESTED_TYPES], literal).toContain(literal);
  });
  it("no request type that sends, forwards, joins, leaves, deletes, read-marks or changes anything exists in the source", () => {
    const forbidden =
      /\b(sendMessage\w*|sendBotStartMessage|forwardMessages|joinChat\w*|leaveChat|deleteMessages\w*|deleteChat\w*|viewMessages|openChat|closeChat|addChatMember\w*|addChatMembers|setChat\w*|createChat\w*|createNewSupergroupChat|setProfile\w*|setName|setUsername|searchPublicChats|downloadFile|getFile|importContacts|addContact|setBio|toggle\w+|report\w+|banChatMember|setMessage\w*|editMessage\w*|readAllChat\w*|getChatMember\w*|getSupergroupMembers|searchChatMembers|getChatAdministrators|getSupergroupFullInfo|getBasicGroupFullInfo|getMe|getUser\w*|getContacts|searchContacts|getMessages|getMessageThread\w*|searchChatMessages|getCallbackQueryAnswer|getInlineQueryResults)\b/;
    expect(forbidden.test(all)).toBe(false);
  });
  it("ADR-030 (reviewed reversal of the earlier ban): searchPublicChat resolves ONE public @username, only inside an administrator-requested verification in control.py", () => {
    const users = Object.entries(sources).filter(([f, t]) => /"searchPublicChat"/.test(t) && !f.endsWith("tdlib.py")).map(([f]) => f);
    expect(users).toEqual([`${DIR}/twins_capture/control.py`]);
    const control = sources[`${DIR}/twins_capture/control.py`] ?? "";
    expect(control.match(/session\.request\("searchPublicChat", username=task\["username"\]\)/g)?.length).toBe(1);
    const verify = /def verify\(self, session, task\):[\s\S]*?\n    def backfill/.exec(control)?.[0] ?? "";
    expect(verify).toContain('session.request("searchPublicChat"'); expect(verify).toContain("session.probe = frozenset()"); // the checked chat is allowed for that check alone
  });
  it("login requests exist only in the interactive login step, never in the update loop or the supervisor", () => {
    const session = sources[`${DIR}/twins_capture/session.py`] ?? "";
    const service = sources[`${DIR}/twins_capture/service.py`] ?? "";
    expect(service).not.toMatch(/Authentication/);
    expect(service).toContain("session.ensure_ready(None)");
    const run = /def run\(self, should_stop\):[\s\S]*?\n    def close/.exec(session)?.[0] ?? "";
    expect(run).not.toMatch(/Authentication|ensure_ready|_login_step|prompt/);
    expect(session).toContain('raise AuthFailure("login_required")');
    // the prompts exist only in the owner's interactive login: owner_session answers them with the IO it is given, and only `login` is given the terminal
    expect(sources[MAIN]).toContain('session.ensure_ready(io if command == "login" else None)');
    expect(sources[MAIN].match(/TerminalIO\(\)/g)?.length).toBe(1);
    expect(sources[MAIN]).toContain("return owner_session(command, cfg, TdTransport(cfg.tdjson), sink, log, state, TerminalIO(), time.time, time.sleep)");
    expect(/def owner_session[\s\S]*?\n(?:def |class )/.exec(sources[MAIN])?.[0] ?? "").not.toMatch(/run_service/);
  });
  it("a chat-bearing request can only name an approved chat (second allowlist)", () => {
    expect(tdlib).toContain('if "chat_id" in fields and fields["chat_id"] not in allowed_chats');
    expect(sources[`${DIR}/twins_capture/session.py`]).toContain("req(self.cfg.chat_ids | self.probe, request_type, **fields)"); // ADR-030: + the one chat being verified or backfilled
    expect(sources[`${DIR}/twins_capture/session.py`]).toContain("self.probe = frozenset()");
    const control = sources[`${DIR}/twins_capture/control.py`] ?? "";
    expect((control.match(/session\.probe = frozenset\(\[chat_id\]\)/g) ?? []).length).toBeGreaterThan(0);
    expect((control.match(/finally:\n            session\.probe = frozenset\(\)/g) ?? []).length).toBe(3); // reset after every verification, backfill and archive round (5 Dec 2026)
    for (const [f, t] of Object.entries(sources)) if (!/(session|control)\.py$/.test(f)) expect(t, f).not.toMatch(/\.probe\s*=/);
  });
  it("the pinned TDLib commit is enforced before any client exists, with no fallback library", () => {
    expect(tdlib).toContain('PINNED_TDLIB_COMMIT = "c15d3f5a5de6e3ba5839822c451152e5e18bb700"');
    const service = sources[`${DIR}/twins_capture/service.py`] ?? "";
    expect(service.indexOf("prepare_transport(transport, log)")).toBeLessThan(service.indexOf("Session(transport"));
    expect(all).not.toMatch(/homebrew|\/usr\/local\/lib|dylib/i);
    expect(tdlib.match(/\.td_create_client_id\(/g)?.length).toBe(1);
  });
});

describe("capture client: no content, no secrets, no escape hatches", () => {
  it("nothing prints or writes to the console except the guarded logger and the config-error line", () => {
    expect(all).not.toMatch(/\bprint\(/);
    expect(all.match(/sys\.stdout/g)?.length).toBe(1); // safelog default stream
    expect(sources[`${DIR}/twins_capture/safelog.py`]).toContain("sys.stdout");
    expect(sources[MAIN].match(/sys\.stderr\.write/g)?.length).toBe(3); // usage + the two config-error lines (run/login and history); each names a rule, never a value
    expect(all).not.toMatch(/traceback|logging\.|\.exception\(/);
  });
  it("no network code outside the ingest client, no shell, no dynamic code, no serialization of untrusted data", () => {
    for (const [file, text] of Object.entries(sources)) {
      if (!file.endsWith("ingest.py") && !file.endsWith("control.py")) expect(text, file).not.toMatch(/^\s*(import|from)\s+(socket|http|urllib\.request|requests|ssl|asyncio)\b/m); // ADR-030: control.py is the second internal client (same host, same token)
      expect(text, file).not.toMatch(/\b(subprocess|os\.system|os\.popen|eval|exec|pickle|marshal|__import__|importlib)\b/);
    }
    expect(sources[`${DIR}/twins_capture/ingest.py`]).not.toMatch(/^\s*(import|from)\s+(urllib|requests)\b/m); // http.client never follows redirects (tested against a real loopback server)
    expect(sources[`${DIR}/twins_capture/control.py`]).not.toMatch(/^\s*(import|from)\s+(urllib\.request|requests|socket|ssl)\b/m); // control.py: http.client only, to the same internal host
  });
  it("the session directory is never copied, archived or exported (no session transfer); only logout may delete it", () => {
    expect(all).not.toMatch(/\b(shutil\.(copy\w*|move|make_archive)|tarfile|zipfile|os\.rename|os\.link|os\.symlink)\b/);
    expect(sources[MAIN].match(/shutil\.rmtree/g)?.length).toBe(1);
    expect(sources[`${DIR}/twins_capture/session.py`]).toContain("not a link");
  });
  it("every secret and setting comes from the environment: no api_hash, key, token, chat id or URL is hardcoded", () => {
    const PINNED = "c15d3f5a5de6e3ba5839822c451152e5e18bb700";
    const text = all.split(PINNED).join("");
    expect(/-100[0-9]{9,13}/.test(text)).toBe(false);
    expect(/\b[0-9a-f]{32,}\b/.test(text)).toBe(false);
    expect(/\+[0-9]{8,}/.test(text)).toBe(false);
    expect(/https?:\/\/(?!snapshot)/.test(text.replace(/"https\?"|https:\/\/example/g, ""))).toBe(false);
    for (const name of ["TWINS_TELEGRAM_API_ID", "TWINS_TELEGRAM_API_HASH", "TWINS_TELEGRAM_SESSION_DB_KEY", "TWINS_TELEGRAM_ALLOWED_CHAT_IDS", "TWINS_CAPTURE_INGEST_TOKEN", "TWINS_CAPTURE_INGEST_URL"]) {
      expect(sources[`${DIR}/twins_capture/config.py`], name).toContain(`"${name}"`);
    }
    expect(sources[`${DIR}/twins_capture/config.py`]).not.toMatch(/os\.environ/);
  });
  it("message content is read in one module only (mapping) and the logger allows no free-text field", () => {
    for (const [file, text] of Object.entries(sources)) {
      if (!file.endsWith("mapping.py")) expect(text, file).not.toMatch(/\[\s*"text"\s*\]|\.get\("text"\)|\.get\("caption"\)/);
    }
    const fields = /ALLOWED_FIELDS = \{([\s\S]*?)\n\}/.exec(sources[`${DIR}/twins_capture/safelog.py`] ?? "")?.[1] ?? "";
    expect(fields).not.toMatch(/"(text|title|name|phone|code|password|token|hash|message|content|caption|username)"/);
  });
  it("ships only the reviewed files", () => {
    expect(readdirSync(DIR).filter((f) => !f.startsWith("__pycache__")).sort()).toEqual(["README.md", "main.py", "tests", "twins_capture"]);
    expect(readdirSync(`${DIR}/twins_capture`).filter((f) => !f.startsWith("__pycache__")).sort()).toEqual(["__init__.py", "config.py", "history.py", "ingest.py", "liveguard.py", "mapping.py", "safelog.py", "service.py", "session.py", "state.py", "tdlib.py", "control.py"].sort());
  });
  it("Dockerfile.capture copies the client (services/ is copied wholesale) and python3 is installed", () => {
    const dockerfile = readFileSync("infrastructure/staging/Dockerfile.capture", "utf8");
    expect(dockerfile).toMatch(/^COPY services \.\/services$/m);
    expect(dockerfile).toMatch(/install -y --no-install-recommends libssl3 zlib1g python3/);
  });
});

describe("capture client: graceful shutdown (no SIGABRT / exit 134)", () => {
  const session = sources[`${DIR}/twins_capture/session.py`] ?? "";
  const service = sources[`${DIR}/twins_capture/service.py`] ?? "";
  it("close() waits for authorizationStateClosed (bounded) before returning, so the process never exits mid-TDLib-shutdown", () => {
    const close = /    def close\(self\):[\s\S]*?\n\n\ndef check_session_dir/.exec(session)?.[0] ?? "";
    expect(close).toContain('self.request("close", timeout=CLOSE_REQUEST_TIMEOUT)');
    expect(close).toMatch(/while self\.auth_state != "authorizationStateClosed" and self\.clock\(\) < deadline:\s+self\.pump\(1\.0\)/);
    expect(close).toContain("capture.close_timeout");
    expect(session).toMatch(/CLOSE_REQUEST_TIMEOUT = 10\.0/);
    expect(session).toMatch(/CLOSE_WAIT_TIMEOUT = 15\.0/); // 10 + 15 < the container's 30 s stop grace period
  });
  it("every way out of the supervisor goes through session.close() (finally), and the signal handlers only set a flag", () => {
    expect(service).toMatch(/finally:\s+session\.close\(\)/);
    expect(sources[MAIN]).toContain('signal.signal(signal.SIGTERM, lambda *_: stop.__setitem__("flag", True))');
    expect(sources[MAIN]).toContain('signal.signal(signal.SIGINT, lambda *_: stop.__setitem__("flag", True))');
    expect(all).not.toMatch(/os\._exit|os\.kill|os\.abort|faulthandler|\bsignal\.(alarm|SIGKILL)/); // nothing may bypass the graceful close
    expect(sources[MAIN]).toContain("sys.exit(main(sys.argv[1:], os.environ))"); // exit code 0 comes from run_service's EXIT_OK
  });
});

describe("capture client: unattended operation under a restart policy", () => {
  const service = sources[`${DIR}/twins_capture/service.py`] ?? "";
  const ingest = sources[`${DIR}/twins_capture/ingest.py`] ?? "";
  it("refuses to start unless the egress canary is unreachable, BEFORE any TDLib call or session (fail-closed)", () => {
    expect(service.indexOf("egress_check()")).toBeGreaterThan(0);
    const runService = /def run_service\([\s\S]*?\ndef setup_fault/.exec(service)?.[0] ?? "";
    expect(runService.indexOf("egress_check()")).toBeGreaterThan(0);
    expect(runService.indexOf("egress_check()")).toBeLessThan(runService.indexOf("prepare_transport(transport, log)")); // the library is first touched after the self-test
    expect(runService.indexOf("egress_check()")).toBeLessThan(runService.indexOf("Session(transport"));
    expect(sources[MAIN]).toContain("egress_check=egress_check_for(cfg)"); // Phase C TG-18: egress_check_for wraps egress_is_restricted (canary AND, with a proxy, the Telegram data centre)
    expect(ingest).toContain('EGRESS_CANARY = ("1.1.1.1", 443)');
    expect(ingest).toMatch(/return error\.errno in \(errno\.ENETUNREACH, errno\.EHOSTUNREACH\)/); // a refusal/reset is NOT proof of a restriction
  });
  it("every fatal exit holds 15 minutes after closing TDLib, and nothing in the supervisor re-logs-in", () => {
    expect(service).toContain("FATAL_HOLD_SECONDS = 900");
    expect(service.match(/_hold\(FATAL_HOLD_SECONDS/g)?.length).toBe(4); // flood block, egress, a setup fault (directories, library) and the shared fatal path
    expect(service).toMatch(/finally:\s+session\.close\(\)[^\n]*\n\s+if fatal is not None:\s+_hold\(FATAL_HOLD_SECONDS/); // close first, then hold
    expect(service).not.toMatch(/Authentication|ensure_ready\(io|TerminalIO/);
  });
  it("the compose capture service uses unless-stopped and the exit codes are documented", () => {
    expect(readFileSync("infrastructure/staging/docker-compose.staging.yml", "utf8")).toMatch(/capture:\n\s+<<: \*hardening\n\s+restart: unless-stopped/);
    expect(readFileSync(`${DIR}/README.md`, "utf8")).toContain("79");
  });
});

describe("capture client: history pilot (read-only, hard-bounded, two-phase)", () => {
  const history = sources[`${DIR}/twins_capture/history.py`] ?? "";
  const tdlibSrc = sources[`${DIR}/twins_capture/tdlib.py`] ?? "";
  it("getChatHistory is requested from exactly one place (history.py) and is hard-limited in the request layer", () => {
    const users = Object.entries(sources).filter(([f, t]) => /"getChatHistory"/.test(t) && !f.endsWith("tdlib.py")).map(([f]) => f);
    expect(users).toEqual([`${DIR}/twins_capture/history.py`]);
    expect(history.match(/session\.request\("getChatHistory"/g)?.length).toBe(1);
    expect(tdlibSrc).toContain("HISTORY_PAGE_LIMIT = 50");
    expect(tdlibSrc).toMatch(/not 1 <= limit <= HISTORY_PAGE_LIMIT or offset != 0 or from_id < 0 or only_local is not False/);
    expect(tdlibSrc).toContain('CHAT_SCOPED_REQUESTS = frozenset({"getChat", "getMessage", "getChatHistory"})');
    expect(history).toContain("only_local=False");
  });
  it("5 Dec 2026: an archive round is bounded (10 pages of 50, a pause between pages, a window of at most 730 days checked in the client) and goes to its own internal endpoint", () => {
    const control = sources[`${DIR}/twins_capture/control.py`] ?? "";
    expect(control).toContain("ARCHIVE_PAGES_PER_ROUND = 10"); expect(control).toContain("ARCHIVE_PAGE_PAUSE_SECONDS = 1.0"); expect(control).toContain('ARCHIVE_PATH = "/internal/capture/archive"');
    expect(history).toContain("ARCHIVE_MAX_DAYS = 730");
    expect(history).toContain("newest_ts - oldest_ts > (ARCHIVE_MAX_DAYS + 1) * 86400");
    const archive = /def archive\(self, session, task\)[\s\S]*?\n\n\n/.exec(control)?.[0] ?? "";
    expect(archive).toMatch(/self\.sleep\(ARCHIVE_PAGE_PAUSE_SECONDS\)/);
    expect(archive).not.toMatch(/poster\.|post_detail/); // never the live ingest path
    expect(archive).toMatch(/except FloodWait as error:[\s\S]*?raise/);
  });
  it("the pilot window is bounded at 50 messages / 7 days / 6 pages; an administrator's backfill (ADR-030) at 500 / 30 / 14, and nothing can widen either", () => {
    expect(history).toContain("HISTORY_MAX_MESSAGES = 50");
    expect(history).toContain("HISTORY_MAX_DAYS = 7");
    expect(history).toContain("HISTORY_MAX_PAGES = 6");
    expect(history).toContain("if max_messages > hard_max_messages or max_days > hard_max_days or hard_max_messages > 500 or hard_max_days > 30:");
    expect(history).toMatch(/hard_max_messages=HISTORY_MAX_MESSAGES, hard_max_days=HISTORY_MAX_DAYS, max_pages=HISTORY_MAX_PAGES\)/);
    const control = sources[`${DIR}/twins_capture/control.py`] ?? "";
    expect(control).toContain("BACKFILL_MAX_MESSAGES = 500"); expect(control).toContain("BACKFILL_MAX_DAYS = 30"); expect(control).toContain("BACKFILL_MAX_PAGES = 14");
  });
  it("the dry-run returns before any ingest call; the import verifies the confirmed window BEFORE the first post and never retries", () => {
    const run = /def run_history[\s\S]*$/.exec(history)?.[0] ?? "";
    expect(run.indexOf("if not importing:")).toBeGreaterThan(0);
    expect(run.indexOf("if not importing:")).toBeLessThan(run.indexOf("poster.post_detail"));
    expect(run.indexOf('report["with_text"] != args["expect_count"]')).toBeLessThan(run.indexOf("poster.post_detail"));
    expect(run.match(/poster\.post_detail/g)?.length).toBe(1);
    expect(run).not.toMatch(/while True|retry\(|for attempt|sleep\(/); // no loop around the POST, no sleep-and-retry
    expect(history).not.toMatch(/sink|Sink/); // the import never goes through the live queue
    expect(run).toMatch(/finally:\s+session\.close\(\)/);
  });
  it("the history command takes the chat explicitly and requires the three confirmed parameters to import", () => {
    expect(sources[MAIN]).toContain('"--dry-run"');
    expect(sources[MAIN]).toContain("--import needs --from-ts, --to-id and --expect-count from a confirmed dry-run");
    expect(sources[MAIN]).toContain("egress_check=egress_check_for(cfg)"); // Phase C TG-18: egress_check_for wraps egress_is_restricted (canary AND, with a proxy, the Telegram data centre)
  });
});

describe("capture client: payloads are accepted by the REAL API validator", () => {
  it("new, edited (with entities and caption), deleted and api_history import payloads validate", () => {
    const script = `
import json, sys
sys.path.insert(0, "${DIR}")
from twins_capture import mapping
chat = -1001000000001
def m(id_, text, edit=0, ctype="messageText", entities=None):
    key = "text" if ctype == "messageText" else "caption"
    return {"id": id_ << 20, "chat_id": chat, "date": 1760000000, "edit_date": edit, "content": {"@type": ctype, key: {"text": text, "entities": entities or []}}, "interaction_info": {"view_count": 10, "forward_count": 2}, "author_signature": "sig"}
ents = [{"offset": 0, "length": 3, "type": {"@type": "textEntityTypeBold"}}, {"offset": 4, "length": 2, "type": {"@type": "textEntityTypeTextUrl", "url": "https://example.com"}}]
out = []
for msg in (m(5, "BUY X", entities=ents), m(6, "edited", edit=1760000100), m(7, "cap", ctype="messagePhoto")):
    mapped, reason = mapping.map_message(msg)
    assert reason is None, reason
    out.append(mapping.build_payload("message", chat, "2026-10-22T00:00:00Z", message=mapped))
out.append(mapping.build_payload("deleted", chat, "2026-10-22T00:00:00Z", ids=[5, 6]))
mapped = [mapping.map_message(m(8, "older"))[0], mapping.map_message(m(9, "edited later", edit=1760000300))[0]]
out.append(mapping.build_history_payload(chat, "2026-10-22T00:00:00Z", mapped, "6f1d2c3a-4b5e-4f60-8a71-92b3c4d5e6f7"))
print(json.dumps(out))
`;
    const payloads = JSON.parse(execFileSync("python3", ["-I", "-c", script], { encoding: "utf8" })) as unknown[];
    expect(payloads).toHaveLength(5);
    expect((payloads[4] as { captureMethod: string }).captureMethod).toBe("api_history");
    for (const body of payloads) {
      const result = validateIngestBody(body, Date.now());
      expect(result, JSON.stringify(result)).toMatchObject({ ok: true });
    }
  });
});

describe("capture client: Python unit tests (scripted fake TDLib, loopback HTTP only)", () => {
  it("all pass", () => {
    const output = execFileSync("python3", ["-E", "-s", "-B", "-W", "error::ResourceWarning", "-m", "unittest", "discover", "-s", "tests", "-p", "test_*.py"], {
      cwd: DIR,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: { PATH: process.env["PATH"] ?? "/usr/bin:/bin", PYTHONDONTWRITEBYTECODE: "1" },
    });
    expect(output).toBeDefined();
  });
});
