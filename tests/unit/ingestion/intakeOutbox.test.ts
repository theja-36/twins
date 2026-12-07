import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildDeletionOutboxInput,
  buildMessageOutboxInput,
  computeRetryDelayMs,
  DEFAULT_RETRY_POLICY,
  OUTBOX_JOB_ID,
  safeErrorCode,
} from "../../../packages/ingestion/src/index";

const read = (f: string) => readFileSync(new URL(`../../../${f}`, import.meta.url), "utf8");
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

describe("retry policy", () => {
  it("doubles from the base, is capped, and jitter keeps each delay within [50%, 100%] of the exponential value", () => {
    const p = { baseMs: 1000, maxMs: 60_000 };
    expect([1, 2, 3, 4, 5, 6, 7, 8].map((a) => computeRetryDelayMs(a, () => 1, p))).toEqual([1000, 2000, 4000, 8000, 16_000, 32_000, 60_000, 60_000]);
    expect([1, 2, 3].map((a) => computeRetryDelayMs(a, () => 0, p))).toEqual([500, 1000, 2000]);
    for (let i = 0; i < 200; i++) {
      const d = computeRetryDelayMs(4, Math.random, p);
      expect(d).toBeGreaterThanOrEqual(4000);
      expect(d).toBeLessThanOrEqual(8000);
    }
  });
  it("tolerates out-of-range randomness and attempt 0 (never negative, never beyond the cap)", () => {
    expect(computeRetryDelayMs(0, () => -5, { baseMs: 1000, maxMs: 5000 })).toBe(500);
    expect(computeRetryDelayMs(50, () => 9, { baseMs: 1000, maxMs: 5000 })).toBe(5000);
  });
  it("the production default is 5 s doubling to a 15 minute cap", () => {
    expect(DEFAULT_RETRY_POLICY).toEqual({ baseMs: 5000, maxMs: 900_000 });
  });
});

describe("error recording never keeps message text", () => {
  it("stores a code or class name only", () => {
    expect(safeErrorCode(Object.assign(new Error("password=hunter2 row (BUY X)"), { code: "INGESTION_FAILED" }))).toBe("INGESTION_FAILED");
    expect(safeErrorCode(new TypeError("password=hunter2"))).toBe("TypeError");
    expect(safeErrorCode(Object.assign(new Error("x"), { code: "has spaces and secret=1" }))).toBe("Error"); // an unsafe code is not trusted
    expect(safeErrorCode("a string with secret=1")).toBe("NonError");
    expect(safeErrorCode(null).length).toBeLessThanOrEqual(60);
  });
});

describe("outbox identity", () => {
  const normalized = { channelIdentifier: "tg_chat_-100", externalMessageId: "42" };
  it("a message, an edit and a deletion have distinct identities; the Redis job id is attempt-scoped", () => {
    const base = { intakeSource: "user_capture" as const, payload: {}, receivedAt: new Date(0) };
    const message = buildMessageOutboxInput({ ...base, normalized });
    const edit = buildMessageOutboxInput({ ...base, normalized: { ...normalized, externalMessageId: "42_rev_x", editDate: new Date(5) } });
    expect(message).toMatchObject({ messageType: "message", sourceMessageId: "42", channelId: "tg_chat_-100" });
    expect(edit).toMatchObject({ messageType: "edit", sourceMessageId: "42_rev_x" });
    expect(OUTBOX_JOB_ID("abc", 0)).not.toBe(OUTBOX_JOB_ID("abc", 1));
    expect(OUTBOX_JOB_ID("abc", 1)).toBe("outbox-abc-1");
    // replays: a never-replayed row keeps its original ids; from the first replay on the replay number is part of the id, so a reset attempt count can never repeat an id
    expect(OUTBOX_JOB_ID("abc", 0, 0)).toBe("outbox-abc-0");
    expect(OUTBOX_JOB_ID("abc", 0, 1)).toBe("outbox-abc-r1-0");
    expect(new Set([OUTBOX_JOB_ID("abc", 0), OUTBOX_JOB_ID("abc", 0, 1), OUTBOX_JOB_ID("abc", 0, 2), OUTBOX_JOB_ID("abc", 1, 1)]).size).toBe(4);
  });
  it("a deletion's identity depends only on the SET of deleted ids", () => {
    const base = { intakeSource: "user_capture" as const, channelIdentifier: "tg_chat_-100", payload: {}, receivedAt: new Date(0) };
    const a = buildDeletionOutboxInput({ ...base, messageIds: ["30", "10", "20", "10"] });
    const b = buildDeletionOutboxInput({ ...base, messageIds: ["10", "20", "30"] });
    const c = buildDeletionOutboxInput({ ...base, messageIds: ["10", "20"] });
    expect(a.sourceMessageId).toBe(b.sourceMessageId);
    expect(a.sourceMessageId).not.toBe(c.sourceMessageId);
    expect(a.sourceMessageId).toMatch(/^del-[0-9a-f]{12}$/);
    expect(a.messageType).toBe("deletion");
  });
});

