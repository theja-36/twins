/** 26 Nov 2026: the trader's APPROVAL INBOX through the REAL relay handlers with a fetch double for the backend. SYNTHETIC values. Strict bodies (no user, no extra field), the rebuilt upstream body,
 *  the declared response fields only, and the backend's refusal passed on in the error shape. */
import { describe, expect, it } from "vitest";
import { relay, relayWrite } from "./handlers";
import { matchRoute, matchWriteRoute } from "./allowlist";
import { WindowCounter } from "./throttle";
import { CSRF, ORIGIN, TOKEN, cfgHost, fakeFetch, get, sessionCookie } from "@/test/helpers";

const NID = "11111111-1111-4111-8111-111111111111", DID = "22222222-2222-4222-8222-222222222222", CID = "33333333-3333-4333-8333-333333333333", FP = "a".repeat(64);
const HDR = { cookie: sessionCookie, origin: ORIGIN, "content-type": "application/json", "x-csrf-token": CSRF, "sec-fetch-site": "same-origin" };
const seg = (p: string): string[] => p.split("/").filter(Boolean);
const write = (path: string, body: unknown, answer: () => { status: number; body?: unknown }) => { const f = fakeFetch(answer); return relayWrite(new Request(`${ORIGIN}/api/session${path}`, { method: "POST", headers: HDR, body: JSON.stringify(body) }), seg(path), { cfg: cfgHost(), fetcher: f.fetcher, writes: new WindowCounter({ max: 1000, windowMs: 60_000 }) }).then((res) => ({ res, f })); };
const read = (path: string, answer: () => { status: number; body: unknown }) => { const f = fakeFetch(answer); return relay(get(`/api/session${path}`, { cookie: sessionCookie }), seg(path.split("?")[0]!), { cfg: cfgHost(), fetcher: f.fetcher }).then((res) => ({ res, f })); };
const CARD = { contractVersion: "approval-card-v1", decisionId: DID, candidateId: CID, title: "BUY NIFTY (PAPER)", lines: ["entry 100, stop 95"], permittedSize: { lots: 1, quantity: 75, maxLossAtStop: "375.00", grossExposure: "7500.00" }, stopLoss: 95, targets: [110], validUntil: "2026-11-27T09:30:00.000Z", actions: ["APPROVE", "REJECT"], mode: "PAPER", notice: "Simulated paper trade.", evidenceRefs: [] };
const ITEM = { id: NID, kind: "APPROVAL_REQUEST", decisionId: DID, title: "BUY NIFTY (PAPER)", card: CARD, fingerprint: FP, engineVersion: "trader-notify-v1", status: "DELIVERED", outcome: null, expiresAt: "2026-11-27T09:30:00.000Z", createdAt: "2026-11-27T09:00:00.000Z", viewedAt: null, acknowledgedAt: null, closedAt: null,
  deliveries: [{ channel: "IN_APP", attempt: 1, outcome: "DELIVERED", errorCode: null, nextRetryAt: null, at: "2026-11-27T09:00:00.000Z" }, { channel: "TELEGRAM_BOT", attempt: 1, outcome: "SKIPPED_NOT_CONFIGURED", errorCode: "CHANNEL_NOT_CONFIGURED", nextRetryAt: null, at: "2026-11-27T09:00:00.000Z" }] };

