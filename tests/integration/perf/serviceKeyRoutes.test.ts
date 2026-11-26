/**
 * No bypass through the service-key (platform) routes: the real API, a REAL trader session on PostgreSQL. Every GET route outside the session catalogue (paper engine, market snapshot, Telegram
 * claims, notifications, system status, metrics, intelligence source) refuses the trader's session token; the shared service key reaches each (proving the route exists). `/health` is public by design
 * and carries no data.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../../../apps/api/src/index";
import { createBoundedDb, type BoundedDbHandle } from "../../../packages/database/src/index";
import { createStructuredLogger } from "../../../packages/shared/src/index";
import { platformTestDb, releasePlatformTestDb } from "../support/rolePools";
import { DATABASE_URL, TEST_API_KEY, TEST_WEBHOOK_SECRET } from "../runtime/harness";

const ROUTES = ["/agents/status", "/health/status", "/intake/status", "/intelligence/source?label=x", "/market/snapshot", "/market/sources", "/metrics", "/news/telegram", "/notifications", "/paper/outcomes", "/paper/outcomes/stats",
  "/paper/positions", "/paper/readiness", "/paper/status", "/paper/summary", `/paper/trades/${randomUUID()}/events`, `/risk/decisions/${randomUUID()}/intelligence`, "/system/config", "/telegram/channels", "/telegram/claims"];
let handle: BoundedDbHandle, app: Awaited<ReturnType<typeof buildApp>>, o: pg.Client, session = "";
beforeAll(async () => {
  handle = createBoundedDb({ url: DATABASE_URL, max: 5, idleTimeoutMillis: 10_000 });
  app = await buildApp({ apiKey: TEST_API_KEY, telegramWebhookSecret: TEST_WEBHOOK_SECRET, telegramQueue: { add: async () => ({}) } as never, db: handle.db, platformDb: await platformTestDb(), logger: false, structuredLogger: createStructuredLogger(() => undefined) });
  o = new pg.Client({ connectionString: DATABASE_URL }); await o.connect(); const id = randomUUID(); session = "tws_" + randomBytes(32).toString("base64url");
  await o.query("begin"); await o.query("select set_config('twins.privilege_door', 'open', true)"); await o.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', 'TRADER', true)", [id, `svc-${id}@example.invalid`]); await o.query("commit");
  await o.query("insert into user_sessions (id, user_id, token_hash, created_at, expires_at) values (gen_random_uuid(), $1, $2, now(), now() + interval '1 hour')", [id, createHash("sha256").update(session).digest("hex")]);
}, 60_000);
afterAll(async () => { await app?.close(); await handle?.close(); await o?.end(); await releasePlatformTestDb(); });

describe("service-key routes are not reachable with a user session", () => {
  it("a trader's valid session token is refused on every platform GET route; the service key reaches each", async () => {
    for (const u of ROUTES) {
      const s = await app.inject({ method: "GET", url: u, headers: { authorization: `Bearer ${session}` } });
      expect([401, 403], `session ${u}`).toContain(s.statusCode);
      const k = await app.inject({ method: "GET", url: u, headers: { authorization: `Bearer ${TEST_API_KEY}` } });
      expect(k.statusCode, `service key ${u}`).not.toBe(401); expect(k.statusCode, `service key ${u}`).not.toBe(403);
    }
    const h = await app.inject({ method: "GET", url: "/health" }); expect(h.statusCode).toBe(200); expect(h.body).not.toMatch(/user|token|password/i);
  });
});
