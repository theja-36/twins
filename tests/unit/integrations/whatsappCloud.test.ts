import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { GRAPH_VERSION, WHATSAPP_MANIFEST, createWhatsAppAdapter, normaliseWebhook, verifyWebhookHandshake, verifyWebhookSignature } from "../../../apps/api/src/integrations/adapters/whatsapp";

const TOKEN = "EAAG" + "x".repeat(40), SECRET = "0123456789abcdef0123456789abcdef", NOW = () => new Date("2026-11-19T10:00:00Z");
const ctx = (secret: Record<string, string>, config: Record<string, string> = { phone_number_id: "1234567890" }) => ({ config, secret, now: NOW, signal: new AbortController().signal });
const json = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("WhatsApp Cloud API adapter (official; real activation blocked on a Meta business account and a public webhook)", () => {
  it("the manifest is an official API, keeps the token, app secret and verify token secret, and says what it cannot do", () => {
    expect(WHATSAPP_MANIFEST).toMatchObject({ id: "whatsapp-cloud", category: "MESSAGING", classification: "OFFICIAL_API", hubSupport: "FULL" });
    expect(WHATSAPP_MANIFEST.fields.filter((f) => f.secret).map((f) => f.key)).toEqual(["access_token", "app_secret", "verify_token"]);
    expect(WHATSAPP_MANIFEST.summary).toMatch(/no official way to read channels/);
  });
  it("tests the token against the phone number on the fixed Graph host, with the token only in a header; never claims data is flowing", async () => {
    const seen: Array<{ url: string; auth: string | null }> = [];
    const ad = createWhatsAppAdapter({ fetch: (async (u: string, i: RequestInit) => { seen.push({ url: u, auth: new Headers(i.headers).get("authorization") }); return new Response(JSON.stringify({ id: "1234567890", display_phone_number: "+91 00000 00000", verified_name: "Test" }), { status: 200 }); }) as never });
    expect(await ad.test(ctx({ access_token: TOKEN }))).toMatchObject({ ok: true, authenticated: true, receivingData: null });
    expect(seen[0]?.url).toBe(`https://graph.facebook.com/${GRAPH_VERSION}/1234567890?fields=id,display_phone_number,verified_name`); expect(seen[0]?.url).not.toContain(TOKEN); expect(seen[0]?.auth).toBe(`Bearer ${TOKEN}`);
  });
  it("maps Graph errors to fixed codes and never echoes the token", async () => {
    const t = async (status: number, body: unknown) => { const r = await createWhatsAppAdapter({ fetch: json(status, body) as never }).test(ctx({ access_token: TOKEN })); expect(JSON.stringify(r)).not.toContain(TOKEN); return r.errorCode; };
    expect(await t(401, { error: { code: 190, message: "Error validating access token: Session has expired" } })).toBe("CREDENTIAL_EXPIRED");
    expect(await t(400, { error: { code: 190, message: "Invalid OAuth access token" } })).toBe("AUTH_FAILED");
    expect(await t(403, { error: { code: 200, message: "Permissions error" } })).toBe("PERMISSION_DENIED");
    expect(await t(400, { error: { code: 80007, message: "rate limit" } })).toBe("RATE_LIMITED");
    expect(await t(500, {})).toBe("SERVER_ERROR");
    expect(await t(200, { id: "999" })).toBe("BAD_RESPONSE"); // a different number is not this connection
    expect((await createWhatsAppAdapter({ fetch: (async () => { throw new TypeError("fetch failed"); }) as never }).test(ctx({ access_token: TOKEN }))).errorCode).toBe("NETWORK");
    expect((await createWhatsAppAdapter().test(ctx({ access_token: "short" }))).errorCode).toBe("AUTH_FAILED"); // refused before any request
  });
  it("webhook handshake answers only the exact verify token for a subscribe request", () => {
    expect(verifyWebhookHandshake({ "hub.mode": "subscribe", "hub.verify_token": "verify-token-0123456789", "hub.challenge": "1158201444" }, "verify-token-0123456789")).toBe("1158201444");
    expect(verifyWebhookHandshake({ "hub.mode": "subscribe", "hub.verify_token": "wrong-token-0123456789x", "hub.challenge": "1" }, "verify-token-0123456789")).toBeNull();
    expect(verifyWebhookHandshake({ "hub.mode": "unsubscribe", "hub.verify_token": "verify-token-0123456789", "hub.challenge": "1" }, "verify-token-0123456789")).toBeNull();
    expect(verifyWebhookHandshake({ "hub.mode": "subscribe", "hub.verify_token": "verify-token-0123456789", "hub.challenge": "<script>" }, "verify-token-0123456789")).toBeNull();
  });
  it("accepts a webhook body only with Meta's HMAC of the RAW body; a re-serialised, tampered or unsigned body is refused", () => {
    const raw = '{"object":"whatsapp_business_account","entry":[]}', sig = "sha256=" + createHmac("sha256", SECRET).update(raw).digest("hex");
    expect(verifyWebhookSignature(raw, sig, SECRET)).toBe(true);
    expect(verifyWebhookSignature(raw.replace("[]", "[ ]"), sig, SECRET)).toBe(false);
    expect(verifyWebhookSignature(raw, undefined, SECRET)).toBe(false); expect(verifyWebhookSignature(raw, "sha1=abc", SECRET)).toBe(false);
  });
  it("normalises text messages for this number only; the sender's number is kept only as a hash; statuses, media and other numbers are counted and dropped", () => {
    const value = (pid: string, messages: unknown[], statuses: unknown[] = []) => ({ field: "messages", value: { messaging_product: "whatsapp", metadata: { display_phone_number: "910000000000", phone_number_id: pid }, messages, statuses } });
    const payload = { object: "whatsapp_business_account", entry: [{ id: "WABA", changes: [
      value("1234567890", [{ from: "919876543210", id: "wamid.A", timestamp: "1763545200", type: "text", text: { body: "BUY NIFTY 24500 CE @ 120 SL 95" } }, { from: "919876543210", id: "wamid.B", timestamp: "1763545300", type: "text", text: { body: "Exit now" }, context: { id: "wamid.A" } }, { from: "919876543210", id: "wamid.C", timestamp: "1763545400", type: "image", image: {} }], [{ id: "wamid.X", status: "read" }]),
      value("5555555555", [{ from: "911111111111", id: "wamid.D", timestamp: "1763545500", type: "text", text: { body: "not ours" } }]),
    ] }] };
    const r = normaliseWebhook(payload, "1234567890");
    expect(r.messages.map((m) => [m.ref, m.at, m.text, m.replyTo])).toEqual([["wamid.A", "2025-11-19T09:40:00.000Z", "BUY NIFTY 24500 CE @ 120 SL 95", null], ["wamid.B", "2025-11-19T09:41:40.000Z", "Exit now", "wamid.A"]]);
    expect(r.ignored).toEqual({ otherNumber: 1, nonText: 1, statuses: 1, malformed: 0 }); expect(JSON.stringify(r)).not.toContain("919876543210"); expect(r.messages[0]?.senderSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(normaliseWebhook({ object: "page" }, "1234567890").ignored.malformed).toBe(1);
  });
});
