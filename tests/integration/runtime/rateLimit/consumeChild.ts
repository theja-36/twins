/** Child PROCESS for the R1-C multi-process test: its own Redis connection and limiter; consumes `--n` times for one subject as fast as it can and reports how many were allowed. Loopback test Redis only. */
import { Redis } from "ioredis";
import { RedisRateLimiter } from "../../../../apps/api/src/rateLimit/limiter";

const arg = (k: string): string => process.argv.find((a) => a.startsWith(`--${k}=`))?.split("=")[1] ?? "";
const url = new URL(process.env["REDIS_URL"] ?? "redis://missing");
if (process.env["TWINS_CI"] !== "1" || !["127.0.0.1", "localhost", "::1", "[::1]"].includes(url.hostname)) throw new Error("refusing: REDIS_URL is not a loopback test Redis");
const redis = new Redis(url.toString(), { enableOfflineQueue: true, maxRetriesPerRequest: 1 });
const limiter = new RedisRateLimiter(redis, { timeoutMs: 2_000 });
const policy = { id: arg("policy"), max: Number(arg("max")), windowSeconds: 60, onUnavailable: "closed" as const };
process.on("message", (m) => {
  if (m !== "go") return;
  void Promise.all(Array.from({ length: Number(arg("n")) }, () => limiter.consume(policy, arg("subject")))).then(async (rs) => {
    process.send?.({ allowed: rs.filter((r) => r.outcome === "allowed").length, limited: rs.filter((r) => r.outcome === "limited").length, unavailable: rs.filter((r) => r.outcome === "unavailable").length, pid: process.pid });
    await redis.quit(); process.exit(0);
  });
});
redis.once("ready", () => process.send?.("ready"));
