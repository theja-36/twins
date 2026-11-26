/**
 * LOCAL DEMO SEED (development only). Builds a small, clearly SYNTHETIC data set in a DISPOSABLE database so the frontend can be run and explored against the real API:
 * one administrator, two independent traders (each with an account, capital profile, risk policy, and a paper trade pipeline), signed-in passwords for the three users.
 * Every price comes from the FIXTURE price source used by the integration tests (no market data is invented as real). It reuses the integration-test fixtures, so it refuses to run
 * unless the CI target guard accepts the database (loopback, database `twins_ci`, TWINS_CI=1). It never touches staging or production.
 *   TWINS_CI=1 DATABASE_URL=postgresql://twins_ci:...@127.0.0.1:<port>/twins_ci npx tsx tests/dev/seed-local-demo.ts
 */
import { hashPassword } from "../../packages/auth/src/index";
import { configureRuntimeState, inMemoryStateSource } from "../../packages/runtime-state/src/index";
import { appendCapitalProfile, appendRiskPolicy, setRiskControl } from "../../packages/database/src/index";
import { ingestOutcomes } from "../../packages/outcomes/src/index";
import { writeFileSync } from "node:fs";
import { closeClients, db, demoSpecsFile, marketData, owner, pipeline, trade } from "../integration/support/tradingPipeline";

const PASSWORD = process.env["TWINS_DEMO_PASSWORD"] ?? "Demo-only-passw0rd-not-secret";
async function main(): Promise<void> {
  configureRuntimeState({ source: inMemoryStateSource(), ttlMs: 0, failureTtlMs: 0 }); // the seed process only: the real API reads the database controls
  const o = await owner(), hash = await hashPassword(PASSWORD);
  const person = async (email: string, name: string, role: "TRADER" | "ADMIN", userId?: string): Promise<string> => {
    await o.query("begin"); await o.query("select set_config('twins.privilege_door', 'open', true)");
    if (userId) await o.query("update users set email = $2, password_hash = $3, display_name = $4, role = $5, is_active = true where id = $1", [userId, email, hash, name, role]);
    else userId = (await o.query("insert into users (id, email, password_hash, display_name, role, is_active) values (gen_random_uuid(), $1, $2, $3, $4, true) returning id", [email, hash, name, role])).rows[0].id as string;
    await o.query("commit"); return userId;
  };
  await person("admin@twins.local", "Platform Admin", "ADMIN");
  const a1 = await pipeline(), b1 = await pipeline();                           // each first call creates the user, account, execution permission, capital profile and risk policy
  const a = { userId: a1.userId, accountId: a1.accountId }, b = { userId: b1.userId, accountId: b1.accountId };
  await person("asha@twins.local", "Asha (demo trader A)", "TRADER", a.userId); await person("bharat@twins.local", "Bharat (demo trader B)", "TRADER", b.userId);
  await trade(a1, "close");                                                     // A: a fully closed paper trade (outcome, P&L)
  const a2 = await pipeline(a); await trade(a2, "partial");                     // A: a partly exited, still-open trade
  await trade(b1, "open");                                                      // B: an independent open trade
  await ingestOutcomes(db, a.userId, 50); await ingestOutcomes(db, b.userId, 50);   // the outcome records of the closed trade (what the worker's learning cycle does), so Outcomes & Performance has real rows
  // Limits must be consistent with the decisions created below: a decision sized at the 2031 test clock (180 lots, 25% notional cap) has to pass the REAL-clock re-check at approval, so maxLots and the notional cap here leave room for it.
  // capital and risk limits in force TODAY (the fixture profiles above take effect in 2030 so the 2031 test clock sees them): the Capital & Risk screen shows these
  const yesterday = new Date(Date.now() - 86_400_000);
  for (const [who, total, avail, daily] of [[a, "2500000", "2100000", "50000"], [b, "2000000", "2000000", "25000"]] as const) {
    await appendCapitalProfile(db, who.userId, { accountId: who.accountId, totalCapital: total, availableCapital: avail, maxPositionNotionalPct: "25", effectiveFrom: yesterday, createdBy: "local-demo-seed" });
    await appendRiskPolicy(db, who.userId, { accountId: who.accountId, riskPercent: "1", maxRiskPerTrade: "15000", maxDailyLoss: daily, maxConcurrentPositions: 6, maxLots: 200, minRewardToRisk: "1.5", allowedUnderlyings: [], maxDrawdownPct: "10", maxPortfolioExposurePct: "60", maxCorrelatedRiskPct: "3", effectiveFrom: yesterday, createdBy: "local-demo-seed" });
  }
  // The decisions awaiting approval are created LAST, under the limits in force today, so their stored size is one the real API's fresh risk re-check reproduces. The API (a separate process) reads instrument specs from
  // TWINS_SPECS_FILE: the same synthetic instruments, dated so they are in force at the real clock (the integration fixtures are dated 2030 for the 2031 test clock).
  marketData.available = false;                                                 // the API approval path has no regime/quote provider: create these two under the same data availability so its fresh re-check reproduces their size
  const pa = await pipeline(a), pb = await pipeline(b);
  await setRiskControl(db, { scope: "USER", scopeKey: null, kind: "RESTRICTION", userId: b.userId }, { reason: "local demo: restriction set by the operator for illustration", actor: "owner@twins.local", actorKind: "OWNER", expiresAt: null });  // on trader B only, after the pending decisions exist: a restriction legitimately blocks approval, so trader A stays free to be approved
  // DEMO price snapshot (declared FIXTURE by the API: the price source is labelled everywhere it is used). One synthetic price per pending decision, stamped at the demo clock (TWINS_DEMO_CLOCK) so it is fresh when the demo API runs at that time.
  const asOf = new Date(Date.parse(process.env["TWINS_DEMO_CLOCK"] ?? "") || Date.now()).toISOString();
  writeFileSync(process.env["TWINS_DEMO_PRICES_OUT"] ?? ".local-demo/last-price.json", JSON.stringify({ format: "twins-last-price-v1", source: "DEMO-SYNTHETIC-FIXTURE", as_of: asOf, prices: Object.fromEntries([pa, pb].map((x) => [`NSE:${x.u}`, { price: 100, as_of: asOf }])) }, null, 1));
  writeFileSync(process.env["TWINS_DEMO_SPECS_OUT"] ?? ".local-demo/specs.json", JSON.stringify(demoSpecsFile("2020-01-01T00:00:00Z"), null, 1));
  console.log(JSON.stringify({ users: ["admin@twins.local", "asha@twins.local", "bharat@twins.local"], password: "(from TWINS_DEMO_PASSWORD or the default in this script)", traderA: a.userId, traderB: b.userId }));
}
main().then(() => closeClients().then(() => process.exit(0)), (e) => { console.error(e); void closeClients().then(() => process.exit(1)); });
