/**
 * DEMO operator step (development only): runs the platform's own trade-management cycle (`monitorPositions`: stops, targets, exits, position and fill accounting) once against the DEMO database with the synthetic FIXTURE price in
 * `.local-demo/last-price.json`, re-stamped by this script at the demo clock. In a deployment this cycle is run by the platform, not by a user. Then it records outcomes (`ingestOutcomes`) for every user, as the learning cycle does.
 *   TWINS_CI=1 DATABASE_URL=<demo owner url> TWINS_DEMO_CLOCK=<ISO> npx tsx tests/dev/demo-monitor.ts <price>
 */
import { readFileSync } from "node:fs";
import { fileLastPriceProvider } from "../../packages/agents/src/index";
import { DEFAULT_EXECUTION_CONFIG, monitorPositions, priceProviderFrom } from "../../packages/execution/src/index";
import { ingestOutcomes } from "../../packages/outcomes/src/index";
import { configureRuntimeState, inMemoryStateSource } from "../../packages/runtime-state/src/index";
import { closeClients, db, evalDeps, owner } from "../integration/support/tradingPipeline";
import { writeFileSync } from "node:fs";

async function main(): Promise<void> {
  configureRuntimeState({ source: inMemoryStateSource(), ttlMs: 0, failureTtlMs: 0 });
  const price = Number(process.argv[2]); if (!Number.isFinite(price) || price <= 0) throw new Error("usage: demo-monitor.ts <price>");
  const file = ".local-demo/last-price.json", raw = JSON.parse(readFileSync(file, "utf8")) as { prices: Record<string, { price: number; as_of: string }>; as_of: string };
  const at = new Date(Date.parse(process.env["TWINS_DEMO_CLOCK"] ?? "") + 5_000);
  for (const k of Object.keys(raw.prices)) raw.prices[k] = { price, as_of: at.toISOString() }; raw.as_of = at.toISOString(); writeFileSync(file, JSON.stringify(raw, null, 1));
  const prices = priceProviderFrom(fileLastPriceProvider(file), "FIXTURE");
  const report = await monitorPositions({ eval: { ...evalDeps(), now: () => new Date(at.getTime() + 1_000) }, prices, config: { ...DEFAULT_EXECUTION_CONFIG, enabled: true, managementEnabled: true, maxPriceAgeSeconds: 3600 } });
  const o = await owner(); for (const u of (await o.query("select distinct user_id from paper_positions")).rows as Array<{ user_id: string }>) await ingestOutcomes(db, u.user_id, 50);
  console.log(JSON.stringify({ price, report }));
}
main().then(() => closeClients().then(() => process.exit(0)), (e) => { console.error(e); void closeClients().then(() => process.exit(1)); });
