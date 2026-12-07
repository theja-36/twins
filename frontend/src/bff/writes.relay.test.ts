/** Stage 09.7: the approval WRITE relay through the REAL handler, with a fetch double for the backend. Covers same-origin, CSRF, session, throttle, strict body validation, the rebuilt upstream body and every refusal path. */
import { describe, expect, it } from "vitest";
import { relayWrite } from "./handlers";
import { WindowCounter } from "./throttle";
import { CSRF, ORIGIN, TOKEN, cfgHost, fakeFetch, sessionCookie } from "@/test/helpers";

const ID = "11111111-1111-4111-8111-111111111111", KEY = "idem-0123456789abcdef";
const HDR = { cookie: sessionCookie, origin: ORIGIN, "content-type": "application/json", "x-csrf-token": CSRF, "sec-fetch-site": "same-origin" };
const req = (path: string, body: unknown, headers: Record<string, string> = HDR, method = "POST"): Request => new Request(`${ORIGIN}/api/session${path}`, { method, headers, body: typeof body === "string" ? body : JSON.stringify(body) });
const seg = (p: string): string[] => p.split("/").filter(Boolean);
const run = (path: string, body: unknown, answer: () => { status: number; body?: unknown } | Error, headers?: Record<string, string>, d: { writes?: WindowCounter } = {}) => { const f = fakeFetch(answer); return relayWrite(req(path, body, headers), seg(path), { cfg: cfgHost(), fetcher: f.fetcher, writes: new WindowCounter({ max: 1000, windowMs: 60_000 }), ...d }).then((res) => ({ res, f })); };
const ok = () => ({ status: 200, body: { decisionId: ID, status: "APPROVED" } });

