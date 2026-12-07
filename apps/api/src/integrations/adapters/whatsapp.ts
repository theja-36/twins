import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { readBoundedText } from "@twins/shared";
import type { ErrorCode, ProviderAdapter, ProviderManifest, TestContext, TestResult } from "../contract.js";

/**
 * WhatsApp Business Platform (Cloud API) adapter. The ONLY officially supported way to receive WhatsApp messages in an application: messages sent TO the business's own number arrive at a
 * webhook the business registers with Meta (docs/twins/WHATSAPP_INVESTIGATION_2026-11-19.md). There is no official API to read a channel, a group TWINS did not create, or message history.
 *
 *   CONNECTION TEST  GET https://graph.facebook.com/<version>/<phone number id>?fields=id,display_phone_number,verified_name with the system-user access token as a Bearer header. It proves the
 *                    token and the number; it cannot prove that messages arrive (`receivingData: null`), because that needs the webhook.
 *   WEBHOOK          (`verifyWebhookHandshake`, `verifyWebhookSignature`, `normaliseWebhook`) pure functions: the subscription handshake with the verify token, the `X-Hub-Signature-256` HMAC of the
 *                    RAW body with the app secret (constant-time), and the normalisation of `messages` changes into plain messages. The sender's number is never kept: only its SHA-256.
 *                    No route is exposed: receiving needs a PUBLIC HTTPS endpoint registered with Meta, and a local TWINS instance has none. That activation is the owner's (BLOCKED externally).
 * The token and the app secret travel only in headers/HMAC computed here and never appear in a result, an error or a log.
 */
export const GRAPH_VERSION = "v24.0";
const HOST = "https://graph.facebook.com";
export const WHATSAPP_MANIFEST: ProviderManifest = {
  id: "whatsapp-cloud", version: "1", name: "WhatsApp Business Platform (Cloud API)", category: "MESSAGING", classification: "OFFICIAL_API", hubSupport: "FULL", authMethod: "API_KEY",
  docUrl: "https://developers.facebook.com/documentation/business-messaging/whatsapp/",
  summary: "Messages that a provider sends to YOUR WhatsApp business number, delivered by Meta to a webhook. WhatsApp offers no official way to read channels, other people's groups or past messages.",
  fields: [
    { key: "label", label: "Connection label", type: "string", required: true, secret: false, pattern: "[A-Za-z0-9 _.-]{1,60}", maxLength: 60, help: "A name for this connection." },
    { key: "phone_number_id", label: "Phone number ID", type: "string", required: true, secret: false, pattern: "[0-9]{5,20}", maxLength: 20, help: "From WhatsApp Manager or the app dashboard (not the phone number itself)." },
    { key: "access_token", label: "System user access token", type: "string", required: true, secret: true, maxLength: 512, pattern: "[A-Za-z0-9_-]{20,512}", hint: "LAST4", help: "A permanent system-user token with whatsapp_business_messaging permission. Stored encrypted; never shown again." },
    { key: "app_secret", label: "App secret (for webhook signatures)", type: "string", required: true, secret: true, maxLength: 64, pattern: "[a-f0-9]{32,64}", help: "From the Meta app's basic settings. Used only to check that a webhook call really came from Meta." },
    { key: "verify_token", label: "Webhook verify token", type: "string", required: true, secret: true, maxLength: 128, pattern: "[A-Za-z0-9_.-]{16,128}", help: "A random string you also enter in the Meta app's webhook settings." },
  ],
  capabilities: ["API_KEY", "TEST_CONNECTION", "WEBHOOK", "CREDENTIAL_ROTATION", "DISCONNECT"],
  licensingNote: "Pricing is set by Meta (per message, by category and country; see Meta's pricing page). Receiving messages needs a public HTTPS webhook registered with Meta, which a local installation does not have.",
};

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const PHONE_ID = /^[0-9]{5,20}$/, TOKEN = /^[A-Za-z0-9_-]{20,512}$/;
/** Graph API error codes (documented): 190 invalid/expired token; 10 / 200-299 permission; 4, 17, 32, 613, 80007, 130429 rate limits. */
export function graphError(status: number, body: unknown): ErrorCode {
  const e = rec(rec(body)?.["error"]), code = typeof e?.["code"] === "number" ? (e["code"] as number) : null;
  if (code === 190) return /expired/i.test(String(e?.["message"] ?? "")) ? "CREDENTIAL_EXPIRED" : "AUTH_FAILED";
  if (code === 10 || (code !== null && code >= 200 && code <= 299)) return "PERMISSION_DENIED";
  if (code !== null && [4, 17, 32, 613, 80007, 130429].includes(code)) return "RATE_LIMITED";
  if (status === 401) return "AUTH_FAILED"; if (status === 403) return "PERMISSION_DENIED"; if (status === 429) return "RATE_LIMITED"; if (status === 404) return "NOT_SUPPORTED"; if (status >= 500) return "SERVER_ERROR";
  return "BAD_RESPONSE";
}

