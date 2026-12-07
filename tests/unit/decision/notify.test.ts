/** 26 Nov 2026: the approval and notification engine's pure rules (packages/decision/src/notify.ts). SYNTHETIC values; no provider is called. */
import { describe, expect, it } from "vitest";
import { cardFingerprint, checkLink, DEFAULT_EXTERNAL_ADAPTERS, effectiveState, hashLinkToken, issueLinkToken, mayTransition, nextRetryAt, NOTIFICATION_STATES, planDelivery, type ChannelAdapter } from "../../../packages/decision/src/notify";

const CARD = { decisionId: "11111111-1111-4111-8111-111111111111", candidateId: "22222222-2222-4222-8222-222222222222", title: "BUY NIFTY (PAPER)", mode: "PAPER" as const,
  permittedSize: { lots: 1, quantity: 75, maxLossAtStop: "1500.00", grossExposure: "180000.00" }, stopLoss: 24000, targets: [24300, 24500], validUntil: "2026-11-27T09:30:00.000Z" };
const live = (channel: ChannelAdapter["channel"]): ChannelAdapter => ({ channel, readiness: () => "LIVE", send: async () => ({ ok: true, providerRef: "x" }) });

describe("version binding: the card fingerprint", () => {
  it("is 64 hex, stable for the same card, and changes when anything the trader decides on changes", () => {
    const f = cardFingerprint(CARD);
    expect(f).toMatch(/^[0-9a-f]{64}$/); expect(cardFingerprint({ ...CARD })).toBe(f);
    for (const changed of [{ stopLoss: 23990 }, { targets: [24300] }, { validUntil: "2026-11-27T09:31:00.000Z" }, { permittedSize: { ...CARD.permittedSize, lots: 2 } }, { permittedSize: null }, { decisionId: "33333333-3333-4333-8333-333333333333" }, { title: "SELL NIFTY (PAPER)" }])
      expect(cardFingerprint({ ...CARD, ...changed }), JSON.stringify(changed)).not.toBe(f);
  });
});

describe("single-use approval links", () => {
  it("a token is 256 random bits; only its domain-separated hash is stored; a malformed value has no hash", () => {
    const a = issueLinkToken(), b = issueLinkToken();
    expect(a.token).toMatch(/^tl1_[A-Za-z0-9_-]{43}$/); expect(a.token).not.toBe(b.token); expect(a.hash).toMatch(/^[0-9a-f]{64}$/); expect(a.hash).not.toContain(a.token.slice(4, 20));
    expect(hashLinkToken(a.token)).toBe(a.hash);
    for (const bad of ["", "tl1_short", `tl0_${"A".repeat(43)}`, `tl1_${"A".repeat(42)}!`, 42, null, `tl1_${"A".repeat(44)}`]) expect(hashLinkToken(bad), String(bad)).toBeNull();
  });
  it("checkLink refuses, in order: unknown, used, expired (the database clock), a changed recommendation", () => {
    const now = new Date("2026-11-27T09:00:00Z"), ok = { consumedAt: null, expired: false, fingerprint: "f".repeat(64) };
    expect(checkLink(null, "f".repeat(64))).toBe("NOT_FOUND");
    expect(checkLink({ ...ok, consumedAt: now, expired: true }, "f".repeat(64))).toBe("ALREADY_USED");
    expect(checkLink({ ...ok, expired: true }, "f".repeat(64))).toBe("EXPIRED");
    expect(checkLink(ok, "e".repeat(64))).toBe("VERSION_CHANGED"); expect(checkLink(ok, null)).toBe("VERSION_CHANGED");
    expect(checkLink(ok, "f".repeat(64))).toBeNull();
  });
});

describe("channels: nothing is claimed sent without a live adapter", () => {
  it("IN_APP is always first and recorded DELIVERED; today's external adapters are NOT_CONFIGURED and are skipped, never sent", async () => {
    const plan = planDelivery(["TELEGRAM_BOT", "WHATSAPP_BUSINESS", "EMAIL"], DEFAULT_EXTERNAL_ADAPTERS);
    expect(plan).toEqual([{ channel: "IN_APP", send: false, outcomeIfSkipped: "DELIVERED" }, ...["TELEGRAM_BOT", "WHATSAPP_BUSINESS", "EMAIL"].map((channel) => ({ channel, send: false, outcomeIfSkipped: "SKIPPED_NOT_CONFIGURED" }))]);
    for (const a of DEFAULT_EXTERNAL_ADAPTERS) { expect(a.readiness()).toBe("NOT_CONFIGURED"); expect(await a.send({ userId: "u", notificationId: "n", title: "t", lines: [], expiresAt: "x" })).toEqual({ ok: false, code: "CHANNEL_NOT_CONFIGURED", retryable: false }); }
  });
  it("a LIVE adapter is sent to; duplicates, IN_APP and unknown names in the preference list are dropped; a missing adapter is skipped", () => {
    expect(planDelivery(["TELEGRAM_BOT", "TELEGRAM_BOT", "IN_APP", "SMS", "EMAIL"], [live("TELEGRAM_BOT")]).map((p) => `${p.channel}:${p.send}`)).toEqual(["IN_APP:false", "TELEGRAM_BOT:true", "EMAIL:false"]);
  });
  it("retries back off 30 s, 60 s, 120 s; stop at the attempt limit, at expiry, and for a non-retryable error", () => {
    const t = new Date("2026-11-27T09:00:00Z"), far = new Date("2026-11-28T00:00:00Z");
    expect([1, 2, 3].map((n) => (nextRetryAt(n, t, far, true)!.getTime() - t.getTime()) / 1000)).toEqual([30, 60, 120]);
    expect(nextRetryAt(4, t, far, true)).toBeNull(); expect(nextRetryAt(1, t, far, false)).toBeNull(); expect(nextRetryAt(1, t, new Date(t.getTime() + 10_000), true)).toBeNull(); expect(nextRetryAt(0, t, far, true)).toBeNull();
  });
});

describe("life cycle", () => {
  it("is forward only; closed states are final; an open item past its expiry reads as EXPIRED", () => {
    expect(mayTransition("DELIVERED", "VIEWED")).toBe(true); expect(mayTransition("VIEWED", "ACKNOWLEDGED")).toBe(true); expect(mayTransition("ACKNOWLEDGED", "ACTIONED")).toBe(true);
    expect(mayTransition("VIEWED", "DELIVERED")).toBe(false); expect(mayTransition("ACKNOWLEDGED", "VIEWED")).toBe(false);
    for (const end of ["ACTIONED", "EXPIRED", "CANCELLED"] as const) for (const s of NOTIFICATION_STATES) expect(mayTransition(end, s), `${end}->${s}`).toBe(false);
    const now = new Date("2026-11-27T09:00:00Z");
    expect(effectiveState("VIEWED", new Date("2026-11-27T08:59:59Z"), now)).toBe("EXPIRED"); expect(effectiveState("ACTIONED", new Date(0), now)).toBe("ACTIONED"); expect(effectiveState("DELIVERED", new Date("2026-11-27T09:00:01Z"), now)).toBe("DELIVERED");
  });
});