describe("approval writes through the relay", () => {
  it("approve: POST with the session token only, a body rebuilt from the parsed values, and a strict response", async () => {
    const { res, f } = await run(`/decisions/${ID}/approve`, { idempotencyKey: KEY, reason: "  looks right  " }, ok);
    expect(res.status).toBe(200); expect(await res.json()).toEqual({ decisionId: ID, status: "APPROVED" });
    const u = f.seen[0]!; expect(u.method).toBe("POST"); expect(u.url).toBe(`http://api.invalid:3000/decisions/${ID}/approve`); expect(u.headers["authorization"]).toBe(`Bearer ${TOKEN}`); expect(u.headers["cookie"]).toBeUndefined(); expect(u.headers["x-api-key"]).toBeUndefined();
    expect(JSON.parse(u.body ?? "{}")).toEqual({ idempotencyKey: KEY, reason: "looks right" }); // trimmed, nothing else
  });
  it("reject needs a reason (5-300 characters); cancel takes ONLY a reason; approve's reason is optional", async () => {
    expect((await run(`/decisions/${ID}/reject`, { idempotencyKey: KEY }, ok)).res.status).toBe(422);
    expect((await run(`/decisions/${ID}/reject`, { idempotencyKey: KEY, reason: "nope" }, ok)).res.status).toBe(422);
    expect((await run(`/decisions/${ID}/reject`, { idempotencyKey: KEY, reason: "x".repeat(301) }, ok)).res.status).toBe(422);
    expect((await run(`/decisions/${ID}/reject`, { idempotencyKey: KEY, reason: "declined by me" }, () => ({ status: 200, body: { decisionId: ID, status: "REJECTED" } }))).res.status).toBe(200);
    expect((await run(`/decisions/${ID}/cancel`, { reason: "withdrawn" }, () => ({ status: 200, body: { decisionId: ID, result: "CANCELLED" } }))).res.status).toBe(200);
    expect((await run(`/decisions/${ID}/cancel`, { idempotencyKey: KEY, reason: "withdrawn" }, ok)).res.status).toBe(422); // cancel has no idempotency key
    expect((await run(`/decisions/${ID}/approve`, { idempotencyKey: KEY }, ok)).res.status).toBe(200);
  });
  it("an undeclared field is refused: an attempt to name the user, the account or the decision state never reaches the backend", async () => {
    for (const extra of [{ userId: "22222222-2222-4222-8222-222222222222" }, { accountId: ID }, { workflowState: "APPROVED" }, { approverUserId: ID }, { risk: "skip" }]) {
      const { res, f } = await run(`/decisions/${ID}/approve`, { idempotencyKey: KEY, ...extra }, ok); expect(res.status, JSON.stringify(extra)).toBe(422); expect(f.seen).toHaveLength(0);
    }
  });
  it("a malformed idempotency key, a non-JSON body, an oversized body and a non-object body are refused", async () => {
    for (const k of ["short", "has space 12345", "bad/char/12345", "a".repeat(129), 12345678]) expect((await run(`/decisions/${ID}/approve`, { idempotencyKey: k }, ok)).res.status, String(k)).toBe(422);
    expect((await run(`/decisions/${ID}/approve`, "not json", ok)).res.status).toBe(422);
    expect((await run(`/decisions/${ID}/approve`, { idempotencyKey: KEY }, ok, { ...HDR, "content-type": "text/plain" })).res.status).toBe(422);
    expect((await run(`/decisions/${ID}/approve`, { idempotencyKey: KEY, reason: "x".repeat(5000) }, ok)).res.status).toBe(422);
    expect((await run(`/decisions/${ID}/approve`, "[1,2]", ok)).res.status).toBe(422);
  });
  it("CSRF: a missing or mismatched token, a missing or foreign Origin, and a cross-site fetch are refused with 403 and no backend call", async () => {
    const cases: Array<[string, Record<string, string>]> = [
      ["no csrf header", { ...HDR, "x-csrf-token": "" }], ["wrong csrf header", { ...HDR, "x-csrf-token": "C".repeat(43) }], ["no csrf cookie", { ...HDR, cookie: `__Host-twins_session=${TOKEN}` }],
      ["foreign origin", { ...HDR, origin: "https://evil.example" }], ["no origin", Object.fromEntries(Object.entries(HDR).filter(([k]) => k !== "origin"))], ["cross-site", { ...HDR, "sec-fetch-site": "cross-site" }], ["null origin", { ...HDR, origin: "null" }],
    ];
    for (const [name, h] of cases) { const { res, f } = await run(`/decisions/${ID}/approve`, { idempotencyKey: KEY }, ok, h); expect(res.status, name).toBe(403); expect(f.seen, name).toHaveLength(0); }
  });
  it("no session cookie is 401 (after the CSRF check) and nothing is sent upstream", async () => {
    const h = { ...HDR, cookie: `__Host-twins_csrf=${CSRF}` }; const { res, f } = await run(`/decisions/${ID}/approve`, { idempotencyKey: KEY }, ok, h); expect(res.status).toBe(401); expect(f.seen).toHaveLength(0);
  });
  it("a POST to a read-only route is 405 (Allow: GET), never relayed", async () => {
    const { res, f } = await run("/portfolio", {}, ok); expect(res.status).toBe(405); expect(res.headers.get("allow")).toBe("GET"); expect(f.seen).toHaveLength(0);
  });
  it("only the three approval actions are reachable: watch, unwatch, an invented verb, other paths and a non-UUID id are 404", async () => {
    for (const p of [`/decisions/${ID}/watch`, `/decisions/${ID}/unwatch`, `/decisions/${ID}/executeNow`, `/execution/orders`, `/admin/users`, "/decisions/not-a-uuid/approve", `/decisions/${ID}/approve/extra`, `/decisions/${ID}`]) {
      const { res, f } = await run(p, { idempotencyKey: KEY }, ok); expect([404, 405], p).toContain(res.status); expect(f.seen, p).toHaveLength(0);
    }
    expect((await relayWrite(req(`/decisions/${ID}/approve`, { idempotencyKey: KEY }, HDR, "PUT"), seg(`/decisions/${ID}/approve`), { cfg: cfgHost() })).status).toBe(405);
  });
  it("the backend's refusals pass through as fixed, bounded fields (state and failed risk checks included); anything else is stripped", async () => {
    const refusal = { error: "REVALIDATION_FAILED", state: "INVALIDATED", message: "the decision no longer passes its risk checks", reasons: ["STOP_LOSS_VALID", "RISK_BUDGET"], stack: "TRACE", internal: "secret" };
    const { res } = await run(`/decisions/${ID}/approve`, { idempotencyKey: KEY }, () => ({ status: 409, body: refusal }));
    expect(res.status).toBe(409); expect(await res.json()).toEqual({ error: "REVALIDATION_FAILED", state: "INVALIDATED", message: "the decision no longer passes its risk checks", reasons: ["STOP_LOSS_VALID", "RISK_BUDGET"] });
    for (const [status, code] of [[404, "NOT_FOUND"], [409, "NOT_PENDING"], [409, "ALREADY_ACTIONED"], [409, "EXPIRED"], [422, "NOT_QUALIFIED"], [403, "NOT_PERMITTED"]] as const) {
      const r = await run(`/decisions/${ID}/approve`, { idempotencyKey: KEY }, () => ({ status, body: { error: code, state: code, message: "x", reasons: [] } })); expect(r.res.status).toBe(status); expect((await r.res.json() as { error: string }).error).toBe(code);
    }
    expect((await run(`/decisions/${ID}/approve`, { idempotencyKey: KEY }, () => ({ status: 409, body: "garbage" }))).res.status).toBe(403); // an unrecognisable refusal is neutral, not forwarded
  });
  it("a backend 401 ends the session; an unreachable backend is 503; a malformed success or a 500 is a neutral 502; nothing is retried", async () => {
    const r401 = await run(`/decisions/${ID}/approve`, { idempotencyKey: KEY }, () => ({ status: 401, body: { error: "UNAUTHENTICATED", message: "x", reasons: [] } })); expect(r401.res.status).toBe(401); expect(r401.res.headers.getSetCookie().some((c) => /twins_session=;|Max-Age=0|Expires=/i.test(c))).toBe(true);
    expect((await run(`/decisions/${ID}/approve`, { idempotencyKey: KEY }, () => new Error("down"))).res.status).toBe(503);
    expect((await run(`/decisions/${ID}/approve`, { idempotencyKey: KEY }, () => ({ status: 200, body: { decisionId: ID, status: "MAYBE" } }))).res.status).toBe(502);
    const e500 = await run(`/decisions/${ID}/approve`, { idempotencyKey: KEY }, () => ({ status: 500, body: { error: "INTERNAL", message: "boom" } })); expect(e500.res.status).toBe(502); expect(e500.f.seen).toHaveLength(1);
  });
  it("the write throttle limits one source and then answers 429 without calling the backend", async () => {
    const writes = new WindowCounter({ max: 2, windowMs: 60_000 }), f = fakeFetch(ok);
    const call = () => relayWrite(req(`/decisions/${ID}/approve`, { idempotencyKey: KEY }), seg(`/decisions/${ID}/approve`), { cfg: cfgHost(), fetcher: f.fetcher, writes });
    expect((await call()).status).toBe(200); expect((await call()).status).toBe(200); expect((await call()).status).toBe(429); expect(f.seen).toHaveLength(2);
  });
  it("execute (Stage 09.8): ONLY an idempotency key; mode, quantity, price or instrument are refused; a strict response; refusals pass through as platform errors", async () => {
    const exe = { decisionId: ID, mode: "PAPER", simulated: true, status: "FILLED", requestId: ID, orderId: ID, duplicate: false, filledQuantity: "100" };
    const good = await run(`/decisions/${ID}/execute`, { idempotencyKey: KEY }, () => ({ status: 200, body: { ...exe, leaked: "x" } })); expect(good.res.status).toBe(200); expect(await good.res.json()).toEqual(exe);
    expect(JSON.parse(good.f.seen[0]!.body ?? "{}")).toEqual({ idempotencyKey: KEY }); expect(good.f.seen[0]!.url).toBe(`http://api.invalid:3000/decisions/${ID}/execute`);
    for (const body of [{}, { idempotencyKey: KEY, mode: "LIVE" }, { idempotencyKey: KEY, quantity: 10 }, { idempotencyKey: KEY, price: 1 }, { idempotencyKey: KEY, instrument: "X" }, { idempotencyKey: "short" }]) { const r = await run(`/decisions/${ID}/execute`, body, ok); expect(r.res.status).toBe(422); expect(r.f.seen).toHaveLength(0); }
    const bad = await run(`/decisions/${ID}/execute`, { idempotencyKey: KEY }, () => ({ status: 200, body: { ...exe, mode: "LIVE" } })); expect(bad.res.status).toBe(502); // a response that claims anything but PAPER is refused
    const refused = await run(`/decisions/${ID}/execute`, { idempotencyKey: KEY }, () => ({ status: 422, body: { error: "RISK_BLOCKED", message: "paper execution was refused", reasons: ["revalidation:risk_evaluation"] } })); expect(refused.res.status).toBe(422); expect(await refused.res.json()).toMatchObject({ error: "RISK_BLOCKED", reasons: ["revalidation:risk_evaluation"] });
    const off = await run(`/decisions/${ID}/execute`, { idempotencyKey: KEY }, () => ({ status: 403, body: { error: "EXECUTION_DISABLED", message: "paper execution is disabled", reasons: ["execution_enabled"] } })); expect(off.res.status).toBe(403);
    expect((await run(`/decisions/${ID}/execute`, { idempotencyKey: KEY }, ok, { ...HDR, "x-csrf-token": "" })).res.status).toBe(403); // the same CSRF rules as approvals
  });
});
