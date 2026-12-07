/**
 * Phase C (IN item 1; closes the gap named in STEP45 §8): the REAL API and worker PROCESSES survive a Redis outage and then a PostgreSQL outage, report it, and recover without losing
 * an accepted message.
 *
 * GATED: runs only with TWINS_OUTAGE_TEST=1 and TWINS_CI=1 and the two container names of THIS test's own throwaway stores:
 *   TWINS_OUTAGE_PG_CONTAINER / TWINS_OUTAGE_REDIS_CONTAINER   (a CI service container id, or a name starting with phc- or twins-outage-)
 * The test STOPS AND STARTS ONLY THOSE TWO CONTAINERS (`docker stop` / `docker start`), after proving that each one publishes exactly the port of DATABASE_URL / REDIS_URL. A name of the
 * persistent local instance (twins-pg-*, twins-redis-*, twins-tg-*) is refused outright. The PostgreSQL container must keep its data across a stop (a volume or the container layer, NOT a
 * tmpfs), or the "no data lost" check cannot hold.
 *
 * What runs: `node --import tsx apps/api/src/index.ts` and `node --import tsx services/worker/src/index.ts` as child processes, NODE_ENV=development (so the step-45 outage guard is
 * installed exactly as in production: it is skipped only under NODE_ENV=test), APP_ENV=development (the CI database user is not a least-privilege role). Synthetic Telegram updates only;
 * no provider, broker or network beyond loopback.
 *
 * What it proves:
 *   1. neither process exits during a 30 s Redis outage or a 30 s PostgreSQL outage (exitCode/signal stay null), and neither logs ops.unhandled_rejection.fatal;
 *   2. health reports the outage: GET /health/ready answers 503 during each outage, while the liveness probe GET /health keeps answering 200;
 *   3. both recover when the store returns: /health/ready is 200 again, the worker's heartbeat row advances after PostgreSQL returns, and a NEW message is processed end to end;
 *   4. no data is lost: every message the API ACCEPTED (2xx) - before, during the Redis outage (durable outbox write, no Redis) and during the PostgreSQL outage (should be refused: 5xx) -
 *      reaches COMPLETED in the outbox exactly once; a message the API refused is the sender's to retry (Telegram redelivers), never silently half-stored.
 */
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import pg from "pg";

const enabled = process.env.TWINS_OUTAGE_TEST === "1" && process.env.TWINS_CI === "1";
const PG_C = process.env.TWINS_OUTAGE_PG_CONTAINER ?? "", REDIS_C = process.env.TWINS_OUTAGE_REDIS_CONTAINER ?? "";
const DATABASE_URL = process.env.DATABASE_URL ?? "", REDIS_URL = process.env.REDIS_URL ?? "";
const ROOT = new URL("../../../", import.meta.url).pathname;
const API_KEY = "outage-test-api-key-not-a-secret-0001", WEBHOOK_SECRET = "outage-test-webhook-secret-0001";
const OUTAGE_MS = 30_000;

/** Only this test's own throwaway containers, and only if they publish the port the test's URLs point at. */
function assertOwnContainer(name: string, url: string, containerPort: string): void {
  if (!/^(phc-[a-z0-9-]{1,40}|twins-outage-[a-z0-9-]{1,40}|[0-9a-f]{12,64})$/.test(name)) throw new Error(`refused container name ${JSON.stringify(name)} (not a throwaway test container)`);
  if (/^twins-(pg|redis|tg)/.test(name)) throw new Error("refused: a persistent-instance container");
  const u = new URL(url);
  if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(u.hostname)) throw new Error("refused: the store is not on loopback");
  const published = execFileSync("docker", ["port", name, containerPort], { encoding: "utf8" });
  if (!published.split("\n").some((l) => l.trim().endsWith(`:${u.port || (containerPort.startsWith("5432") ? "5432" : "6379")}`))) throw new Error(`refused: ${name} does not publish the port of the test's URL`);
}
const docker = (verb: "stop" | "start", name: string) => execFileSync("docker", verb === "stop" ? ["stop", "-t", "10", name] : ["start", name], { stdio: "pipe" });

