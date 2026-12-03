import { PROVIDER_REGISTRY, type ProviderDeclaration } from "../providerRegistry.js";
import type { Category, Classification, ProviderAdapter, ProviderManifest } from "./contract.js";
import { mockAdapter } from "./adapters/mock.js";

/**
 * The integration CATALOGUE: every source TWINS knows, each stating what the hub can really do with it. Entries derived from the provider registry are STATUS_ONLY: their credentials are deployment-level secrets or a login flow that is not
 * a form (Kite's daily login, host-managed keys), so the hub shows their real status and the exact external steps, and offers NO connect button. Only adapters that implement the contract (today: the test provider) are FULL.
 * Nothing is implied to be free or commercially permitted: `licensingNote` says what is known and leaves the rest as "not verified".
 */
const CATEGORY: Record<string, Category> = { PRICES: "MARKET_DATA", INSTRUMENTS: "MARKET_DATA", OPTIONS: "MARKET_DATA", NEWS: "NEWS", SENTIMENT: "NEWS", TELEGRAM: "TELEGRAM", CALENDAR: "ECONOMIC_DATA", MACRO: "ECONOMIC_DATA", REFERENCE: "ECONOMIC_DATA" };
const CLASS: Record<string, Classification> = { "kite-market-data": "LICENSED_SERVICE", "kite-instruments": "LICENSED_SERVICE", "kite-option-chain": "LICENSED_SERVICE", "dhan-option-chain": "THIRD_PARTY_SERVICE", "gdelt-news": "PUBLIC_DATA", "gdelt-sentiment": "PUBLIC_DATA", "fred-macro": "OFFICIAL_API", "nse-holidays": "INTERNAL", "index-constituents": "INTERNAL", "telegram-intake": "OFFICIAL_API", "telegram-user-capture": "OFFICIAL_API" };
const LICENSING: Record<string, string> = { "kite-market-data": "Market data requires a paid Kite Connect subscription (vendor page read 2026-10-31); verify current terms with the vendor.", "kite-instruments": "Requires a Kite Connect app; verify current terms with the vendor.", "kite-option-chain": "Requires a paid Kite Connect subscription; verify current terms with the vendor.", "dhan-option-chain": "Access requirements and commercial-use terms are not verified here.", "gdelt-news": "Public data with a strict request limit; commercial-use terms are not verified here.", "gdelt-sentiment": "Public data with a strict request limit; commercial-use terms are not verified here.", "fred-macro": "A free API key from the data owner; its terms of use apply and are not re-verified here.", "nse-holidays": "Supplied by the owner from official exchange notices.", "index-constituents": "Supplied by the owner; no free source publishes index weights.", "telegram-intake": "Telegram Bot API; the bot and its channels belong to the owner.", "telegram-user-capture": "Telegram API (TDLib) with the owner's own api_id, reading only channels the owner follows; channel owners' copyright applies and, under Telegram's AI terms, the content is never sent to AI models." };

function fromRegistry(d: ProviderDeclaration): ProviderManifest {
  const steps = [...(d.credentials.env.length ? [`Set ${d.credentials.env.join(", ")} in the deployment's host-only environment file (names only are shown here; values are never displayed).`] : []), ...(d.id.startsWith("kite") ? ["Complete the daily Kite login with scripts/ops/kite-login.ts (the owner does this in a browser).", "Use a Kite Connect plan that includes market data (TWINS_KITE_PLAN=connect)."] : []), ...(d.origin === "OWNER_FILE" ? ["Supply the CSV file through the exporter (see docs/twins/PROVIDERS.md)."] : []), "Run the provider process; its status then appears under Data Providers."];
  return { id: d.id, version: "registry", name: d.name, category: CATEGORY[d.domain] ?? "MARKET_DATA", classification: CLASS[d.id] ?? "THIRD_PARTY_SERVICE", hubSupport: "STATUS_ONLY", authMethod: "DEPLOYMENT", fields: [], capabilities: [], docUrl: d.docUrl, summary: d.fields.slice(0, 3).join("; "), externalSteps: steps, licensingNote: LICENSING[d.id] ?? "Terms are not verified here." };
}
export interface Catalogue { manifests: ProviderManifest[]; adapters: ReadonlyMap<string, ProviderAdapter> }
export function buildCatalogue(env: Record<string, string | undefined> = process.env, extraAdapters: readonly ProviderAdapter[] = []): Catalogue {
  const adapters = new Map<string, ProviderAdapter>();
  if (env["TWINS_INTEGRATIONS_TEST_PROVIDER"] === "true") adapters.set(mockAdapter.manifest.id, mockAdapter);
  for (const a of extraAdapters) adapters.set(a.manifest.id, a);
  const manifests = [...adapters.values()].map((a) => a.manifest), have = new Set(manifests.map((m) => m.id));
  for (const d of PROVIDER_REGISTRY) if (!have.has(d.id)) manifests.push(fromRegistry(d));
  return { manifests, adapters };
}
