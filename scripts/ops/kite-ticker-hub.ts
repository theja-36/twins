/**
 * Phase C, MD-05: the feed owner's Kite token FROM THE INTEGRATION HUB, for `kite-ticker` in `persistent` mode (one token source: the same connection the hub's "Refresh my market feed" uses).
 *
 * READ-ONLY. It reads the feed owner's own integration rows under row-level security (`withUser`), opens the ACTIVE credential envelope with the same key ring and AAD the API uses, and returns the
 * Kite `api_key` (configuration) and today's `access_token` (secret) in memory only. It never writes to the hub: a token the server rejects is reported by the ticker, and the owner signs in again
 * in the hub. Every refusal is a fixed reason code; no value is ever logged or returned in an error.
 *
 * Eligibility, checked in this order before the envelope is opened (the same rules as the API's `feedConnection`): exactly ONE Kite connection of the feed owner that is not disconnected,
 * CONFIGURED, ENABLED, not EXPIRED/REVOKED, whose known credential expiry has not passed, and that holds an access token.
 */
import { createBoundedDb, getActiveIntegrationEnvelope, listIntegrationInstances, type IntegrationInstanceRow } from "../../packages/database/src/index";
import { EnvelopeCipher, loadKeyRing, secretAad } from "../../apps/api/src/integrations/secretCipher";

export const KITE_PROVIDER_ID = "kite";
export interface HubKiteToken { apiKey: string; accessToken: string; instanceId: string }
export type HubTokenRefusal = "no_feed_owner" | "no_connection" | "several_connections" | "not_configured" | "not_enabled" | "credential_expired" | "credential_revoked" | "no_credential" | "no_token" | "credential_unreadable" | "secret_store_not_configured" | "store_unavailable";
export type HubTokenResult = { ok: true; token: HubKiteToken } | { ok: false; reason: HubTokenRefusal };
export type HubTokenReader = (feedOwner: string) => Promise<HubTokenResult>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const KEY = /^[A-Za-z0-9]{6,64}$/, TOKEN = /^[A-Za-z0-9_-]{16,128}$/;

/** Picks the ONE usable Kite connection among the feed owner's rows (pure; tested on fixtures). Several candidates are refused, never guessed. */
export function pickKiteConnection(rows: readonly IntegrationInstanceRow[], now: Date): { ok: true; row: IntegrationInstanceRow } | { ok: false; reason: HubTokenRefusal } {
  const kite = rows.filter((r) => r.providerId === KITE_PROVIDER_ID && r.disconnectedAt === null);
  if (kite.length === 0) return { ok: false, reason: "no_connection" };
  if (kite.length > 1) return { ok: false, reason: "several_connections" };
  const row = kite[0] as IntegrationInstanceRow;
  if (row.configState !== "CONFIGURED") return { ok: false, reason: "not_configured" };
  if (row.adminState !== "ENABLED") return { ok: false, reason: "not_enabled" };
  if (row.authState === "REVOKED") return { ok: false, reason: "credential_revoked" };
  if (row.authState === "EXPIRED" || (row.credentialExpiresAt !== null && Date.parse(row.credentialExpiresAt) <= now.getTime())) return { ok: false, reason: "credential_expired" };
  if (!Object.prototype.hasOwnProperty.call(row.credentialFields, "access_token")) return { ok: false, reason: "no_token" };
  const apiKey = row.config["api_key"];
  if (typeof apiKey !== "string" || !KEY.test(apiKey)) return { ok: false, reason: "not_configured" };
  return { ok: true, row };
}

/** The real reader over the persistent instance's database and key ring. `env` supplies DATABASE_URL and the key ring (TWINS_SECRET_KEYS / TWINS_SECRET_ACTIVE_KEY); nothing else is read. */
export function hubTokenReader(env: Record<string, string | undefined>, now: () => Date = () => new Date()): HubTokenReader {
  return async (feedOwner) => {
    if (!UUID.test(feedOwner)) return { ok: false, reason: "no_feed_owner" };
    let ring;
    try { ring = loadKeyRing(env); } catch { return { ok: false, reason: "secret_store_not_configured" }; }
    const cipher = new EnvelopeCipher(ring);
    if (!cipher.configured) return { ok: false, reason: "secret_store_not_configured" };
    const url = env["DATABASE_URL"];
    if (!url) return { ok: false, reason: "store_unavailable" };
    const handle = createBoundedDb(url, { max: 1, idleTimeoutMillis: 2000 });
    try {
      let rows: IntegrationInstanceRow[];
      try { rows = await listIntegrationInstances(handle.db as never, feedOwner); } catch { return { ok: false, reason: "store_unavailable" }; }
      const pick = pickKiteConnection(rows, now());
      if (!pick.ok) return pick;
      const envl = await getActiveIntegrationEnvelope(handle.db as never, feedOwner, pick.row.id).catch(() => null);
      if (!envl) return { ok: false, reason: "no_credential" };
      let secret: Record<string, string>;
      try { secret = cipher.open(envl.envelope, secretAad({ userId: feedOwner, instanceId: pick.row.id, version: envl.version, providerId: KITE_PROVIDER_ID })); } catch { return { ok: false, reason: "credential_unreadable" }; }
      const accessToken = secret["access_token"] ?? "";
      for (const k of Object.keys(secret)) secret[k] = "";
      if (!TOKEN.test(accessToken)) return { ok: false, reason: "no_token" };
      return { ok: true, token: { apiKey: pick.row.config["api_key"] as string, accessToken, instanceId: pick.row.id } };
    } finally { await handle.close().catch(() => undefined); }
  };
}