describe("architecture: the API cannot acknowledge an intake entry that is not durable", () => {
  const api = strip(read("apps/api/src/index.ts"));
  const capture = strip(read("apps/api/src/internalIngest.ts"));
  const service = strip(read("apps/api/src/intakeService.ts"));
  it("neither intake route enqueues a message payload into Redis any more: the only queue.add of intake work is the outbox id job", () => {
    const adds = api.match(/telegramQueue\.add\(/g) ?? [];
    expect(adds).toHaveLength(1);
    expect(api).toMatch(/telegramQueue\.add\(\s*OUTBOX_QUEUE_JOB_NAME,\s*\{ jobType: OUTBOX_QUEUE_JOB_NAME, outboxId \}/);
    expect(capture).not.toMatch(/addJob|\.add\(/);
    expect(capture).toMatch(/deps\.intake\.submit\(/);
    expect(api).toMatch(/intakeService\.submit\(/);
  });
  it("the service persists BEFORE it enqueues, and a persistence failure is never an acknowledgement", () => {
    const record = service.indexOf("deps.outbox.record(");
    const enqueue = service.indexOf("deps.enqueue(");
    expect(record).toBeGreaterThan(-1);
    expect(enqueue).toBeGreaterThan(record);
    expect(service).toMatch(/catch \(error\) \{[\s\S]*?throw new IntakeStoreUnavailableError\(\)/);
  });
  it("the worker handler checks the intake controls BEFORE it claims, and the reconciler checks them before it touches any row", () => {
    const worker = strip(read("services/worker/src/outbox.ts"));
    expect(worker.indexOf("assertIntakeEnabled(")).toBeGreaterThan(-1);
    expect(worker.indexOf("assertIntakeEnabled(")).toBeLessThan(worker.indexOf("claimOutboxRow("));
    const reconcile = worker.slice(worker.indexOf("export async function reconcileOutbox"));
    expect(reconcile.indexOf('evaluateSafety("intake"')).toBeGreaterThan(-1);
    expect(reconcile.indexOf('evaluateSafety("intake"')).toBeLessThan(reconcile.indexOf("recoverExpiredLeases("));
    expect(reconcile.indexOf('evaluateSafety("intake"')).toBeLessThan(reconcile.indexOf("findRedeliverableOutboxRows("));
  });
  it("outbox logs carry ids and codes, never payload fields", () => {
    for (const f of ["apps/api/src/intakeService.ts", "services/worker/src/outbox.ts"]) {
      const text = strip(read(f));
      const logLines = text.split("\n").filter((line) => /\blog(ger)?\??\.(info|warn|error|child)\(/.test(line));
      expect(logLines.length, f).toBeGreaterThan(0);
      for (const line of logLines) expect(line, f).not.toMatch(/rawPayload|rawText|normalizedMessage|\.payload\b|entry\b[^.]*\bpayload/);
    }
  });
});

describe("migration 0012", () => {
  const sql = read("packages/database/drizzle/0012_telegram_intake_outbox.sql");
  it("creates the table with the five statuses, the identity unique index and ENABLE ALWAYS guards", () => {
    for (const status of ["PENDING", "PROCESSING", "COMPLETED", "FAILED", "DEAD_LETTER"]) expect(sql).toContain(`'${status}'`);
    expect(sql).toMatch(/CREATE UNIQUE INDEX "telegram_intake_outbox_identity_unique" ON "telegram_intake_outbox" USING btree \("channel_id","source_message_id","message_type"\)/);
    expect(sql).toMatch(/ENABLE ALWAYS TRIGGER "telegram_intake_outbox_guard", ENABLE ALWAYS TRIGGER "telegram_intake_outbox_no_truncate"/);
    expect(sql).toMatch(/terminal status/);
    expect(sql).toMatch(/rows are never deleted/);
  });
  it("is registered in the journal as the 13th migration (0013 follows it)", () => {
    const journal = JSON.parse(read("packages/database/drizzle/meta/_journal.json")) as { entries: Array<{ tag: string }> };
    expect(journal.entries).toHaveLength(117); /* + 0116: Upstox Analytics Token expiry basis and the market-data source choice (owner decision 7 Dec 2026); + 0115: signal history import, evaluation and rule learning (5 Dec 2026); + 0114: auto-release default 75 (owner decision 5 Dec 2026); + 0109-0113: per-trader broker connections and live trading (T3, 5 Dec 2026); + 0108: the schedule-principal binding door for the API schedules (final-audit completion); 0107: the trader's trading mode selection and the owner's live-trading authorisation record; Phase C: the security role and platform guards 0106; step 45: stop-entry orders 0103, the options contract master 0104, the security review fixes 0105; the trader bot's hub source 0102 (Phase 10 step 44), trader Telegram links 0101 (Phase 10 step 43), auto-release and auto-execution 0100 (Phase 10 step 42), management policy 0099 (Phase 9 step 38), emergency position policy 0098 (Phase 9 step 37), follow-up links 0097 (Phase 9 step 33), message type labels 0096 (Phase 9 step 32), exit intended price 0095 (Phase 9 step 29), option-quote snapshots 0094 (Phase 9 step 17), strategy regime rules 0093 (Phase 9 step 15), run code commit 0092 (Phase 9 step 12), admin review 0091 (Phase 8 step 10), admin idea origin 0090 (Phase 7 step 9), Web Intelligence 0079, website governance 0080, terms evidence and security watch 0081, evidence immutability 0082, Telegram channels 0083, news run fetch facts 0084, trader management completion 0085, trader inbox 0086, audit tenancy 0087, inbox retry and reassignment 0088, dataset universe basis 0089 */
    expect(journal.entries[12]?.tag).toBe("0012_telegram_intake_outbox");
  });
});
