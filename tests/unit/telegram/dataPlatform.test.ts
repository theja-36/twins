/**
 * ADR-030 (complete data integration), pure parts: how a Telegram channel is named, the capture client's status as the Hub shows it, how a Telegram news message becomes evidence
 * (headline, excerpt, its own t.me reference per version), the forward origin the internal endpoint accepts, the reviewed source-access statuses, the strict relay schemas, the local
 * egress allowlist proxy (its Python tests), and the static rules that keep the API away from Telegram and keep news out of the signal parser.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BACKFILL_ERROR_EXPLANATIONS, backfillErrorOf, captureStatus, parseChannelRef } from "../../../apps/api/src/telegramChannelsApi";
import { validateIngestBody } from "../../../apps/api/src/internalIngestValidation";
import { ACCESS_STATUSES, NEWS_SOURCES, sourceById } from "../../../apps/api/src/news/sourceCatalogue";
import { splitTelegramText, telegramMessageUrl } from "../../../packages/ingestion/src/telegramNews";
import { TelegramChannelsRelay, TelegramAddBody, TelegramStateBody, TelegramBackfillBody } from "../../../frontend/src/bff/schemas.telegramChannels";

describe("a Telegram channel is named precisely, never guessed", () => {
  it("accepts a -100… id, @username or t.me link; refuses names, invite links and other hosts", () => {
    expect(parseChannelRef("-1001234567890")).toEqual({ chatId: "-1001234567890", username: null });
    expect(parseChannelRef(" @Market_Wire ")).toEqual({ chatId: null, username: "Market_Wire" });
    expect(parseChannelRef("https://t.me/marketwire/")).toEqual({ chatId: null, username: "marketwire" });
    for (const bad of ["RBI", "RBI official", "-12345", "@abc", "t.me/+AbCdEf", "https://t.me/joinchat/abc", "https://evil.example/marketwire", "@1digit", 42, null]) expect(parseChannelRef(bad), String(bad)).toBeNull();
  });
});

describe("the capture client's status in the Hub", () => {
  const now = Date.parse("2026-11-21T12:00:00Z");
  it("never contacted, stale, signed in, waiting for login, flood wait (and its end)", () => {
    expect(captureStatus({ authorizationState: "NOT_CONNECTED", lastSeenAt: null, floodWaitUntil: null }, now)).toBe("NOT_CONNECTED");
    expect(captureStatus({ authorizationState: "READY", lastSeenAt: "2026-11-21T11:50:00Z", floodWaitUntil: null }, now)).toBe("STALE");
    expect(captureStatus({ authorizationState: "READY", lastSeenAt: "2026-11-21T11:59:30Z", floodWaitUntil: null }, now)).toBe("CONNECTED");
    expect(captureStatus({ authorizationState: "WAITING_FOR_LOGIN", lastSeenAt: "2026-11-21T11:59:30Z", floodWaitUntil: null }, now)).toBe("WAITING_FOR_LOGIN");
    expect(captureStatus({ authorizationState: "FLOOD_WAIT", lastSeenAt: "2026-11-21T11:59:30Z", floodWaitUntil: "2026-11-21T12:10:00Z" }, now)).toBe("FLOOD_WAIT");
    expect(captureStatus({ authorizationState: "FLOOD_WAIT", lastSeenAt: "2026-11-21T11:59:30Z", floodWaitUntil: "2026-11-21T11:00:00Z" }, now)).toBe("CONNECTED");
    // a deliberate stop stays visible as reported (the client is quiet on purpose), never turned into "stale" (owner's first login, 21 Nov 2026)
    for (const state of ["WAITING_FOR_LOGIN", "LOGGED_OUT", "ERROR"]) expect(captureStatus({ authorizationState: state, lastSeenAt: "2026-11-21T10:00:00Z", floodWaitUntil: null }, now)).toBe(state);
    expect(captureStatus({ authorizationState: "FLOOD_WAIT", lastSeenAt: "2026-11-21T10:00:00Z", floodWaitUntil: "2026-11-21T13:00:00Z" }, now)).toBe("FLOOD_WAIT");
    expect(captureStatus({ authorizationState: "FLOOD_WAIT", lastSeenAt: "2026-11-21T10:00:00Z", floodWaitUntil: "2026-11-21T11:00:00Z" }, now)).toBe("STALE");
  });
});

describe("a Telegram news message as evidence", () => {
  it("headline = the first non-empty line (280 max), excerpt = the rest (2 000 max); control characters and runs of spaces collapse; nothing is rewritten", () => {
    expect(splitTelegramText("\n\n  RBI keeps the repo rate unchanged  \nMPC voted\t5-1\n\nMore later")).toEqual({ headline: "RBI keeps the repo rate unchanged", excerpt: "MPC voted 5-1 More later" });
    expect(splitTelegramText("   \n \t ")).toEqual({ headline: "", excerpt: null });
    expect(splitTelegramText("x".repeat(400)).headline).toHaveLength(280);
  });
  it("the reference is the message's own Telegram link; an edited version is its own reference; nothing else is accepted", () => {
    expect(telegramMessageUrl("-1001234567890", "marketwire", "55", null)).toBe("https://t.me/marketwire/55");
    expect(telegramMessageUrl("-1001234567890", null, "55", null)).toBe("https://t.me/c/1234567890/55");
    expect(telegramMessageUrl("-1001234567890", "marketwire", "55", new Date("2026-11-21T10:00:00Z"))).toBe(`https://t.me/marketwire/55?edit=${Date.parse("2026-11-21T10:00:00Z") / 1000}`);
    expect(telegramMessageUrl("-42", "marketwire", "55", null)).toBeNull();
    expect(telegramMessageUrl("-1001234567890", "bad name", "55", null)).toBe("https://t.me/c/1234567890/55"); // an invalid username is never used
    expect(telegramMessageUrl("-1001234567890", null, "0", null)).toBeNull();
  });
});

describe("the internal endpoint accepts a forward origin, never a name", () => {
  const body = (forward: unknown) => ({ schemaVersion: 1, captureMethod: "api_live", event: "message", chat: { id: -1001234567890, type: "channel" }, clientObservedAt: new Date().toISOString(), messages: [{ id: 5, date: Math.floor(Date.now() / 1000) - 60, text: "x", forward }] });
  it("kinds channel / user / hidden_user / chat with ids and a date; anything else is refused", () => {
    const ok = validateIngestBody(body({ kind: "channel", chatId: -1009876543210, messageId: 9, date: Math.floor(Date.now() / 1000) - 3600 }), Date.now());
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.value.messages[0]?.forward).toEqual({ kind: "channel", chatId: -1009876543210, messageId: 9, date: expect.any(Number) });
    for (const bad of [{ kind: "person" }, { kind: "user", name: "A Person" }, { kind: "channel", messageId: -1 }, "channel"]) expect(validateIngestBody(body(bad), Date.now()).ok, JSON.stringify(bad)).toBe(false);
  });
});

describe("the source register: every source has a reviewed access status, and none is permitted by default", () => {
  it("re-verified findings (21 Nov 2026) and the rule that only a reviewed status can be AVAILABLE or APPROVED", () => {
    for (const s of NEWS_SOURCES) { expect(ACCESS_STATUSES).toContain(s.access.status); expect(s.approvalRequired, s.id).toBe(true); }
    expect(sourceById("rss-pib")!.access.status).toBe("BLOCKED_BY_ROBOTS");
    expect(sourceById("rss-rbi")!.access.status).toBe("ACCESS_DENIED");
    expect(sourceById("rss-sebi")!.access.status).toBe("PERMISSION_REQUIRED");
    expect(sourceById("moneycontrol")).toMatchObject({ collector: "NONE", integrationProviderId: null, licence: { status: "NOT_PERMITTED" }, access: { status: "TERMS_PROHIBIT" } });
    expect(sourceById("rss-nse")!.access.status).toBe("AVAILABLE"); expect(sourceById("rss-fed")!.access.status).toBe("AVAILABLE");
    for (const s of NEWS_SOURCES.filter((x) => x.access.status === "AVAILABLE" || x.access.status === "APPROVED")) expect(s.access.checkedAt, s.id).not.toBeNull();
    for (const s of NEWS_SOURCES.filter((x) => ["BLOCKED_BY_ROBOTS", "ACCESS_DENIED", "TERMS_PROHIBIT"].includes(x.access.status))) expect(s.licence.status, s.id).not.toBe("APPROVED_TERMS");
  });
});

describe("strict relay schemas", () => {
  it("strip anything undeclared (a session, a code, message text) and validate the writes", () => {
    const parsed = TelegramChannelsRelay.parse({ channels: [], capture: { authorizationState: "READY", floodWaitUntil: null, lastErrorCode: null, clientVersion: "capture-2", channelsWatched: 0, lastSeenAt: null, updatedAt: "2026-11-21T00:00:00.000Z", status: "CONNECTED", session: "SECRET", phone: "+15550001111" }, limits: { maxChannels: 50, live: 0 }, rawText: "x" });
    expect(JSON.stringify(parsed)).not.toMatch(/SECRET|15550001111|rawText/);
    expect(TelegramAddBody.safeParse({ channel: "@marketwire", purpose: "NEWS" }).success).toBe(true);
    expect(TelegramAddBody.safeParse({ channel: "@marketwire", purpose: "NEWS", userId: "x" }).success).toBe(false);
    expect(TelegramStateBody.safeParse({ action: "remove" }).success).toBe(false);
    expect(TelegramStateBody.safeParse({ action: "remove", note: "registered by mistake" }).success).toBe(true);
    expect(TelegramBackfillBody.safeParse({ maxMessages: 501, maxDays: 3 }).success).toBe(false);
  });
});

describe("static rules", () => {
  it("the API's Telegram modules never talk to Telegram and never read message text; the capture control results carry codes and counts only", () => {
    for (const f of ["apps/api/src/telegramChannelsApi.ts", "apps/api/src/internalCapture.ts", "packages/database/src/stores/telegramChannelStore.ts", "packages/database/src/stores/sourceMonitoringStore.ts"]) {
      const src = readFileSync(f, "utf8");
      expect(src, f).not.toMatch(/api\.telegram\.org|createTelegramClient|tdjson|raw_text|rawText/);
    }
  });
  it("in the worker a NEWS channel returns before the signal step, and the options-only gate exempts news only", () => {
    const src = readFileSync("services/worker/src/index.ts", "utf8");
    const news = src.indexOf('if (purpose === "NEWS") {'), signal = src.indexOf("const signalOutcome = await createSignalFromTelegramMessage");
    expect(news).toBeGreaterThan(0); expect(signal).toBeGreaterThan(news);
    expect(src).toMatch(/if \(policy\.optionsOnly && purpose !== "NEWS"\)/);
  });
  it("the local egress allowlist proxy's own tests pass (Telegram ranges and ports only; host names refused)", () => {
    const out = execFileSync("python3", ["-E", "-s", "-B", "-m", "unittest", "test_telegram_egress_proxy"], { cwd: "infrastructure/local", encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    expect(out).toBe("");
  });
});

describe("TG-02b: a failed history import names its cause", () => {
  it("every code the capture client can send has a plain explanation; INGEST_HTTP_<status> keeps its status", () => {
    const py = readFileSync("services/telegram-capture/twins_capture/control.py", "utf8");
    const tuple = /BACKFILL_ERROR_CODES = \(([\s\S]*?)\)\n/.exec(py)?.[1] ?? "";
    const codes = [...tuple.matchAll(/"([A-Z0-9_]+)"/g)].map((m) => m[1] as string);
    expect(codes.length).toBeGreaterThanOrEqual(15);
    expect(codes).not.toContain("ERROR");
    for (const c of codes) expect(BACKFILL_ERROR_EXPLANATIONS[c], c).toBeTruthy();
    expect(backfillErrorOf({ code: "NOT_A_MEMBER", read: 0 })).toEqual({ code: "NOT_A_MEMBER", explanation: BACKFILL_ERROR_EXPLANATIONS["NOT_A_MEMBER"] });
    expect(backfillErrorOf({ code: "INGEST_HTTP_503" })?.explanation).toContain("HTTP 503");
    expect(backfillErrorOf({ code: "ERROR" })?.explanation).toContain("older capture client");
    expect(backfillErrorOf({ read: 3 })).toBeNull();
    expect(backfillErrorOf({ code: "free text <b>" })).toBeNull();
  });
});
