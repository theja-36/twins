/**
 * R4 Gate B: REAL-PROVIDER verification, READ-ONLY, one explicitly authorised check at a time. Nothing here can place an order, start a paid run or make a paid model call:
 * those checks do not exist in this tool, and asking for one is refused as PAID_CALL_BLOCKED.
 *
 *   provider-verify plan                         NO NETWORK. Prints every check: provider, exact endpoint, read-only or not, cost, rate limit, licensing note, expected result, and whether the
 *                                                credential variables it needs are set (variable NAMES only; values are never read for this or printed).
 *   provider-verify run <check> --authorise-read-only <check> [--out <file>]
 *                                                ONE external read. The authorisation flag must repeat the exact check id, so nothing runs by accident. The result (status, latency, the
 *                                                canonical observation for market data, provider-reported enum evidence) is printed and, with --out, written as JSON (mode 0600, never
 *                                                overwriting). It is labelled REAL_PROVIDER_RESPONSE only when the provider actually answered.
 *
 * Credentials come ONLY from this process's environment (load them in your own shell from a 0600 file: `set -a; . ~/.twins-verify.env; set +a`). Never paste a credential into a chat, a ticket or
 * a command line. Exit codes: 0 passed, 1 the provider answered with a failure, 2 usage, 3 refused (not authorised, credential missing = CREDENTIAL_BLOCKED, or paid = PAID_CALL_BLOCKED).
 */
import { existsSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { enforceLiveTradingGuard } from "../../packages/config/src/liveGuard";
import { createKiteAdapter } from "../../apps/api/src/integrations/adapters/kite";
import { createUpstoxAdapter } from "../../apps/api/src/integrations/adapters/upstox";
import { createDhanAdapter } from "../../apps/api/src/integrations/adapters/dhan";
import { createFredAdapter } from "../../apps/api/src/integrations/adapters/fred";
import { createTelegramAdapter, createTelegramClient } from "../../apps/api/src/integrations/adapters/telegramBot";
import { createApifyAdapter } from "../../apps/api/src/integrations/adapters/apify";
import { createAiAdapter } from "../../apps/api/src/integrations/adapters/aiProviders";
import { cleanEvidence, type ProviderAdapter, type TestContext } from "../../apps/api/src/integrations/contract";

export interface Check {
  id: string; provider: string; endpoint: string; readOnly: true; cost: string; rateLimit: string; licensing: string; expected: string;
  env: readonly string[]; config: (env: Record<string, string | undefined>) => Record<string, string | number | boolean>; secret: (env: Record<string, string | undefined>) => Record<string, string>;
  run: (ctx: TestContext, fetchImpl?: typeof fetch) => Promise<Record<string, unknown>>;
}
const viaTest = (make: (f?: typeof fetch) => ProviderAdapter) => async (ctx: TestContext, f?: typeof fetch) => { const r = await make(f).test(ctx); return { ok: r.ok, errorCode: r.errorCode, latencyMs: r.latencyMs, authenticated: r.authenticated, receivingData: r.receivingData, evidence: cleanEvidence(r.evidence) }; };
const viaObserve = (make: (f?: typeof fetch) => ProviderAdapter & { observe: (c: TestContext, i: string) => Promise<unknown> }) => async (ctx: TestContext, f?: typeof fetch) => { const r = (await make(f).observe(ctx, "NSE:NIFTY 50")) as { ok: boolean; errorCode?: string; latencyMs: number; observation?: unknown }; return { ok: r.ok, errorCode: r.errorCode ?? null, latencyMs: r.latencyMs, observation: r.observation ?? null }; };
const E = (env: Record<string, string | undefined>, k: string): string => env[k] ?? "";

export const CHECKS: readonly Check[] = [
  { id: "kite.profile+quote", provider: "Zerodha Kite Connect", endpoint: "GET https://api.kite.trade/user/profile, then GET /quote?i=NSE:NIFTY 50 (Connect plan only)", readOnly: true, cost: "No per-call cost (subscription)", rateLimit: "quote 1/s; other 10/s", licensing: "Market data under your Kite Connect subscription terms; not for redistribution unless your agreement allows it", expected: "authenticated; on a market day during the session receivingData true (exchange timestamp within 15 min)", env: ["TWINS_KITE_API_KEY", "TWINS_VERIFY_KITE_ACCESS_TOKEN", "TWINS_KITE_PLAN"],
    config: (e) => ({ plan: E(e, "TWINS_KITE_PLAN") === "connect" ? "connect" : "personal" }), secret: (e) => ({ api_key: E(e, "TWINS_KITE_API_KEY"), access_token: E(e, "TWINS_VERIFY_KITE_ACCESS_TOKEN") }), run: viaTest((f) => createKiteAdapter(f ? { fetch: f } : {})) },
  { id: "kite.observation", provider: "Zerodha Kite Connect", endpoint: "GET https://api.kite.trade/quote?i=NSE:NIFTY 50", readOnly: true, cost: "No per-call cost (subscription)", rateLimit: "quote 1/s", licensing: "As above", expected: "a canonical QUOTE observation; VALID during the session, STALE outside it", env: ["TWINS_KITE_API_KEY", "TWINS_VERIFY_KITE_ACCESS_TOKEN", "TWINS_KITE_PLAN"],
    config: (e) => ({ plan: E(e, "TWINS_KITE_PLAN") === "connect" ? "connect" : "personal" }), secret: (e) => ({ api_key: E(e, "TWINS_KITE_API_KEY"), access_token: E(e, "TWINS_VERIFY_KITE_ACCESS_TOKEN") }), run: viaObserve((f) => createKiteAdapter(f ? { fetch: f } : {})) },
  { id: "upstox.profile+quote", provider: "Upstox", endpoint: "GET https://api.upstox.com/v2/user/profile, then GET /v2/market-quote/quotes?instrument_key=NSE_INDEX|Nifty 50", readOnly: true, cost: "UNKNOWN (not stated in the docs read)", rateLimit: "standard APIs 50/s, 500/min, 2000/30 min", licensing: "Upstox terms; not verified", expected: "authenticated (is_active); the index key mapping is UNVERIFIED: a NOT_SUPPORTED quote means the key must be corrected from the instrument master", env: ["TWINS_VERIFY_UPSTOX_ACCESS_TOKEN"],
    config: () => ({ label: "verify" }), secret: (e) => ({ access_token: E(e, "TWINS_VERIFY_UPSTOX_ACCESS_TOKEN") }), run: viaTest((f) => createUpstoxAdapter(f ? { fetch: f, indexKeysConfirmed: true } : { indexKeysConfirmed: true }) /* R4.1: this explicitly authorised check is how the unconfirmed index key is first tried; the hub itself requests none until it is confirmed */) },
  { id: "upstox.observation", provider: "Upstox", endpoint: "GET https://api.upstox.com/v2/market-quote/quotes?instrument_key=NSE_INDEX|Nifty 50", readOnly: true, cost: "UNKNOWN", rateLimit: "as above", licensing: "Upstox terms; not verified", expected: "a canonical QUOTE observation dated by last_trade_time", env: ["TWINS_VERIFY_UPSTOX_ACCESS_TOKEN"],
    config: () => ({ label: "verify" }), secret: (e) => ({ access_token: E(e, "TWINS_VERIFY_UPSTOX_ACCESS_TOKEN") }), run: viaObserve((f) => createUpstoxAdapter(f ? { fetch: f, indexKeysConfirmed: true } : { indexKeysConfirmed: true }) /* R4.1: this explicitly authorised check is how the unconfirmed index key is first tried; the hub itself requests none until it is confirmed */) },
  { id: "dhan.profile", provider: "DhanHQ", endpoint: "GET https://api.dhan.co/v2/profile", readOnly: true, cost: "None", rateLimit: "non-trading 20/s", licensing: "Dhan terms; not verified", expected: "authenticated; dataPlan evidence; receivingData stays null by design", env: ["TWINS_VERIFY_DHAN_CLIENT_ID", "TWINS_VERIFY_DHAN_ACCESS_TOKEN"],
    config: (e) => ({ client_id: E(e, "TWINS_VERIFY_DHAN_CLIENT_ID") }), secret: (e) => ({ access_token: E(e, "TWINS_VERIFY_DHAN_ACCESS_TOKEN") }), run: viaTest((f) => createDhanAdapter(f ? { fetch: f } : {})) },
  { id: "fred.observation", provider: "FRED", endpoint: "GET https://api.stlouisfed.org/fred/series/observations?series_id=<TWINS_VERIFY_FRED_SERIES, default DGS10>&limit=1", readOnly: true, cost: "Free", rateLimit: "per-minute limit; 429 above it", licensing: "Per-series source notices apply; cite FRED", expected: "authenticated; receivingData true when the latest value is numeric", env: ["TWINS_VERIFY_FRED_API_KEY"],
    config: (e) => ({ label: "verify", series: E(e, "TWINS_VERIFY_FRED_SERIES") || "DGS10", region: "US" }), secret: (e) => ({ api_key: E(e, "TWINS_VERIFY_FRED_API_KEY") }), run: viaTest((f) => createFredAdapter(f ? { fetch: f } : {})) },
  { id: "telegram.getMe", provider: "Telegram Bot API", endpoint: "POST https://api.telegram.org/bot<token>/getMe", readOnly: true, cost: "Free", rateLimit: "not fixed in the docs", licensing: "Your bot", expected: "authenticated only: getMe never proves message delivery", env: ["TWINS_VERIFY_TELEGRAM_BOT_TOKEN"],
    config: () => ({ label: "verify", chat_ids: "0" }), secret: (e) => ({ bot_token: E(e, "TWINS_VERIFY_TELEGRAM_BOT_TOKEN") }), run: viaTest((f) => createTelegramAdapter(f ? { fetch: f } : {})) },
  { id: "telegram.webhookInfo", provider: "Telegram Bot API", endpoint: "POST https://api.telegram.org/bot<token>/getWebhookInfo", readOnly: true, cost: "Free", rateLimit: "not fixed in the docs", licensing: "Your bot", expected: "whether a webhook is set, pending update count, last error time (no URL is printed)", env: ["TWINS_VERIFY_TELEGRAM_BOT_TOKEN"],
    config: () => ({}), secret: (e) => ({ bot_token: E(e, "TWINS_VERIFY_TELEGRAM_BOT_TOKEN") }),
    run: async (ctx, f) => { const t0 = Date.now(); const r = await createTelegramClient({ token: ctx.secret["bot_token"] ?? "", signal: ctx.signal, maxAttempts: 1, ...(f ? { fetch: f } : {}) }).webhookInfo(); return r.ok ? { ok: true, latencyMs: Date.now() - t0, webhookSet: r.value.url.length > 0, pendingUpdateCount: r.value.pendingUpdateCount, lastErrorAt: r.value.lastErrorAt } : { ok: false, errorCode: r.code, latencyMs: Date.now() - t0 }; } },
  { id: "apify.me", provider: "Apify", endpoint: "GET https://api.apify.com/v2/users/me", readOnly: true, cost: "None (starts no run)", rateLimit: "250 000/min per user", licensing: "Apify terms", expected: "authenticated; nothing from the profile is kept", env: ["TWINS_VERIFY_APIFY_TOKEN"],
    config: () => ({ label: "verify", monthly_budget_usd: 0, daily_run_limit: 0 }), secret: (e) => ({ api_token: E(e, "TWINS_VERIFY_APIFY_TOKEN") }), run: viaTest((f) => createApifyAdapter(f ? { fetch: f } : {})) },
  { id: "openrouter.key", provider: "OpenRouter", endpoint: "GET https://openrouter.ai/api/v1/key", readOnly: true, cost: "Not billed as a completion", rateLimit: "per-IP burst limits", licensing: "OpenRouter terms", expected: "authenticated (the key's own limit/usage record; figures are not printed)", env: ["TWINS_VERIFY_OPENROUTER_API_KEY"],
    config: () => ({ label: "verify" }), secret: (e) => ({ api_key: E(e, "TWINS_VERIFY_OPENROUTER_API_KEY") }), run: viaTest((f) => createAiAdapter("openrouter", f ? { fetch: f } : {})) },
];
/** Paid operations are NOT implemented here. They need a separate explicit approval and go through the governed paths (AI governance with a budget reservation; approved Apify actors). */
export const PAID_CHECKS: readonly string[] = ["openrouter.completion", "apify.run"]; // D49: OpenRouter is the only AI gateway (direct OpenAI / Anthropic retired)

export interface VerifyDeps { env: Record<string, string | undefined>; out: (l: string) => void; err: (l: string) => void; fetch?: typeof fetch; now?: () => Date; writeFile?: (path: string, data: string) => void; exists?: (path: string) => boolean }
export async function runCli(argv: readonly string[], d: VerifyDeps): Promise<number> {
  const [cmd, check, ...rest] = argv;
  if (cmd === "plan") {
    d.out("R4 Gate B read-only checks. Nothing runs from this listing. Credential variables are shown by NAME with set/missing only.");
    for (const c of CHECKS) {
      const missing = c.env.filter((k) => !d.env[k]);
      d.out(`\n${c.id}  [${c.provider}]\n  endpoint:   ${c.endpoint}\n  read-only:  yes\n  cost:       ${c.cost}\n  rate limit: ${c.rateLimit}\n  licensing:  ${c.licensing}\n  expected:   ${c.expected}\n  credential: ${missing.length === 0 ? "variables set" : `CREDENTIAL_BLOCKED (missing: ${missing.join(", ")})`}`);
    }
    d.out(`\nPaid operations are not available in this tool (PAID_CALL_BLOCKED): ${PAID_CHECKS.join(", ")}.`);
    return 0;
  }
  if (cmd !== "run" || !check) { d.err("usage: provider-verify plan | provider-verify run <check> --authorise-read-only <check> [--out <file>]"); return 2; }
  if (PAID_CHECKS.includes(check)) { d.err(`PAID_CALL_BLOCKED: ${check} is a paid operation. It is not implemented here and needs a separate explicit approval through the governed path.`); return 3; }
  const c = CHECKS.find((x) => x.id === check);
  if (!c) { d.err(`unknown check: ${check.slice(0, 40)}`); return 2; }
  const ai = rest.indexOf("--authorise-read-only"), oi = rest.indexOf("--out"), outPath = oi >= 0 ? rest[oi + 1] : undefined;
  if (ai < 0 || rest[ai + 1] !== c.id) { d.err(`REFUSED: this makes an external call to ${c.provider} (${c.endpoint}). Re-run with --authorise-read-only ${c.id} to authorise exactly this read.`); return 3; }
  if (oi >= 0 && (!outPath || (d.exists ?? existsSync)(outPath))) { d.err("REFUSED: --out needs a path that does not exist yet (evidence is never overwritten)"); return 2; }
  const missing = c.env.filter((k) => !d.env[k]);
  if (missing.length) { d.err(`CREDENTIAL_BLOCKED: set ${missing.join(", ")} in this shell's environment (from a 0600 file; never paste a credential into a chat).`); return 3; }
  const now = d.now ?? (() => new Date()), ac = new AbortController(), timer = setTimeout(() => ac.abort(), 15_000), startedAt = now().toISOString();
  let secret: Record<string, string> = c.secret(d.env), outcome: Record<string, unknown>;
  try { outcome = await c.run({ config: c.config(d.env), secret, now, signal: ac.signal }, d.fetch); }
  catch { outcome = { ok: false, errorCode: "NETWORK" }; }
  finally { clearTimeout(timer); for (const k of Object.keys(secret)) secret[k] = ""; secret = {}; }
  const answered = outcome["errorCode"] !== "NETWORK" && outcome["errorCode"] !== "TIMEOUT";
  const record = { tool: "provider-verify", version: 1, check: c.id, provider: c.provider, endpoint: c.endpoint, readOnly: true, startedAt, finishedAt: now().toISOString(), kind: answered ? "REAL_PROVIDER_RESPONSE" : "NO_PROVIDER_RESPONSE", outcome };
  const text = JSON.stringify(record, null, 2);
  d.out(text);
  if (outPath) (d.writeFile ?? ((p: string, s: string) => writeFileSync(p, s, { mode: 0o600, flag: "wx" })))(outPath, `${text}\n`);
  return outcome["ok"] === true ? 0 : 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  enforceLiveTradingGuard("provider-verify");
  runCli(process.argv.slice(2), { env: process.env, out: (l) => process.stdout.write(`${l}\n`), err: (l) => process.stderr.write(`${l}\n`) }).then((code) => process.exit(code), () => process.exit(1));
}
