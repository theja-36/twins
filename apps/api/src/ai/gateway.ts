import { sql } from "drizzle-orm";
import { aiGatewayConnections, listIntegrationInstances, type AiGatewayConnectionRow, type Db } from "@twins/database";
import type { EnvelopeCipher } from "../integrations/secretCipher.js";
import { secretAad } from "../integrations/secretCipher.js";
import type { ProviderManifest } from "../integrations/contract.js";
import { GATEWAY_PROVIDER } from "./routing.js";

/**
 * D49: ONE OpenRouter connection for the whole platform. It is the platform owner's (super-admin's) OpenRouter integration in the Integration Control Plane: created, keyed or signed in (D31
 * OAuth PKCE), tested, switched on and off, rotated and disconnected there, with every step audited and the key sealed at rest. Every AI request of any administrator reaches it through the
 * database door twins_ai_gateway(); the sealed key is opened here, only for the one request, and never returned, logged or stored elsewhere.
 * The platform is AMBIGUOUS (and nothing is called) if more than one such connection exists; the hub refuses to create or reconnect a second one, and refuses OpenRouter to anyone but the owner.
 */
export type GatewayState = "NOT_CONNECTED" | "AMBIGUOUS" | "NO_CREDENTIAL" | "NOT_TESTED" | "AUTH_FAILED" | "DISABLED" | "READY";
export interface GatewayStatus { state: GatewayState; instanceId: string | null; ownedByCaller: boolean; adminState: string | null; authState: string | null; connectivityState: string | null; lastTestAt: string | null; lastTestOk: boolean | null; lastErrorCode: string | null; credentialVersion: number | null; connections: number }
type GDb = Pick<Db, "transaction"> & { execute: (q: unknown) => Promise<unknown> };
const rows = (r: unknown): Array<Record<string, unknown>> => (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as Array<Record<string, unknown>>;

export function stateOf(c: AiGatewayConnectionRow[]): GatewayState {
  if (c.length === 0) return "NOT_CONNECTED";
  if (c.length > 1) return "AMBIGUOUS";
  const x = c[0]!;
  if (x.credentialVersion === null || x.envelope === null) return "NO_CREDENTIAL";
  if (x.authState === "EXPIRED" || x.authState === "REVOKED" || (x.lastTestOk === false && x.authState !== "AUTHENTICATED")) return "AUTH_FAILED";
  if (x.authState !== "AUTHENTICATED") return "NOT_TESTED";
  if (x.adminState !== "ENABLED") return "DISABLED";
  return "READY";
}
export class AiGateway {
  constructor(private readonly d: { db: GDb; cipher: EnvelopeCipher }) {}
  async status(userId: string): Promise<GatewayStatus> {
    const c = await aiGatewayConnections(this.d.db, userId), x = c.length === 1 ? c[0]! : null;
    return { state: stateOf(c), instanceId: x?.instanceId ?? null, ownedByCaller: x?.ownerId === userId, adminState: x?.adminState ?? null, authState: x?.authState ?? null, connectivityState: x?.connectivityState ?? null, lastTestAt: x?.lastTestAt ?? null, lastTestOk: x?.lastTestOk ?? null, lastErrorCode: x?.lastErrorCode ?? null, credentialVersion: x?.credentialVersion ?? null, connections: c.length };
  }
  /** Opens THE key for one use. Refuses unless the connection is READY (one connection, a credential, authenticated by a passing test, switched on). The key never leaves `fn`. */
  async withKey<T>(userId: string, fn: (apiKey: string) => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; state: GatewayState | "SECRET_STORE_UNAVAILABLE" }> {
    const c = await aiGatewayConnections(this.d.db, userId), st = stateOf(c); if (st !== "READY") return { ok: false, state: st };
    if (!this.d.cipher.configured) return { ok: false, state: "SECRET_STORE_UNAVAILABLE" };
    const x = c[0]!; let secret: Record<string, string>;
    try { secret = this.d.cipher.open(x.envelope as string, secretAad({ userId: x.ownerId, instanceId: x.instanceId, version: x.credentialVersion as number, providerId: GATEWAY_PROVIDER })); } catch { return { ok: false, state: "SECRET_STORE_UNAVAILABLE" }; }
    const key = secret["api_key"]; for (const k of Object.keys(secret)) secret[k] = "";
    if (!key) return { ok: false, state: "NO_CREDENTIAL" };
    return { ok: true, value: await fn(key) };
  }
  /**
   * The hub's connect guard for OpenRouter (create and reconnect): only the platform owner may hold THE connection, and only one may exist. Any other provider is untouched (null = allowed).
   * A refusal is a reason code the hub returns as a CONFLICT.
   */
  async connectGuard(userId: string, m: ProviderManifest, instanceId: string | null): Promise<string | null> {
    if (m.id !== GATEWAY_PROVIDER) return null;
    const owner = rows(await this.d.db.execute(sql`select public.twins_is_super_admin(${userId}::uuid) as s`))[0]?.["s"] === true;
    if (!owner) return "openrouter_platform_owner_only";
    const others = (await listIntegrationInstances(this.d.db, userId)).filter((i) => i.providerId === GATEWAY_PROVIDER && i.disconnectedAt === null && i.id !== instanceId);
    return others.length > 0 ? "openrouter_single_connection" : null;
  }
}