interface Proc { name: string; child: ChildProcess; out: string[] }
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => { const s = createServer(); s.unref(); s.on("error", reject); s.listen(0, "127.0.0.1", () => { const a = s.address(); s.close(() => resolve(typeof a === "object" && a ? a.port : 0)); }); });
}
function startProc(name: string, entry: string, env: Record<string, string>): Proc {
  const child = spawn(process.execPath, ["--import", "tsx", `${ROOT}${entry}`], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
  const p: Proc = { name, child, out: [] };
  const take = (d: Buffer) => { for (const l of d.toString("utf8").split("\n")) if (l) p.out.push(l.slice(0, 2000)); if (p.out.length > 20_000) p.out.splice(0, 5_000); };
  child.stdout?.on("data", take); child.stderr?.on("data", take);
  return p;
}
const alive = (p: Proc) => p.child.exitCode === null && p.child.signalCode === null;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(what: string, ms: number, fn: () => Promise<T | false | undefined | null>): Promise<T> {
  const end = Date.now() + ms;
  for (;;) { let v: T | false | undefined | null = null; try { v = await fn(); } catch { v = null; } if (v) return v; if (Date.now() > end) throw new Error(`timed out after ${ms} ms waiting for ${what}`); await sleep(500); }
}

describe.skipIf(!enabled)("API and worker processes survive a Redis outage and a PostgreSQL outage (real processes, own throwaway stores)", () => {
  const procs: Proc[] = [];
  let pool: pg.Pool | null = null;
  afterAll(async () => {
    try { execFileSync("docker", ["start", PG_C, REDIS_C], { stdio: "pipe" }); } catch { /* best effort: leave the stores running */ }
    for (const p of procs) if (alive(p)) { p.child.kill("SIGTERM"); await Promise.race([new Promise((r) => p.child.once("exit", r)), sleep(15_000)]); if (alive(p)) p.child.kill("SIGKILL"); }
    await pool?.end().catch(() => undefined);
  });

  it("stays up, reports the outage, recovers, and loses no accepted message", async () => {
    assertOwnContainer(PG_C, DATABASE_URL, "5432/tcp");
    assertOwnContainer(REDIS_C, REDIS_URL, "6379/tcp");
    pool = new pg.Pool({ connectionString: DATABASE_URL, max: 2, connectionTimeoutMillis: 3000 });
    pool.on("error", () => undefined);
    const q = async <T extends pg.QueryResultRow>(text: string, values: unknown[] = []) => (await pool!.query<T>(text, values)).rows;

    const port = await freePort();
    const chatId = -(1_000_000_000_000 + Math.floor(Math.random() * 1_000_000_000));
    const base: Record<string, string> = { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: process.env.HOME ?? "/tmp", NODE_ENV: "development", APP_ENV: "development", LIVE_TRADING: "false", TRADING_MODE: "paper",
      DATABASE_URL, REDIS_URL, TWINS_TELEGRAM_ALLOWED_CHAT_IDS: String(chatId), TWINS_OUTBOX_RECONCILE_INTERVAL_MS: "2000", TWINS_OUTBOX_LEASE_MS: "20000" };
    const api = startProc("api", "apps/api/src/index.ts", { ...base, PORT: String(port), HOST: "127.0.0.1", TWINS_API_KEY: API_KEY, TELEGRAM_WEBHOOK_SECRET: WEBHOOK_SECRET });
    const worker = startProc("worker", "services/worker/src/index.ts", base);
    procs.push(api, worker);
    const url = (p: string) => `http://127.0.0.1:${port}${p}`;
    const status = async (p: string) => (await fetch(url(p), { signal: AbortSignal.timeout(8000) })).status;
    const evidence = () => procs.map((p) => `--- ${p.name} (exit ${p.child.exitCode} signal ${p.child.signalCode})\n${p.out.slice(-60).join("\n")}`).join("\n");

    let n = 0; const accepted: string[] = [], refused: string[] = [];
    const send = async (): Promise<number> => {
      const id = 700_000 + (n += 1), msgId = String(Math.floor(Math.random() * 1e9));
      let code = 0;
      try {
        const r = await fetch(url("/webhooks/telegram"), { method: "POST", signal: AbortSignal.timeout(20_000), headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": WEBHOOK_SECRET },
          body: JSON.stringify({ update_id: id, message: { message_id: Number(msgId), date: Math.floor(Date.now() / 1000), chat: { id: chatId, type: "channel", username: `outage_${randomUUID().slice(0, 8)}` }, text: "BUY RELIANCE @ 2800 SL 2750 TGT 2900" } }) });
        code = r.status;
      } catch { code = 0; }
      (code >= 200 && code < 300 ? accepted : refused).push(msgId);
      return code;
    };
    const completed = async (ids: string[]) => {
      if (ids.length === 0) return true;
      const rows = await q<{ source_message_id: string; status: string; n: string }>("select source_message_id, min(status) as status, count(*)::text as n from telegram_intake_outbox where source_message_id = any($1) group by 1", [ids]);
      return rows.length === ids.length && rows.every((r) => r.status === "COMPLETED" && r.n === "1");
    };

    try {
      // ── 0. both up, ready, and processing
      await until("the API to be live and ready", 120_000, async () => (await status("/health")) === 200 && (await status("/health/ready")) === 200);
      await until("the worker to listen", 120_000, async () => worker.out.some((l) => l.includes("listening on")));
      for (let i = 0; i < 3; i++) expect(await send()).toBe(202);
      await until("the first messages to complete", 120_000, () => completed(accepted));

      // ── 1. Redis outage
      docker("stop", REDIS_C);
      await until("/health/ready to report the Redis outage", 30_000, async () => (await status("/health/ready")) === 503);
      expect(await status("/health")).toBe(200); // liveness is not readiness
      const duringRedis = [await send(), await send(), await send()];
      expect(duringRedis.every((c) => c === 202), `during the Redis outage the API must still accept (durable outbox write): ${duringRedis.join(",")}`).toBe(true);
      await sleep(OUTAGE_MS);
      expect(alive(api) && alive(worker), evidence()).toBe(true);
      docker("start", REDIS_C);
      await until("/health/ready after Redis returns", 90_000, async () => (await status("/health/ready")) === 200);
      await until("every accepted message (incl. those accepted without Redis) to complete", 240_000, () => completed(accepted));

      // ── 2. PostgreSQL outage
      const pgDownAt = new Date();
      docker("stop", PG_C);
      await until("/health/ready to report the PostgreSQL outage", 30_000, async () => (await status("/health/ready")) === 503);
      expect(await status("/health")).toBe(200);
      const duringPg = [await send(), await send()];
      expect(duringPg.every((c) => c === 0 || c >= 500 || (c >= 200 && c < 300)), duringPg.join(",")).toBe(true); // refused (the sender retries) or, if accepted, it must complete below
      await sleep(OUTAGE_MS);
      expect(alive(api) && alive(worker), evidence()).toBe(true);
      docker("start", PG_C);
      await until("/health/ready after PostgreSQL returns", 120_000, async () => (await status("/health/ready")) === 200);
      await until("the worker's heartbeat to advance after PostgreSQL returned", 120_000, async () => {
        const r = await q<{ n: string }>("select count(*)::text as n from ops_process_heartbeats where component = 'worker' and pid = $1 and last_beat_at > $2", [worker.child.pid, pgDownAt]);
        return r[0]?.n !== "0";
      });

      // ── 3. after both outages: new work flows end to end, and nothing accepted was lost or duplicated
      for (let i = 0; i < 2; i++) expect(await send()).toBe(202);
      await until("every accepted message to complete exactly once", 240_000, () => completed(accepted));
      expect(accepted.length).toBeGreaterThanOrEqual(8);
      const fatal = procs.flatMap((p) => p.out.filter((l) => l.includes("ops.unhandled_rejection.fatal")).map((l) => `${p.name}: ${l}`));
      expect(fatal, "an unhandled rejection that is not an outage ended or would have ended a process").toEqual([]);
      expect(alive(api) && alive(worker), evidence()).toBe(true);
      const survived = procs.map((p) => `${p.name}: ${p.out.filter((l) => l.includes("ops.outage.unhandled_rejection")).length} outage rejection log line(s) survived`);
      console.log(`[outage-test] accepted ${accepted.length}, refused during the PostgreSQL outage ${refused.length}; ${survived.join("; ")}`);
    } catch (e) {
      console.log(evidence());
      throw e;
    }
  }, 900_000);
});