export function createWhatsAppAdapter(opts: { fetch?: typeof fetch } = {}): ProviderAdapter {
  return {
    manifest: WHATSAPP_MANIFEST,
    async test(ctx: TestContext): Promise<TestResult> {
      const t0 = Date.now(), ms = () => Date.now() - t0, token = ctx.secret["access_token"], id = String(ctx.config["phone_number_id"] ?? "");
      if (!token || !TOKEN.test(token)) return { ok: false, errorCode: "AUTH_FAILED", latencyMs: ms(), authenticated: false, receivingData: null };
      if (!PHONE_ID.test(id)) return { ok: false, errorCode: "BAD_RESPONSE", latencyMs: ms(), authenticated: false, receivingData: null };
      let res: Response;
      try { res = await (opts.fetch ?? fetch)(`${HOST}/${GRAPH_VERSION}/${id}?fields=id,display_phone_number,verified_name`, { method: "GET", headers: { accept: "application/json", authorization: `Bearer ${token}` }, redirect: "error", signal: ctx.signal }); }
      catch (e) { return { ok: false, errorCode: ctx.signal.aborted || (e as { name?: string })?.name === "AbortError" ? "TIMEOUT" : "NETWORK", latencyMs: ms(), authenticated: false, receivingData: null }; }
      const b = await readBoundedText(res, 64_000); if (!b.ok) return { ok: false, errorCode: "BAD_RESPONSE", latencyMs: ms(), authenticated: false, receivingData: null };
      let j: unknown = null; try { j = JSON.parse(b.text); } catch { /* non-JSON is a bad response below */ }
      if (res.status < 200 || res.status >= 300) return { ok: false, errorCode: graphError(res.status, j), latencyMs: ms(), authenticated: false, receivingData: null };
      if (rec(j)?.["id"] !== id) return { ok: false, errorCode: "BAD_RESPONSE", latencyMs: ms(), authenticated: false, receivingData: null };
      return { ok: true, errorCode: null, latencyMs: ms(), authenticated: true, receivingData: null };
    },
  };
}

const same = (a: string, b: string): boolean => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
/** Meta's subscription handshake: answer `hub.challenge` only for mode "subscribe" and the exact verify token. */
export function verifyWebhookHandshake(q: Readonly<Record<string, string | undefined>>, verifyToken: string): string | null {
  const challenge = q["hub.challenge"] ?? "";
  return q["hub.mode"] === "subscribe" && typeof q["hub.verify_token"] === "string" && same(q["hub.verify_token"], verifyToken) && /^[0-9A-Za-z_-]{1,128}$/.test(challenge) ? challenge : null;
}
/** `X-Hub-Signature-256: sha256=<hex>` over the RAW request body with the app secret. Anything else (missing, malformed, wrong) is false. */
export function verifyWebhookSignature(rawBody: Buffer | string, header: string | undefined, appSecret: string): boolean {
  if (!header || !/^sha256=[a-f0-9]{64}$/.test(header) || appSecret.length < 16) return false;
  return same(header.slice(7), createHmac("sha256", appSecret).update(rawBody).digest("hex"));
}
export interface WaInbound { ref: string; at: string; text: string; replyTo: string | null; senderSha256: string }
/**
 * The `messages` changes of a verified webhook payload for ONE phone number id. Text messages are kept (bounded); other types, status updates and changes for another number are counted and
 * dropped. The sender's number becomes its SHA-256 (so follow-ups from one sender can be grouped without keeping the number).
 */
export function normaliseWebhook(payload: unknown, phoneNumberId: string): { messages: WaInbound[]; ignored: { otherNumber: number; nonText: number; statuses: number; malformed: number } } {
  const out: WaInbound[] = [], ignored = { otherNumber: 0, nonText: 0, statuses: 0, malformed: 0 }, p = rec(payload);
  if (p?.["object"] !== "whatsapp_business_account" || !Array.isArray(p["entry"])) return { messages: out, ignored: { ...ignored, malformed: 1 } };
  for (const entry of (p["entry"] as unknown[]).slice(0, 50)) for (const ch of (Array.isArray(rec(entry)?.["changes"]) ? (rec(entry)?.["changes"] as unknown[]) : []).slice(0, 50)) {
    const c = rec(ch), v = rec(c?.["value"]); if (c?.["field"] !== "messages" || !v) { ignored.malformed++; continue; }
    if (rec(v["metadata"])?.["phone_number_id"] !== phoneNumberId) { ignored.otherNumber++; continue; }
    if (Array.isArray(v["statuses"])) ignored.statuses += (v["statuses"] as unknown[]).length;
    for (const m of (Array.isArray(v["messages"]) ? (v["messages"] as unknown[]) : []).slice(0, 100)) {
      const x = rec(m), id = x?.["id"], from = x?.["from"], ts = x?.["timestamp"];
      if (typeof id !== "string" || !/^[A-Za-z0-9=_.:-]{1,200}$/.test(id) || typeof from !== "string" || !/^[0-9]{6,20}$/.test(from) || typeof ts !== "string" || !/^\d{9,11}$/.test(ts)) { ignored.malformed++; continue; }
      const body = rec(x?.["text"])?.["body"]; if (x?.["type"] !== "text" || typeof body !== "string" || body.trim() === "") { ignored.nonText++; continue; }
      const ctxId = rec(x?.["context"])?.["id"];
      out.push({ ref: id.slice(0, 120), at: new Date(Number(ts) * 1000).toISOString(), text: body.slice(0, 4096), replyTo: typeof ctxId === "string" && ctxId.length <= 120 ? ctxId : null, senderSha256: createHash("sha256").update(from).digest("hex") });
    }
  }
  return { messages: out, ignored };
}