describe("approval inbox through the relay", () => {
  it("routes: two reads, five writes; nothing else under /inbox", () => {
    expect(matchRoute("GET", "/inbox")?.entry.id).toBe("inbox.list"); expect(matchRoute("GET", `/inbox/${NID}`)?.entry.id).toBe("inbox.get");
    for (const v of ["viewed", "acknowledged", "approve", "reject"]) expect(matchWriteRoute(`/inbox/${NID}/${v}`)?.entry.id).toBe(`inbox.${v}`);
    expect(matchWriteRoute("/inbox/links/redeem")?.entry.id).toBe("inbox.redeemLink");
    expect(matchWriteRoute(`/inbox/${NID}/cancel`)).toBeNull(); expect(matchWriteRoute(`/inbox/not-a-uuid/approve`)).toBeNull(); expect(matchRoute("DELETE", `/inbox/${NID}`)).toBeNull(); expect(matchRoute("POST", `/inbox/${NID}/approve`)).toBeNull();
  });
  it("the list passes the declared fields only; an undeclared field (a token, another user) is stripped", async () => {
    const leaky = { items: [{ ...ITEM, userId: "SOMEONE-ELSE", linkToken: "tl1_SECRETSECRET", card: { ...CARD, accountId: "ACCOUNT-SECRET" } }] };
    const { res, f } = await read("/inbox?open=true", () => ({ status: 200, body: leaky }));
    expect(res.status).toBe(200); expect(f.seen[0]!.headers["authorization"]).toBe(`Bearer ${TOKEN}`); expect(new URL(f.seen[0]!.url).searchParams.get("open")).toBe("true");
    const text = await res.text(); for (const s of ["SOMEONE-ELSE", "SECRETSECRET", "ACCOUNT-SECRET"]) expect(text).not.toContain(s);
    expect(JSON.parse(text).items[0]).toMatchObject({ id: NID, fingerprint: FP, deliveries: [{ channel: "IN_APP" }, { outcome: "SKIPPED_NOT_CONFIGURED" }] });
  });
  it("an out-of-contract item (a status the life cycle has not, a mode other than PAPER) is refused", async () => {
    expect((await read("/inbox", () => ({ status: 200, body: { items: [{ ...ITEM, status: "AUTO_APPROVED" }] } }))).res.status).toBe(502);
    expect((await read("/inbox", () => ({ status: 200, body: { items: [{ ...ITEM, card: { ...CARD, mode: "LIVE" } }] } }))).res.status).toBe(502);
  });
  it("approve: the body is rebuilt from the fingerprint (and reason) only; a user field or a bad fingerprint never reaches the backend", async () => {
    const { res, f } = await write(`/inbox/${NID}/approve`, { fingerprint: FP }, () => ({ status: 200, body: { notificationId: NID, decisionId: DID, status: "APPROVED" } }));
    expect(res.status).toBe(200); expect(JSON.parse(f.seen[0]!.body!)).toEqual({ fingerprint: FP });
    for (const bad of [{ fingerprint: FP, userId: "x" }, { fingerprint: "nothex" }, {}, { fingerprint: FP, idempotencyKey: "abcdefgh1" }]) { const r = await write(`/inbox/${NID}/approve`, bad, () => ({ status: 200 })); expect(r.res.status, JSON.stringify(bad)).toBeGreaterThanOrEqual(400); expect(r.f.seen).toEqual([]); }
  });
  it("reject and a link rejection need a reason; a link token must have the link shape", async () => {
    expect((await write(`/inbox/${NID}/reject`, { fingerprint: FP }, () => ({ status: 200 }))).f.seen).toEqual([]);
    expect((await write("/inbox/links/redeem", { token: `tl1_${"A".repeat(43)}`, action: "REJECT" }, () => ({ status: 200 }))).f.seen).toEqual([]);
    expect((await write("/inbox/links/redeem", { token: "not-a-link", action: "APPROVE" }, () => ({ status: 200 }))).f.seen).toEqual([]);
    const ok = await write("/inbox/links/redeem", { token: `tl1_${"A".repeat(43)}`, action: "APPROVE" }, () => ({ status: 200, body: { notificationId: NID, decisionId: DID, status: "APPROVED" } })); expect(ok.res.status).toBe(200);
  });
  it("the backend's refusal is passed on in the error shape (code, state, message) and nothing else", async () => {
    const { res } = await write(`/inbox/${NID}/approve`, { fingerprint: FP }, () => ({ status: 409, body: { error: "VERSION_CHANGED", state: "VERSION_CHANGED", message: "The recommendation changed.", notificationId: NID, reasons: [], secret: "x" } }));
    expect(res.status).toBe(409); const b = await res.json(); expect(b).toMatchObject({ error: "VERSION_CHANGED", state: "VERSION_CHANGED" }); expect(JSON.stringify(b)).not.toContain("secret");
  });
  it("viewed and acknowledged carry an empty body only", async () => {
    expect((await write(`/inbox/${NID}/viewed`, {}, () => ({ status: 200, body: { id: NID, result: "UPDATED" } }))).res.status).toBe(200);
    expect((await write(`/inbox/${NID}/viewed`, { at: "now" }, () => ({ status: 200 }))).f.seen).toEqual([]);
  });
});
