import { enforceLiveTradingGuard } from "@twins/config";
import { KiteTokenStore, assessKiteReadiness, describeKiteConfig, emptyRuntime, readRuntimeStatus, writeRuntimeStatus } from "../../packages/kite/src/index";

/**
 * Kite readiness and runtime status, OFFLINE and READ-ONLY (it makes no request to any provider and prints no secret). It states exactly what is missing before a connection can be attempted (credentials by variable NAME, the daily token,
 * the plan), shows the runtime status the feed process last recorded, and with `--write` records the readiness as the status file when no feed has written one.
 *   npx tsx scripts/ops/kite-status.ts [--json] [--write]   (run it like the other ops scripts: the shared live-trading guard runs first and the environment must lock live trading)
 * Environment: TWINS_KITE_TOKEN_FILE (default /var/lib/twins-kite/kite-token.json), TWINS_KITE_RUNTIME_FILE (absolute; default <TWINS_PROVIDERS_DIR>/kite-runtime.json).
 */
enforceLiveTradingGuard("kite-status"); // first statement: refuses to start unless live trading is locked
const env = process.env, now = new Date();
const tokenFile = env["TWINS_KITE_TOKEN_FILE"] || "/var/lib/twins-kite/kite-token.json", runtimeFile = env["TWINS_KITE_RUNTIME_FILE"] || `${env["TWINS_PROVIDERS_DIR"] || "/var/lib/twins-providers"}/kite-runtime.json`;
const token = new KiteTokenStore(tokenFile, () => now).status(), readiness = assessKiteReadiness({ env, token }), recorded = readRuntimeStatus(runtimeFile);
const out = { generatedAt: now.toISOString(), credentials: describeKiteConfig(env), token: token.present ? { present: true, ageSeconds: token.ageSeconds, advisoryExpired: token.advisoryExpired } : { present: false, reason: token.reason }, readiness, recorded: recorded ? { state: recorded.state, updatedAt: recorded.updatedAt, lastSuccessAt: recorded.lastSuccessAt, lastErrorCode: recorded.lastErrorCode } : null, runtimeFile };
if (process.argv.includes("--write") && !recorded) writeRuntimeStatus(runtimeFile, emptyRuntime(now, readiness));
if (process.argv.includes("--json")) console.log(JSON.stringify(out, null, 2));
else {
  console.log(`kite readiness: ${readiness.state}${readiness.ready ? " (all prerequisites present; the provider has NOT been contacted)" : ""}`);
  for (const [k, v] of Object.entries(out.credentials)) console.log(`  ${k.padEnd(26)} ${v}`);
  console.log(`  token                      ${token.present ? `present, age ${token.ageSeconds}s${token.advisoryExpired ? " (advisory expired)" : ""}` : `absent (${token.reason})`}`);
  console.log(`  plan                       ${readiness.plan}`);
  if (readiness.missing.length) { console.log("missing:"); for (const m of readiness.missing) console.log(`  - ${m}`); }
  console.log(`recorded runtime status: ${recorded ? `${recorded.state} at ${recorded.updatedAt}${recorded.lastErrorCode ? `, last error ${recorded.lastErrorCode}` : ""}` : "none"}`);
}
