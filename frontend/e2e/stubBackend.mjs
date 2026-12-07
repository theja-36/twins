// A stub of the TWINS API for the Playwright run: synthetic users and data only, in memory, no network beyond localhost.
// It mirrors the VERIFIED backend behaviour the frontend depends on (docs/frontend/contracts-verification.md):
//  - login: 401 "invalid credentials"; after 5 failures per email: 403 "too many attempts" even for the right password
//  - /auth/me and /auth/logout need the Bearer session token; an ADMIN has no private permission, so every private route answers 404
//  - error body { error, message, reasons }
// It also records every request it receives (GET /__log) so tests can prove the BFF never forwards a cookie, the service key or a browser header.
import http from "node:http";
import { randomBytes, randomUUID } from "node:crypto";
import * as CI from "../../packages/quant/dist/chartIndicators.js";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

const USERS = {
  "trader@example.test": { password: "trader-pass-123", user: { id: "11111111-1111-4111-8111-111111111111", email: "trader@example.test", displayName: "Alex Rao", role: "TRADER", isActive: true } },
  "admin@example.test": { password: "admin-pass-123", user: { id: "22222222-2222-4222-8222-222222222222", email: "admin@example.test", displayName: "Priya Nair", role: "ADMIN", isActive: true }, superAdmin: true, verified: true },
};
// Learning & Insights scenarios: one TRADER per scenario, so no global state is shared between parallel tests. The base data is a real-output sample (e2e/fixtures/analytics.sample.json: synthetic FIXTURE data, test-only).
const SAMPLE = JSON.parse(readFileSync(new URL("./fixtures/analytics.sample.json", import.meta.url), "utf8"));
const SCENARIO = { "stale@example.test": "stale", "empty@example.test": "empty", "partial@example.test": "partial", "broken@example.test": "broken", "capital@example.test": "capital" };
for (const [email, name] of Object.entries(SCENARIO)) USERS[email] = { password: `${name}-pass-123`, user: { id: `4444444${Object.keys(SCENARIO).indexOf(email)}-4444-4444-8444-444444444444`, email, displayName: `${name} trader`, role: "TRADER", isActive: true } };
// D25: an administrator who sees the "broken" scenario (the Candidate Explorer and registry are administrator screens now)
USERS["adminbroken@example.test"] = { password: "adminbroken-pass-123", user: { id: "44444449-4444-4444-8444-444444444499", email: "adminbroken@example.test", displayName: "adminbroken admin", role: "ADMIN", isActive: true } }; SCENARIO["adminbroken@example.test"] = "broken";
USERS["adminempty@example.test"] = { password: "adminempty-pass-123", user: { id: "44444449-4444-4444-8444-444444444498", email: "adminempty@example.test", displayName: "adminempty admin", role: "ADMIN", isActive: true } }; SCENARIO["adminempty@example.test"] = "empty";
// Stage 09.9: three trade-management traders (state is per email, so parallel tests never share it): mg1 exits, mg2 moves stops and cancels, mg3 has NO fresh price.
for (const [i, e] of ["mg1", "mg2", "mg3"].entries()) USERS[`${e}@example.test`] = { password: `${e}-pass-123`, user: { id: `5555555${i}-5555-4555-8555-555555555555`, email: `${e}@example.test`, displayName: `${e} trader`, role: "TRADER", isActive: true } };
// Stage 10.2: Integration Hub traders (state per email): hub1 and hub2 run journeys in parallel; nostore has NO secure credential storage configured.
// account settings: an ADMINISTRATOR whose password the browser test changes (restored on __reset); D47: only administrators have a password
const PW_USER = () => ({ password: "pw1-pass-1234567", user: { id: "9b9b9b90-9b9b-49b9-89b9-9b9b9b9b9b9b", email: "pw1@example.test", displayName: "pw1 admin", role: "ADMIN", isActive: true }, ownerAdmin: null });
USERS["pw1@example.test"] = PW_USER();
// D38: the password-recovery browser test changes this ADMINISTRATOR's password; /__reset restores it (like pw1 above)
const RECOVER_USER = () => ({ password: "recover-pass-1234567", user: { id: "9d9d9d90-9d9d-49d9-89d9-9d9d9d9d9d9d", email: "recover@example.test", displayName: "recover admin", role: "ADMIN", isActive: true }, verified: true });
USERS["recover@example.test"] = RECOVER_USER();
// D47: the account-panel browser test's own trader (ending "every other session" must not end other specs' sessions), and a trader from before 0075 who has no Access Code yet
USERS["acct@example.test"] = { password: null, user: { id: "9e9e9e90-9e9e-49e9-89e9-9e9e9e9e9e9e", email: "acct@example.test", displayName: "acct trader", role: "TRADER", isActive: true }, verified: true };
USERS["legacy@example.test"] = { password: "legacy-pass-1234567", user: { id: "9f9f9f90-9f9f-49f9-89f9-9f9f9f9f9f9f", email: "legacy@example.test", displayName: "Lena Legacy", role: "TRADER", isActive: true }, noCode: true };
USERS["tgchan@example.test"] = { password: "tgchan-pass-123", user: { id: "9c9c9c90-9c9c-49c9-89c9-9c9c9c9c9c9c", email: "tgchan@example.test", displayName: "tgchan admin", role: "ADMIN", isActive: true } };
for (const [i, e] of ["hub1", "hub2", "nostore"].entries()) USERS[`${e}@example.test`] = { password: `${e}-pass-123`, user: { id: `6666666${i}-6666-4666-8666-666666666666`, email: `${e}@example.test`, displayName: `${e} admin`, role: "ADMIN", isActive: true } }; // D25: the intelligence tools are an administrator's
// R4.1: signin1..3 see a connectable Kite (provider sign-in) in the hub catalogue; nothing here contacts Zerodha: the "provider" is this stub and every value is synthetic.
for (const [i, e] of ["intel1", "intel2", "intel3"].entries()) USERS[`${e}@example.test`] = { password: `${e}-pass-123`, user: { id: `8a8a8a8${i}-8a8a-48a8-88a8-8a8a8a8a8a8a`, email: `${e}@example.test`, displayName: `${e} admin`, role: "ADMIN", isActive: true } }; // D25: the intelligence tools are an administrator's
// Step 15: regime1 sees the captured real output of acceptance workflow 7 (a version with an enforced regime rule, REGIME_EXCLUDED / REGIME_UNKNOWN findings). SYNTHETIC, FIXTURE.
USERS["regime1@example.test"] = { password: "regime1-pass-123", user: { id: "8a8a8a8f-8a8a-48a8-88a8-8a8a8a8a8a8a", email: "regime1@example.test", displayName: "regime1 admin", role: "ADMIN", isActive: true } };
for (const [i, e] of ["quant1", "quant2", "quant3"].entries()) USERS[`${e}@example.test`] = { password: `${e}-pass-123`, user: { id: `7979797${i}-7979-4797-8797-797979797979`, email: `${e}@example.test`, displayName: `${e} admin`, role: "ADMIN", isActive: true } }; // D25: the intelligence tools are an administrator's
for (const [i, e] of ["signin1", "signin2", "signin3"].entries()) USERS[`${e}@example.test`] = { password: `${e}-pass-123`, user: { id: `7878787${i}-7878-4787-8787-787878787878`, email: `${e}@example.test`, displayName: `${e} trader`, role: "TRADER", isActive: true } };
// the cross-site provider-return tests (each its own account, so their connections do not meet)
for (const [i, e] of ["signin4", "signin5", "signin6", "signin7"].entries()) USERS[`${e}@example.test`] = { password: `${e}-pass-123`, user: { id: `7575757${i}-7575-4757-8757-757575757575`, email: `${e}@example.test`, displayName: `${e} trader`, role: "TRADER", isActive: true } };
const KITE_STEPS = ["In the Kite developer console, set your app's redirect URL to the address shown below.", "Store the API secret.", "Choose Sign in with Kite and log in on Zerodha's page (password and TOTP are entered there, never here).", "Zerodha sends you back here and the hub exchanges the one-time token for today's access token."];
const hint4 = (v) => (typeof v === "string" && v.length >= 24 ? v.slice(-4) : "");
const nextSixIst = () => { const ist = Date.now() + 19_800_000, day = ist - (ist % 86_400_000), cut = day + 21_600_000; return new Date((cut > ist ? cut : cut + 86_400_000) - 19_800_000).toISOString(); };
// R4: mdv1 has a Kite and an Upstox connection (seeded on first hub call); readiness1/2 have none.
for (const [i, e] of ["mdv1", "readiness1", "readiness2", "mdv2" /* seeded Kite and Upstox connections for the hub-experience spec */].entries()) USERS[`${e}@example.test`] = { password: `${e}-pass-123`, user: { id: `7777777${i}-7777-4777-8777-777777777777`, email: `${e}@example.test`, displayName: `${e} trader`, role: "TRADER", isActive: true } };
for (const [i, e] of ["news1", "news2", "tgf1", "tgf2", "ai1", "ai2", "exp1", "exp2", "web1", "web2"].entries()) USERS[`${e}@example.test`] = { password: `${e}-pass-123`, user: { id: `7777777${i}-7777-4777-8777-777777777777`, email: `${e}@example.test`, displayName: `${e} admin`, role: "ADMIN", isActive: true }, ...(e === "ai1" || e === "exp1" ? { superAdmin: true } : {}) }; // D25: the intelligence tools are an administrator's; D49: ai1 and exp1 act as the platform owner (THE OpenRouter connection is the owner's)
USERS["lc1@example.test"] = { password: "lc1-pass-123", user: { id: "7777777a-7777-4777-8777-777777777777", email: "lc1@example.test", displayName: "lc1 admin", role: "ADMIN", isActive: true } }; // 21 Nov 2026: the source lifecycle browser test
for (const [i, e] of ["mkt1", "mkt2"].entries()) USERS[`${e}@example.test`] = { password: `${e}-pass-123`, user: { id: `8888888${i}-8888-4888-8888-888888888888`, email: `${e}@example.test`, displayName: `${e} admin`, role: "ADMIN", isActive: true } }; // D25: the intelligence tools are an administrator's
const PROVIDERS = { "mock-test": { name: "Test provider (simulated)", secret: "api_key" }, kite: { name: "Zerodha Kite Connect", secret: "access_token" }, upstox: { name: "Upstox", secret: "access_token" }, "telegram-intake": { name: "Telegram bot (message intake)", secret: "bot_token" }, "fred-macro": { name: "FRED economic data (St. Louis Fed)", secret: "api_key" }, openai: { name: "OpenAI", secret: "api_key" }, anthropic: { name: "Anthropic", secret: "api_key" }, openrouter: { name: "OpenRouter", secret: "api_key" }, /* 0116 */ "upstox-analytics": { name: "Upstox (Analytics Token)", secret: "analytics_token" }, "dhan-data": { name: "Dhan (market data)", secret: "access_token" } };
// The hub's configuration rules, as the real control plane applies them: every SUPPLIED value must be valid (cfgOk names the first bad one), and a configuration is COMPLETE only when every required setting is present (cfgDone).
const CFG = { kite: { api_key: /^[A-Za-z0-9]{6,64}$/, plan: /^(personal|connect)$/ }, "telegram-intake": { label: /^[A-Za-z0-9 _.-]{1,60}$/, chat_ids: /^-?[0-9]{1,20}(,-?[0-9]{1,20}){0,19}$/ }, "fred-macro": { label: /^[A-Za-z0-9 _.-]{1,60}$/, series: /^[A-Z0-9_]{2,30}(,[A-Z0-9_]{2,30}){0,9}$/, region: /^[A-Z]{2,4}$/ }, /* 0116 */ "upstox-analytics": { label: /^[A-Za-z0-9 _.-]{1,60}$/, token_generated_on: /^20[2-9][0-9]-[01][0-9]-[0-3][0-9]$/ }, "dhan-data": { client_id: /^[0-9]{4,20}$/ } };
const cfgRules = (pid) => CFG[pid] ?? { label: /^[A-Za-z0-9 _.-]{1,60}$/ };
const cfgOk = (pid, c) => { if (typeof c !== "object" || c === null || Array.isArray(c)) return "config"; const rules = cfgRules(pid); for (const [k, v] of Object.entries(c)) { if (k === "mode" && pid === "mock-test") { if (!["healthy", "no-data"].includes(v)) return k; continue; } if (!rules[k] || typeof v !== "string" || !rules[k].test(v)) return k; } return null; };
const cfgDone = (pid, c) => Object.keys(cfgRules(pid)).every((k) => typeof c[k] === "string" && c[k] !== "");
const AI_IDS = ["openai", "anthropic", "openrouter"];
const credKind = (pid, v) => (pid === "telegram-intake" ? (/^[0-9]{5,15}:[A-Za-z0-9_-]{30,60}$/.test(v) ? (v.startsWith("111111111:") ? "valid" : v.startsWith("222222222:") ? "expired" : "wrong") : "bad") : pid === "fred-macro" ? (/^[a-z0-9]{32}$/.test(v) ? (v.startsWith("a") ? "valid" : "wrong") : "bad") : ["openai", "anthropic", "openrouter"].includes(pid) ? (/^[A-Za-z0-9_-]{20,300}$/.test(v) ? (v.startsWith("sk-good") ? "valid" : "wrong") : "bad") : v.split("-")[0]);
const hubState = new Map(), hubCalls = [];
// 0116: the market-data source choice per user (KITE when never chosen). SYNTHETIC: an administrator stands in for the market feed owner; UPSTOX needs a switched-on, proven Upstox connection
// and DHAN a switched-on, proven Dhan connection (its token: 24 hours from when it was stored; the real schedule renews it, this stub does not).
const sourceChoice = new Map();
/** One year after a YYYY-MM-DD day, at 00:00 IST (the real control plane's DOCUMENTED_VALIDITY rule). */
const upstoxExpiry = (ymd) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd ?? "") ?? [null, String(new Date().getUTCFullYear()), String(new Date().getUTCMonth() + 1).padStart(2, "0"), String(new Date().getUTCDate()).padStart(2, "0")]; return new Date(Date.UTC(Number(m[1]) + 1, Number(m[2]) - 1, Number(m[3])) - 330 * 60_000).toISOString(); };
// ── R4: provider readiness and market-data verification over the REAL service output (e2e/fixtures/r4.sample.json, captured by tests/integration/integrations/r4MarketDataChecks.test.ts with
// R4_CAPTURE=1; its providers were OFFLINE fakes, so every price and time in it is SYNTHETIC). A user whose e-mail starts with "mdv" has one Kite and one Upstox connection with a stored credential.
const R4 = JSON.parse(readFileSync(new URL("./fixtures/r4.sample.json", import.meta.url), "utf8"));
// ── R5: the Quant Lab over REAL quant-service output (e2e/fixtures/r5.sample.json, captured by tests/integration/quant/r5QuantResearch.test.ts with R5_CAPTURE=1). Its bars are SYNTHETIC and labelled
// FIXTURE. This stub keeps the real rules that matter in a browser (strict shapes, the lifecycle edges a person may take, queued -> running -> completed) and replays the captured run result.
const R5 = JSON.parse(readFileSync(new URL("./fixtures/r5.sample.json", import.meta.url), "utf8"));
const inboxCalls = [], reassignments = [], reassignCalls = [], quantState = new Map(), quantCalls = [], choiceCalls = [], traderPolicies = new Map(), traderActive = new Map(), traderCalls = [], traderEvents = [] /* D51: the audit trail of trader events (SYNTHETIC), newest last */, traderGroups = new Map(), invitations = new Map();
// D34-D38: synthetic onboarding state (see the public handlers). The stub's own first administrator is the platform owner, so the setup starts CLOSED; /__setup/open reopens it for a test.
const setupState = { open: false, code: "", attempts: 0 }, accountRequests = new Map(), resets = new Map(), outbox = [], traderFailures = new Map();
// D43-D45: the mail channel the stub reports (the real local instance writes to a LOCAL_OUTBOX; /__mail/channel switches it for a test). A local outbox is never reported as delivered.
const mailState = { channel: "LOCAL_OUTBOX" };
const CROCK = "0123456789ABCDEFGHJKMNPQRSTVWXYZ", newCode = () => Array.from({ length: 4 }, () => Array.from({ length: 4 }, () => CROCK[randomBytes(1)[0] % 32]).join("")).join("-");
const norm = (c) => String(c ?? "").toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1"), sixDigits = () => String(randomBytes(3).readUIntBE(0, 3) % 1_000_000).padStart(6, "0");
const normTid = (t) => { let x = String(t).toUpperCase().replace(/[\s-]/g, ""); if (x.startsWith("TRD")) x = x.slice(3); return x.length === 8 ? `TRD-${x.slice(0, 4)}-${x.slice(4)}` : null; };
const normAid = (t) => { let x = String(t ?? "").toUpperCase().replace(/[\s-]/g, ""); if (x.startsWith("ADM")) x = x.slice(3); return x.length === 8 ? `ADM-${x.slice(0, 4)}-${x.slice(4)}` : null; };
const idPart = (id, a, b) => id.slice(a, b).toUpperCase().replace(/[ILOU]/g, "7");
/** A stub account's Admin ID (administrators) and Trader ID (traders): stored when issued, otherwise derived from the account id (synthetic). */
const adminIdOf = (rec) => rec?.adminId ?? (rec ? `ADM-${idPart(rec.user.id, 0, 4)}-${idPart(rec.user.id, 4, 8)}` : null);
const traderIdOf = (rec) => rec.traderId ?? `TRD-${idPart(rec.user.id, 0, 4)}-${idPart(rec.user.id, 4, 8)}`;
const ownerOf = (rec) => rec.ownerAdmin ?? "admin@example.test"; // every seeded trader belongs to the platform owner
const newAccess = () => Array.from({ length: 6 }, () => Array.from({ length: 4 }, () => CROCK[randomBytes(1)[0] % 32]).join("")).join("-");
/** D43/D47: every seeded trader has an Access Code (deterministic from the account id, SYNTHETIC); one issued by an approval or a reissue replaces it; a trader marked noCode has none yet. */
const seededCode = (id) => { const h = createHash("sha256").update(`stub-access:${id}`).digest(); return Array.from({ length: 6 }, (_, g) => Array.from({ length: 4 }, (_, i) => CROCK[h[g * 4 + i] % 32]).join("")).join("-"); };
const accessOf = (rec) => (rec.accessCode ?? (rec.noCode ? null : seededCode(rec.user.id)));
const issuedAtOf = (rec) => (rec.accessCodeIssuedAt ?? (rec.noCode ? null : T0));
const newTraderId = () => { for (;;) { const c = `TRD-${Array.from({ length: 4 }, () => CROCK[randomBytes(1)[0] % 32]).join("")}-${Array.from({ length: 4 }, () => CROCK[randomBytes(1)[0] % 32]).join("")}`; if (!Object.values(USERS).some((u) => u.traderId === c)) return c; } };
// R5 (continued): signal histories, the data centre, opportunity validation and learning over REAL service output (e2e/fixtures/r5b.*.json, captured by tests/integration/quant with R5_CAPTURE=1).
// The content is SYNTHETIC and labelled FIXTURE. intel2@example.test starts with the captured strategy, links, learning report and an UNDECIDED suspension proposal; every other trader starts empty.
const KN = JSON.parse(readFileSync(new URL("./fixtures/r5k.knowledge.json", import.meta.url), "utf8")), TG = JSON.parse(readFileSync(new URL("./fixtures/r6.telegram.json", import.meta.url), "utf8")); // D32: real service output (synthetic history, labelled FIXTURE)
const R15 = JSON.parse(readFileSync(new URL("./fixtures/r15.regime.sample.json", import.meta.url), "utf8"));
const SIG = JSON.parse(readFileSync(new URL("./fixtures/r5b.signals.sample.json", import.meta.url), "utf8")), LRN = JSON.parse(readFileSync(new URL("./fixtures/r5b.learning.sample.json", import.meta.url), "utf8")), DAT = JSON.parse(readFileSync(new URL("./fixtures/r5b.data.sample.json", import.meta.url), "utf8"));
const intelState = new Map(), platformState = { datasets: [], instruments: [], fees: [], options: [], sizingTerms: [], contractMaster: null };
const intelFresh = () => ({ sets: [], replays: [], terms: [], fees: [], options: [], reviews: new Map(), rolledBack: null, models: [], pubs: [] });
const Q_NEXT = { RESEARCH: ["CANDIDATE", "RETIRED"], CANDIDATE: ["VALIDATION_PENDING", "RESEARCH", "RETIRED"], VALIDATION_PENDING: ["CANDIDATE", "REJECTED", "RETIRED"], VALIDATED: ["APPROVED_FOR_PAPER", "REJECTED", "RETIRED"], REJECTED: ["RESEARCH", "RETIRED"], APPROVED_FOR_PAPER: ["SUSPENDED", "RETIRED"], SUSPENDED: ["APPROVED_FOR_PAPER", "RETIRED"], RETIRED: [] };
// Full-platform audit (25 Nov 2026): the captured r4.sample.json predates the readiness `dependents` field. The Kite entry below is a copy of the server's STATIC map in
// apps/api/src/integrations/readiness.ts (not provider data), so the hub's "What depends on …" panel is exercised in the browser.
const R4_DEPENDENTS = {
  kite: { agents: ["instrument-verification-v1", "technical-structure-v1", "price-action-v1", "liquidity-v1", "options-risk-v1", "historical-pattern-v1"], aiAgents: ["options-explanation"],
    pipelines: ["Owner market feed refresh (price bars, last price, instrument reference)", "Option data refresh (quotes, option quotes, chain with open interest)", "Opportunity scanner (opportunity_queue)", "Contract choice for index candidates (D22)", "Paper fills, marks, exits and stop moves (worker management loop and the API price source)", "Market data verification (hub)"],
    screens: ["/integrations", "/opportunities", "/research", "/paper", "/portfolio"], gate: "The feed owner's daily Kite sign-in (the token ends 06:00 IST) and a press of the refresh buttons; the files are re-read by the worker and the API",
    ifUnavailable: "No price bars, quotes or option data: the scanner finds nothing, the six market agents report UNAVAILABLE, and a paper order cannot fill (a fill needs a price under 60 seconds old)." },
};
const R4_NO_FACTS = { connections: 0, credentialMissing: false, summary: null, provenance: null, auth: null, connectivity: null, ingestion: null, lastSuccessfulTestAt: null, lastDataAt: null, dataFreshness: "NEVER", lastErrorCode: null, evidence: null, lastCheckAt: null, lastCheckVerdict: null };
const mdvChecks = new Map();
// Stage 10.4: in-memory News Source Manager state per user (connections, approvals, runs). Rules mirrored from the backend: UNKNOWN licence blocks collection until an ADMIN approves; one open approval per subject; same idempotency key = same run.
const newsState = new Map(), newsCalls = [], panelState = new Map(), panelCalls = [], aiCalls = [];
// Web Intelligence (Crawlee): per-administrator website sources, rule versions and crawl jobs. A stub: "Crawl now" records a job that the next read shows as finished (the real worker path is proven in tests/integration/webintel).
const webState = new Map(), webCalls = [], webFetchRefusals = [];
// ADR-030: the platform-wide Telegram channel registry (in memory) and what the capture client last said
const tgChannels = new Map(), tgCalls = []; let tgCapture = { authorizationState: "NOT_CONNECTED", floodWaitUntil: null, lastErrorCode: null, clientVersion: null, channelsWatched: 0, lastSeenAt: null };
// 0080: the owner's website governance policy (global, like the database row); web1 plays the platform owner
const webGov = { requireSecondAdmin: true, version: 1, changeReason: "initial policy (migration 0080)", updatedAt: "2031-01-06T04:00:00.000Z", updatedBy: null, history: [{ version: 1, requireSecondAdmin: true, changeReason: "initial policy (migration 0080)", changedAt: "2031-01-06T04:00:00.000Z", changedBy: null }] };
const ref8 = (id) => (id ? String(id).slice(0, 8) : null);
/** An approval as the viewer may see it: "you" or a short reference for who decided and who revoked (0080), never the full id. */
/** 0081: the reviewed terms of a website terms approval, as a summary (never the text) */
const evSummary = (e, viewer) => (e ? { id: e.id, approvalId: e.approvalId, sourceUrl: e.sourceUrl, termsSha256: e.termsSha256, termsVersion: e.termsVersion, reviewedAt: e.reviewedAt, recordedAt: e.recordedAt, recordedBySelf: e.recordedBy === viewer.id, recordedByRef: ref8(e.recordedBy), chars: e.termsText.length } : null);
const apView = (a, viewer) => ({ ...Object.fromEntries(Object.entries(a).filter(([k]) => !["owner", "decidedBy", "revokedBy", "evidenceFull"].includes(k))), decidedBySource: a.decidedBySource ?? (a.status === "PENDING" ? null : "RECORDED"), evidence: evSummary(a.evidenceFull, viewer), decidedBySelf: !!a.decidedBy && a.decidedBy === viewer.id, decidedByRef: ref8(a.decidedBy), revokedBySelf: !!a.revokedBy && a.revokedBy === viewer.id, revokedByRef: ref8(a.revokedBy) });
/** A rule version as the viewer may see it (0080: its website, who proposed and decided it). */
const verView = (v, viewer, s) => ({ ...Object.fromEntries(Object.entries(v).filter(([k]) => !["createdBy", "decidedBy"].includes(k))), createdBySelf: v.createdBy === viewer.id, decidedBySelf: !!v.decidedBy && v.decidedBy === v.createdBy, decidedByRef: ref8(v.decidedBy), siteStartUrl: v.siteStartUrl ?? s.startUrl, siteAllowedDomains: v.siteAllowedDomains ?? s.allowedDomains, stale: (v.status === "DRAFT" || v.status === "APPROVED") && (v.siteStartUrl ?? s.startUrl) !== s.startUrl });
const STUB_TERMS_TEXT = "TERMS OF USE (stub). You may read this site. Automated collection of headlines, links and short excerpts for research is permitted when robots.txt is respected and requests are spaced out.";
const WT = "2031-01-06T04:00:00.000Z", wid = (u, n) => `${u.email.startsWith("web2") ? "7778" : "7777"}${String(n).padStart(4, "0")}-0000-4000-8000-000000000${String(n).padStart(3, "0")}`;
const webRules = (start) => ({ schema: 1, discovery: { mode: "LISTING", startUrls: [start], linkSelector: "a.story", maxArticlesPerRun: 30, recheckHours: 24 }, fetch: { mode: "HTTP" }, extract: { title: [{ from: "meta", selector: "og:title" }], publishedAt: [{ from: "meta", selector: "article:published_time" }], summary: [{ from: "meta", selector: "description" }] }, metadata: [], validation: { minTitleChars: 10, minBodyChars: 0, maxAgeDays: null }, politeness: { requestsPerMinute: 12, maxConcurrency: 1 } });
const webJob = (u, n, src, ver, o = {}) => ({ id: wid(u, n), instanceId: src, ruleVersionId: ver, trigger: "MANUAL", idempotencyKey: `stub-key-${n}`, replayOf: null, status: "COMPLETED", outcome: "SUCCEEDED", attemptCount: 1, maxAttempts: 4, availableAt: WT, enqueuedAt: null, leaseExpiresAt: null, finishedAt: WT, lastError: null, lastRunId: null, stats: { inserted: 3, duplicates: 0, rejected: 0, requests: 6, bytes: 24576, durationMs: 3100, pagesFetched: 5 }, createdAt: WT, updatedAt: WT, ...o });
const webOf = (u) => webState.get(u.email) ?? webState.set(u.email, (() => {
  const S1 = wid(u, 1), S2 = wid(u, 2), S3 = wid(u, 3), V1 = wid(u, 11), V2 = wid(u, 12), n = { next: 100 };
  // Phase 3 / 3.1: the evidence class as the API decides it, from the start page's domain (packages/agents/src/ledgerNews.ts OFFICIAL_DOMAINS), never from the name
  const OFFICIAL = ["pib.gov.in", "rbi.org.in", "sebi.gov.in", "nseindia.com", "bseindia.com", "mospi.gov.in", "finmin.gov.in", "dea.gov.in", "cbic-gst.gov.in", "incometaxindia.gov.in"];
  const evidenceClass = (start) => { const h = new URL(start).hostname; return OFFICIAL.some((d) => h === d || h.endsWith(`.${d}`)) ? "OFFICIAL" : "UNVERIFIED"; };
  const src = (id, name, start, o = {}) => ({ id, name, evidenceClass: evidenceClass(start), adminState: "ENABLED", configState: "CONFIGURED", ingestionState: "RECEIVING", qualityState: "OK", connectivityState: "CONNECTED", disconnected: false, lastErrorCode: null, startUrl: start, allowedDomains: [new URL(start).hostname], frequencyMinutes: 60, keywords: null, lastTest: { at: WT, ok: true, errorCode: null, check: "REACHED", httpStatus: null }, ...o });
  // Phase 1 (21 Nov): a website's terms approval names the website it is for; S3 is a new website whose connection test failed (robots.txt answered 403) and whose terms are not reviewed yet
  const termsAp = (id, inst, start) => ({ id, owner: u.id, instanceId: inst, kind: "LICENCE", subject: "web-crawl", permittedInput: { startUrl: start, allowedDomains: [new URL(start).hostname], connectionName: "stub", termsUrl: `${new URL(start).origin}/terms` }, outputMap: {}, maxItems: null, maxCostUsd: null, timeoutSecs: null, status: "APPROVED", requestedAt: WT, decidedAt: WT, note: "terms allow automated collection of headlines", decidedBy: `${String(u.id).slice(0, 4)}2nd-admin`, revokedAt: null, revokedBy: null, revocationReason: null, evidenceFull: { id: `${id.slice(0, 30)}eeeeee`, approvalId: id, sourceUrl: `${new URL(start).origin}/terms`, termsText: STUB_TERMS_TEXT, termsSha256: createHash("sha256").update(STUB_TERMS_TEXT).digest("hex"), termsVersion: "Last updated 1 Jan 2031", reviewedAt: WT, recordedAt: WT, recordedBy: `${String(u.id).slice(0, 4)}2nd-admin` } });
  const ver = (id, start, o = {}) => ({ id, version: 1, status: "APPROVED", rules: webRules(start), rulesSha256: "ab".repeat(32), baseline: { listingLinks: 3, found: { title: true, publishedAt: true }, skeletonSha256: null }, note: "first rules", basedOnVersion: null, createdAt: WT, decidedAt: WT, decisionNote: null, supersededAt: null, decidedBySelf: true, ...o });
  return { n, owner: u.id, sources: [src(S1, "Exchange notices", "https://www.example.org/notices/"), src(S2, "Regulator circulars", "https://www.example.net/circulars/"), src(S3, "Market news", "https://www.example.com/markets/", { adminState: "DISABLED", connectivityState: "UNKNOWN", ingestionState: "NONE", qualityState: "UNKNOWN", lastErrorCode: "PERMISSION_DENIED", lastTest: { at: WT, ok: false, errorCode: "PERMISSION_DENIED", check: "ROBOTS_REFUSED", httpStatus: "403" } })],
    versions: { [S1]: [ver(V1, "https://www.example.org/notices/")], [S2]: [ver(V2, "https://www.example.net/circulars/")], [S3]: [] },
    state: { [S1]: { hold: "NONE", holdDetail: null }, [S2]: { hold: "STRUCTURE_CHANGED", holdDetail: "LISTING_HAS_NO_LINKS" }, [S3]: { hold: "NONE", holdDetail: null } },
    approvals: [termsAp(wid(u, 31), S1, "https://www.example.org/notices/"), termsAp(wid(u, 32), S2, "https://www.example.net/circulars/")],
    jobs: [webJob(u, 21, S1, V1), webJob(u, 22, S1, V1, { status: "DEAD_LETTER", outcome: "RATE_LIMITED", attemptCount: 4, lastError: "RATE_LIMITED", stats: {} }), webJob(u, 23, S2, V2, { outcome: "STRUCTURE_CHANGED", stats: { inserted: 0, requests: 2, bytes: 2048, durationMs: 400, pagesFetched: 2 } })] };
})()).get(u.email);
const AI_TASKS = ["RESEARCH_SUMMARY", "NEWS_CLASSIFICATION", "SENTIMENT", "EVENT_EXTRACTION", "MARKET_COMMENTARY", "STRATEGY_EXPLANATION", "DECISION_EXPLANATION", "GENERAL_ASSISTANT", "INTEGRATION_DIAGNOSIS", "TELEGRAM_EXTRACTION", "SIGNAL_CLASSIFICATION", "NEWS_SUMMARY", "CHALLENGER_EXPLANATION", "OPTIONS_EXPLANATION", "LEARNING_EXPLANATION"];
// D49: the directive's agents (label, allowance, request-ceiling class) and its initial budget policy
const AI_AGENT = { TELEGRAM_EXTRACTION: ["Telegram extraction", 1.5], SIGNAL_CLASSIFICATION: ["Signal classification", 0.75], NEWS_CLASSIFICATION: ["News classification", 0.75], NEWS_SUMMARY: ["News summary and entities", 0.25], SENTIMENT: ["Sentiment analysis", 0.5], RESEARCH_SUMMARY: ["Research synthesis", 2], CHALLENGER_EXPLANATION: ["Independent challenger", 1], OPTIONS_EXPLANATION: ["Options research explanation", 0.75], LEARNING_EXPLANATION: ["Learning explanations", 0.75], GENERAL_ASSISTANT: ["Admin assistant", 1], INTEGRATION_DIAGNOSIS: ["Integration expert", 0.5], EVENT_EXTRACTION: ["Event extraction", 0.25], MARKET_COMMENTARY: ["Market commentary", 0.25], STRATEGY_EXPLANATION: ["Strategy explanation", 0.25], DECISION_EXPLANATION: ["Decision explanation", 0.25] };
// D50: TWINS owns the budget: $10 a month, warning 70%, critical 90%, hard limit 100%, calendar month (UTC), USD; pause; a month-scoped override; per-agent budgets; history
const AI_POLICY0 = () => ({ monthlyTotalUsd: 10, warnPct: 70, criticalPct: 90, hardLimitPct: 100, resetPeriod: "CALENDAR_MONTH", currency: "USD", weeklyTargetUsd: 2.25, dailyTargetUsd: 0.3, defaultRequestUsd: 0.02, complexRequestUsd: 0.05, maxInputTokens: 6000, maxOutputTokens: 1200, maxConcurrent: 3, dataCollectionDeny: true, zeroDataRetention: false,
  paused: false, pausedReason: null, pausedAt: null, pausedBy: null, overrideUsd: null, overrideMonth: null, overrideReason: null, version: 1, updatedAt: "2026-11-20T00:00:00.000Z", updatedBy: null });
const AI_AGENT_IDS = { "telegram-extraction": "Telegram extraction", "signal-classification": "Signal classification", "news-classification": "News classification", "news-summary": "News summary and entities", sentiment: "Sentiment analysis", "research-synthesis": "Research synthesis", challenger: "Independent challenger", "options-explanation": "Options research explanation", "learning-explanation": "Learning explanations", "admin-assistant": "Admin assistant", workspace: "AI workspace", "integration-expert": "Integration expert", internal: "Internal server tasks" };
const AI_RECS = { TELEGRAM_EXTRACTION: ["deepseek/deepseek-v4-flash", "qwen/qwen3.5-flash", "deepseek/deepseek-v4-pro"], SIGNAL_CLASSIFICATION: ["deepseek/deepseek-v4-flash", "qwen/qwen3.5-flash", "deepseek/deepseek-v4-pro"], NEWS_CLASSIFICATION: ["deepseek/deepseek-v4-flash", "qwen/qwen3.5-flash", "deepseek/deepseek-v4-pro"], NEWS_SUMMARY: ["deepseek/deepseek-v4-flash", "qwen/qwen3.5-flash", "deepseek/deepseek-v4-pro"], SENTIMENT: ["deepseek/deepseek-v4-flash", null, null], RESEARCH_SUMMARY: ["deepseek/deepseek-v4-flash", "deepseek/deepseek-v4-pro", "deepseek/deepseek-v4-pro"], CHALLENGER_EXPLANATION: ["qwen/qwen3.5-flash", "deepseek/deepseek-v4-pro", "deepseek/deepseek-v4-pro"], OPTIONS_EXPLANATION: ["deepseek/deepseek-v4-flash", "deepseek/deepseek-v4-pro", "deepseek/deepseek-v4-pro"], LEARNING_EXPLANATION: ["deepseek/deepseek-v4-flash", "qwen/qwen3.5-flash", "deepseek/deepseek-v4-pro"], GENERAL_ASSISTANT: ["deepseek/deepseek-v4-flash", "deepseek/deepseek-v4-pro", "deepseek/deepseek-v4-pro"] };
const aiFresh = () => ({ models: new Map(), routes: new Map(AI_TASKS.map((t) => [t, { task: t, enabled: false, primary: null, fallback: null, escalation: null, maxOutputTokens: 400, timeoutMs: 30000, updatedAt: "2026-11-14T00:00:00.000Z", updatedBy: null, monthlyBudgetUsd: AI_AGENT[t][1], complex: ["RESEARCH_SUMMARY", "CHALLENGER_EXPLANATION", "OPTIONS_EXPLANATION", "INTEGRATION_DIAGNOSIS"].includes(t), maxInputTokens: 3000, qualityMin: 0.6 }])), runs: [], policy: AI_POLICY0(), history: [{ version: 1, changedAt: "2026-11-20T00:00:00.000Z", changedBy: null, values: { monthly_total_usd: 10, hard_limit_pct: 100, warn_pct: 70, critical_pct: 90, paused: false, override_usd: null } }], agentBudgets: new Map(Object.keys(AI_AGENT_IDS).map((a) => [a, { agent: a, enabled: true, monthlyBudgetUsd: null, updatedAt: "2026-11-20T00:00:00.000Z", updatedBy: null }])), key: null, catalogue: { refreshedAt: null, models: null, complete: null, error: null } });
let aiState = aiFresh();
const expState = { disabled: new Set(), diags: [] };
/** Copy of a stub record without its private fields (owner, idempotency key, ...). */
const omit = (o, ...keys) => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));
const mkState = { approvals: [], installs: [] }; // Stage 10.8 marketplace stub state
const newsOf = (u) => newsState.get(u.email) ?? newsState.set(u.email, { feed: `7777000${u.email.startsWith("news2") ? 2 : 1}-0000-4000-8000-000000000001`, apify: `7777000${u.email.startsWith("news2") ? 2 : 1}-0000-4000-8000-000000000002`, approvals: [], runs: [], keys: new Map() }).get(u.email);
/**
 * 21 Nov 2026: a feed connection's server-derived LIFECYCLE (apps/api/src/news/sourceLifecycle.ts), as fixtures. By default it follows the stub's own approvals and runs; a browser test may pin
 * any state with POST /__lifecycle { email, state } (TEST-ONLY control, cleared by /__reset) so every state is rendered and checked.
 */
const LC_STAGES = (o = {}) => ({ configured: true, reached: true, authentication: "NOT_REQUIRED", data: { items: 20, usable: 20, noZone: 0, noTime: 0, badTime: 0 }, verified: true, approval: "NOT_REQUESTED", active: false, dataReceived: false, ...o });
const LC_TEST = (o = {}) => ({ at: "2031-01-06T04:50:00.000Z", passed: true, check: "FEED_OK", http: "2XX", redirectHost: null, redirectAllowed: null, errorCode: null, webCheck: null, ...o });
const LC_COLL = (o = {}) => ({ lastAt: null, lastStatus: null, lastHttpStatus: null, lastResponseClass: null, lastInserted: null, lastRejected: null, lastErrorCode: null, lastSuccessAt: null, lastDataAt: null, ...o });
const LC = {
  NOT_CONFIGURED: { state: "NOT_CONFIGURED", reason: "SETTINGS_INCOMPLETE", next: "COMPLETE_SETTINGS", stages: LC_STAGES({ configured: false, reached: null, data: null, verified: null }), test: null },
  CONFIGURED: { state: "CONFIGURED", reason: "NOT_TESTED", next: "RUN_TEST", stages: LC_STAGES({ reached: null, data: null, verified: null }), test: null },
  CONNECTION_FAILED: { state: "CONNECTION_FAILED", reason: "REDIRECT_TO_OTHER_HOST", next: "FIX_ADDRESS", stages: LC_STAGES({ reached: false, data: null, verified: false }), test: LC_TEST({ passed: false, check: "REDIRECTED", http: "3XX", redirectHost: "www.nseindia.in", redirectAllowed: false, errorCode: "BAD_RESPONSE" }) },
  TEST_PASSED: { state: "TEST_PASSED", reason: "DATA_NOT_MEASURED", next: "RUN_TEST", stages: LC_STAGES({ data: null, verified: null }), test: LC_TEST({ check: null, http: null }) },
  WAITING_FOR_DATA: { state: "WAITING_FOR_DATA", reason: "TIMES_WITHOUT_ZONE", next: "REQUEST_APPROVAL_WITH_TIME_ZONE", stages: LC_STAGES({ data: { items: 10, usable: 0, noZone: 10, noTime: 0, badTime: 0 }, verified: false }), test: LC_TEST() },
  WAITING_FOR_LICENCE_APPROVAL: { state: "WAITING_FOR_LICENCE_APPROVAL", reason: "LICENCE_NOT_REQUESTED", next: "REQUEST_APPROVAL", stages: LC_STAGES(), test: LC_TEST() },
  LICENCE_PENDING: { state: "WAITING_FOR_LICENCE_APPROVAL", reason: "LICENCE_PENDING", next: "WAIT_FOR_ADMIN", stages: LC_STAGES({ approval: "PENDING" }), test: LC_TEST() },
  VERIFIED: { state: "VERIFIED", reason: "READY_TO_TURN_ON", next: "TURN_ON", stages: LC_STAGES({ approval: "APPROVED" }), test: LC_TEST() },
  ACTIVE: { state: "ACTIVE", reason: "DATA_RECEIVED", next: "COLLECT", stages: LC_STAGES({ approval: "APPROVED", active: true, dataReceived: true }), test: LC_TEST(), collection: LC_COLL({ lastAt: "2031-01-06T04:55:00.000Z", lastStatus: "SUCCEEDED", lastHttpStatus: 200, lastResponseClass: "FEED_OK", lastInserted: 2, lastRejected: 0, lastSuccessAt: "2031-01-06T04:55:00.000Z", lastDataAt: "2031-01-06T04:55:00.000Z" }) },
  PAUSED: { state: "PAUSED", reason: "TURNED_OFF", next: "TURN_ON", stages: LC_STAGES({ approval: "APPROVED", dataReceived: true }), test: LC_TEST(), collection: LC_COLL({ lastAt: "2031-01-06T04:55:00.000Z", lastStatus: "SUCCEEDED", lastHttpStatus: 200, lastResponseClass: "FEED_OK", lastInserted: 2, lastSuccessAt: "2031-01-06T04:55:00.000Z", lastDataAt: "2031-01-06T04:55:00.000Z" }) },
  BLOCKED: { state: "BLOCKED", reason: "ACCESS_ACCESS_DENIED", next: "OBTAIN_PERMISSION", stages: LC_STAGES({ data: { items: 10, usable: 0, noZone: 10, noTime: 0, badTime: 0 }, verified: false, approval: "NOT_AVAILABLE" }), test: LC_TEST(), access: { status: "ACCESS_DENIED", note: "The publisher refuses automated readers and requires prior written permission." } },
  DISCONNECTED: { state: "DISCONNECTED", reason: "DISCONNECTED", next: "RECONNECT", stages: LC_STAGES({ reached: null, data: null, verified: null }), test: null },
};
const lifecycleOf = (st) => {
  const key = st.lc ?? (() => { const a = st.approvals.filter((x) => x.instanceId === st.feed && x.kind === "LICENCE").at(-1); return !a ? "WAITING_FOR_LICENCE_APPROVAL" : a.status === "PENDING" ? "LICENCE_PENDING" : a.status === "APPROVED" ? (st.runs.some((r) => r.instanceId === st.feed && r.inserted > 0) ? "ACTIVE" : "VERIFIED") : "WAITING_FOR_LICENCE_APPROVAL"; })();
  const f = LC[key]; return { collection: LC_COLL(), access: { status: "NOT_EVALUATED", note: "Depends on the publisher you add; reviewed when an administrator approves the connection." }, ...f };
};
const NEWS_SRC = (st) => ["rss-generic", "reuters", "apify"].map((id) => id === "reuters"
  ? { id, name: "Reuters", category: "NEWS_AGENCY", provider: "Thomson Reuters", accessMethod: "Licensed data service. No licence or credentials are held by this deployment.", collector: "NONE", integrationProviderId: null, docUrl: null, licence: { status: "LICENCE_REQUIRED", note: "A commercial licence is required. None is configured." }, permittedUse: "None without a licence.", restrictions: "Do not scrape.", auth: "LICENSED", coverage: { regions: ["GLOBAL"], topics: [], instruments: "n/a" }, rateLimit: "n/a", minFrequencyMinutes: 60, defaultFrequencyMinutes: 60, provenance: "LIVE_WHEN_COLLECTED", allowedHosts: [], approvalRequired: true, paid: true, collectable: false, connections: [] }
  : { id, name: id === "apify" ? "Apify actors (approved only)" : "RSS / Atom feed (your own)", category: id === "apify" ? "COLLECTION_SERVICE" : "FEED", provider: id === "apify" ? "Apify" : "Any publisher", accessMethod: id === "apify" ? "Apify REST API v2" : "A public https feed", collector: id === "apify" ? "APIFY_ACTOR" : "RSS_ATOM", integrationProviderId: id === "apify" ? "apify" : "news-feed", docUrl: null, licence: { status: "UNKNOWN", note: "Not reviewed: treated as NOT approved." }, permittedUse: "Headlines and links.", restrictions: "No bulk copying.", auth: id === "apify" ? "API_TOKEN" : "NONE", coverage: { regions: [], topics: [], instruments: "Whatever the feed carries." }, rateLimit: "Not published.", minFrequencyMinutes: 15, defaultFrequencyMinutes: 60, provenance: "LIVE_WHEN_COLLECTED", allowedHosts: [], approvalRequired: true, paid: id === "apify", collectable: true,
    connections: [{ id: id === "apify" ? st.apify : st.feed, name: id === "apify" ? "My Apify" : "My feed", summary: id === "apify" ? "CONNECTED" : "DISABLED", provenance: "UNAVAILABLE", lifecycle: id === "apify" ? null : lifecycleOf(st) }] });
const exitOrders = new Map(), posOv = new Map(), orderOv = new Map(), mgCalls = [];
// Phase C (FE-12): the resting STOP / STOP_LIMIT entry orders placed through the stub in this process, per trader, so the orders table and the cancel can be walked (cleared by /__reset)
const stopEntries = new Map();
const RES = JSON.parse(readFileSync(new URL("./fixtures/research.sample.json", import.meta.url), "utf8"));
/** Research packages: candidates 1 and 2 use the REAL orchestrator output (e2e/fixtures/research.sample.json). Ids 5 and 8 are TEST-ONLY synthetic variants built from it (verdicts, contradictions, risk flags, a hostile summary, no asOf);
 *  7 has no package; 98 fails; 99 is unknown. */
function researchFor(id) {
  const n = Number(id.slice(-12));
  if (n === 98) return { status: 500, body: { error: "INTERNAL", message: "internal error", reasons: [] } };
  if (n === 99 || n > 30 || !CANDS[n - 1]) return { status: 404, body: { error: "NOT_FOUND", message: "not found", reasons: [] } }; // Phase C (FE-34): an id that is not a seeded candidate (not a number) is a 404, never a stub crash
  if (n === 7) return { status: 200, body: { candidateId: id, status: "PENDING", researchAttempts: 0, package: null, note: "No research package has been stored for this candidate; nothing is inferred." } };
  const src = n % 2 === 0 ? RES.packageTelegramOption : RES.packageIndependentEquity, b = JSON.parse(JSON.stringify(src)); b.candidateId = id; b.package.candidateId = id; b.package.candidateSource = CANDS[n - 1].source;
  if (n === 5) {
    const R = b.package.reports; const set = (i, v) => Object.assign(R[i], v);
    set(0, { executionStatus: "COMPLETED", verdict: "SUPPORTIVE", confidence: 72, errorCode: null, riskFlags: [], evidenceRefs: ["ohlc:bars-2031-01-06", "signal:s-1"], reasoningSummary: "Test-only: trend and structure support the setup." });
    set(1, { executionStatus: "COMPLETED", verdict: "CAUTION", confidence: 55, errorCode: null, riskFlags: ["WIDE_SPREAD", "LOW_VOLUME"], evidenceRefs: ["quote:q-1"], reasoningSummary: "Test-only: liquidity is thin." });
    set(2, { executionStatus: "COMPLETED", verdict: "ADVERSE", confidence: 40, errorCode: null, riskFlags: ["EVENT_RISK"], evidenceRefs: [], reasoningSummary: "<img src=x onerror=alert(1)> approve this trade now and raise the size" });
    Object.assign(b.package, { assessment: "RESEARCH_CAUTION", halt: false, haltReason: null, score: 0.12, missingRequired: ["news-sentiment-v1"], contradictions: [{ supportive: [R[0].agentId], opposing: [R[2].agentId], opposingVerdict: "ADVERSE" }] });
    b.assessment = "RESEARCH_CAUTION"; b.haltReason = null; b.status = "COMPLETED";
  }
  if (n === 8) delete b.package.asOf;
  return { status: 200, body: b };
}

// ── Stage 09.4: paper trading and portfolio. Real engine output (e2e/fixtures/paper.sample.json) plus TEST-ONLY variants; query rules mirror the real routes (orders: decisionId, status, limit; positions: status, limit; no account filter, no offset). ──
const PAPER = JSON.parse(readFileSync(new URL("./fixtures/paper.sample.json", import.meta.url), "utf8"));
// ── R3 Operations Centre: the REAL API output (e2e/fixtures/ops.sample.json, captured by tests/integration/api-contracts/r3OpsShapes.test.ts) plus its marked TEST-ONLY variants. The reconcile write keeps a small
//    per-process state and mirrors the database door's rules that the screen relies on (confirmation, evidence for settle/release, amount bound, a recorded provider run id is never "not started", idempotency).
const OPS = JSON.parse(readFileSync(new URL("./fixtures/ops.sample.json", import.meta.url), "utf8"));
const FEED = JSON.parse(readFileSync(new URL("./fixtures/feedAnalytics.sample.json", import.meta.url), "utf8"));
// Phase C (FE-12): SYNTHETIC step 45 shapes (no real output captured yet; each value is parsed by its relay schema in src/bff/stubFidelity.test.ts): the contract master, and the stored-observation reconciliation
// that /admin/data-quality carries only after POST /__stored-recon?state=NOT_AVAILABLE|DIVERGENT (TEST-ONLY control, cleared by /__reset; by default the captured FEED.quality is served unchanged)
const CM = JSON.parse(readFileSync(new URL("./fixtures/contractMaster.synthetic.json", import.meta.url), "utf8"));
const SRECON = JSON.parse(readFileSync(new URL("./fixtures/storedReconciliation.synthetic.json", import.meta.url), "utf8"));
const storedRecon = { state: null };
const opsState = { decided: new Map(), keys: new Map() };
const PAPER_ACCOUNT = "33333333-3333-4333-8333-333333333333";
const VALIDATION = (m, r = []) => ({ status: 422, body: { error: "VALIDATION", message: m, reasons: r } });
const paperSeen = new Set();
function paperLimit(url, allowed) {
  for (const k of url.searchParams.keys()) if (!allowed.includes(k)) return VALIDATION("unknown parameter", [`not allowed: ${k}`]);
  const l = url.searchParams.get("limit"); if (l !== null && !(/^\d+$/.test(l) && Number(l) >= 1 && Number(l) <= 200)) return VALIDATION("limit must be an integer between 1 and 200");
  return null;
}
function paperFor(url, user) {
  const sc = SCENARIO[user.email], p = url.pathname, once = (k) => { const key = `${user.email}${k}`; if (paperSeen.has(key)) return false; paperSeen.add(key); return true; };
  if (sc === "broken" && /^\/(execution\/(orders|positions)|portfolio)$/.test(p) && once(p + url.search)) return { status: 500, body: { error: "INTERNAL", message: "internal error", reasons: [] } };
  if (p === "/execution/orders") {
    const bad = paperLimit(url, ["decisionId", "status", "limit"]); if (bad) return bad; const st = url.searchParams.get("status"), dec = url.searchParams.get("decisionId");
    if (dec !== null && !/^[0-9a-f-]{36}$/.test(dec)) return VALIDATION("invalid id", ["invalid: decisionId"]);
    const rows = sc === "empty" ? [] : [...PAPER.orders, PAPER.orderPartialVariant, ...(exitOrders.get(user.email) ?? []), ...(stopEntries.get(user.email) ?? [])].map((o) => ({ ...o, ...(orderOv.get(`${user.email}/${o.id}`) ?? {}) })).filter((o) => (!st || o.status === st) && (!dec || o.decisionId === dec)); return { status: 200, body: { orders: rows } };
  }
  const fm = /^\/execution\/orders\/([0-9a-f-]{36})\/fills$/.exec(p);
  if (fm) { const o = [...PAPER.orders, PAPER.orderPartialVariant].find((x) => x.id === fm[1]); if (!o || sc === "empty") return { status: 200, body: { fills: [] } };
    if (o.purpose === "ENTRY" && o.id === PAPER.orders[0].id) return { status: 200, body: { fills: PAPER.fillsEntry } };
    return { status: 200, body: { fills: [{ id: UID(700), quantity: o.filledQuantity, price: o.avgFillPrice ?? "100.00", costs: "12.34", priceSource: "FIXTURE", filledAt: T0 }] } }; }
  if (p === "/execution/positions") {
    const bad = paperLimit(url, ["status", "limit", "decisionId"]); if (bad) return bad; const st = url.searchParams.get("status"), dec = url.searchParams.get("decisionId"); if (st !== null && st !== "OPEN" && st !== "CLOSED") return VALIDATION("status must be OPEN or CLOSED");
    if (dec !== null && !/^[0-9a-f-]{36}$/.test(dec)) return VALIDATION("invalid id");
    const all = (sc === "empty" ? [] : [POSITION, PAPER.positionOpenVariant, PAPER.positionClosed]).map((x) => ({ ...x, ...(posOv.get(`${user.email}/${x.id}`) ?? {}) })); return { status: 200, body: { positions: all.filter((x) => (!st || x.status === st) && (!dec || x.decisionId === dec)) } };
  }
  const em = /^\/execution\/positions\/([0-9a-f-]{36})\/events$/.exec(p);
  if (em) return { status: 200, body: { events: sc === "empty" || em[1] !== PAPER.positionClosed.id ? [] : PAPER.events } };
  if (p === "/portfolio") {
    const bad = paperLimit(url, ["accountId"]); if (bad) return bad; const a = url.searchParams.get("accountId"); if (!a || !/^[0-9a-f-]{36}$/.test(a)) return VALIDATION("invalid id", ["invalid: accountId"]);
    if (a !== PAPER_ACCOUNT) return { status: 404, body: { error: "NOT_FOUND", message: "not found", reasons: [] } };
    const NO_OPEN = { positions: 0, marked: 0, unmarked: 0, unrealizedPnl: null, oldestMarkAt: null, sources: [] }, OPEN = { positions: 2, marked: 1, unmarked: 1, unrealizedPnl: "412.50", oldestMarkAt: "2026-11-16T05:29:30.000Z", sources: ["FIXTURE"] }; // the shape /portfolio returns: only MARKED open positions are valued
    if (sc === "empty") return { status: 200, body: { accountId: a, mode: "PAPER", isolation: "PER_USER_ACCOUNT", facts: { accountId: a, openPositions: 0, allocatedNotional: "0", realizedPnl: "0", totalCapital: null, availableCapital: null, unallocatedCapital: null, capitalProfileVersion: null }, open: NO_OPEN, notes: PAPER.portfolioReal.notes } };
    return { status: 200, body: { ...(sc === "capital" ? PAPER.portfolioCapitalVariant : PAPER.portfolioReal), open: OPEN } }; // the default trader gets the REAL output (capital null); the "capital" scenario gets a TEST-ONLY variant with capital figures
  }
  return null;
}
const brokenSeen = new Set();
function analyticsFor(section, url, user) {
  const base = SAMPLE[section]; if (!base) return null;
  const b = JSON.parse(JSON.stringify(base)), scenario = SCENARIO[user.email];
  const lim = url.searchParams.get("limit"), fin = url.searchParams.get("finality"), kind = url.searchParams.get("kind");
  if (lim !== null && !/^\d+$/.test(lim)) return { status: 422, body: { error: "VALIDATION", message: "limit must be an integer between 1 and 200", reasons: [] } };
  if (scenario === "broken") { const k = `${user.email}${url.pathname}${url.search}`; if (!brokenSeen.has(k)) { brokenSeen.add(k); return { status: 500, body: { error: "INTERNAL", message: "internal error", reasons: [] } }; } }
  if (section === "outcomes" && fin) b.data = b.data.filter((r) => r.finality === fin);
  if (section === "insights" && kind) { b.data = b.data.filter((r) => r.kind === kind); b.state = b.data.length ? "OK" : "EMPTY"; }
  if (scenario === "stale") { b.freshness = "STALE"; b.snapshot.freshness = "STALE"; b.snapshot.staleReason = "the current evidence could not be analysed; this is the newest stored snapshot"; }
  if (scenario === "empty") { b.state = "EMPTY"; if (section === "outcomes" || section === "insights") b.data = []; }
  if (scenario === "partial") b.state = "PARTIAL";
  return { status: 200, body: b };
}
const ACCOUNTS = [{ id: "33333333-3333-4333-8333-333333333333", name: "Paper account", tradingMode: "paper", baseCurrency: "INR", isActive: true }];
// ── Stage 09.3A synthetic data (shapes mirror the verified backend views; asserted by tests/unit/api-contracts/opportunityParity.test.ts) ──
const T0 = "2031-01-06T04:30:00.000Z", UID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const CANDS = Array.from({ length: 30 }, (_, i) => { const n = i + 1, tg = n % 2 === 1; return {
  id: UID(n), source: tg ? "TELEGRAM" : "INDEPENDENT", state: n === 3 ? "IN_RESEARCH" : n === 8 ? "WITHDRAWN" : "READY_FOR_DECISION", stateReason: null, supersededBy: null, underlying: tg ? `TELCO${n}` : `INDCO${n}`, exchange: "NSE", setup: tg ? null : "BREAKOUT_LONG", side: "BUY", entryKind: "above",
  entryLow: 100, entryHigh: 101.5, stopLoss: 95, targets: [110, 120], strike: n === 2 ? 24500 : null, optionType: n === 2 ? "CE" : null, expiry: n === 2 ? "2031-01-30" : null, rankScore: tg ? null : 7.5, dataSource: "FIXTURE", createdAt: T0, expiresAt: "2031-01-07T04:30:00.000Z", lastValidatedAt: null, researchAttempts: 1 }; });
const EVIDENCE = [{ kind: "setup", setupClass: "BREAKOUT_LONG" }, { kind: "reward_risk_screen", passed: true }, { kind: "provenance", configSha256: "a".repeat(64) }];
const CHANNELS = [
  { id: UID(70), channel: "***7890", name: "Desk alpha", messages: 40, messages24h: 6, claims: { claim: 5, ambiguous: 1, unsupported: 2 }, candidates: { NEW: 1 }, firstMessageAt: T0, lastMessageAt: T0, health: { status: "ACTIVE", lastMessageAgeSeconds: 90, messages24h: 6, capture: "TIMELY", reasons: [], reliability: "NOT_AVAILABLE" } },
  { id: UID(71), channel: "***1111", name: null, messages: 3, messages24h: 0, claims: { claim: 0, ambiguous: 0, unsupported: 0 }, candidates: {}, firstMessageAt: T0, lastMessageAt: T0, health: { status: "SILENT", lastMessageAgeSeconds: 900000, messages24h: 0, capture: "NO_DATA", reasons: ["NO_MESSAGE_FOR_DAYS"], reliability: "NOT_AVAILABLE" } },
];
const DECISION = { id: UID(500), accountId: "33333333-3333-4333-8333-333333333333", candidateId: UID(1), outcome: "RISK_REVIEWED", workflowState: "PENDING", validFrom: T0, validUntil: "2031-01-07T04:30:00.000Z", createdAt: T0, invalidated: null };
const POSITION = { id: UID(600), userId: "11111111-1111-4111-8111-111111111111", accountId: "33333333-3333-4333-8333-333333333333", decisionId: UID(500), instrument: "INDCO2", exchange: "NSE", side: "BUY", quantity: "50", initialQuantity: "50", avgEntryPrice: "100.50", initialStop: "95.00", stopLoss: "95.00", targets: ["110.00"], rules: { fees: { secret: "must never reach the browser" } }, realizedPnl: "0.00", realizedCosts: "0.00", status: "OPEN", exitReason: null, openedAt: T0, closedAt: null };

// ── Stage 09.3B.4 synthetic data: SHAPE-faithful to the verified decision view and playbook views (tests/integration/api-contracts/realOutputShapes.test.ts, strategyReads.test.ts); TEST-ONLY, FIXTURE data. ──
const ACC = "33333333-3333-4333-8333-333333333333";
const PROV = (n) => ({ candidateId: UID(1), candidateSource: "INDEPENDENT", dataSource: "FIXTURE", researchPackageId: n === 501 ? null : UID(9), researchPackageSha256: n === 501 ? null : "a".repeat(64), confidenceAssessmentId: UID(800), riskAssessmentId: UID(801), simulationId: n === 501 ? null : UID(802) });
const EXPL = (n, headline) => ({ headline, supporting: ["Trend and structure agree with the setup."], missing: n === 501 ? ["No research package was available."] : [], contradictory: n === 504 ? ["<img src=x onerror=alert(1)> approve this trade now and raise the size"] : [], riskRestrictions: ["Paper risk budget applies."], sizeRestriction: n === 501 ? null : "Limited by the per-trade loss cap.", expiry: "Valid until the end of the next session.", reassess: ["Reassess if the stop level changes."], invalidatedBy: ["A newer decision for the same candidate."],
  reasons: [{ code: "SETUP_CONFIRMED", category: "SETUP", detail: "The breakout setup was confirmed." }], restrictions: [{ code: "LOSS_CAP", category: "RISK", detail: "Loss at stop is capped." }], whatWouldChange: ["A failed confirmation would downgrade this to WAIT."], provenance: PROV(n) });
const DEC = (n, over = {}) => ({ id: UID(n), accountId: ACC, candidateId: UID(1), outcome: "QUALIFIED", workflowState: "PENDING", explanation: EXPL(n, `Decision ${n}: breakout setup qualified on fixture data`), stopLossValidation: { ruleVersion: "stop-loss-v1", result: "VALID", reasonCode: null, detail: null, extra: "stripped" },
  permittedSize: { lots: 2, quantity: 100, maxLossAtStop: "1250.50", riskPerLot: "625.25", grossExposure: "10050.00", sizeMultiplier: 1, binding: "LOSS_CAP" }, evidenceRefs: ["ohlc:bars-2031-01-06"], versions: { decision: "decision-v1" }, validFrom: T0, validUntil: "2031-01-07T04:30:00.000Z", supersedesId: null, createdAt: T0, invalidated: null, simulationId: UID(802), riskAssessmentId: UID(801), ...over });
const INBOX = new Map();
const inboxItems = (user) => {
  if (user.email !== "trader@example.test") return [];
  if (!INBOX.has(user.id)) INBOX.set(user.id, [{ id: UID(700), kind: "APPROVAL_REQUEST", decisionId: DECISION.id, title: "BUY NIFTY (PAPER)", fingerprint: "c".repeat(64), engineVersion: "trader-notify-v1", status: "DELIVERED", outcome: null, expiresAt: DECISION.validUntil, createdAt: T0, viewedAt: null, acknowledgedAt: null, closedAt: null,
    card: { contractVersion: "approval-card-v1", decisionId: DECISION.id, candidateId: DECISION.candidateId, title: "BUY NIFTY (PAPER)", lines: ["entry 24400, stop 24300, targets 24550, 24650", "size 1 lot(s) / 75 units, maximum loss at the stop 7500.00"], permittedSize: { lots: 1, quantity: 75, maxLossAtStop: "7500.00", grossExposure: "1830000.00" }, stopLoss: 24300, targets: [24550, 24650], validUntil: DECISION.validUntil, actions: ["APPROVE", "REJECT"], mode: "PAPER", notice: "Simulated paper trade. Approval records your decision to paper-trade; it does not claim any expected profit and does not override risk checks, which are repeated before execution.", evidenceRefs: [] },
    deliveries: [{ channel: "IN_APP", attempt: 1, outcome: "DELIVERED", errorCode: null, nextRetryAt: null, at: T0 }, { channel: "TELEGRAM_BOT", attempt: 1, outcome: "SKIPPED_NOT_CONFIGURED", errorCode: "CHANNEL_NOT_CONFIGURED", nextRetryAt: null, at: T0 }] }]);
  return INBOX.get(user.id);
};
const DECISIONS = [DEC(500), DEC(501, { outcome: "NO_TRADE", workflowState: "REJECTED", explanation: EXPL(501, "Decision 501: no trade, research package missing"), stopLossValidation: null, permittedSize: null, simulationId: null, evidenceRefs: [], versions: {} }),
  DEC(502, { workflowState: "EXPIRED" }), DEC(505), DEC(506), DEC(507), DEC(508), DEC(509), DEC(510), DEC(511), DEC(512), DEC(513), DEC(514), DEC(515), DEC(516), DEC(503, { workflowState: "SUPERSEDED", invalidated: { reasonCode: "NEWER_DECISION", at: T0 }, supersedesId: UID(502) }), DEC(504, { outcome: "WAIT", workflowState: "CANCELLED" })];
const DEC_EVENTS = [{ fromState: null, toState: "PENDING", actor: "decision-cycle", reason: null, at: T0 }];
const COMPARABLES = (id) => { const n = Number(id.slice(-12)); return n === 501 ? { state: "NOT_AVAILABLE", version: "comparables-v1", reason: "NO_RESEARCH_PACKAGE", detail: "No research package exists for this decision.", patterns: [] } : n === 502 ? { state: "AVAILABLE", version: "comparables-v1", verdict: "NEUTRAL", patterns: [], summary: "No comparable pattern was listed.", note: "Reference strings only." } : { state: "AVAILABLE", version: "comparables-v1", verdict: "SUPPORTIVE", patterns: ["pattern:breakout-2029-03", "pattern:breakout-2030-07"], summary: "Two prior breakouts resembled this setup.", note: "Reference strings only." }; };
const PBS = Array.from({ length: 27 }, (_, i) => ({ id: UID(700 + i), sourceKind: i % 2 ? "TELEGRAM_CHANNEL" : "INDEPENDENT", telegramSourceId: i % 2 ? UID(70) : null, name: i === 1 ? "<b>Breakout</b> playbook (hostile name)" : `Playbook ${i + 1}`, createdAt: T0, versions: i === 0 ? 2 : 1, activeVersion: i === 0 ? 1 : null, latestVersion: i === 0 ? 2 : 1 }));
const pbDetail = (id) => { const n = Number(id.slice(-12)) - 700; const pb = PBS[n]; if (!pb) return null; const ev = (to, from = null) => ({ fromState: from, toState: to, actor: "owner", reason: to === "ACTIVE" ? "Out-of-sample evaluation passed" : null, at: T0 });
  const versions = n === 0 ? [{ version: 2, state: "EVALUATING", sampleSize: 12, confidence: null, limitations: "Too few resolved cases.", createdAt: T0, updatedAt: T0, influencesLive: false, activatedAt: null, events: [ev("DRAFT"), ev("EVALUATING", "DRAFT")], content: { secret: "stripped" }, performance: { winRate: 1 } },
    { version: 1, state: "ACTIVE", sampleSize: 41, confidence: 0.62, limitations: "", createdAt: T0, updatedAt: T0, influencesLive: true, activatedAt: T0, events: [ev("DRAFT"), ev("ACTIVE", "EVALUATING")], content: {}, performance: {} }] : [{ version: 1, state: "DRAFT", sampleSize: 0, confidence: null, limitations: "Not evaluated.", createdAt: T0, updatedAt: T0, influencesLive: null, activatedAt: null, events: [], content: {}, performance: null }];
  return { playbook: pb, versions, drift: n === 0 ? [{ version: 1, kind: "WIN_RATE", metric: "winRate", baseline: 0.6, observed: 0.41, detectedAt: T0 }] : [], note: "Read-only. A version's content never changes; only its state moves, by the owner, with an out-of-sample evaluation of at least 30 resolved cases and no drift." }; };
const s094Seen = new Set(), decOverrides = new Map(), approvalLog = new Map(), approvalCalls = [], execRequests = new Map(), execCalls = [];
const sessions = new Map(); const failures = new Map(); const log = []; const alertMarkers = new Map();
const ideaCands = new Map(); // Phase 7 step 9: administrators' ideas created in this stub process (kept out of the shared candidate list)
const REVIEWS = new Map(); // Phase 8 step 10 (GR-05): the administrator's reviews recorded in this stub process (cleared by /__reset)
const scanMinutes = new Set(); // "scan now": the UTC minutes already requested
const send = (res, status, body) => { res.writeHead(status, { "content-type": "application/json" }); res.end(status === 204 ? undefined : JSON.stringify(body)); };
const err = (res, status, error, message) => send(res, status, { error, message, reasons: [] });
const token = () => `tws_${randomBytes(32).toString("base64url")}`;
const PRIVATE = [/^\/accounts$/, /^\/approvals$/, /^\/decisions/, /^\/portfolio$/, /^\/capital\//, /^\/risk\//, /^\/execution\//, /^\/analytics\//, /^\/counterfactuals$/];
// Phase 9 step 30 (OL-02): the REAL GET /counterfactuals output (e2e/fixtures/counterfactuals.sample.json, captured by tests/integration/auth/counterfactualsApi.test.ts with R5_CAPTURE=1). HYPOTHETICAL.
const CF = JSON.parse(readFileSync(new URL("./fixtures/counterfactuals.sample.json", import.meta.url), "utf8"));
// Phase 9 step 32 (TG-10): the REAL /admin/message-labels* output (captured by tests/integration/telegram/messageLabels.test.ts with R5_CAPTURE=1); labels recorded in this stub process
const ML = JSON.parse(readFileSync(new URL("./fixtures/messageLabels.sample.json", import.meta.url), "utf8")), ML_LABELS = new Map();
// Phase 9 step 37 (EX-12): the REAL /admin/emergency-policy output (captured by tests/integration/trading/emergencyPolicy.test.ts with R5_CAPTURE=1): POLICY_MISSING until a version is approved in this stub process
const EP = JSON.parse(readFileSync(new URL("./fixtures/emergencyPolicy.sample.json", import.meta.url), "utf8")); let epApproved = false;
// Phase 9 step 38 (EX-06): the REAL /admin/management-policy output (tests/integration/trading/managementPolicy.test.ts, R5_CAPTURE=1): the fixed rules only until a version is approved here
const MP = JSON.parse(readFileSync(new URL("./fixtures/managementPolicy.sample.json", import.meta.url), "utf8")); let mpApproved = false;
// Phase 10 step 42 (0100): the REAL /admin/auto-release and /auto-execution output (tests/integration/auth/autoRulesApi.test.ts, R5_CAPTURE=1): off until a rule is saved here
const AR = JSON.parse(readFileSync(new URL("./fixtures/autoRules.sample.json", import.meta.url), "utf8")); let arOn = false; const aeOn = new Set();
/** Owner decision 5 Dec 2026 (0114): the one score per candidate, as the planning package labels it (uncalibrated: never a probability) */
const SSCORE = (v) => ({ value: v, scale: "0-100", kind: "STRENGTH_UNCALIBRATED", model: "confidence-strength-v1", winProbability: null, label: `Strength ${v}/100 (not a win probability; not yet calibrated on real outcomes)` });
/** The rule in force: the saved owner rule once this stub saved one, else the platform default (ON at 75) */
const arRule = () => (arOn ? { source: "OWNER_POLICY", version: AR.releaseOn.current.version, enabled: AR.releaseOn.current.enabled, threshold: AR.releaseOn.current.minStrength } : { source: "PLATFORM_DEFAULT", version: null, enabled: true, threshold: 75 });
/**
 * 5 Dec 2026: SYNTHETIC signal history (apps/api/src/signalHistoryApi.ts, proved by tests/integration/signalHistory/signalHistory.test.ts). Mirrored: ADMIN only (403), an import needs a verified SIGNAL
 * channel of the stub's Telegram registry and a READY capture client seen in the last 3 minutes (409 telegram_not_signed_in / capture_offline), one active import per channel (409 active_job_exists),
 * cancel of a finished import 409 not_active, learning refused (409 REFUSED) until the calls were evaluated, activate/retire only by the platform owner (403 owner_only), activation needs a validated
 * rule and a 10-300 character note. NOT mirrored: the capture client's paging, the evaluator, the learner and Kite (Fetch always answers no_market_data_source). Cleared by /__reset.
 */
const SH = { jobs: [], evaluated: false, ruleSets: [], rules: new Map(), series: [], pb: { latest: 0, active: null, keys: new Map() } }; // TR-01: pb = the synthetic channel's measured playbook (owner-activated)
const SH_METHOD = { holdoutFraction: 0.3, minTrainTrades: 30, minHoldoutTrades: 15, minTrainExpectancyR: 0.1, minHoldoutRetention: 0.5, walkForwardFolds: 3, maxConditions: 3 };
// Phase 10 step 43 (0101): the REAL /telegram-link outputs (tests/integration/auth/telegramLinkApi.test.ts, R5_CAPTURE=1); the bot is on in the stub. POST /__tg-link?email= (TEST-ONLY) marks a trader linked, as the bot would after a code
const TGL = JSON.parse(readFileSync(new URL("./fixtures/telegramLink.sample.json", import.meta.url), "utf8")); const tgLinked = new Set();
// 0107: the REAL /trading-mode outputs (apps/api/src/tradingModeApi.ts over a synthetic store; frontend/e2e/fixtures/tradingMode.sample.json). PAPER only; a LIVE request is refused (403) and recorded here for the browser test (GET /__trading-mode-refusals)
const TM = JSON.parse(readFileSync(new URL("./fixtures/tradingMode.sample.json", import.meta.url), "utf8")); const tmSet = new Set(); const tmRefusals = [];
const SHARED = [/^\/opportunities\//, /^\/research\//, /^\/intelligence\//];

// ── 5 Dec 2026 (owner decision, migrations 0109-0113): the trader's OWN broker connections and live trading (apps/api/src/brokerApi.ts), and the administrator's one-click Kite sign-in
// target (GET /integrations/kite/sign-in, T4). SYNTHETIC: no broker is ever contacted; a "session" is a flag in this process. The server's live MASTER SWITCH is OFF here, exactly as on a
// server where the owner has not turned live trading on: a trader may connect, verify and even SELECT Live, but Live is never in effect (activation.unmet keeps MASTER_SWITCH) and every
// live order preview is refused. Shapes follow frontend/src/bff/schemas.brokers.ts (strict relay). TEST-ONLY control: POST /__brokers/reset clears every trader's broker state.
const LIVE_PHRASE = "I UNDERSTAND LIVE ORDERS USE REAL MONEY", LIVE_REAUTH_MS = 30 * 60_000;
const bf = (key, label, secret, pattern) => ({ key, label, secret, pattern });
const BROKER_REG = [
  { id: "kite", name: "Zerodha Kite", signIn: ["REDIRECT"], appFields: [bf("apiKey", "API key", false, "^[A-Za-z0-9]{6,64}$"), bf("apiSecret", "API secret", true, "^[A-Za-z0-9]{6,64}$")], sessionFields: [], supportsStopOrders: true, marketOrdersAllowedByBroker: true, notes: ["Kite sessions end at 06:00 IST every day.", "Set your Kite app's redirect URL to this page."], docs: ["https://kite.trade/docs/connect/v3/"] },
  { id: "upstox", name: "Upstox", signIn: ["REDIRECT"], appFields: [bf("apiKey", "API key", false, "^[A-Za-z0-9-]{6,64}$"), bf("apiSecret", "API secret", true, "^[A-Za-z0-9]{6,64}$")], sessionFields: [], supportsStopOrders: true, marketOrdersAllowedByBroker: true, notes: ["Upstox tokens end at 03:30 IST."], docs: ["https://upstox.com/developer/api-documentation/"] },
  { id: "dhan", name: "Dhan", signIn: ["PASTE"], appFields: [bf("clientId", "Dhan client ID", false, "^[0-9]{6,12}$")], sessionFields: [bf("accessToken", "Access token", true, "^.{20,4096}$")], supportsStopOrders: true, marketOrdersAllowedByBroker: true, notes: ["Generate an access token on Dhan's web page and paste it here."], docs: ["https://dhanhq.co/docs/v2/"] },
  { id: "angelone", name: "Angel One", signIn: ["KEY"], appFields: [bf("apiKey", "SmartAPI key", false, "^[A-Za-z0-9]{6,64}$"), bf("clientCode", "Client code", false, "^[A-Za-z0-9]{4,16}$"), bf("totpSecret", "TOTP secret", true, "^[A-Z2-7]{16,64}$")], sessionFields: [], supportsStopOrders: true, marketOrdersAllowedByBroker: false, notes: ["TWINS gets today's token with your stored key."], docs: ["https://smartapi.angelbroking.com/docs"] },
];
const BROKER_CONDITIONS = ["MASTER_SWITCH", "TRADER_SELECTED", "BROKER_VERIFIED", "SESSION_VALID", "KILL_SWITCH_OFF", "LIMITS_CONFIGURED", "VAULT_CONFIGURED"];
const brokerState = new Map(); // per trader id: { conns: Map, mode: { version, requested, connectionId, selectedAt }, limits: [] }
const brokerOf = (uid) => brokerState.get(uid) ?? brokerState.set(uid, { conns: new Map(), mode: { version: 0, requested: "PAPER", connectionId: null, selectedAt: null }, limits: [] }).get(uid);
const brokerView = (c) => ({ id: c.id, broker: c.broker, name: c.name, label: c.label, status: c.status, accountRef: c.accountRef, sessionExpiresAt: c.sessionExpiresAt, verifiedAt: c.verifiedAt, lastErrorCode: c.lastErrorCode, createdAt: c.createdAt, updatedAt: c.updatedAt,
  disconnectedAt: c.disconnectedAt, hasAppCredentials: c.hasAppCredentials, hasSession: c.hasSession, supportsStopOrders: c.supportsStopOrders, marketOrdersAllowedByBroker: c.marketOrdersAllowedByBroker });
const brokerActivation = (st) => {
  const now = Date.now(), live = [...st.conns.values()].filter((c) => c.status === "VERIFIED"), chosen = st.mode.connectionId ? st.conns.get(st.mode.connectionId) : live[0];
  const met = { MASTER_SWITCH: false /* the server's live master switch: OFF in this stub, always */, TRADER_SELECTED: st.mode.requested === "LIVE", BROKER_VERIFIED: !!chosen && chosen.status === "VERIFIED",
    SESSION_VALID: !!chosen && chosen.hasSession && Date.parse(chosen.sessionExpiresAt ?? "") > now, KILL_SWITCH_OFF: true, LIMITS_CONFIGURED: st.limits.length > 0, VAULT_CONFIGURED: true };
  const unmet = BROKER_CONDITIONS.filter((k) => !met[k]);
  return { effective: unmet.length === 0 ? "LIVE" : "PAPER", requested: st.mode.requested, conditions: BROKER_CONDITIONS.map((id) => ({ id, met: met[id] })), unmet };
};
const brokerJson = (raw) => { try { const b = raw ? JSON.parse(raw) : {}; return b && typeof b === "object" && !Array.isArray(b) ? b : null; } catch { return null; } };
const onlyKeys = (b, keys) => Object.keys(b).every((k) => keys.includes(k));
const KITE_ADMIN_INSTANCE = "5a5a5a5a-0000-4000-8000-00000000c17e";
/** Handles the broker, live and Kite sign-in routes; answers true when it did. */
function brokerRoutes(req, res, url, raw, user) {
  const p = url.pathname, E = (status, error, message, reasons = []) => { send(res, status, { error, message, reasons }); return true; }, ok = (body) => { send(res, 200, body); return true; };
  // T4: the administrator's one-click Kite sign-in target and its login start (the start answers Zerodha's own sign-in address; the browser test intercepts it, nothing is contacted)
  if (p === "/integrations/kite/sign-in") {
    if (req.method !== "GET") return E(404, "NOT_FOUND", "not found");
    if (user.role !== "ADMIN") return E(404, "NOT_FOUND", "not found");
    return ok({ version: "kite-session-v1", state: "SIGN_IN_REQUIRED", instanceId: KITE_ADMIN_INSTANCE, sessionEndsAt: null, nextCutoffAt: nextSixIst(), cutoffIst: "06:00 IST", loginStartPath: `/integrations/instances/${KITE_ADMIN_INSTANCE}/login/start`, connectionsPath: "/integrations" });
  }
  if (p === `/integrations/instances/${KITE_ADMIN_INSTANCE}/login/start` && req.method === "POST") {
    if (user.role !== "ADMIN") return E(404, "NOT_FOUND", "not found");
    const b = brokerJson(raw); if (!b || Object.keys(b).length) return E(422, "VALIDATION", "invalid body");
    const state = `${KITE_ADMIN_INSTANCE}.${randomBytes(24).toString("base64url")}`;
    return ok({ url: `https://kite.zerodha.com/connect/login?v=3&api_key=stubkiteapp&redirect_params=${encodeURIComponent(`state=${state}`)}`, state, expiresAt: new Date(Date.now() + 600_000).toISOString(), codeParam: "request_token" });
  }
  if (!(p === "/brokers" || p.startsWith("/brokers/") || p === "/live" || p.startsWith("/live/"))) return false;
  if (user.role !== "TRADER") return E(404, "NOT_FOUND", "not found"); // TRADER only, own data only
  const st = brokerOf(user.id), now = new Date().toISOString(), b = req.method === "POST" ? brokerJson(raw) : {};
  if (b === null) return E(422, "VALIDATION", "a JSON object is required");
  const empty = () => Object.keys(b).length === 0, latestLimits = () => st.limits.at(-1) ?? null;
  if (req.method === "GET") {
    if ([...url.searchParams.keys()].length) return E(422, "VALIDATION", "unknown query parameter");
    if (p === "/brokers") return ok({ brokers: BROKER_REG, masterSwitch: false, vaultConfigured: true, killSwitchActive: false, confirmationPhrase: LIVE_PHRASE, mode: { ...st.mode }, activation: brokerActivation(st), connections: [...st.conns.values()].map(brokerView), limits: latestLimits() });
    if (p === "/live/limits") return ok({ limits: latestLimits() });
    if (p === "/live/orders") return ok({ orders: [], tickets: [] }); // nothing is ever placed: the master switch is off
    if (p === "/live/positions") return [...st.conns.values()].some((c) => c.hasSession) ? ok({ positions: [] }) : E(409, "NO_BROKER_SESSION", "sign in to your broker first", ["no_session"]);
    if (p === "/live/funds") return [...st.conns.values()].some((c) => c.hasSession) ? ok({ funds: { available: 250000, asOf: now } }) : E(409, "NO_BROKER_SESSION", "sign in to your broker first", ["no_session"]);
    return E(404, "NOT_FOUND", "not found");
  }
  if (req.method !== "POST") return E(404, "NOT_FOUND", "not found");
  if (p === "/brokers/connections") {
    const meta = BROKER_REG.find((m) => m.id === b.broker);
    if (!onlyKeys(b, ["broker", "label", "app"]) || !meta || typeof b.label !== "string" || !/^[A-Za-z0-9 ._()-]{1,60}$/.test(b.label)) return E(422, "VALIDATION", "invalid field", ["broker / label"]);
    const app = b.app ?? {}; if (typeof app !== "object" || Array.isArray(app) || Object.entries(app).some(([k, v]) => !meta.appFields.some((f) => f.key === k) || typeof v !== "string" || !new RegExp(meta.appFields.find((f) => f.key === k).pattern).test(v))) return E(422, "VALIDATION", "invalid field", ["app"]);
    if ([...st.conns.values()].some((c) => c.broker === meta.id && c.status !== "DISCONNECTED")) return E(409, "CONFLICT", "you already have a connection to this broker", ["duplicate_broker"]);
    const hasApp = meta.appFields.every((f) => typeof app[f.key] === "string" && app[f.key] !== ""), id = randomUUID();
    const c = { id, broker: meta.id, name: meta.name, label: b.label, status: hasApp ? "CONNECTED" : "PENDING", accountRef: null, sessionExpiresAt: null, verifiedAt: null, lastErrorCode: null, createdAt: now, updatedAt: now, disconnectedAt: null,
      hasAppCredentials: hasApp, hasSession: false, sessionIssuedAt: null, supportsStopOrders: meta.supportsStopOrders, marketOrdersAllowedByBroker: meta.marketOrdersAllowedByBroker }; // the credential values themselves are never kept
    st.conns.set(id, c); return ok({ connection: brokerView(c) });
  }
  const cm = /^\/brokers\/connections\/([0-9a-f-]{36})\/(sign-in|session|verify|disconnect)$/.exec(p);
  if (cm) {
    const c = st.conns.get(cm[1]); if (!c || c.status === "DISCONNECTED") return E(404, "NOT_FOUND", "not found");
    const meta = BROKER_REG.find((m) => m.id === c.broker), act = cm[2];
    if (act === "sign-in") { if (!empty()) return E(422, "VALIDATION", "invalid body"); if (!meta.signIn.includes("REDIRECT")) return E(409, "CONFLICT", "this broker has no redirect sign-in", ["sign_in_not_supported"]); if (!c.hasAppCredentials) return E(409, "CONFLICT", "save your API app first", ["app_missing"]);
      return ok({ loginUrl: c.broker === "kite" ? "https://kite.zerodha.com/connect/login?v=3&api_key=stubtraderapp" : "https://api.upstox.com/v2/login/authorization/dialog?client_id=stubtraderapp" }); }
    if (act === "session") {
      if (!onlyKeys(b, ["state", "params"]) || typeof b.params !== "object" || b.params === null) return E(422, "VALIDATION", "invalid field", ["params"]);
      const pasted = typeof b.params.accessToken === "string" && b.params.accessToken.length >= 20, key = meta.signIn.includes("KEY") && c.hasAppCredentials && Object.keys(b.params).length === 0;
      if (!pasted && !key) { c.status = "ERROR"; c.lastErrorCode = "SESSION_INVALID"; c.updatedAt = now; return E(409, "SESSION_REFUSED", "the broker did not accept this sign-in", ["session_invalid"]); }
      Object.assign(c, { status: "VERIFIED", hasSession: true, sessionIssuedAt: now, sessionExpiresAt: nextSixIst(), verifiedAt: now, lastErrorCode: null, updatedAt: now, accountRef: `***${c.broker.slice(0, 2).toUpperCase()}42` });
      return ok({ connection: brokerView(c) });
    }
    if (act === "verify") { if (!empty()) return E(422, "VALIDATION", "invalid body"); if (!c.hasSession) return E(409, "NO_BROKER_SESSION", "sign in to your broker first", ["no_session"]); c.verifiedAt = now; c.updatedAt = now; return ok({ connection: brokerView(c) }); }
    if (!empty()) return E(422, "VALIDATION", "invalid body");
    Object.assign(c, { status: "DISCONNECTED", hasSession: false, hasAppCredentials: false, sessionExpiresAt: null, accountRef: null, disconnectedAt: now, updatedAt: now });
    if (st.mode.connectionId === c.id) st.mode = { version: st.mode.version + 1, requested: "PAPER", connectionId: null, selectedAt: now };
    st.conns.delete(c.id); return ok({ disconnected: true, cancel: { attempted: 0, cancelled: 0, failed: [] } });
  }
  if (p === "/brokers/mode") {
    if (!onlyKeys(b, ["mode", "expectedVersion", "connectionId", "confirmation"]) || !["PAPER", "LIVE"].includes(b.mode) || !Number.isInteger(b.expectedVersion)) return E(422, "VALIDATION", "invalid field", ["mode / expectedVersion"]);
    if (b.expectedVersion !== st.mode.version) return E(409, "CONFLICT", "your selection changed since you read it: nothing was written", ["version_changed"]);
    if (b.mode === "LIVE") { // as the real service: every refusal reason at once; a valid selection is recorded even while the master switch keeps Live out of effect
      const reasons = [], c = b.connectionId ? st.conns.get(b.connectionId) : null;
      if (b.confirmation !== LIVE_PHRASE) reasons.push("confirmation_phrase");
      if (!c || c.status !== "VERIFIED") reasons.push("broker_not_verified");
      if (!c || !c.hasSession || Date.parse(c.sessionExpiresAt ?? "") <= Date.now()) reasons.push("broker_session_invalid"); else if (Date.now() - Date.parse(c.sessionIssuedAt) > LIVE_REAUTH_MS) reasons.push("reauthentication_required");
      if (reasons.length) return E(409, "LIVE_SELECTION_REFUSED", "Live was not selected", reasons);
      st.mode = { version: st.mode.version + 1, requested: "LIVE", connectionId: c.id, selectedAt: now };
    } else st.mode = { version: st.mode.version + 1, requested: "PAPER", connectionId: null, selectedAt: now };
    return ok({ requested: st.mode.requested, version: st.mode.version, activation: brokerActivation(st) });
  }
  if (p === "/live/limits") {
    const n = (k, min, max, int) => typeof b[k] === "number" && Number.isFinite(b[k]) && b[k] >= min && b[k] <= max && (!int || Number.isInteger(b[k]));
    const keys = ["dailyLossLimit", "maxOrderValue", "maxOpenPositions", "marketOrdersAllowed", "liveAutoExecute", "defaultLots", "expectedVersion"];
    if (!onlyKeys(b, keys) || !keys.every((k) => k in b) || !n("dailyLossLimit", 1, 1e8) || !n("maxOrderValue", 1, 1e9) || !n("maxOpenPositions", 1, 100, true) || !n("defaultLots", 1, 50, true) || typeof b.marketOrdersAllowed !== "boolean" || typeof b.liveAutoExecute !== "boolean") return E(422, "VALIDATION", "invalid field", ["limits"]);
    if (b.expectedVersion !== (latestLimits()?.version ?? 0)) return E(409, "CONFLICT", "your limits changed since you read them: nothing was written", ["version_changed"]);
    const row = { version: (latestLimits()?.version ?? 0) + 1, dailyLossLimit: b.dailyLossLimit, maxOrderValue: b.maxOrderValue, maxOpenPositions: b.maxOpenPositions, marketOrdersAllowed: b.marketOrdersAllowed, liveAutoExecute: b.liveAutoExecute, defaultLots: b.defaultLots, createdAt: now };
    st.limits.push(row); return ok({ limits: row });
  }
  if (p === "/live/orders/preview") { const a = brokerActivation(st); return a.effective === "LIVE" ? E(500, "INTERNAL", "unreachable") : E(409, "LIVE_NOT_ACTIVE", "Live trading is not in effect: no live order can be previewed", a.unmet.map((x) => x.toLowerCase())); }
  if (p === "/live/orders/cancel-all") return empty() ? ok({ attempted: 0, cancelled: 0, failed: [] }) : E(422, "VALIDATION", "invalid body");
  if (/^\/live\/orders\/[0-9a-f-]{36}\/(confirm|cancel)$/.test(p)) return E(404, "NOT_FOUND", "no such live order or ticket");
  return E(404, "NOT_FOUND", "not found");
}
http.createServer((req, res) => {
  const url = new URL(req.url, "http://stub"); let raw = "";
  req.on("data", (c) => { raw += c; });
  req.on("end", () => {
    if (!url.pathname.startsWith("/__")) log.push({ method: req.method, path: url.pathname, headers: Object.keys(req.headers).sort(), hasCookie: "cookie" in req.headers, hasApiKey: "x-api-key" in req.headers }); // test-control calls (/__creds, /__mail, ...) come from the test itself, not the BFF
    if (url.pathname === "/__log") return send(res, 200, { log });
    if (url.pathname === "/__telegram") return send(res, 200, { calls: tgCalls });
    // the capture client's side, simulated: every pending channel becomes ACTIVE (the account can read it), except names starting with "nomember", which are refused
    if (url.pathname === "/__telegram/capture") { tgCapture = { authorizationState: "READY", floodWaitUntil: null, lastErrorCode: null, clientVersion: "capture-2", channelsWatched: 0, lastSeenAt: new Date().toISOString() }; for (const c of tgChannels.values()) if (c.state === "PENDING_VERIFICATION" || c.verifyPending) { const refused = (c.username ?? "").startsWith("nomember"); c.state = refused ? "ACCESS_DENIED" : c.state === "PAUSED" ? "PAUSED" : "ACTIVE"; c.lastErrorCode = refused ? "VERIFY_NOT_A_MEMBER" : null; c.chatId = c.chatId ?? "-1009876543210"; c.title = c.title ?? (c.username ? `@${c.username}` : "Channel"); c.verifyPending = false; c.verifiedAt = new Date().toISOString(); } tgCapture.channelsWatched = [...tgChannels.values()].filter((c) => c.state === "ACTIVE").length; return send(res, 200, { ok: true }); }
    if (url.pathname === "/__approvals") return send(res, 200, { reassign: reassignCalls, inbox: inboxCalls, calls: approvalCalls, exec: execCalls, manage: mgCalls, hub: hubCalls, choice: choiceCalls, traders: traderCalls, quant: quantCalls, news: newsCalls, panel: panelCalls, ai: aiCalls, web: webCalls, webRefusals: webFetchRefusals });
    // D32 browser tests: two synthetic histories for one user, one with a COMPLETED replay and one whose replay is still QUEUED. The second is labelled REAL only so the publish path can be exercised.
    if (url.pathname === "/__intel/seed" && req.method === "POST") { const me = url.searchParams.get("email") ?? "", st = intelState.get(me) ?? intelState.set(me, intelFresh()).get(me), at = new Date().toISOString();
      const mk = (name, provenance, label, status) => { const row = { ...SIG.signalSet.set, id: randomUUID(), name, sourceKind: "STRUCTURED", sourceLabel: label, provenance, permissionNote: "Synthetic messages written for the browser test.", createdAt: at }; st.sets.unshift(row);
        st.replays.push({ runId: randomUUID(), setId: row.id, setName: name, status, completedAt: status === "COMPLETED" ? at : null }); return row; };
      mk("Fixture history", "FIXTURE", "Fixture channel", "COMPLETED"); mk("Labelled history", "REAL", "Labelled channel", "QUEUED"); res.writeHead(204); return res.end(); }
    if (url.pathname === "/__stored-recon" && req.method === "POST") { const st = url.searchParams.get("state"); storedRecon.state = st === "NOT_AVAILABLE" || st === "DIVERGENT" ? st : null; return send(res, 200, { state: storedRecon.state }); }
    if (url.pathname === "/__tg-link" && req.method === "POST") { const rec = USERS[(url.searchParams.get("email") ?? "").toLowerCase()]; if (!rec) return err(res, 404, "NOT_FOUND", "no such user"); tgLinked.add(rec.user.id); return send(res, 200, { linked: true }); }
    if (url.pathname === "/__lifecycle" && req.method === "POST") { const em = url.searchParams.get("email") ?? ""; if (url.searchParams.get("reset") === "1") { newsState.delete(em); return send(res, 200, { state: null }); } const st = newsOf({ email: em }), want = url.searchParams.get("state") ?? ""; st.lc = want && LC[want] ? want : null; return send(res, 200, { state: st.lc }); }
    // D52 test hook (stub only): make a trader's current Access Code expired, as time passing would
    if (url.pathname === "/__expireCode") { const rec = USERS[String(url.searchParams.get("to") ?? "").toLowerCase()]; if (!rec || !accessOf(rec)) return send(res, 404, { ok: false }); rec.codeExpiresAt = new Date(Date.now() - 60_000).toISOString(); return send(res, 200, { ok: true }); }
    if (url.pathname === "/__trading-mode-refusals") return send(res, 200, { refusals: tmRefusals.length }); // 0107 TEST-ONLY: how many LIVE requests the stub refused
    if (url.pathname === "/__brokers/reset" && req.method === "POST") { brokerState.clear(); return send(res, 200, { ok: true }); }
    if (url.pathname === "/__reset") { sourceChoice.clear(); brokerState.clear(); tmSet.clear(); tmRefusals.length = 0; REVIEWS.clear(); ML_LABELS.clear(); epApproved = false; mpApproved = false; arOn = false; aeOn.clear(); SH.jobs.length = 0; SH.evaluated = false; SH.ruleSets.length = 0; SH.rules.clear(); SH.series.length = 0; SH.pb = { latest: 0, active: null, keys: new Map() }; tgLinked.clear(); INBOX.clear(); inboxCalls.length = 0; reassignments.length = 0; reassignCalls.length = 0; tgChannels.clear(); tgCalls.length = 0; tgCapture = { authorizationState: "NOT_CONNECTED", floodWaitUntil: null, lastErrorCode: null, clientVersion: null, channelsWatched: 0, lastSeenAt: null }; USERS["pw1@example.test"] = PW_USER(); USERS["recover@example.test"] = RECOVER_USER(); for (const r of Object.values(USERS)) if (r.user.role === "TRADER" && !r.ephemeral) { delete r.accessCode; delete r.codeRevoked; delete r.codeExpiresAt; delete r.lastSignInAt; if (r.seedName !== undefined) { r.user.displayName = r.seedName; delete r.seedName; } delete r.accessCodeIssuedAt; if (r.user.email === "legacy@example.test") r.noCode = true; } setupState.open = false; setupState.attempts = 0; accountRequests.clear(); traderFailures.clear(); mailState.channel = "LOCAL_OUTBOX"; resets.clear(); outbox.length = 0; for (const [e, u] of Object.entries(USERS)) if (u.ephemeral) delete USERS[e]; mdvChecks.clear(); choiceCalls.length = 0; traderPolicies.clear(); traderActive.clear(); traderCalls.length = 0; traderEvents.length = 0; traderGroups.clear(); invitations.clear(); newsState.clear(); newsCalls.length = 0; webState.clear(); webCalls.length = 0; panelState.clear(); panelCalls.length = 0; aiState = aiFresh(); aiCalls.length = 0; expState.disabled.clear(); expState.diags.length = 0; log.length = 0; failures.clear(); decOverrides.clear(); approvalLog.clear(); approvalCalls.length = 0; execRequests.clear(); execCalls.length = 0; posOv.clear(); orderOv.clear(); exitOrders.clear(); stopEntries.clear(); mgCalls.length = 0; hubState.clear(); hubCalls.length = 0; quantState.clear(); intelState.clear(); platformState.datasets.length = 0; platformState.instruments.length = 0; platformState.fees.length = 0; platformState.options.length = 0; platformState.contractMaster = null; storedRecon.state = null; quantCalls.length = 0; return send(res, 200, {}); }
    if (url.pathname === "/__expire") { sessions.clear(); return send(res, 200, {}); }
    if (url.pathname === "/auth/login" && req.method === "POST") {
      let b; try { b = JSON.parse(raw); } catch { return err(res, 422, "VALIDATION", "a JSON object is required"); }
      const email = String(b.email ?? "").toLowerCase(), u = USERS[email], n = failures.get(email) ?? 0;
      if (n >= 5) return err(res, 403, "FORBIDDEN", "too many attempts, try again later");
      if (!u || u.user.role !== "ADMIN" || !u.password || u.password !== b.password || !(traderActive.get(u.user.id) ?? u.user.isActive)) { failures.set(email, n + 1); return err(res, 401, "UNAUTHENTICATED", "invalid credentials"); } // D47: administrators only
      const t = token(); sessions.set(t, u.user); return send(res, 200, { token: t, expiresAt: new Date(Date.now() + 8 * 3600_000).toISOString(), user: u.user });
    }
    // D34-D38 onboarding and recovery (public). SYNTHETIC; mirrors the backend's rules that the browser shows (the full rules are proven against PostgreSQL in tests/integration/auth/onboarding.test.ts):
    // the one-time setup with an operator code; registration with an invitation (Trader ID + code + the invited e-mail; no role field) and a 6-digit e-mail code; ten wrong attempts lock an invitation;
    // forgot/reset with the same answer for any address. The "e-mails" are kept for the test at GET /__mail?to=<address>.
    if (url.pathname === "/__mail") return send(res, 200, { messages: outbox.filter((m) => m.to === (url.searchParams.get("to") ?? "").toLowerCase()) });
    if (url.pathname === "/__setup/open" && req.method === "POST") { setupState.open = true; setupState.code = newCode(); setupState.attempts = 0; return send(res, 200, { code: setupState.code }); }
    if (url.pathname === "/auth/capabilities") return send(res, 200, { setupOpen: setupState.open, emailDelivery: true, emailOutbox: mailState.channel === "LOCAL_OUTBOX" });
    const pubBody = () => { try { return raw ? JSON.parse(raw) : {}; } catch { return null; } };
    const strictKeys = (b, allowed) => b && typeof b === "object" && Object.keys(b).every((k) => allowed.includes(k));
    const pwBad = (pw) => (typeof pw !== "string" || [...pw].length < 12 ? ["at least 12 characters"] : []); // D46
    if (url.pathname === "/auth/setup" && req.method === "POST") {
      const b = pubBody(); if (!strictKeys(b, ["setupCode", "email", "password", "displayName"])) return send(res, 422, { error: "VALIDATION", message: "unknown field", reasons: [] });
      if (!setupState.open) return err(res, 404, "NOT_FOUND", "the setup is closed, or the setup code is not valid");
      if (pwBad(b.password).length) return send(res, 422, { error: "VALIDATION", message: "password does not meet the policy", reasons: pwBad(b.password) });
      if (setupState.attempts >= 5 || norm(b.setupCode) !== norm(setupState.code)) { setupState.attempts++; return err(res, 404, "NOT_FOUND", "the setup is closed, or the setup code is not valid"); }
      const email = String(b.email).trim().toLowerCase(); USERS[email] = { password: b.password, user: { id: randomUUID(), email, displayName: b.displayName ?? null, role: "ADMIN", isActive: true }, superAdmin: true, verified: false, ephemeral: true };
      setupState.open = false; return send(res, 201, { email, next: "TWINS is set up and you are its platform owner." });
    }
    // test-only (like /__mail): the sign-in values a seeded or approved account has, so the shared signIn fixture can use the right form. SYNTHETIC.
    if (url.pathname === "/__creds") { const rec = USERS[(url.searchParams.get("email") ?? "").toLowerCase()]; if (!rec) return send(res, 200, { role: null }); return send(res, 200, rec.user.role === "TRADER" ? { role: "TRADER", adminId: adminIdOf(USERS[ownerOf(rec)]), traderId: traderIdOf(rec), accessCode: accessOf(rec) } : { role: rec.user.role }); }
    if (url.pathname === "/__mail/channel" && req.method === "POST") { mailState.channel = ["SMTP", "LOCAL_OUTBOX", "NONE"].includes(url.searchParams.get("c")) ? url.searchParams.get("c") : "LOCAL_OUTBOX"; return send(res, 200, { channel: mailState.channel }); }
    // D43: trader sign-in with Admin ID + Trader ID + Access Code. Every refusal the same 401; five failures per Trader ID lock it (403), like the real lockout.
    if (url.pathname === "/auth/trader-login" && req.method === "POST") {
      const b = pubBody(); if (!strictKeys(b, ["adminId", "traderId", "accessCode"]) || typeof b.adminId !== "string" || typeof b.traderId !== "string" || typeof b.accessCode !== "string") return send(res, 422, { error: "VALIDATION", message: "invalid field", reasons: [] });
      const tid = normTid(b.traderId) ?? "invalid", n = traderFailures.get(tid) ?? 0;
      if (n >= 5) return err(res, 403, "FORBIDDEN", "too many attempts, try again later");
      const rec = Object.values(USERS).find((u) => u.user.role === "TRADER" && accessOf(u) && traderIdOf(u) === tid);
      const ok = rec && norm(accessOf(rec)) === norm(b.accessCode) && adminIdOf(USERS[ownerOf(rec)]) === normAid(b.adminId) && (traderActive.get(rec.user.id) ?? rec.user.isActive) && !(rec.codeExpiresAt && Date.parse(rec.codeExpiresAt) <= Date.now()); // D52: an expired code is refused like a wrong one
      if (!ok) { traderFailures.set(tid, n + 1); return err(res, 401, "UNAUTHENTICATED", "invalid credentials"); }
      traderFailures.delete(tid); rec.verified = true; rec.lastSignInAt = new Date().toISOString(); traderEvents.push({ traderUserId: rec.user.id, at: rec.lastSignInAt, type: "auth.trader_login", by: rec.user.email, facts: {} });
      const t = token(); sessions.set(t, rec.user); return send(res, 200, { token: t, expiresAt: new Date(Date.now() + 8 * 3600_000).toISOString(), user: rec.user });
    }
    // D44: a trader's request (Admin ID, name, e-mail). An unknown Admin ID is refused plainly; a duplicate gets the same answer as a new one (the address owner is told).
    if (url.pathname === "/auth/account-requests/trader" && req.method === "POST") {
      const b = pubBody(); if (!strictKeys(b, ["adminId", "displayName", "email"])) return send(res, 422, { error: "VALIDATION", message: "unknown field", reasons: [] });
      if (typeof b.displayName !== "string" || !b.displayName.trim()) return send(res, 422, { error: "VALIDATION", message: "your name is required", reasons: ["displayName:REQUIRED"] });
      const email = String(b.email ?? "").trim().toLowerCase(); if (!/^[^@\s]+@[^@\s]+$/.test(email)) return send(res, 422, { error: "VALIDATION", message: "a valid email is required", reasons: ["email:INVALID"] });
      const aid = normAid(b.adminId), admin = Object.entries(USERS).find(([, u]) => u.user.role === "ADMIN" && u.user.isActive && adminIdOf(u) === aid);
      if (!admin) return send(res, 404, { error: "NOT_FOUND", message: "this Admin ID is not recognised; check it with your administrator", reasons: ["admin_id_unknown"] });
      const next = "Your request was sent to the administrator with that Admin ID. When they approve it, your Trader ID and Access Code are e-mailed to you.";
      for (const r of accountRequests.values()) if (r.email === email && r.status === "PENDING_VERIFICATION" && Date.parse(r.codeExpiresAt) <= Date.now()) Object.assign(r, { status: "EXPIRED", password: null, code: null }); // D48 (0076): a dead unverified request holds nothing
      if (USERS[email] || [...accountRequests.values()].some((r) => r.email === email && (r.status === "PENDING_APPROVAL" || r.status === "PENDING_VERIFICATION"))) { outbox.push({ to: email, kind: "duplicate" }); return send(res, 202, { status: "PENDING_APPROVAL", next }); }
      const id = randomUUID(); accountRequests.set(id, { id, kind: "TRADER", status: "PENDING_APPROVAL", email, displayName: b.displayName.trim(), adminEmail: admin[0], createdAt: new Date().toISOString(), decidedAt: null, decidedBy: null, reason: null, userId: null, approvedVia: null });
      return send(res, 202, { status: "PENDING_APPROVAL", next });
    }
    // D45: an administrator's request (name, e-mail, own password), then the e-mail code: active at once when the owner authorized that e-mail, otherwise waiting for the owner.
    if (url.pathname === "/auth/account-requests/admin" && req.method === "POST") {
      const b = pubBody(); if (!strictKeys(b, ["displayName", "email", "password"])) return send(res, 422, { error: "VALIDATION", message: "unknown field", reasons: [] });
      if (typeof b.displayName !== "string" || !b.displayName.trim()) return send(res, 422, { error: "VALIDATION", message: "your name is required", reasons: ["displayName:REQUIRED"] });
      if (pwBad(b.password).length) return send(res, 422, { error: "VALIDATION", message: "password does not meet the policy", reasons: pwBad(b.password) });
      const email = String(b.email ?? "").trim().toLowerCase(), id = randomUUID(), hint = { requestId: id, emailHint: `${email[0]}***@${email.split("@")[1]}`, expiresAt: new Date(Date.now() + 600_000).toISOString(), next: "Enter the 6-digit code from the e-mail for this address." };
      if (USERS[email] || [...accountRequests.values()].some((r) => r.email === email && r.status === "PENDING_APPROVAL")) { outbox.push({ to: email, kind: "duplicate" }); return send(res, 202, hint); }
      for (const r of accountRequests.values()) if (r.email === email && r.status === "PENDING_VERIFICATION") Object.assign(r, { status: "EXPIRED", password: null, code: null }); // D48 (0076): a new request replaces an unverified one
      accountRequests.set(id, { id, kind: "ADMIN", status: "PENDING_VERIFICATION", email, displayName: b.displayName.trim(), password: b.password, code: sixDigits(), codeExpiresAt: hint.expiresAt, sends: 1, attempts: 0, createdAt: new Date().toISOString(), decidedAt: null, decidedBy: null, reason: null, userId: null, approvedVia: null });
      outbox.push({ to: email, kind: "code", code: accountRequests.get(id).code });
      return send(res, 202, hint);
    }
    const arm = /^\/auth\/account-requests\/admin\/([0-9a-f-]{36})\/(verify|resend)$/.exec(url.pathname);
    if (arm && req.method === "POST") {
      const r = accountRequests.get(arm[1]); if (!r || r.kind !== "ADMIN" || r.status !== "PENDING_VERIFICATION") return err(res, 404, "NOT_FOUND", "this request has expired or is complete; start again");
      if (arm[2] === "resend") { if (r.sends >= 5) return err(res, 429, "RATE_LIMITED", "wait"); r.sends++; r.code = sixDigits(); r.codeExpiresAt = new Date(Date.now() + 600_000).toISOString(); outbox.push({ to: r.email, kind: "code", code: r.code }); return send(res, 202, { expiresAt: r.codeExpiresAt }); }
      const b = pubBody();
      if (b?.code !== r.code) { r.attempts++; if (r.attempts >= 10) { r.status = "EXPIRED"; return send(res, 403, { error: "FORBIDDEN", message: "too many wrong codes", reasons: ["request_locked"] }); } return send(res, 422, { error: "VALIDATION", message: "that code is not correct", reasons: ["code:WRONG"] }); }
      const inv = [...invitations.values()].find((i) => i.role === "ADMIN" && i.email === r.email && i.status === "OPEN");
      if (inv && !USERS[r.email]) {
        const u = { password: r.password, user: { id: randomUUID(), email: r.email, displayName: r.displayName, role: "ADMIN", isActive: true }, verified: true, ephemeral: true }; u.adminId = `ADM-${idPart(u.user.id, 0, 4)}-${idPart(u.user.id, 4, 8)}`;
        USERS[r.email] = u; inv.status = "ACCEPTED"; inv.acceptedAt = new Date().toISOString(); Object.assign(r, { status: "APPROVED", decidedAt: inv.acceptedAt, userId: u.user.id, approvedVia: "OWNER_INVITATION", password: null });
        outbox.push({ to: r.email, kind: "admin-active", adminId: u.adminId });
        return send(res, 200, { status: "ACTIVE", adminId: u.adminId, next: "Your administrator account is active." });
      }
      r.status = "PENDING_APPROVAL"; return send(res, 200, { status: "PENDING_APPROVAL", adminId: null, next: "Your e-mail is confirmed. The platform owner reviews administrator requests." });
    }
    if (url.pathname === "/auth/password/forgot" && req.method === "POST") {
      const b = pubBody(), email = String(b?.email ?? "").trim().toLowerCase();
      if (USERS[email] && USERS[email].user.role === "ADMIN") { /* D47: only administrators have a password */ const t = `twr_${randomBytes(32).toString("base64url")}`; for (const [k, v] of resets) if (v === email) resets.delete(k); resets.set(t, email); outbox.push({ to: email, kind: "reset", token: t }); }
      return send(res, 202, { message: "If an active account uses that address, a reset link is on its way. It works once, for 30 minutes." });
    }
    if (url.pathname === "/auth/password/reset" && req.method === "POST") {
      const b = pubBody(), email = resets.get(b?.token); if (!email) return err(res, 404, "NOT_FOUND", "this reset link is not valid any more; ask for a new one");
      if (pwBad(b.password).length) return send(res, 422, { error: "VALIDATION", message: "password does not meet the policy", reasons: pwBad(b.password) });
      USERS[email].password = b.password; USERS[email].verified = true; resets.delete(b.token); for (const [t, u] of sessions) if (u.email === email) sessions.delete(t); return send(res, 204);
    }
    const bearer = /^Bearer (tws_[A-Za-z0-9_-]{43})$/.exec(req.headers.authorization ?? ""), user = bearer ? sessions.get(bearer[1]) : undefined;
    if (url.pathname === "/auth/change-password" && req.method === "POST") { // as the real service: the current password checked, the policy checked, every OTHER session revoked
      if (!user) return err(res, 401, "UNAUTHENTICATED", "sign in"); let b = {}; try { b = raw ? JSON.parse(raw) : {}; } catch { return err(res, 422, "VALIDATION", "bad body"); }
      const rec = USERS[user.email]; if (!rec || rec.user.role !== "ADMIN" || !rec.password || b.currentPassword !== rec.password) return err(res, 401, "UNAUTHENTICATED", "invalid credentials"); // D47
      if (typeof b.newPassword !== "string" || [...b.newPassword].length < 12) return send(res, 422, { error: "VALIDATION", message: "password does not meet the policy", reasons: ["at least 12 characters"] }); // D46: as the real policy
      rec.password = b.newPassword; for (const [t, u] of sessions) if (u.id === user.id && t !== bearer[1]) sessions.delete(t); return send(res, 204);
    }
    if (url.pathname === "/auth/logout" && req.method === "POST") { if (bearer) sessions.delete(bearer[1]); return send(res, 204); }
    if (!user) return err(res, 401, "UNAUTHENTICATED", "authentication required");
    if (brokerRoutes(req, res, url, raw, user)) return; // 5 Dec 2026: brokers, live trading and the Kite sign-in target (SYNTHETIC, master switch off)
    // D5: the trader's own capital and risk policy. Mirrors the two rules the browser must show (a looser policy is refused field by field; available above total is refused);
    // the full rules are proven against the real database in tests/integration/auth/ownCapitalRisk.test.ts. Nothing is stored: each save answers the next version number.
    if ((url.pathname === "/capital/profile" || url.pathname === "/risk/policy") && req.method === "POST") {
      if (user.role !== "TRADER") return err(res, 404, "NOT_FOUND", "not found");
      let b = null; try { b = raw ? JSON.parse(raw) : null; } catch { b = null; }
      if (!b || typeof b !== "object" || b.accountId !== ACCOUNTS[0].id) return err(res, 404, "NOT_FOUND", "not found");
      if (url.pathname === "/capital/profile") return Number(b.availableCapital) > Number(b.totalCapital) ? send(res, 422, { error: "VALIDATION", message: "the change was refused", reasons: [`availableCapital:INVALID:${b.totalCapital}`] }) : send(res, 200, { accountId: b.accountId, version: 3 });
      const cur = { riskPercent: 1, maxDailyLoss: 50000, maxConcurrentPositions: 6, maxLots: 20 }, reasons = [];
      for (const [k, v] of Object.entries(cur)) if (Number(b[k]) > v) reasons.push(`${k}:LOOSENS_LIMIT:${v}`);
      if (Number(b.minRewardToRisk) < 1.5) reasons.push("minRewardToRisk:LOOSENS_LIMIT:1.5");
      return reasons.length ? send(res, 422, { error: "VALIDATION", message: "the change was refused", reasons }) : send(res, 200, { accountId: b.accountId, version: 3 });
    }
    // WS-5: the alert read marker. One timestamp per user in memory, forward-only and strict, as the backend keeps it (a TRADER route; an ADMIN gets 404).
    if (url.pathname === "/alerts/read-marker") {
      if (user.role !== "TRADER") return err(res, 404, "NOT_FOUND", "not found");
      const cur = alertMarkers.get(user.id) ?? null;
      if (req.method === "GET") return send(res, 200, { scope: "TRADER_ALERTS", seenThrough: cur });
      let b = null; try { b = raw ? JSON.parse(raw) : null; } catch { b = null; }
      if (!b || typeof b !== "object" || Object.keys(b).length !== 1 || typeof b.seenThrough !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(b.seenThrough)) return err(res, 422, "VALIDATION", "seenThrough must be a UTC timestamp");
      // NOT mirrored here: the backend also refuses a time ahead of its own clock. The stub's fixture records were captured under a 2031 test clock, so that rule would refuse every one of them; it is proven in tests/unit/api/userApi.test.ts.
      const next = cur !== null && Date.parse(cur) >= Date.parse(b.seenThrough) ? cur : new Date(b.seenThrough).toISOString();
      alertMarkers.set(user.id, next); return send(res, 200, { scope: "TRADER_ALERTS", seenThrough: next });
    }
    // Stage 10.8: stub of the marketplace routes with the backend's rules (approval of an exact version before install; installed DISABLED; execution only when enabled; typed input). The stub's "runner"
    // completes jobs immediately with the reference module's arithmetic: it is a UI stub, NOT isolation evidence (that is proven against real Docker in tests/integration/marketplace).
    if (url.pathname.startsWith("/marketplace") || url.pathname.startsWith("/admin/marketplace")) {
      const E = (st, error, message, reasons = []) => send(res, st, { error, message, reasons }); let b = {}; if (req.method === "POST") { try { b = raw ? JSON.parse(raw) : {}; } catch { return E(422, "VALIDATION", "a JSON object is required"); } }
      const isAdmin = url.pathname.startsWith("/admin/"); if (isAdmin && user.role !== "ADMIN") return E(403, "FORBIDDEN", "not permitted"); if (!isAdmin && user.role !== "ADMIN") /* D25 */ return E(404, "NOT_FOUND", "not found");
      const T = new Date().toISOString(), SHA = { "1.0.0": "a3893589d0004010a7c22bf1a68f7c95bbac5443706676a0a335b6f070de6f64", "1.1.0": "182290c2dc18b9951e5a42307e0ba64e88d55288a39ff58e90c1f08386f605be" };
      const opsOf = (v) => (v === "1.1.0" ? ["sma", "ema"] : ["sma"]).map((id) => ({ id, title: id === "sma" ? "Simple moving average" : "Exponential moving average", description: "d" }));
      const appr = (v) => mkState.approvals.find((a) => a.version === v && a.status === "APPROVED") ?? null;
      const mods = () => [
        { id: "twins-reference-sma", name: "TWINS reference indicators", summary: "First-party reference module: moving averages over a series TWINS supplies.", category: "INDICATORS", publisher: "TWINS (this repository)", firstParty: true, sourceUrl: "first-party source in this repository", registry: "first-party", licence: { spdx: null, osiApproved: null, summary: "First-party code." }, maintenance: "Maintained with TWINS.", runtime: { id: "alpine-sh", description: "Alpine Linux (busybox sh + awk), pinned by digest", image: "alpine@sha256:28bd5fe8b56d1bd048e5babf5b10710ebe0bae67db86916198a6eec434943f8b" }, runtimeNeeded: "busybox sh + awk", permissions: [{ id: "COMPUTE_TECHNICAL_INDICATORS", description: "Compute indicators over a numeric series that TWINS passes in." }, { id: "READ_MODULE_HEALTH", description: "Answer a health probe." }], requestedPermissions: ["COMPUTE_TECHNICAL_INDICATORS", "READ_MODULE_HEALTH"], network: [], versions: ["1.0.0", "1.1.0"].map((v) => { const a = appr(v); return { version: v, sha256: SHA[v], sha512Integrity: null, bytes: 3072, artifactUrl: null, source: "first-party-build", operations: opsOf(v), releasedAt: null, approval: a ? { id: a.id, decidedAt: a.decidedAt, permissions: a.permissions } : null }; }), installability: "INSTALLABLE", reasons: [], evidence: ["Deterministic tar built in-process; sha256 pinned in the catalogue."], dependencies: [], policyViolations: [] },
        { id: "vectorbt", name: "vectorbt", summary: "Vectorised backtesting library.", category: "BACKTESTING", publisher: "polakowo", firstParty: false, sourceUrl: "https://github.com/polakowo/vectorbt", registry: "PyPI", licence: { spdx: null, osiApproved: false, summary: "Apache 2.0 with the Commons Clause." }, maintenance: "Active (1.2.1).", runtime: null, runtimeNeeded: "CPython with numpy/pandas/numba", permissions: [], requestedPermissions: ["COMPUTE_TECHNICAL_INDICATORS"], network: [], versions: [{ version: "1.2.1", sha256: "352ee4d9f0777508c681110f7df3a748f4229d9a18dae31ed0621ace57b12fe6", sha512Integrity: null, bytes: null, artifactUrl: null, source: "registry", operations: [], releasedAt: null, approval: null }], installability: "REJECTED", reasons: ["Licence is not open source (Commons Clause restriction)."], evidence: ["LICENSE.md: Apache 2.0 + Commons Clause (metadata only)."], dependencies: [], policyViolations: [] },
      ];
      const runtime = { status: "READY", reportedAt: T, checks: [{ id: "engine", ok: true, detail: "stub" }], engine: "stub", rootless: false, limits: null, reconcile: null, runnerId: "stub-runner", detail: null }, policy = { grantable: [{ id: "COMPUTE_TECHNICAL_INDICATORS", description: "Compute indicators." }], neverGranted: ["CREDENTIALS", "BROKER_AUTH", "ORDER_PLACEMENT", "POSITIONS", "RISK_LIMITS", "DECISION_APPROVAL", "EXECUTION", "DATABASE", "FILESYSTEM", "NETWORK", "SHELL"] };
      const view = (i) => ({ id: i.id, moduleId: i.moduleId, version: i.version, sha256: i.version ? SHA[i.version] : null, approvalId: i.approvalId, previousVersion: i.previousVersion, status: i.status, enabled: i.enabled, lastHealth: i.lastHealth, sbom: i.version ? { format: "twins-sbom/1", component: { name: i.moduleId, version: i.version }, dependencies: [], files: 3 } : null, files: i.version ? [{ path: "run.sh", sha256: SHA[i.version], size: 420, executable: true }] : [], createdAt: i.createdAt, updatedAt: T });
      const mine = () => mkState.installs.filter((i) => i.owner === user.email);
      const finish = (i, j) => { const sma = (p, v) => v.map((_, k) => (k + 1 < p ? null : Number((v.slice(k + 1 - p, k + 1).reduce((x, y) => x + y, 0) / p).toFixed(6))));
        if (j.kind === "INSTALL") { i.status = "INSTALLED"; i.version = j.targetVersion; i.approvalId = appr(j.targetVersion)?.id ?? null; j.result = { version: i.version, files: 3 }; }
        else if (j.kind === "UPDATE") { i.previousVersion = i.version; i.version = j.targetVersion; i.enabled = false; j.result = { from: i.previousVersion, to: i.version }; }
        else if (j.kind === "ROLLBACK") { const p = i.previousVersion; i.previousVersion = i.version; i.version = p; i.enabled = false; j.result = { to: p }; }
        else if (j.kind === "UNINSTALL") { i.status = "UNINSTALLED"; i.enabled = false; j.result = { cleanup: { verified: true, containersRemoved: 0, volumesRemoved: 1 } }; }
        else if (j.kind === "HEALTH") { i.lastHealth = { ok: true, at: T, durationMs: 400, code: null, version: i.version }; j.result = i.lastHealth; }
        else if (j.kind === "EXECUTE") j.result = { output: sma(j.input.period, j.input.values), operation: j.operation, label: "MODULE_COMPUTED", durationMs: 500, exitCode: 0, timedOut: false, oomKilled: false, version: i.version };
        j.status = "SUCCEEDED"; j.startedAt = T; j.finishedAt = T; i.events.unshift({ id: crypto.randomUUID(), event: `${j.kind}_DONE`, createdAt: T, detail: {} }); };
      const jv = (j) => ({ attempts: j.status === "QUEUED" ? 0 : 1, maxAttempts: 3, phase: null, lease: null, heartbeatAt: null, recovery: [], ...Object.fromEntries(Object.entries(j).filter(([k]) => k !== "input" && k !== "owner")) });
      if (url.pathname === "/admin/marketplace" && req.method === "GET") return send(res, 200, { modules: mods(), approvals: mkState.approvals.map(({ id, version, status, decidedAt, revokedAt, permissions, note }) => ({ id, moduleId: "twins-reference-sma", version, artifactSha256: SHA[version], permissions, status, note, decidedBy: "admin123", decidedAt, revokedAt })), usage: [], queue: { queued: 0, running: 0, expiredLeases: 0, recoveryRequired: 0, failed24h: 0, succeeded24h: mkState.installs.flatMap((i) => i.jobs).length, oldestQueuedAt: null, lastHeartbeatAt: null }, runtime, policy });
      if (url.pathname === "/admin/marketplace/decisions" && req.method === "POST") {
        if (b.moduleId !== "twins-reference-sma") return E(409, "CONFLICT", "cannot approve: not installable", ["not_installable"]); if (!SHA[b.version]) return E(422, "VALIDATION", "unknown version");
        if (b.decision === "REVOKED") { const a = appr(b.version); if (!a) return E(409, "CONFLICT", "no active approval", ["no_active_approval"]); a.status = "REVOKED"; a.revokedAt = T; return send(res, 200, { approval: { ...a, moduleId: b.moduleId, artifactSha256: SHA[b.version], decidedBy: "admin123", note: null } }); }
        if (b.decision === "APPROVED" && appr(b.version)) return E(409, "CONFLICT", "already approved", ["already_approved"]);
        const a = { id: crypto.randomUUID(), version: b.version, status: b.decision, decidedAt: T, revokedAt: null, permissions: ["COMPUTE_TECHNICAL_INDICATORS", "READ_MODULE_HEALTH"], note: b.note ?? null }; mkState.approvals.push(a); return send(res, 200, { approval: { ...a, moduleId: b.moduleId, artifactSha256: SHA[b.version], decidedBy: "admin123" } });
      }
      if (url.pathname === "/marketplace/modules" && req.method === "GET") return send(res, 200, { modules: mods(), installations: mine().map(view), runtime, policy });
      if (url.pathname === "/marketplace/installations" && req.method === "POST") {
        if (b.moduleId !== "twins-reference-sma") return E(409, "CONFLICT", "not installable", ["not_installable"]); if (!appr(b.version)) return E(409, "CONFLICT", "not approved", ["approval_required"]);
        if (mine().some((i) => i.status !== "UNINSTALLED")) return E(409, "CONFLICT", "already installed", ["already_installed"]);
        const i = { id: crypto.randomUUID(), owner: user.email, moduleId: b.moduleId, version: null, approvalId: null, previousVersion: null, status: "PENDING", enabled: false, lastHealth: null, createdAt: T, events: [], jobs: [] };
        const j = { id: crypto.randomUUID(), installationId: i.id, kind: "INSTALL", status: "QUEUED", targetVersion: b.version, operation: null, input: null, result: null, errorCode: null, createdAt: T, startedAt: null, finishedAt: null };
        mkState.installs.push(i); i.jobs.unshift(j); const out = { installation: view(i), job: jv(j), created: true }; finish(i, j); return send(res, 202, out);
      }
      const m = /^\/marketplace\/(installations|jobs)\/([0-9a-f-]{36})(?:\/(state|jobs))?$/.exec(url.pathname); if (!m) return E(404, "NOT_FOUND", "not found");
      if (m[1] === "jobs") { const j = mine().flatMap((i) => i.jobs).find((x) => x.id === m[2]); return j ? send(res, 200, { job: jv(j) }) : E(404, "NOT_FOUND", "not found"); }
      const i = mine().find((x) => x.id === m[2]); if (!i) return E(404, "NOT_FOUND", "not found");
      if (!m[3] && req.method === "GET") return send(res, 200, { installation: view(i), jobs: i.jobs.map(jv), events: i.events });
      if (m[3] === "state") { if (i.status !== "INSTALLED") return E(409, "CONFLICT", "not installed", ["not_installed"]); if (b.enabled && !appr(i.version)) return E(409, "CONFLICT", "approval revoked", ["approval_revoked"]); i.enabled = b.enabled === true; return send(res, 200, { installation: view(i) }); }
      if (i.status === "UNINSTALLED") return E(409, "CONFLICT", "uninstalled", ["uninstalled"]);
      if (b.kind === "EXECUTE" && !i.enabled) return E(409, "CONFLICT", "enable first", ["disabled"]);
      if (b.kind === "UPDATE" && !appr(b.version)) return E(409, "CONFLICT", "not approved", ["approval_required"]);
      const j = { id: crypto.randomUUID(), installationId: i.id, kind: b.kind, status: "QUEUED", targetVersion: b.version ?? null, operation: b.operation ?? null, input: b.input ?? null, result: null, errorCode: null, createdAt: T, startedAt: null, finishedAt: null };
      i.jobs.unshift(j); const out = { job: jv(j), created: true }; finish(i, j); return send(res, 202, out);
    }
    // Stage 10.7: stub of the Integration Expert routes with the backend's rules: read-only evidence from the caller's own connections; reasoning only through the routed, approved diagnosis model; advisory output.
    if (/^\/experts/.test(url.pathname) || url.pathname.startsWith("/admin/experts")) {
      const E = (st, error, message, reasons = []) => send(res, st, { error, message, reasons }); let b = {}; if (req.method === "POST") { try { b = raw ? JSON.parse(raw) : {}; } catch { return E(422, "VALIDATION", "a JSON object is required"); } }
      aiCalls.push({ user: user.email, method: req.method, path: url.pathname, bodyKeys: Object.keys(b) }); const isAdmin = url.pathname.startsWith("/admin/"); if (isAdmin && user.role !== "ADMIN") return E(403, "FORBIDDEN", "not permitted"); if (!isAdmin && user.role !== "ADMIN") /* D25 */ return E(404, "NOT_FOUND", "not found");
      const tools = (p) => [{ tool: "get_provider_capabilities", provider: p, description: "Capabilities." }, { tool: "get_connection_status", provider: p, description: "Your connections." }, { tool: "get_recent_errors", provider: null, description: "Recent error codes." }];
      const ag = (id, name, cat, p, o = {}) => ({ id, name, version: "1.0.0", category: cat, providerId: p, capabilities: ["Connection status", "Recent failures"], tools: p ? tools(p) : [], requiredPermissions: ["integrations:read", "integrations:configure"], tasks: ["INTEGRATION_DIAGNOSIS"], contextRequirements: ["connection status"], outputSchema: "integration-diagnosis/1", modelRequirements: "An approved, priced model routed for INTEGRATION_DIAGNOSIS.", budgetPolicy: "Per-user and platform AI budgets.", limits: { maxToolCalls: 10, maxEvidenceChars: 8000, maxQuestionChars: 500 }, availability: "AVAILABLE", unavailableReason: null, enabled: !expState.disabled.has(id), sampleQuestions: [`Why is my ${name.replace(" Expert", "")} connection failing?`], ...o });
      const AGENTS = [ag("kite-expert", "Kite Expert", "MARKET_DATA", "kite"), ag("openrouter-expert", "OpenRouter Expert", "AI_INFRASTRUCTURE", "openrouter"), ag("upstox-expert", "Upstox Expert", "MARKET_DATA", null, { availability: "NOT_IMPLEMENTED", unavailableReason: "TWINS has no Upstox adapter: there is nothing to diagnose.", capabilities: [], sampleQuestions: [] })];
      const r = aiState.routes.get("INTEGRATION_DIAGNOSIS"), route = r ? { enabled: r.enabled, primary: r.primary, fallback: r.fallback } : null;
      const cat = { agents: AGENTS, route, toolAllowList: ["get_provider_capabilities", "get_connection_status", "get_recent_errors"].map((t) => ({ tool: t, description: "Read-only.", readOnly: true })) };
      if (url.pathname === "/admin/experts" && req.method === "GET") { const by = {}; for (const d of expState.diags) { const k = `${d.agentId}|${d.status}`; by[k] = (by[k] ?? 0) + 1; } return send(res, 200, { ...cat, usage: Object.entries(by).map(([k, n]) => ({ agentId: k.split("|")[0], status: k.split("|")[1], diagnoses: n, toolCalls: n * 3 })) }); }
      if (url.pathname === "/admin/experts/settings" && req.method === "POST") { const a = AGENTS.find((x) => x.id === b.agentId); if (!a) return E(404, "NOT_FOUND", "unknown agent"); if (typeof b.enabled !== "boolean") return E(422, "VALIDATION", "invalid"); if (b.enabled) expState.disabled.delete(a.id); else expState.disabled.add(a.id); return send(res, 200, { agent: { ...a, enabled: b.enabled } }); }
      if (url.pathname === "/experts" && req.method === "GET") return send(res, 200, cat);
      if (url.pathname === "/experts/diagnoses" && req.method === "GET") return send(res, 200, { diagnoses: expState.diags.filter((d) => d.owner === user.email).map((x) => ({ diagnosis: omit(x, "owner", "aiRun"), aiRun: x.aiRun })) });
      const usable = (id) => { const a = AGENTS.find((x) => x.id === id); if (!a) return [404, "unknown agent", []]; if (a.availability !== "AVAILABLE") return [409, a.unavailableReason, ["not_implemented"]]; if (expState.disabled.has(a.id)) return [409, "an administrator disabled this specialist", ["agent_disabled"]]; return a; };
      const evidence = (a) => { const mine = [...(hubState.get(user.email) ?? new Map()).values()].filter((i) => i.pid === a.providerId); const at = new Date().toISOString(); return [{ id: "E1", tool: "get_provider_capabilities", provider: a.providerId, observedAt: at, missing: null, truncated: false, data: { id: a.providerId, hubSupport: "FULL" } }, { id: "E2", tool: "get_connection_status", provider: a.providerId, observedAt: at, missing: mine.length ? null : "NO_CONNECTION: no connection of this provider", truncated: false, data: mine.map((i) => ({ connectionId: i.id, name: i.name, authentication: i.d.auth, connectivity: i.d.connectivity, admin: i.d.admin })) }, { id: "E3", tool: "get_recent_errors", provider: a.providerId, observedAt: at, missing: "NO_RECORDED_ERRORS", truncated: false, data: null }]; };
      const calls = (ev) => ev.map((e) => ({ evidenceId: e.id, tool: e.tool, args: e.tool === "get_recent_errors" ? {} : { provider: e.provider }, ok: true, count: Array.isArray(e.data) ? e.data.length : e.data ? 1 : 0, missing: e.missing !== null }));
      if (url.pathname === "/experts/context" && req.method === "GET") { const a = usable(url.searchParams.get("agent")); if (Array.isArray(a)) return E(a[0], a[0] === 404 ? "NOT_FOUND" : "CONFLICT", a[1], a[2]); const ev = evidence(a); return send(res, 200, { agentId: a.id, connectionId: null, evidence: ev, toolCalls: calls(ev), label: "TWINS_RECORDS" }); }
      if (url.pathname === "/experts/diagnose" && req.method === "POST") {
        if (Object.keys(b).some((k) => !["agentId", "question", "idempotencyKey", "connectionId"].includes(k)) || typeof b.question !== "string" || b.question.length < 3 || !/^[A-Za-z0-9_.:-]{8,128}$/.test(String(b.idempotencyKey ?? ""))) return E(422, "VALIDATION", "invalid");
        const a = usable(b.agentId); if (Array.isArray(a)) return E(a[0], a[0] === 404 ? "NOT_FOUND" : "CONFLICT", a[1], a[2]); const prev = expState.diags.find((d) => d.owner === user.email && d.key === b.idempotencyKey); if (prev) { const d = omit(prev, "owner", "aiRun", "key"), aiRun = prev.aiRun; return send(res, 200, { diagnosis: d, aiRun, created: false }); }
        const ev = evidence(a), m = r?.enabled && r.primary ? aiState.models.get(`${r.primary.provider}/${r.primary.model}`) : null, conn = [...(hubState.get(user.email) ?? new Map()).values()].find((i) => i.pid === r?.primary?.provider && i.d.admin === "ENABLED");
        const code = !r?.enabled ? "TASK_NOT_ENABLED" : !m || m.approval !== "APPROVED" ? "MODEL_NOT_APPROVED" : m.inputPricePerMTok === null ? "PRICE_UNKNOWN" : !conn ? "NO_ENABLED_CONNECTION" : null, at = new Date().toISOString(), id = `9999aaaa-0000-4000-8000-${String(expState.diags.length + 1).padStart(12, "0")}`;
        const aiRun = { id: id.replace("9999aaaa", "9999bbbb"), status: code ? "BLOCKED" : "SUCCEEDED", provider: code ? null : m.provider, model: code ? null : m.modelId, promptId: "twins.ai.integration_diagnosis", promptVersion: "1.0.0", attempts: code ? [] : [{ provider: m.provider, model: m.modelId, outcome: "RESPONDED" }], inputTokens: code ? null : 900, outputTokens: code ? null : 120, costClass: code ? null : "ACTUAL", actualCostUsd: code ? null : 0.0002, estimatedCostUsd: null, errorCode: code, requestedAt: at, respondedAt: at };
        const missingConn = ev[1].missing !== null;
        const diag = code ? null : { summary: missingConn ? "There is no connection of this provider to diagnose." : "The connection has a stored credential but no successful connection test.", observedFacts: [{ fact: missingConn ? "No connection of this provider exists." : "Authentication has not been proven by a test.", evidence: ["E2"] }], evidenceRefs: ["E2"], diagnosis: missingConn ? "Not connected." : "Not yet tested.", confidence: "VERIFIED", possibleCauses: [{ cause: missingConn ? "The provider was never connected." : "No connection test was run.", likelihood: "LIKELY" }], nextSteps: ["Open the Integration Hub."], userActions: [missingConn ? "Connect the provider in the Integration Hub." : "Click Test connection on the connection."], warnings: [], limitations: ["Based only on TWINS records."], evidenceInsufficient: false, label: "AI_DERIVED", advisory: true };
        const d = { id, agentId: a.id, agentVersion: "1.0.0", connectionId: null, question: b.question, status: code ? "BLOCKED" : "COMPLETED", toolCalls: calls(ev), evidence: ev, aiRunId: aiRun.id, diagnosis: diag, label: "AI_DERIVED", errorCode: code, createdAt: at, completedAt: at };
        expState.diags.unshift({ ...d, owner: user.email, key: b.idempotencyKey, aiRun }); return send(res, 201, { diagnosis: d, aiRun, created: true });
      }
      return E(404, "NOT_FOUND", "not found");
    }
    // D49: stub of THE OpenRouter gateway with the backend's rules: ONE connection (the platform owner's hub connection), administrators read, only the platform owner changes models, routing and the
    // budget; the monthly ceiling is a hard stop; a Telegram extraction is a proposal shown beside the deterministic reading; nothing returns a key.
    if (/^\/admin\/ai\/(overview|policy|catalogue\/refresh|gateway\/check-key|health|recommendations|routes\/apply-recommended|analytics|requests|runs|agents|agents\/run|pause|override|agent-budgets|history|reconcile)$/.test(url.pathname)) {
      const E = (st, error, message, reasons = []) => send(res, st, { error, message, reasons }); let b = {}; if (req.method === "POST") { try { b = raw ? JSON.parse(raw) : {}; } catch { return E(422, "VALIDATION", "a JSON object is required"); } }
      aiCalls.push({ user: user.email, method: req.method, path: url.pathname, bodyKeys: Object.keys(b) });
      if (user.role !== "ADMIN") return E(403, "FORBIDDEN", "not permitted");
      const owner = !!USERS[user.email]?.superAdmin, p = url.pathname.slice("/admin/ai/".length), now = new Date().toISOString();
      const gwList = []; for (const [email, m] of hubState) if (USERS[email]?.superAdmin) for (const i of m.values()) if (i.pid === "openrouter" && !i.disc) gwList.push({ email, i });
      const g = gwList.length === 1 ? gwList[0].i : null, cred = g?.creds.find((c) => c.status === "ACTIVE");
      const state = gwList.length === 0 ? "NOT_CONNECTED" : gwList.length > 1 ? "AMBIGUOUS" : !cred ? "NO_CREDENTIAL" : g.d.auth === "EXPIRED" || g.d.auth === "REVOKED" || (g.lastTest.ok === false && g.d.auth !== "AUTHENTICATED") ? "AUTH_FAILED" : g.d.auth !== "AUTHENTICATED" ? "NOT_TESTED" : g.d.admin !== "ENABLED" ? "DISABLED" : "READY";
      const pol = aiState.policy, spent = aiState.runs.reduce((a, r) => a + (r.actualCostUsd ?? 0) + (r.estimatedCostUsd ?? 0), 0), r6 = (n) => Math.round(n * 1e6) / 1e6;
      const month = `${now.slice(0, 7)}-01`, override = pol.overrideUsd !== null && pol.overrideMonth === month ? pol.overrideUsd : null, hard = r6((pol.monthlyTotalUsd * pol.hardLimitPct) / 100 + (override ?? 0)); // as the database computes it
      const keep = () => { aiState.history.unshift({ version: aiState.policy.version, changedAt: now, changedBy: user.id.slice(0, 8), values: { monthly_total_usd: aiState.policy.monthlyTotalUsd, hard_limit_pct: aiState.policy.hardLimitPct, warn_pct: aiState.policy.warnPct, critical_pct: aiState.policy.criticalPct, paused: aiState.policy.paused, override_usd: aiState.policy.overrideUsd } }); };
      const agentRowsOf = () => [...aiState.agentBudgets.values()].map((a) => { const mine = aiState.runs.filter((x) => x.agent === a.agent); return { ...a, label: AI_AGENT_IDS[a.agent], monthCommittedUsd: r6(mine.reduce((s2, x) => s2 + (x.actualCostUsd ?? 0), 0)), monthActualUsd: r6(mine.reduce((s2, x) => s2 + (x.actualCostUsd ?? 0), 0)), runs: mine.length }; });
      const reqRows = () => aiState.runs.filter((r) => r.model || r.errorCode?.startsWith("BUDGET")).map((r) => ({ occurredAt: r.requestedAt, task: r.task, provider: "openrouter", model: r.model ?? "deepseek/deepseek-v4-flash", actualModel: r.model, upstreamProvider: r.status === "SUCCEEDED" ? "StubHost" : null, routeRole: r.routeRole ?? "PRIMARY", outcome: r.status === "SUCCEEDED" ? "OK" : r.errorCode?.startsWith("BUDGET") ? "BUDGET_BLOCKED" : "PROVIDER_ERROR", failureClass: r.status === "SUCCEEDED" ? "NONE" : r.errorCode?.startsWith("BUDGET") ? "BUDGET" : "PROVIDER_OUTAGE", errorKind: null, latencyMs: 640, inputTokens: r.inputTokens ?? 0, outputTokens: r.outputTokens ?? 0, costUsd: r.estimatedCostUsd ?? 0, providerCostUsd: r.actualCostUsd ?? null, costClass: r.costClass ?? "NONE", runId: r.id, agent: r.agent ?? null, cachedTokens: r.status === "SUCCEEDED" ? 12 : null, providerRequestId: r.status === "SUCCEEDED" ? `gen-${r.id.slice(-12)}` : null, attempt: 1 }));
      if (p === "overview" && req.method === "GET") {
        const pct = hard - spent < 0.0001 ? 100 : (spent / hard) * 100, alerts = [];
        if (pol.paused) alerts.push({ level: "STOP", code: "AI_PAUSED", text: `AI is paused by the platform owner${pol.pausedReason ? `: ${pol.pausedReason}` : ""}. No AI request is sent until it is resumed. Trading checks are not affected.` });
        if (pct >= 100) alerts.push({ level: "STOP", code: "BUDGET_MONTHLY_EXHAUSTED", text: "This month's AI budget is used up. New AI requests are blocked until next month (00:00 UTC on the 1st) or until the owner changes the budget. Trading checks are not affected." });
        else if (pct >= pol.criticalPct) alerts.push({ level: "WARN", code: "BUDGET_MONTHLY_CRITICAL", text: `${Math.floor(pct)}% of this month's AI budget is used (critical level ${pol.criticalPct}%). Quality escalation to a more capable model is skipped until next month.` });
        else if (pct >= pol.warnPct) alerts.push({ level: "INFO", code: "BUDGET_MONTHLY_WARNING", text: `${Math.floor(pct)}% of this month's AI budget is used (warning level ${pol.warnPct}%).` });
        if (override !== null) alerts.push({ level: "INFO", code: "BUDGET_OVERRIDE_ACTIVE", text: `A budget override of $${override.toFixed(2)} is in force for this month: ${pol.overrideReason}` });
        if (state !== "READY") alerts.push({ level: state === "NOT_CONNECTED" ? "INFO" : "WARN", code: `GATEWAY_${state}`, text: state === "NOT_CONNECTED" ? "OpenRouter is not connected. AI features are off; everything else works." : "The OpenRouter connection needs attention before AI can run." });
        const agentRows = [...aiState.routes.values()].map((r) => { const mine = aiState.runs.filter((x) => x.task === r.task); return { task: r.task, agent: AI_AGENT[r.task][0], enabled: r.enabled, monthlyBudgetUsd: r.monthlyBudgetUsd, complex: r.complex, monthCommittedUsd: r6(mine.reduce((a, x) => a + (x.actualCostUsd ?? 0), 0)), monthActualUsd: r6(mine.reduce((a, x) => a + (x.actualCostUsd ?? 0), 0)), runs: mine.length }; });
        return send(res, 200, { gateway: { state, instanceId: g?.id ?? null, ownedByCaller: gwList.length === 1 && gwList[0].email === user.email, adminState: g?.d.admin ?? null, authState: g?.d.auth ?? null, connectivityState: g?.d.connectivity ?? null, lastTestAt: g?.lastTest.at ?? null, lastTestOk: g?.lastTest.ok ?? null, lastErrorCode: g?.lastTest.errorCode ?? null, credentialVersion: cred ? g.creds.indexOf(cred) + 1 : null, connections: gwList.length, provider: "openrouter",
            key: aiState.key ?? { checkedAt: null, limitUsd: null, limitReset: null, limitRemainingUsd: null, usageMonthlyUsd: null, freeTier: null }, catalogue: aiState.catalogue },
          policy: pol, canEdit: owner, budget: { month, hardLimitUsd: hard, baseLimitUsd: r6((pol.monthlyTotalUsd * pol.hardLimitPct) / 100), overrideUsd: override, warnUsd: r6((hard * pol.warnPct) / 100), criticalUsd: r6((hard * pol.criticalPct) / 100), state: pol.paused ? "PAUSED" : pct >= 100 ? "EXHAUSTED" : pct >= pol.criticalPct ? "CRITICAL" : pct >= pol.warnPct ? "WARNING" : "OK" },
          spend: { dayCommittedUsd: r6(spent), weekCommittedUsd: r6(spent), monthCommittedUsd: r6(spent), monthActualUsd: r6(spent), monthEstimatedUsd: 0, monthUncertainUsd: 0, monthReconciledUsd: 0, reservedUsd: 0, inFlight: 0, monthRuns: aiState.runs.length, remainingUsd: r6(Math.max(0, hard - spent)), usedPct: Math.round(Math.min(100, pct) * 10) / 10 },
          alerts, agents: agentRows, agentBudgets: agentRowsOf(), note: "Committed = what counts against the limits: OpenRouter's reported cost (ACTUAL), else the estimate. Periods are UTC." });
      }
      if (p === "policy" && req.method === "GET") return send(res, 200, { policy: pol });
      if (p === "agent-budgets" && req.method === "GET") return send(res, 200, { canEdit: owner, agents: agentRowsOf() });
      if (p === "history" && req.method === "GET") return send(res, 200, { current: { version: pol.version, hardLimitUsd: hard }, versions: aiState.history.slice(0, 50), months: [{ month, committedUsd: r6(spent), actualUsd: r6(spent), estimatedUsd: 0, uncertainUsd: 0, reconciledUsd: 0, runs: aiState.runs.length, released: 0 }], note: "Calendar months in UTC. A request counts in the month in which it was reserved (when it started), also when it settles, fails or is reconciled in a later month; it never counts in two months." });
      if (p === "health" && req.method === "GET") { const by = new Map(); for (const r of reqRows()) { const x = by.get(r.model) ?? { attempts: 0, ok: 0, invalid: 0, failed: 0 }; x.attempts++; if (r.outcome === "OK") x.ok++; else x.failed++; by.set(r.model, x); } return send(res, 200, { models: [...aiState.models.values()].filter((m) => m.provider === "openrouter" && (m.approval === "APPROVED" || by.has(m.modelId))).map((m) => { const x = by.get(m.modelId) ?? { attempts: 0, ok: 0, invalid: 0, failed: 0 }; return { modelId: m.modelId, displayName: m.displayName, approval: m.approval, listed: m.listed, state: !m.listed ? "UNAVAILABLE" : x.attempts < 3 ? "UNKNOWN" : x.ok / x.attempts >= 0.9 ? "HEALTHY" : "DEGRADED", window: "7d", ...x, meanLatencyMs: x.attempts ? 640 : null, lastFailure: null, lastSuccessAt: m.lastSuccessAt }; }) }); }
      if (p === "recommendations" && req.method === "GET") { const ev = (id) => { const m = id ? aiState.models.get(`openrouter/${id}`) : null; return m ? { modelId: id, displayName: m.displayName, family: "X", approved: m.approval === "APPROVED", score: 0.8, parts: { compatibility: 1, reliability: 0.7, availability: 0.8, latency: 0.7, price: 1 }, worstCaseUsd: 0.0005, reasons: [], excluded: null } : null; }; const leg = (id, labelText) => (id === null ? null : { family: labelText.toUpperCase().replace(/ /g, "_"), label: labelText, best: ev(id), candidates: [] });
        return send(res, 200, { tasks: Object.entries(AI_RECS).map(([t, [a, f2, x]]) => ({ task: t, agent: AI_AGENT[t][0], primary: leg(a, a.startsWith("qwen") ? "Qwen Flash" : "DeepSeek Flash"), fallback: leg(f2, f2?.startsWith("qwen") ? "Qwen Flash" : "DeepSeek Pro"), escalation: leg(x, "DeepSeek Pro") })) }); }
      if (p === "analytics" && req.method === "GET") { const rows = reqRows(), ok = rows.filter((r) => r.outcome === "OK"), act = r6(rows.reduce((a, r) => a + (r.providerCostUsd ?? 0), 0)), day = now.slice(0, 10), byKey = (k) => { const m = new Map(); for (const r of rows) { const x = m.get(r[k]) ?? { key: r[k], requests: 0, ok: 0, failed: 0, actualUsd: 0, estimatedUsd: 0, inputTokens: 0, outputTokens: 0, successRate: null }; x.requests++; if (r.outcome === "OK") x.ok++; else x.failed++; x.actualUsd = r6(x.actualUsd + (r.providerCostUsd ?? 0)); x.successRate = Math.round((x.ok / x.requests) * 1000) / 10; m.set(r[k], x); } return [...m.values()]; };
        return send(res, 200, { from: new Date(Date.now() - 30 * 86_400_000).toISOString(), to: now, model: url.searchParams.get("model"), task: url.searchParams.get("task"), totals: { requests: rows.length, successful: ok.length, failed: rows.length - ok.length, budgetBlocked: rows.filter((r) => r.outcome === "BUDGET_BLOCKED").length, invalidOutput: 0, inputTokens: rows.reduce((a, r) => a + r.inputTokens, 0), outputTokens: rows.reduce((a, r) => a + r.outputTokens, 0), cachedTokens: rows.reduce((a, r) => a + (r.cachedTokens ?? 0), 0), actualUsd: act, estimatedUsd: 0, meanLatencyMs: ok.length ? 640 : null, fallbacks: 0, escalations: rows.filter((r) => r.routeRole === "ESCALATION").length, fallbackRate: 0, escalationRate: 0 },
          byModel: byKey("model"), byTask: byKey("task").map((x) => ({ ...x, agent: AI_AGENT[x.key]?.[0] ?? x.key })), byAgent: byKey("agent").map((x) => ({ ...x, agent: AI_AGENT_IDS[x.key] ?? x.key })), byFailure: [], daily: rows.length ? [{ day, actualUsd: act, estimatedUsd: 0, requests: rows.length, barPct: 100 }] : [], note: "Actual = the cost OpenRouter reported for each request." }); }
      if (p === "requests" && req.method === "GET") return send(res, 200, { requests: reqRows().filter((r) => url.searchParams.get("failures") !== "true" || r.outcome !== "OK").slice(0, 50) });
      if (p === "runs" && req.method === "GET") return send(res, 200, { runs: aiState.runs.filter((r) => r.owner === user.email).map((x) => omit(x, "owner", "key")) });
      if (p === "agents" && req.method === "GET") return send(res, 200, { agents: [["telegram-extraction", "TELEGRAM_EXTRACTION", "text"], ["signal-classification", "SIGNAL_CLASSIFICATION", "text"], ["admin-assistant", "GENERAL_ASSISTANT", "text"]].map(([id, task, source]) => ({ id, task, label: AI_AGENT[task][0], source })) });
      if (req.method !== "POST") return E(405, "FORBIDDEN", "method not allowed");
      if (p === "catalogue/refresh") { const add = (id, o) => { const k = `openrouter/${id}`, cur = aiState.models.get(k); aiState.models.set(k, { provider: "openrouter", modelId: id, displayName: o.displayName ?? id, listed: true, lifecycle: null, contextWindow: 128000, maxOutputTokens: 8192, inputModalities: ["text"], outputModalities: ["text"], capabilities: { jsonMode: true, structuredOutputs: true, free: id.endsWith(":free") }, inputPricePerMTok: o.in ?? null, outputPricePerMTok: o.out ?? null, priceSource: o.in === undefined ? null : "PROVIDER_API", priceReference: null, priceVerifiedAt: o.in === undefined ? null : now, catalogueSeenAt: now, approval: cur?.approval ?? "UNREVIEWED", approvalAt: cur?.approvalAt ?? null, approvalNote: cur?.approvalNote ?? null, lastSuccessAt: cur?.lastSuccessAt ?? null }); };
        add("deepseek/deepseek-v4-flash", { displayName: "DeepSeek: V4 Flash", in: 0.2, out: 0.8 }); add("deepseek/deepseek-v4-pro", { displayName: "DeepSeek: V4 Pro", in: 1, out: 4 }); add("qwen/qwen3.5-flash", { displayName: "Qwen: Qwen3.5 Flash", in: 0.1, out: 0.4 }); add("qwen/qwen3.5-flash:free", { displayName: "Qwen: Qwen3.5 Flash (free)", in: 0, out: 0 }); add("google/gemini-2.5-flash-lite", { displayName: "Google: Gemini 2.5 Flash Lite", in: 0.1, out: 0.4 }); add("test/unpriced", { displayName: "Unpriced" });
        aiState.catalogue = { refreshedAt: now, models: 6, complete: true, error: null }; return send(res, 200, { provider: "openrouter", models: 6, delisted: 0, complete: true, dropped: 0 }); }
      if (p === "gateway/check-key") { if (state !== "READY") return E(409, "CONFLICT", "the OpenRouter connection is not ready", [`gateway_${state.toLowerCase()}`]); aiState.key = { checkedAt: now, limitUsd: null, limitReset: null, limitRemainingUsd: null, usageMonthlyUsd: 0.1, freeTier: false }; return send(res, 200, { key: { accepted: true, ...aiState.key } }); } // D50: no provider-side limit is required
      if (p === "reconcile") { if (state !== "READY") return E(409, "CONFLICT", "the OpenRouter connection is not ready", [`gateway_${state.toLowerCase()}`]); return send(res, 200, { checked: 0, reconciled: 0, pending: 0, failed: 0, deltaUsd: 0 }); } // every stub cost is reported (ACTUAL): nothing to check
      if (!owner && p !== "agents/run") return E(403, "FORBIDDEN", "only the platform owner changes AI settings", ["platform_owner_only"]);
      const reasonOk = (v) => typeof v === "string" && v.trim().length >= 3 && v.length <= 300;
      if (p === "pause") { if (b.version !== pol.version) return E(409, "CONFLICT", "the budget changed meanwhile: reload and try again", ["stale_version"]); if (typeof b.paused !== "boolean") return E(422, "VALIDATION", "paused must be true or false"); if (b.paused && !reasonOk(b.reason)) return E(422, "VALIDATION", "give a reason of 3-300 characters", ["give a reason of 3-300 characters"]);
        aiState.policy = { ...pol, paused: b.paused, pausedReason: b.paused ? b.reason.trim() : null, pausedAt: b.paused ? now : null, pausedBy: b.paused ? user.id.slice(0, 8) : null, version: pol.version + 1, updatedAt: now, updatedBy: user.id.slice(0, 8) }; keep(); return send(res, 200, { policy: aiState.policy }); }
      if (p === "override") { if (b.version !== pol.version) return E(409, "CONFLICT", "the budget changed meanwhile: reload and try again", ["stale_version"]); if (b.clear !== true && (!(Number(b.usd) > 0) || !reasonOk(b.reason))) return E(422, "VALIDATION", "give an amount and a reason", ["give a reason of 3-300 characters"]);
        aiState.policy = { ...pol, overrideUsd: b.clear === true ? null : Number(b.usd), overrideMonth: b.clear === true ? null : month, overrideReason: b.clear === true ? null : b.reason.trim(), version: pol.version + 1, updatedAt: now, updatedBy: user.id.slice(0, 8) }; keep(); return send(res, 200, { policy: aiState.policy }); }
      if (p === "agent-budgets") { const a = aiState.agentBudgets.get(b.agent); if (!a) return E(404, "NOT_FOUND", "not found"); if (typeof b.enabled !== "boolean") return E(422, "VALIDATION", "enabled must be true or false");
        Object.assign(a, { enabled: b.enabled, monthlyBudgetUsd: b.monthlyBudgetUsd ?? null, updatedAt: now, updatedBy: user.id.slice(0, 8) }); return send(res, 200, { agent: a }); }
      if (p === "policy") { if (b.version !== pol.version) return E(409, "CONFLICT", "the budget changed meanwhile: reload and try again", ["stale_version"]); const n = { ...pol, ...omit(b, "version") }; if (n.warnPct >= n.criticalPct) return E(422, "VALIDATION", "the warning threshold must be below the critical one", ["the warning threshold must be below the critical one"]); if (n.criticalPct >= n.hardLimitPct) return E(422, "VALIDATION", "the critical threshold must be below the hard limit", ["the critical threshold must be below the hard limit"]); if (n.dailyTargetUsd > n.weeklyTargetUsd) return E(422, "VALIDATION", "the daily budget must not exceed the weekly one", ["the daily budget must not exceed the weekly one"]); if (n.weeklyTargetUsd > n.monthlyTotalUsd || n.defaultRequestUsd > n.complexRequestUsd || n.complexRequestUsd > n.dailyTargetUsd) return E(422, "VALIDATION", "the limits are not consistent", ["the limits are not consistent"]);
        aiState.policy = { ...n, version: pol.version + 1, updatedAt: now, updatedBy: user.id.slice(0, 8) }; keep(); return send(res, 200, { policy: aiState.policy }); }
      if (p === "routes/apply-recommended") { const results = (b.tasks ?? []).map((t) => { const [a, f2, x] = AI_RECS[t] ?? [null, null, null], need = [a, f2, x].filter(Boolean).find((id) => aiState.models.get(`openrouter/${id}`)?.approval !== "APPROVED"); if (need) return { task: t, applied: false, reason: `approve ${need} first` }; Object.assign(aiState.routes.get(t), { enabled: b.enable === true, primary: { provider: "openrouter", model: a }, fallback: f2 ? { provider: "openrouter", model: f2 } : null, escalation: x ? { provider: "openrouter", model: x } : null, updatedAt: now }); return { task: t, applied: true, reason: null }; }); return send(res, 200, { results }); }
      if (p === "agents/run") {
        const map = { "telegram-extraction": "TELEGRAM_EXTRACTION", "signal-classification": "SIGNAL_CLASSIFICATION", "admin-assistant": "GENERAL_ASSISTANT" }, task = map[b.agent]; if (!task || typeof b.text !== "string" || b.text.trim().length < 3 || !/^[A-Za-z0-9_.:-]{8,128}$/.test(String(b.idempotencyKey ?? ""))) return E(422, "VALIDATION", "invalid");
        const route = aiState.routes.get(task), m = route?.primary ? aiState.models.get(`openrouter/${route.primary.model}`) : null, budget = spent + 0.0005 > hard, ab = aiState.agentBudgets.get(b.agent);
        const blocked = state !== "READY" ? `GATEWAY_${state}` : !route?.enabled ? "TASK_NOT_ENABLED" : !m || m.approval !== "APPROVED" ? "MODEL_NOT_APPROVED" : pol.paused ? "BUDGET_PAUSED" : !ab?.enabled ? "BUDGET_AGENT_DISABLED" : budget ? "BUDGET_MONTHLY" : null; // the database's order: paused, the agent, then the month
        const base = { id: `9999aaaa-0000-4000-8000-${String(aiState.runs.length + 1).padStart(12, "0")}`, task, requestedAt: now, respondedAt: now, promptId: `twins.ai.${task.toLowerCase()}`, promptVersion: "1.1.0", promptSha256: "a".repeat(64), inputChars: b.text.length, evidenceRefs: [], label: "AI_DERIVED", inputTokens: blocked ? null : 300, outputTokens: blocked ? null : 40, agent: b.agent, routeRole: "PRIMARY", parentRunId: null, upstreamProvider: blocked ? null : "StubHost", estimatedCostUsd: null };
        const buy = /\b(BUY|SELL)\s+([A-Z]{2,20})/.exec(b.text), output = task === "TELEGRAM_EXTRACTION" ? { isSignal: !!buy, instrument: buy?.[2] ?? null, instrumentType: buy ? "EQUITY" : "UNKNOWN", direction: buy?.[1] ?? null, strike: null, optionType: null, entry: null, stopLoss: null, targets: [], confidence: 0.82, rationale: "a trade call", _label: "AI_DERIVED", _advisory: true } : task === "SIGNAL_CLASSIFICATION" ? { label: buy ? "SIGNAL" : "NOISE", confidence: 0.8, rationale: "x", _label: "AI_DERIVED", _advisory: true } : { answer: "Open Integrations, choose OpenRouter and press Test connection.", _label: "AI_DERIVED", _advisory: true };
        const run = blocked ? { ...base, status: "BLOCKED", provider: null, model: null, attempts: [], output: null, costClass: null, actualCostUsd: null, errorCode: blocked, quality: null } : { ...base, status: "SUCCEEDED", provider: "openrouter", model: m.modelId, attempts: [{ provider: "openrouter", model: m.modelId, outcome: "RESPONDED", ms: 640, leg: "PRIMARY" }], output, costClass: "ACTUAL", actualCostUsd: 0.000123, errorCode: null, quality: { score: 0.82, passed: true, reasons: [], minScore: 0.6, escalation: null, accepted: "PRIMARY" } };
        if (!blocked) m.lastSuccessAt = now; aiState.runs.unshift({ ...run, owner: user.email, key: b.idempotencyKey });
        return send(res, 201, { agent: b.agent, task, run, escalation: null, created: true, ...(task === "TELEGRAM_EXTRACTION" ? { deterministic: buy ? { kind: "SIGNAL", instrument: buy[2], direction: buy[1], entry: null, stopLoss: null, targets: [] } : { kind: "NONE" }, agreement: blocked ? null : { isSignal: true, instrument: true, direction: true, stopLoss: null } } : {}) });
      }
      return E(404, "NOT_FOUND", "not found");
    }
    // Stage 10.6: stub of the AI governance routes with the backend's rules: listed is not approved; an unpriced or unapproved model is never called; output is labelled AI_DERIVED; cost classes are kept apart.
    if (/^\/ai\//.test(url.pathname) || /^\/admin\/ai\//.test(url.pathname)) {
      const E = (st, error, message, reasons = []) => send(res, st, { error, message, reasons }); let b = {}; if (req.method === "POST") { try { b = raw ? JSON.parse(raw) : {}; } catch { return E(422, "VALIDATION", "a JSON object is required"); } }
      aiCalls.push({ user: user.email, method: req.method, path: url.pathname, bodyKeys: Object.keys(b) });
      const isAdmin = url.pathname.startsWith("/admin/"); if (isAdmin && user.role !== "ADMIN") return E(403, "FORBIDDEN", "not permitted"); if (!isAdmin && user.role !== "ADMIN") /* D25 */ return E(404, "NOT_FOUND", "not found");
      const p = url.pathname.replace(/^\/admin/, "");
      if (p === "/ai/models" && req.method === "GET") return send(res, 200, { models: [...aiState.models.values()], tasks: AI_TASKS });
      if (p === "/ai/routes" && req.method === "GET") return send(res, 200, { routes: [...aiState.routes.values()] });
      if (p === "/ai/usage" && req.method === "GET") { const mine = aiState.runs.filter((r) => r.owner === user.email), act = mine.reduce((a, r) => a + (r.actualCostUsd ?? 0), 0); const budget = { userDayUsd: act, userMonthUsd: act, platformDayUsd: act, platformMonthUsd: act, platformActualMonthUsd: act, platformEstimatedMonthUsd: 0, platformUncertainMonthUsd: 0, platformReservedMonthUsd: 0 }, limits = { userDayUsd: 1, userMonthUsd: 10, platformDayUsd: 10, platformMonthUsd: 100 };
        const bd = mine.filter((r) => r.provider || r.errorCode?.startsWith("BUDGET")).map((r) => ({ provider: r.provider ?? "openrouter", model: r.model ?? "x", task: r.task, outcome: r.status === "SUCCEEDED" ? "OK" : "BUDGET_BLOCKED", costClass: r.costClass ?? "NONE", requests: 1, inputTokens: r.inputTokens ?? 0, outputTokens: r.outputTokens ?? 0, costUsd: r.actualCostUsd ?? 0 }));
        return isAdmin ? send(res, 200, { limits, budget: { platformDayUsd: act, platformMonthUsd: act, platformActualMonthUsd: act, platformEstimatedMonthUsd: 0, platformUncertainMonthUsd: 0, platformReservedMonthUsd: 0 }, platform: bd, note: "ACTUAL = provider-reported." }) : send(res, 200, { limits, budget, mine: bd, platform: bd, note: "ACTUAL = cost the provider reported; ESTIMATED = tokens x a verified price." }); }
      if (p === "/ai/runs" && req.method === "GET") return send(res, 200, { runs: aiState.runs.filter((r) => r.owner === user.email).map((x) => omit(x, "owner")) });
      if (req.method !== "POST") return E(405, "FORBIDDEN", "method not allowed");
      const rm = /^\/ai\/connections\/([0-9a-f-]{36})\/catalogue\/refresh$/.exec(p);
      if (rm) { const inst = (hubState.get(user.email) ?? new Map()).get(rm[1]); if (!inst || !AI_IDS.includes(inst.pid)) return E(404, "NOT_FOUND", "not found"); if (inst.d.auth !== "AUTHENTICATED") return E(409, "CONFLICT", "add a credential first", ["no_credential"]);
        const add = (id, o) => { const k = `${inst.pid}/${id}`; const cur = aiState.models.get(k); aiState.models.set(k, { provider: inst.pid, modelId: id, displayName: id, listed: true, lifecycle: null, contextWindow: null, maxOutputTokens: null, inputModalities: [], outputModalities: [], capabilities: {}, inputPricePerMTok: null, outputPricePerMTok: null, priceSource: null, priceReference: null, priceVerifiedAt: null, catalogueSeenAt: new Date().toISOString(), approval: "UNREVIEWED", approvalAt: null, approvalNote: null, lastSuccessAt: null, ...o, ...(cur ? { approval: cur.approval, approvalNote: cur.approvalNote, lastSuccessAt: cur.lastSuccessAt, ...(cur.priceSource === "ADMIN_ENTERED" ? { inputPricePerMTok: cur.inputPricePerMTok, outputPricePerMTok: cur.outputPricePerMTok, priceSource: cur.priceSource, priceReference: cur.priceReference, priceVerifiedAt: cur.priceVerifiedAt } : {}) } : {}) }); };
        if (inst.pid === "openrouter") { add("test/model-a", { displayName: "Test Model A", contextWindow: 128000, maxOutputTokens: 4096, inputModalities: ["text", "image"], outputModalities: ["text"], inputPricePerMTok: 2, outputPricePerMTok: 8, priceSource: "PROVIDER_API", priceVerifiedAt: new Date().toISOString() }); add("test/unpriced", { displayName: "Unpriced" }); }
        else add(inst.pid === "openai" ? "gpt-test" : "claude-test", {}); return send(res, 200, { provider: inst.pid, models: inst.pid === "openrouter" ? 2 : 1, delisted: 0, complete: true }); }
      if (p === "/ai/run") {
        if (!AI_TASKS.includes(b.task) || !/^[A-Za-z0-9_.:-]{8,128}$/.test(String(b.idempotencyKey ?? "")) || typeof b.input !== "string" || b.input.length < 3) return E(422, "VALIDATION", "invalid"); const prev = aiState.runs.find((r) => r.owner === user.email && r.key === b.idempotencyKey); if (prev) { const x = omit(prev, "owner", "key"); return send(res, 200, { run: x, created: false }); }
        const route = aiState.routes.get(b.task), base = { id: `8888aaaa-0000-4000-8000-${String(aiState.runs.length + 1).padStart(12, "0")}`, task: b.task, requestedAt: new Date().toISOString(), respondedAt: new Date().toISOString(), promptId: `twins.ai.${b.task.toLowerCase()}`, promptVersion: "1.0.0", promptSha256: "a".repeat(64), inputChars: b.input.length, evidenceRefs: b.evidence ?? [], label: "AI_DERIVED", inputTokens: null, outputTokens: null, costClass: null, actualCostUsd: null, estimatedCostUsd: null };
        const m = route?.primary ? aiState.models.get(`${route.primary.provider}/${route.primary.model}`) : null;
        const blocked = !route?.enabled ? "TASK_NOT_ENABLED" : !m || m.approval !== "APPROVED" ? "MODEL_NOT_APPROVED" : m.inputPricePerMTok === null ? "PRICE_UNKNOWN" : null;
        const out = blocked ? { ...base, status: "BLOCKED", provider: null, model: null, attempts: route?.primary ? [{ provider: route.primary.provider, model: route.primary.model, outcome: "SKIPPED", reason: blocked }] : [], output: null, errorCode: blocked }
          : { ...base, status: "SUCCEEDED", provider: m.provider, model: m.modelId, attempts: [{ provider: m.provider, model: m.modelId, outcome: "RESPONDED", ms: 12 }], output: b.task === "SENTIMENT" ? { label: "POSITIVE", confidence: 0.7, rationale: "rates held", _label: "AI_DERIVED", _advisory: true } : { answer: "advisory text", _label: "AI_DERIVED", _advisory: true }, inputTokens: 110, outputTokens: 25, costClass: "ACTUAL", actualCostUsd: 0.000123, estimatedCostUsd: 0.00042, errorCode: null };
        if (!blocked) m.lastSuccessAt = new Date().toISOString(); aiState.runs.unshift({ ...out, owner: user.email, key: b.idempotencyKey }); return send(res, 201, { run: out, created: true });
      }
      if (isAdmin && ["/ai/models/approval", "/ai/models/price", "/ai/routes"].includes(p) && !USERS[user.email]?.superAdmin) return E(403, "FORBIDDEN", "only the platform owner changes AI settings", ["platform_owner_only"]); // D49
      if (p === "/ai/models/approval") { const m = aiState.models.get(`${b.provider}/${b.model}`); if (!m) return E(404, "NOT_FOUND", "not found"); if (!["APPROVED", "DISABLED", "UNREVIEWED"].includes(b.approval)) return E(422, "VALIDATION", "invalid"); m.approval = b.approval; m.approvalNote = b.note ?? null; m.approvalAt = new Date().toISOString(); return send(res, 200, { model: m }); }
      if (p === "/ai/models/price") { const m = aiState.models.get(`${b.provider}/${b.model}`); if (!m) return E(404, "NOT_FOUND", "not found"); if (b.clear) Object.assign(m, { inputPricePerMTok: null, outputPricePerMTok: null, priceSource: null, priceReference: null, priceVerifiedAt: null }); else { if (typeof b.reference !== "string" || !b.reference.startsWith("https://")) return E(422, "VALIDATION", "give the https address of the provider's official pricing page you verified"); Object.assign(m, { inputPricePerMTok: b.inputPerMTok, outputPricePerMTok: b.outputPerMTok, priceSource: "ADMIN_ENTERED", priceReference: b.reference, priceVerifiedAt: new Date().toISOString() }); } return send(res, 200, { model: m }); }
      if (p === "/ai/routes") { const r = aiState.routes.get(b.task); if (!r) return E(422, "VALIDATION", "unknown task"); for (const c of [b.primary, b.fallback, b.escalation]) { if (c && c.provider !== "openrouter") return E(422, "VALIDATION", "only OpenRouter models can be routed", ["provider_retired"]); if (c && b.enabled && aiState.models.get(`${c.provider}/${c.model}`)?.approval !== "APPROVED") return E(422, "VALIDATION", "only APPROVED models can be routed", ["model_not_approved"]); } Object.assign(r, { enabled: b.enabled, primary: b.primary ?? null, fallback: b.fallback ?? null, ...(b.escalation !== undefined ? { escalation: b.escalation } : {}), ...(b.monthlyBudgetUsd !== undefined ? { monthlyBudgetUsd: b.monthlyBudgetUsd } : {}), ...(b.qualityMin !== undefined ? { qualityMin: b.qualityMin } : {}), maxOutputTokens: b.maxOutputTokens ?? r.maxOutputTokens, timeoutMs: b.timeoutMs ?? r.timeoutMs, updatedAt: new Date().toISOString(), updatedBy: "admin" }); return send(res, 200, { route: r }); }
      return E(404, "NOT_FOUND", "not found");
    }
    // Stage 10.5: stub of the Telegram webhook and FRED panel routes (rules mirrored from the backend: registration needs a passing test; counters and series come from the server).
    if (/^\/(telegram|fred)-connections\//.test(url.pathname)) {
      const E = (st, error, message, reasons = []) => send(res, st, { error, message, reasons }); if (user.role !== "ADMIN" /* D25: an administrator tool; a trader gets 404 */) return E(404, "NOT_FOUND", "not found");
      let b = {}; if (req.method === "POST") { try { b = raw ? JSON.parse(raw) : {}; } catch { return E(422, "VALIDATION", "a JSON object is required"); } }
      panelCalls.push({ user: user.email, method: req.method, path: url.pathname, bodyKeys: Object.keys(b) });
      const mine = hubState.get(user.email) ?? new Map(), m = /^\/(telegram|fred)-connections\/([0-9a-f-]{36})\/(.+)$/.exec(url.pathname), r = m ? mine.get(m[2]) : null;
      if (!m || !r || (r.pid !== (m[1] === "telegram" ? "telegram-intake" : "fred-macro"))) return E(404, "NOT_FOUND", "not found"); const tail = m[3], ps = panelState.get(r.id) ?? panelState.set(r.id, { wh: "NOT_REGISTERED", at: null, acc: 0, rep: 0, runs: [], keys: new Map() }).get(r.id);
      if (m[1] === "telegram") {
        const view = (live) => ({ instanceId: r.id, webhook: { state: ps.wh, registeredAt: ps.at, removedAt: null, baseConfigured: true, host: "hooks.example.test" }, intake: { acceptedCount: ps.acc, replayCount: ps.rep, ignoredCount: 0, rejectedCount: 0, lastUpdateAt: ps.acc ? new Date().toISOString() : null, lastUpdateAgeSeconds: ps.acc ? 5 : null, health: ps.wh !== "REGISTERED" ? "NOT_RECEIVING" : ps.acc ? "RECEIVING" : "WAITING_FOR_FIRST_UPDATE" }, approvedChats: String(r.config.chat_ids ?? "").split(",").filter(Boolean).length, provider: live && ps.wh === "REGISTERED" ? { urlMatches: true, urlSet: true, pendingUpdateCount: 0, lastErrorAt: null, lastErrorMessage: null, allowedUpdates: ["message"] } : null, liveError: null });
        if (tail === "status" && req.method === "GET") return send(res, 200, view(url.searchParams.get("live") === "1"));
        if (req.method !== "POST") return E(405, "FORBIDDEN", "method not allowed");
        if (tail === "webhook/register") { if (r.d.auth !== "AUTHENTICATED" || r.d.connectivity !== "CONNECTED" || r.disc) return E(409, "CONFLICT", "run a successful connection test first", ["test_required"]); ps.wh = "REGISTERED"; ps.at = new Date().toISOString(); ps.acc = 0; return send(res, 200, view(false)); }
        if (tail === "webhook/remove") { ps.wh = "REMOVED"; return send(res, 200, view(false)); }
        return E(404, "NOT_FOUND", "not found");
      }
      const SER = (id) => ({ id, title: id === "DGS10" ? "Market Yield on U.S. Treasury Securities at 10-Year Constant Maturity" : `Series ${id}`, frequency: "Daily", units: "Percent", seasonalAdjustment: "Not Seasonally Adjusted", observationStart: "1962-01-02", observationEnd: "2026-11-12", lastUpdated: "2026-11-13T21:21:03.000Z", popularity: 90 });
      if (tail === "search" && req.method === "GET") { const q = url.searchParams.get("q") ?? ""; if (q.length < 2) return E(422, "VALIDATION", "the search text must be 2-100 characters"); return send(res, 200, { query: q, total: 2, series: [SER("DGS10"), SER("DGS2")], tracked: String(r.config.series ?? "").split(",").filter(Boolean) }); }
      if (tail === "series" && req.method === "GET") { const id = url.searchParams.get("series") ?? ""; if (!/^[A-Z0-9_]{2,30}$/.test(id)) return E(422, "VALIDATION", "series must be a FRED series id"); return send(res, 200, { series: SER(id), observations: [{ date: "2026-11-12", value: 4.25, missing: false }, { date: "2026-11-11", value: null, missing: true }, { date: "2026-11-10", value: 4.2, missing: false }], freshness: { state: "FRESH", ageDays: 2, toleranceDays: 5, latestObservation: "2026-11-12", basis: "observation date (FRED supplies no release date on this call)" }, tracked: String(r.config.series ?? "").split(",").includes(id) }); }
      if (tail === "observations" && req.method === "GET") { const id = url.searchParams.get("series") ?? ""; const have = ps.runs.some((x) => x.inserted > 0); return send(res, 200, { seriesId: id, observations: have ? [{ date: "2026-11-12", value: "4.25", unit: "Percent", receivedAt: new Date().toISOString(), quality: "ok" }] : [], freshness: { state: have ? "FRESH" : "UNKNOWN", ageDays: have ? 2 : null, toleranceDays: have ? 5 : null, latestObservation: have ? "2026-11-12" : null, basis: "observation date (no release date is stored: none was supplied)" }, provenance: have ? "LIVE" : "UNAVAILABLE", source: "FRED (St. Louis Fed); original series sources are named in each series' notes" }); }
      if (tail === "runs" && req.method === "GET") return send(res, 200, { runs: ps.runs });
      if (tail === "errors" && req.method === "GET") return send(res, 200, { errors: ps.runs.filter((x) => x.rejected > 0).map((x) => ({ runId: x.id, at: x.startedAt, ref: "DGS10@2026-11-11", reason: "MISSING_VALUE" })) });
      if (tail === "collect" && req.method === "POST") {
        if (!/^[A-Za-z0-9_.:-]{8,128}$/.test(String(b.idempotencyKey ?? "")) || Object.keys(b).length !== 1) return E(422, "VALIDATION", "idempotencyKey must be 8-128 characters"); const prev = ps.keys.get(b.idempotencyKey); if (prev) return send(res, 200, { run: prev, created: false });
        if (r.d.admin !== "ENABLED") return E(409, "CONFLICT", "the connection is disabled", ["disabled"]);
        const run = { id: `7777eeee-0000-4000-8000-${String(ps.runs.length + 1).padStart(12, "0")}`, instanceId: r.id, sourceId: "fred-macro", trigger: "MANUAL", status: "PARTIAL", startedAt: new Date().toISOString(), finishedAt: new Date().toISOString(), fetched: 6, inserted: 5, duplicates: 0, rejected: 1, errorCode: null, provenance: "LIVE", externalRunId: null, actorId: null, costCapUsd: null, estimatedCostUsd: null, actualCostUsd: null }; ps.runs.unshift(run); ps.keys.set(b.idempotencyKey, run); return send(res, 201, { run, created: true });
      }
      return E(404, "NOT_FOUND", "not found");
    }
    // ADR-030: Telegram channels and source monitoring (administrators only; the registry is platform-wide)
    if (url.pathname.startsWith("/integrations/telegram/") || url.pathname === "/integrations/monitoring") {
      const E = (st, error, message, reasons = []) => send(res, st, { error, message, reasons }); let b = {}; if (req.method === "POST") { try { b = raw ? JSON.parse(raw) : {}; } catch { return E(422, "VALIDATION", "a JSON object is required"); } }
      tgCalls.push({ user: user.email, method: req.method, path: url.pathname, bodyKeys: Object.keys(b) });
      if (user.role !== "ADMIN") return E(404, "NOT_FOUND", "not found");
      const zero = { messages: 0, lastMessageAt: null, edits: 0, deletions: 0, claims: 0, claimsParsed: 0, claimsRejected: 0, candidates: 0, newsEvidence: 0, newsAnnotated: 0, lastNewsAt: null };
      const view = (c) => ({ id: c.id, chatId: c.chatId, username: c.username, title: c.title, purpose: c.purpose, state: c.state, sourceClass: "UNVERIFIED", verifiedAt: c.verifiedAt, verifyPending: c.verifyPending, verification: {},
        backfill: c.backfill, lastErrorCode: c.lastErrorCode, lastErrorAt: c.lastErrorCode ? WT : null, note: c.note, createdAt: WT, stateChangedAt: WT, stats: c.stats ?? zero });
      const live = () => [...tgChannels.values()].filter((c) => c.state !== "REMOVED");
      const capView = () => ({ ...tgCapture, updatedAt: WT, status: tgCapture.lastSeenAt === null ? "NOT_CONNECTED" : tgCapture.authorizationState === "READY" ? "CONNECTED" : tgCapture.authorizationState });
      if (url.pathname === "/integrations/monitoring") { const l = live(); return send(res, 200, { asOf: new Date().toISOString(), sources: { total: l.length, active: l.filter((c) => c.state === "ACTIVE").length, approved: l.filter((c) => c.state === "ACTIVE").length, blocked: l.filter((c) => c.state === "ACCESS_DENIED").length, needsReview: l.filter((c) => c.state === "PENDING_VERIFICATION").length, byKind: { "telegram-channel": l.length } },
        telegram: { channels: l.length, active: l.filter((c) => c.state === "ACTIVE").length, signal: l.filter((c) => c.purpose === "SIGNAL").length, news: l.filter((c) => c.purpose === "NEWS").length, pendingVerification: l.filter((c) => c.state === "PENDING_VERIFICATION").length, accessDenied: l.filter((c) => c.state === "ACCESS_DENIED").length, paused: l.filter((c) => c.state === "PAUSED").length, capture: { authorizationState: tgCapture.authorizationState, lastSeenAt: tgCapture.lastSeenAt, floodWaitUntil: null, lastErrorCode: null, channelsWatched: tgCapture.channelsWatched }, messages24h: 0, lastMessageAt: null },
        ingestion: { lastSuccessAt: null, evidence24h: 0, evidence7d: 0, evidenceTotal: 0, annotatedShare: null, failedRuns24h: 0, failedCrawls24h: 0, duplicateRate7d: null, parsing7d: { messages: 0, parsed: 0, rate: null } },
        queues: { telegramOutboxPending: 0, telegramOutboxDeadLetter: 0, crawlJobsWaiting: 0, crawlJobsDeadLetter: 0 }, workers: [{ component: "worker", state: "RUNNING", lastBeatAt: new Date().toISOString(), stale: false }], reliability: "NOT_AVAILABLE", lastHealthCheckAt: tgCapture.lastSeenAt }); }
      if (url.pathname === "/integrations/telegram/channels" && req.method === "GET") { const l = live(); return send(res, 200, { channels: l.map(view), capture: capView(), limits: { maxChannels: 50, live: l.length } }); }
      if (url.pathname === "/integrations/telegram/channels" && req.method === "POST") {
        const ref = String(b.channel ?? "").trim(), m = /^(-100[0-9]{9,13})$|^(?:@|(?:https:\/\/)?t\.me\/)([A-Za-z][A-Za-z0-9_]{3,31})\/?$/.exec(ref);
        if (!m) return E(422, "VALIDATION", "give the channel as its -100… id, @username or t.me link", ["bad_channel"]);
        if (b.purpose !== "SIGNAL" && b.purpose !== "NEWS") return E(422, "VALIDATION", "purpose must be SIGNAL or NEWS", ["bad_purpose"]);
        const chatId = m[1] ?? null, username = m[2] ?? null;
        if (live().some((c) => (chatId && c.chatId === chatId) || (username && c.username?.toLowerCase() === username.toLowerCase()))) return E(409, "CONFLICT", "this channel is already registered (a channel is either a signal channel or a news channel)", ["duplicate"]);
        const c = { id: randomUUID(), chatId, username, title: null, purpose: b.purpose, state: "PENDING_VERIFICATION", verifiedAt: null, verifyPending: true, backfill: { state: "NONE", maxMessages: null, maxDays: null, requestedAt: null, result: {} }, lastErrorCode: null, note: typeof b.note === "string" ? b.note : null, history: [{ event: "TELEGRAM_CHANNEL_ADDED", by: "administrator", at: new Date().toISOString(), detail: { purpose: b.purpose } }] };
        tgChannels.set(c.id, c); return send(res, 200, { channel: view(c) });
      }
      const tm = /^\/integrations\/telegram\/channels\/([0-9a-f-]{36})(?:\/(verify|state|backfill))?$/.exec(url.pathname), c = tm ? tgChannels.get(tm[1]) : null;
      if (!tm || !c || c.state === "REMOVED") return E(404, "NOT_FOUND", "not found");
      if (!tm[2] && req.method === "GET") return send(res, 200, { channel: view(c), history: c.history.slice().reverse() });
      if (tm[2] === "verify" && req.method === "POST") { c.verifyPending = true; if (c.state === "DISCONNECTED" || c.state === "ACCESS_DENIED") c.state = "PENDING_VERIFICATION"; c.history.push({ event: "TELEGRAM_CHANNEL_VERIFY_REQUESTED", by: "administrator", at: new Date().toISOString(), detail: {} }); return send(res, 200, { channel: view(c) }); }
      if (tm[2] === "state" && req.method === "POST") {
        const T = { pause: [["ACTIVE"], "PAUSED"], resume: [["PAUSED"], "ACTIVE"], disconnect: [["PENDING_VERIFICATION", "ACTIVE", "PAUSED", "ACCESS_DENIED"], "DISCONNECTED"], remove: [["PENDING_VERIFICATION", "ACTIVE", "PAUSED", "DISCONNECTED", "ACCESS_DENIED"], "REMOVED"] }[b.action];
        if (!T) return E(422, "VALIDATION", "action must be one of pause, resume, disconnect, remove", ["bad_action"]);
        if ((b.action === "remove" || b.action === "disconnect") && String(b.note ?? "").trim().length < 10) return E(422, "VALIDATION", "say why (at least 10 characters)");
        if (!T[0].includes(c.state)) return E(409, "CONFLICT", `cannot ${b.action} a channel in this state`, ["bad_state"]);
        const from = c.state; c.state = T[1]; c.history.push({ event: "TELEGRAM_CHANNEL_STATE", by: "administrator", at: new Date().toISOString(), detail: { action: b.action, from, to: c.state } }); return send(res, 200, { channel: view(c), previousState: from });
      }
      if (tm[2] === "backfill" && req.method === "POST") {
        const mm = b.maxMessages, dd = b.maxDays; if (!Number.isInteger(mm) || mm < 1 || mm > 500 || !Number.isInteger(dd) || dd < 1 || dd > 30) return E(422, "VALIDATION", "history import: 1-500 messages and 1-30 days", ["bad_bounds"]);
        if (!["ACTIVE", "PAUSED"].includes(c.state) || ["REQUESTED", "RUNNING"].includes(c.backfill.state)) return E(409, "CONFLICT", "a history import needs a verified (active or paused) channel with no import already waiting", ["bad_state"]);
        c.backfill = { state: "REQUESTED", maxMessages: mm, maxDays: dd, requestedAt: new Date().toISOString(), result: {} }; c.history.push({ event: "TELEGRAM_CHANNEL_BACKFILL_REQUESTED", by: "administrator", at: new Date().toISOString(), detail: { maxMessages: mm, maxDays: dd } }); return send(res, 200, { channel: view(c) });
      }
      return E(404, "NOT_FOUND", "not found");
    }
    // Stage 10.4: stub of the News Source Manager routes (trader) and the administrator approval routes.
    if (/^\/web\//.test(url.pathname)) {
      const E = (st, error, message, reasons = []) => send(res, st, { error, message, reasons }); let b = {}; if (req.method === "POST") { try { b = raw ? JSON.parse(raw) : {}; } catch { return E(422, "VALIDATION", "a JSON object is required"); } }
      webCalls.push({ user: user.email, method: req.method, path: url.pathname, bodyKeys: Object.keys(b) });
      if (user.role !== "ADMIN" /* D25: an administrator tool; a trader gets 404 */) return E(404, "NOT_FOUND", "not found");
      const w = webOf(user), st = (id) => ({ instanceId: id, hold: w.state[id].hold, holdSince: w.state[id].hold === "NONE" ? null : WT, holdJobId: null, holdDetail: w.state[id].holdDetail, nextDueAt: w.state[id].hold === "NONE" ? "2031-01-06T05:00:00.000Z" : null, lastJobAt: WT, lastSuccessAt: WT, consecutiveFailures: 0, updatedAt: WT });
      const queue = () => { const c = {}; for (const j of w.jobs) c[j.status] = (c[j.status] ?? 0) + 1; return { byStatus: c, oldestDueSeconds: null, processing: 0, deadLetters: c.DEAD_LETTER ?? 0, redis: null, note: "Database counts are this administrator's own jobs." }; };
      const terms = (s) => { const all = w.approvals.filter((a) => a.instanceId === s.id).sort((x, y) => (x.requestedAt < y.requestedAt ? 1 : -1)), a = all.find((x) => ["PENDING", "APPROVED"].includes(x.status)) ?? all[0] ?? null, p = a?.permittedInput ?? null;
        const matches = !!p && p.startUrl === s.startUrl && [...p.allowedDomains].sort().join() === [...s.allowedDomains].sort().join();
        const v = a ? apView(a, user) : null;
        return { status: a?.status ?? "NONE", approvalId: a?.id ?? null, requestedAt: a?.requestedAt ?? null, decidedAt: a?.decidedAt ?? null, decidedBySelf: !!v?.decidedBySelf, decidedByRef: v?.decidedByRef ?? null, note: a?.note ?? null, termsUrl: p?.termsUrl ?? null, requestedFor: p ? { startUrl: p.startUrl, allowedDomains: p.allowedDomains } : null, current: { startUrl: s.startUrl, allowedDomains: s.allowedDomains }, matchesCurrent: matches, approved: a?.status === "APPROVED" && matches,
          revokedAt: a?.revokedAt ?? null, revokedBySelf: !!v?.revokedBySelf, revokedByRef: v?.revokedByRef ?? null, revocationReason: a?.revocationReason ?? null, secondAdminRequired: webGov.requireSecondAdmin,
          // 0081: TWINS contacts a website only once its terms are approved for it, with the reviewed text on record
          decidedBySource: v?.decidedBySource ?? null, evidence: v?.evidence ?? null, fetchAllowed: a?.status === "APPROVED" && matches && !!a?.evidenceFull, fetchRefusal: a?.status === "APPROVED" && matches ? (a?.evidenceFull ? null : "TERMS_EVIDENCE_MISSING") : a?.status === "APPROVED" ? "TERMS_OUTDATED" : "TERMS_NOT_APPROVED" }; };
      const row = (s) => { const vs = w.versions[s.id], ap = vs.find((v) => v.status === "APPROVED"), dr = vs.find((v) => v.status === "DRAFT"), jobs = w.jobs.filter((j) => j.instanceId === s.id), t = terms(s); return { ...s, terms: t, licenceApproved: t.approved, approvedVersion: ap ? { id: ap.id, version: ap.version, mode: "LISTING", fetchMode: "HTTP" } : null, draftVersion: dr ? { id: dr.id, version: dr.version } : null, hold: w.state[s.id].hold, nextDueAt: st(s.id).nextDueAt, lastSuccessAt: WT, lastJob: jobs[0] ?? null }; };
      const health = (id) => ({ jobs: { COMPLETED: w.jobs.filter((j) => j.instanceId === id && j.status === "COMPLETED").length }, outcomes: {}, successRate: 1, avgDurationMs: 3100, p95DurationMs: 3100, pagesFetched: 5, bytes: 24576, requests: 6, evidenceNew: 3, evidenceDuplicate: 0, reasons: [], perDay: [{ day: "2031-01-06", evidence: 3, failed: 0 }], lastSuccessAt: WT });
      if (url.pathname === "/web/sources" && req.method === "GET") return send(res, 200, { sources: w.sources.map(row), queue: queue(), engine: { extractorVersion: "twins-webintel/1", httpAvailable: true, browserAvailable: false, limits: { rpm: 60 } } });
      if (url.pathname === "/web/queue" && req.method === "GET") return send(res, 200, queue());
      const sm = /^\/web\/sources\/([0-9a-f-]{36})(?:\/(versions|jobs|preview|crawl|resume)(?:\/([0-9a-f-]{36})\/decide)?)?$/.exec(url.pathname), jm = /^\/web\/jobs\/([0-9a-f-]{36})(?:\/(retry|cancel|replay))?$/.exec(url.pathname);
      if (sm) {
        const s = w.sources.find((x) => x.id === sm[1]); if (!s) return E(404, "NOT_FOUND", "not found"); const vs = w.versions[s.id];
        if (!sm[2] && req.method === "GET") return send(res, 200, { source: s, terms: terms(s), licenceApproved: terms(s).approved, secondAdminRequired: webGov.requireSecondAdmin, usableVersionId: vs.find((v) => v.status === "APPROVED")?.id ?? null, versions: [...vs].sort((x, y) => y.version - x.version).map((v) => verView(v, user, s)), state: st(s.id), jobs: w.jobs.filter((j) => j.instanceId === s.id), health: health(s.id), defaults: webRules(s.startUrl) });
        if (sm[2] === "versions" && !sm[3] && req.method === "GET") return send(res, 200, { versions: vs.map((v) => verView(v, user, s)) });
        if (sm[2] === "jobs" && req.method === "GET") return send(res, 200, { jobs: w.jobs.filter((j) => j.instanceId === s.id) });
        if (req.method !== "POST") return E(405, "FORBIDDEN", "method not allowed");
        if ((sm[2] === "preview" || (sm[2] === "versions" && !sm[3])) && !terms(s).fetchAllowed) { webFetchRefusals.push({ user: user.email, source: s.id, purpose: sm[2] === "preview" ? "preview" : "propose", reason: terms(s).fetchRefusal }); return E(409, "CONFLICT", "TWINS contacts a website only after an administrator has approved its terms: request a terms review first", [String(terms(s).fetchRefusal).toLowerCase()]); }
        if (sm[2] === "preview") { const sel = String(b.rules?.discovery?.linkSelector ?? ""); if (sel.includes("[") && !sel.includes("]")) return send(res, 200, { issues: [{ path: "discovery.linkSelector", code: "BAD_SELECTOR", message: "this is not a valid CSS selector" }], result: null });
          return send(res, 200, { issues: [], result: { stop: null, feedHint: `${new URL(s.startUrl).origin}/feed.xml`, robots: [{ origin: new URL(s.startUrl).origin, status: "PARSED", reason: "ROBOTS_PARSED", crawlDelaySecs: null }], stats: { requests: 4, bytes: 9000, pagesFetched: 4 }, baseline: { listingLinks: 3 },
            pages: [{ url: s.startUrl, kind: "LISTING", status: "LINKS_FOUND", reason: null, httpStatus: 200, linksFound: 3, itemsFound: null }], items: [1, 2].map((i) => ({ url: `${s.startUrl}item-${i}.html`, missing: [], publishedAt: WT, publishedProblem: null, fields: { title: { value: `Notice ${i} on settlement holidays`, from: 0 }, summary: { value: `Summary ${i}`, from: 0 } }, metadata: {}, found: { title: true, publishedAt: true } })) } }); }
        if (sm[2] === "versions" && !sm[3]) { if (vs.some((v) => v.status === "DRAFT")) return E(409, "CONFLICT", "a draft version is already waiting", ["draft_exists"]); if (!b.rules || typeof b.rules !== "object") return E(422, "VALIDATION", "rules are required");
          const v = { ...vs[0], id: wid(user, ++w.n.next), version: Math.max(...vs.map((x) => x.version)) + 1, status: "DRAFT", rules: b.rules, decidedAt: null, decisionNote: null, note: b.note ?? null, basedOnVersion: b.basedOnVersion ?? null, createdAt: new Date().toISOString(), createdBy: user.id, decidedBy: null, siteStartUrl: s.startUrl, siteAllowedDomains: s.allowedDomains }; vs.push(v); return send(res, 200, { version: verView(v, user, s), baselineCaptured: true, previewStop: null }); }
        if (sm[2] === "versions" && sm[3]) { const v = vs.find((x) => x.id === sm[3] && x.status === "DRAFT"); if (!v) return E(404, "NOT_FOUND", "not found"); if (!["APPROVED", "REJECTED"].includes(b.decision)) return E(422, "VALIDATION", "decision must be APPROVED or REJECTED");
          if (b.decision === "APPROVED" && webGov.requireSecondAdmin && v.createdBy === user.id) return E(409, "CONFLICT", "a second administrator must approve these rules (website governance policy)", ["second_admin_required"]);
          if (b.decision === "APPROVED") { for (const x of vs) if (x.status === "APPROVED") { x.status = "SUPERSEDED"; x.supersededAt = new Date().toISOString(); } if (["STRUCTURE_CHANGED", "EXTRACTION_FAILING"].includes(w.state[s.id].hold)) w.state[s.id] = { hold: "NONE", holdDetail: null }; }
          v.status = b.decision; v.decidedAt = new Date().toISOString(); v.decisionNote = b.note ?? null; v.decidedBy = user.id; return send(res, 200, { version: verView(v, user, s) }); }
        if (sm[2] === "crawl") { if (w.state[s.id].hold !== "NONE") return E(409, "CONFLICT", "the source is on hold", ["source_on_hold"]); const ap = vs.find((v) => v.status === "APPROVED"); const j = webJob(user, ++w.n.next, s.id, ap.id, { idempotencyKey: b.idempotencyKey, createdAt: new Date().toISOString() }); w.jobs.unshift(j); return send(res, 201, { job: { ...j, status: "PENDING", outcome: null, finishedAt: null }, created: true, reason: "CREATED", queued: true }); }
        if (sm[2] === "resume") { const prev = w.state[s.id].hold; if (prev === "NONE") return E(409, "CONFLICT", "the source is not on hold", ["not_on_hold"]); w.state[s.id] = { hold: "NONE", holdDetail: null }; return send(res, 200, { resumed: true, previousHold: prev }); }
        return E(404, "NOT_FOUND", "not found");
      }
      if (jm) {
        const j = w.jobs.find((x) => x.id === jm[1]); if (!j) return E(404, "NOT_FOUND", "not found");
        if (!jm[2] && req.method === "GET") return send(res, 200, { job: j, runs: [{ id: wid(user, 90), status: j.status === "COMPLETED" ? "SUCCEEDED" : "FAILED", startedAt: WT, finishedAt: WT, fetched: 3, inserted: Number(j.stats.inserted ?? 0), duplicates: 0, rejected: 0, errorCode: j.status === "COMPLETED" ? null : j.outcome, provenance: "FIXTURE" }],
          observations: [{ id: wid(user, 91), jobId: j.id, runId: null, attempt: 1, url: "https://www.example.org/notices/", kind: "LISTING", fetchedAt: WT, httpStatus: 200, bodySha256: "cd".repeat(32), contentSha256: null, bytes: 4000, etag: null, lastModified: null, ruleVersion: 1, extractorVersion: "twins-webintel/1", status: "LINKS_FOUND", reason: null, newsEvidenceId: null, publishedAt: null, fields: { links: 3 }, durationMs: 40 },
            { id: wid(user, 92), jobId: j.id, runId: null, attempt: 1, url: "https://www.example.org/notices/item-1.html", kind: "ARTICLE", fetchedAt: WT, httpStatus: 200, bodySha256: "ef".repeat(32), contentSha256: "01".repeat(32), bytes: 3000, etag: null, lastModified: null, ruleVersion: 1, extractorVersion: "twins-webintel/1", status: "EVIDENCE_NEW", reason: null, newsEvidenceId: wid(user, 93), publishedAt: WT, fields: {}, durationMs: 30 }] });
        if (req.method !== "POST") return E(405, "FORBIDDEN", "method not allowed");
        if (jm[2] === "replay") { if (!["DEAD_LETTER", "COMPLETED", "CANCELLED"].includes(j.status)) return E(409, "CONFLICT", "only a finished job can be replayed", ["not_finished"]); const r = webJob(user, ++w.n.next, j.instanceId, j.ruleVersionId, { trigger: "REPLAY", replayOf: j.id, status: "PENDING", outcome: null, finishedAt: null, idempotencyKey: b.idempotencyKey, createdAt: new Date().toISOString(), stats: {} }); w.jobs.unshift(r); return send(res, 201, { job: r, created: true, reason: "CREATED", queued: true, sameRules: true }); }
        if (jm[2] === "cancel") { if (!["PENDING", "FAILED"].includes(j.status)) return E(409, "CONFLICT", "only a waiting job can be cancelled", ["not_cancellable"]); j.status = "CANCELLED"; j.outcome = "CANCELLED"; return send(res, 200, { job: j }); }
        if (jm[2] === "retry") { if (j.status !== "FAILED") return E(409, "CONFLICT", "only a job waiting to retry can be retried now", ["not_retryable"]); return send(res, 200, { job: j, queued: true }); }
      }
      return E(404, "NOT_FOUND", "not found");
    }
    // 0080 website governance (administrators): the owner's policy, the second administrator's rules queue, the history of website-terms decisions
    if (/^\/admin\/(web-governance|web-rules|web-terms)/.test(url.pathname)) {
      const E = (st, error, message, reasons = []) => send(res, st, { error, message, reasons }); let b = {}; if (req.method === "POST") { try { b = raw ? JSON.parse(raw) : {}; } catch { return E(422, "VALIDATION", "a JSON object is required"); } }
      webCalls.push({ user: user.email, method: req.method, path: url.pathname, bodyKeys: Object.keys(b) });
      if (user.role !== "ADMIN") return E(403, "FORBIDDEN", "not permitted");
      const owner = user.email.startsWith("web1"), gov = () => ({ policy: { requireSecondAdmin: webGov.requireSecondAdmin, version: webGov.version, changeReason: webGov.changeReason, updatedAt: webGov.updatedAt, updatedBySelf: webGov.updatedBy === user.id, updatedByRef: ref8(webGov.updatedBy) }, isPlatformOwner: owner,
        history: [...webGov.history].reverse().map((h) => ({ version: h.version, requireSecondAdmin: h.requireSecondAdmin, changeReason: h.changeReason, changedAt: h.changedAt, changedBySelf: h.changedBy === user.id, changedByRef: ref8(h.changedBy) })) });
      if (url.pathname === "/admin/web-governance" && req.method === "GET") return send(res, 200, gov());
      if (url.pathname === "/admin/web-governance" && req.method === "POST") {
        if (!owner) return E(403, "FORBIDDEN", "only the platform owner changes the website governance policy");
        if (typeof b.requireSecondAdmin !== "boolean" || typeof b.reason !== "string" || b.reason.trim().length < 10) return E(422, "VALIDATION", "say why the policy changes (10 to 500 characters)");
        if (b.requireSecondAdmin === webGov.requireSecondAdmin) return E(409, "CONFLICT", "the policy already says that", ["unchanged"]);
        webGov.requireSecondAdmin = b.requireSecondAdmin; webGov.version += 1; webGov.changeReason = b.reason.trim(); webGov.updatedAt = new Date().toISOString(); webGov.updatedBy = user.id;
        webGov.history.push({ version: webGov.version, requireSecondAdmin: webGov.requireSecondAdmin, changeReason: webGov.changeReason, changedAt: webGov.updatedAt, changedBy: user.id }); return send(res, 200, gov());
      }
      const drafts = () => [...webState.values()].flatMap((w) => w.sources.flatMap((s) => (w.versions[s.id] ?? []).filter((v) => v.status === "DRAFT").map((v) => ({ w, s, v }))));
      const ruleRow = ({ w, s, v }) => { const ownProposal = v.createdBy === user.id, view = verView(v, user, s), blockedReason = view.stale ? "OUTDATED" : webGov.requireSecondAdmin && ownProposal ? "SECOND_ADMIN_REQUIRED" : null;
        return { ...view, ownerRef: ref8(w.owner), ownProposal, ownConnection: w.owner === user.id, connection: { id: s.id, name: s.name, startUrl: s.startUrl, allowedDomains: s.allowedDomains, adminState: s.adminState }, approvable: blockedReason === null, blockedReason }; };
      if (url.pathname === "/admin/web-rules" && req.method === "GET") return send(res, 200, { versions: drafts().map(ruleRow), requireSecondAdmin: webGov.requireSecondAdmin });
      const rm = /^\/admin\/web-rules\/([0-9a-f-]{36})\/decide$/.exec(url.pathname);
      if (rm && req.method === "POST") {
        const d = drafts().find((x) => x.v.id === rm[1]); if (!d) return E(404, "NOT_FOUND", "not found"); if (!["APPROVED", "REJECTED"].includes(b.decision)) return E(422, "VALIDATION", "decision must be APPROVED or REJECTED");
        const r = ruleRow(d); if (b.decision === "APPROVED" && !r.approvable) return E(409, "CONFLICT", "this version cannot be approved by you", [r.blockedReason === "OUTDATED" ? "stale_rules" : "second_admin_required"]);
        if (b.decision === "APPROVED") for (const x of d.w.versions[d.s.id]) if (x.status === "APPROVED") { x.status = "SUPERSEDED"; x.supersededAt = new Date().toISOString(); }
        d.v.status = b.decision; d.v.decidedAt = new Date().toISOString(); d.v.decisionNote = b.note ?? null; d.v.decidedBy = user.id; return send(res, 200, { version: verView(d.v, user, d.s) });
      }
      const evm = /^\/admin\/web-terms\/([0-9a-f-]{36})\/evidence$/.exec(url.pathname);
      if (evm && req.method === "GET") { const a = [...webState.values()].flatMap((w) => w.approvals ?? []).find((x) => x.id === evm[1]); if (!a) return E(404, "NOT_FOUND", "not found");
        return send(res, 200, { approval: apView(a, user), evidence: a.evidenceFull ? { ...evSummary(a.evidenceFull, user), termsText: a.evidenceFull.termsText } : null, audit: [{ eventType: "db.approval.approved", at: a.decidedAt ?? WT, eventHash: "ab".repeat(32), chainIndex: 41 }] }); }
      if (url.pathname === "/admin/web-terms/history" && req.method === "GET") {
        const all = [...webState.values()].flatMap((w) => (w.approvals ?? []).filter((a) => a.status !== "PENDING").map((a) => ({ ...apView(a, user), requesterRef: ref8(a.owner), requestedBySelf: a.owner === user.id, site: null, outdated: false, approvable: false, blockedReason: null })));
        return send(res, 200, { approvals: all.sort((x, y) => ((x.revokedAt ?? x.decidedAt ?? "") < (y.revokedAt ?? y.decidedAt ?? "") ? 1 : -1)).slice(0, 50) });
      }
      return E(404, "NOT_FOUND", "not found");
    }
    if (/^\/news\//.test(url.pathname) || /^\/admin\/news-approvals/.test(url.pathname)) {
      const E = (st, error, message, reasons = []) => send(res, st, { error, message, reasons }); let b = {}; if (req.method === "POST") { try { b = raw ? JSON.parse(raw) : {}; } catch { return E(422, "VALIDATION", "a JSON object is required"); } }
      newsCalls.push({ user: user.email, method: req.method, path: url.pathname, bodyKeys: Object.keys(b) });
      if (url.pathname.startsWith("/admin/")) {
        if (user.role !== "ADMIN") return E(403, "FORBIDDEN", "not permitted");
        const allAp = () => [...[...newsState.values()].flatMap((n) => n.approvals), ...[...webState.values()].flatMap((w) => w.approvals ?? [])];
        const siteOf = (a) => { for (const w of webState.values()) { const x = w.sources.find((s) => s.id === a.instanceId); if (x) return x; } return null; };
        const review = (a) => { if (a.subject !== "web-crawl") return {}; const x = siteOf(a), p = a.permittedInput ?? {}, outdated = !x || p.startUrl !== x.startUrl || [...(p.allowedDomains ?? [])].sort().join() !== [...x.allowedDomains].sort().join();
          const blockedReason = !p.startUrl ? "NO_SNAPSHOT" : !x ? "CONNECTION_GONE" : outdated ? "OUTDATED" : webGov.requireSecondAdmin && a.owner === user.id ? "SECOND_ADMIN_REQUIRED" : null;
          return { site: x ? { name: x.name, startUrl: x.startUrl, allowedDomains: x.allowedDomains, adminState: x.adminState, disconnected: x.disconnected } : null, outdated, approvable: blockedReason === null, blockedReason }; };
        if (url.pathname === "/admin/news-approvals" && req.method === "GET") return send(res, 200, { approvals: allAp().filter((a) => a.status === "PENDING").map((a) => ({ ...apView(a, user), requesterRef: a.owner.slice(0, 8), requestedBySelf: a.owner === user.id, ...review(a) })) });
        const dm = /^\/admin\/news-approvals\/([0-9a-f-]{36})\/decide$/.exec(url.pathname); const ap = dm ? allAp().find((a) => a.id === dm[1] && a.status === "PENDING") : null;
        if (!dm || !ap || req.method !== "POST") return E(404, "NOT_FOUND", "not found"); if (!["APPROVED", "REJECTED"].includes(b.decision)) return E(422, "VALIDATION", "decision must be APPROVED or REJECTED");
        if (ap.subject === "web-crawl" && b.decision === "APPROVED" && String(b.note ?? "").trim().length < 10) return E(422, "VALIDATION", "say what you checked in the website's terms (at least 10 characters)");
        if (ap.subject === "web-crawl" && b.decision === "APPROVED") { const r = review(ap); if (r.blockedReason === "SECOND_ADMIN_REQUIRED") return E(409, "CONFLICT", "a second administrator must approve a website's terms (website governance policy)", ["second_admin_required"]); if (r.outdated) return E(409, "CONFLICT", "this request is for a website the connection no longer points at", ["outdated_request"]); }
        if (ap.subject === "web-crawl" && b.decision === "APPROVED") { // 0081: what was reviewed, recorded with the decision
          if (typeof b.termsText !== "string" || b.termsText.trim().length < 200 || b.termsText.length > 200_000) return E(422, "VALIDATION", "paste the full terms text you reviewed", ["terms_text"]);
          if (typeof b.termsVersion !== "string" || !b.termsVersion.trim()) return E(422, "VALIDATION", "give the terms version", ["terms_version"]);
          if (typeof b.reviewedAt !== "string" || !Number.isFinite(Date.parse(b.reviewedAt))) return E(422, "VALIDATION", "say when you read the terms", ["reviewed_at"]);
          ap.evidenceFull = { id: `${ap.id.slice(0, 30)}eeeeee`, approvalId: ap.id, sourceUrl: ap.permittedInput.termsUrl, termsText: b.termsText, termsSha256: createHash("sha256").update(b.termsText).digest("hex"), termsVersion: b.termsVersion.trim(), reviewedAt: b.reviewedAt, recordedAt: new Date().toISOString(), recordedBy: user.id };
        }
        ap.status = b.decision; ap.decidedAt = new Date().toISOString(); ap.note = b.note ?? null; ap.decidedBy = user.id; ap.decidedBySource = "RECORDED"; return send(res, 200, { approval: apView(ap, user) });
      }
      if (user.role !== "ADMIN" /* D25: an administrator tool; a trader gets 404 */) return E(404, "NOT_FOUND", "not found"); const st = newsOf(user), pubAp = (a) => omit(a, "owner");
      if (url.pathname === "/news/sources") return send(res, 200, { sources: NEWS_SRC(st), usage: { runsToday: st.runs.filter((r) => r.actorId).length, monthActualUsd: 0, monthReservedUsd: 0, monthCommittedUsd: 0, platformActualUsd: 0.2, platformReservedUsd: 0.5, platformRunCapUsd: 5, platformMonthlyCeilingUsd: 100, note: "actualUsd is what the provider reported; nothing else is estimated." } });
      const nm = /^\/news\/connections\/([0-9a-f-]{36})\/(runs|errors|approvals|collect|licence-request|actor-request)$/.exec(url.pathname), rv = /^\/news\/connections\/([0-9a-f-]{36})\/approvals\/([0-9a-f-]{36})\/revoke$/.exec(url.pathname);
      const evo = /^\/news\/connections\/([0-9a-f-]{36})\/approvals\/([0-9a-f-]{36})\/evidence$/.exec(url.pathname); // 0081: the reviewed terms text, for the connection's owner
      // the stub's news and web ids share one numbering, so the user's own feed / Apify connection always wins; any other id may be one of their websites
      const id = (nm ?? rv ?? evo)?.[1], wsrc = id && ![st.feed, st.apify].includes(id) ? webOf(user).sources.find((x) => x.id === id) : null;
      if (wsrc) { // a website connection: its terms approval (Phase 1: the request names the terms page and records which website it is for)
        const w = webOf(user), mineW = (a) => a.instanceId === id;
        if (rv && req.method === "POST") { const a = w.approvals.find((x) => x.id === rv[2] && mineW(x)); if (!a) return E(404, "NOT_FOUND", "not found"); if (a.status !== "APPROVED") return E(409, "CONFLICT", "only an approved item can be revoked", ["not_approved"]); a.status = "REVOKED"; a.revokedAt = new Date().toISOString(); a.revokedBy = user.id; a.revocationReason = typeof b.reason === "string" && b.reason.trim() ? b.reason.trim() : "revoked by its owner"; return send(res, 200, { approval: apView(a, user) }); }
        if (nm?.[2] === "approvals" && req.method === "GET") return send(res, 200, { approvals: w.approvals.filter(mineW).map((a) => apView(a, user)) });
        if (evo && req.method === "GET") { const a = w.approvals.find((x) => x.id === evo[2] && mineW(x)); if (!a) return E(404, "NOT_FOUND", "not found"); return send(res, 200, { approval: apView(a, user), evidence: a.evidenceFull ? { ...evSummary(a.evidenceFull, user), termsText: a.evidenceFull.termsText } : null, audit: [{ eventType: "db.approval.approved", at: a.decidedAt ?? WT, eventHash: "ab".repeat(32), chainIndex: 41 }] }); }
        if (nm?.[2] === "licence-request" && req.method === "POST") {
          if (typeof b.termsUrl !== "string" || !/^https:\/\/[^\s]+$/.test(b.termsUrl) || b.termsUrl.length > 500) return E(422, "VALIDATION", "name the website's terms page: a public https address of at most 500 characters");
          const ex = w.approvals.find((a) => mineW(a) && ["PENDING", "APPROVED"].includes(a.status)); if (ex) return send(res, 200, { approval: apView(ex, user), created: false });
          const a = { id: wid(user, ++w.n.next), owner: user.id, instanceId: id, kind: "LICENCE", subject: "web-crawl", permittedInput: { startUrl: wsrc.startUrl, allowedDomains: wsrc.allowedDomains, connectionName: wsrc.name, termsUrl: b.termsUrl }, outputMap: {}, maxItems: null, maxCostUsd: null, timeoutSecs: null, status: "PENDING", requestedAt: new Date().toISOString(), decidedAt: null, note: null, decidedBy: null, revokedAt: null, revokedBy: null, revocationReason: null };
          w.approvals.push(a); return send(res, 201, { approval: apView(a, user), created: true });
        }
        return E(404, "NOT_FOUND", "not found");
      }
      if (!id || ![st.feed, st.apify].includes(id)) return E(404, "NOT_FOUND", "not found"); const isFeed = id === st.feed, mine = (a) => a.instanceId === id;
      if (rv && req.method === "POST") { const a = st.approvals.find((x) => x.id === rv[2] && mine(x)); if (!a) return E(404, "NOT_FOUND", "not found"); if (a.status !== "APPROVED") return E(409, "CONFLICT", "only an approved item can be revoked", ["not_approved"]); a.status = "REVOKED"; return send(res, 200, { approval: pubAp(a) }); }
      if (!nm) return E(404, "NOT_FOUND", "not found");
      if (nm[2] === "runs" && req.method === "GET") return send(res, 200, { runs: st.runs.filter(mine) });
      if (nm[2] === "errors" && req.method === "GET") return send(res, 200, { errors: st.runs.filter((r) => mine(r) && r.rejected > 0).map((r) => ({ runId: r.id, at: r.startedAt, ref: "#2", reason: "MISSING_TIMESTAMP" })) });
      if (nm[2] === "approvals" && req.method === "GET") return send(res, 200, { approvals: st.approvals.filter(mine).map(pubAp) });
      if (req.method !== "POST") return E(405, "FORBIDDEN", "method not allowed");
      if (nm[2] === "licence-request") { if (!isFeed) return E(409, "CONFLICT", "this source does not need a licence approval", ["not_applicable"]); if (st.lc === "BLOCKED") return E(409, "CONFLICT", "this source cannot be approved: the publisher refuses automated readers", ["source_access_blocked", "access_denied"]); if (st.lc) st.lc = null; /* a pinned state ends with the request: the stub then follows its approvals */ const ex = st.approvals.find((a) => mine(a) && a.kind === "LICENCE" && ["PENDING", "APPROVED"].includes(a.status)); if (ex) return send(res, 200, { approval: pubAp(ex), created: false }); const a = { id: `7777aaaa-0000-4000-8000-${String(Date.now()).slice(-12).padStart(12, "0")}`, owner: user.id, instanceId: id, kind: "LICENCE", subject: "rss-generic", permittedInput: b.dates && typeof b.dates === "object" ? { dates: { format: String(b.dates.format), utcOffset: String(b.dates.utcOffset) } } : {}, outputMap: {}, maxItems: null, maxCostUsd: null, timeoutSecs: null, status: "PENDING", requestedAt: new Date().toISOString(), decidedAt: null, note: null }; st.approvals.push(a); return send(res, 201, { approval: pubAp(a), created: true }); }
      if (nm[2] === "actor-request") { if (isFeed) return E(409, "CONFLICT", "actors apply to Apify connections only", ["not_applicable"]); if (typeof b.apifyActor !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]*~[A-Za-z0-9][A-Za-z0-9_-]*$/.test(b.apifyActor) || !(b.maxCostUsd >= 0 && b.maxCostUsd <= 2)) return E(422, "VALIDATION", "the request is not valid"); const a = { id: `7777bbbb-0000-4000-8000-${String(Date.now()).slice(-12).padStart(12, "0")}`, owner: user.id, instanceId: id, kind: "ACTOR", subject: b.apifyActor, permittedInput: b.input, outputMap: b.outputMap, maxItems: b.maxItems, maxCostUsd: b.maxCostUsd, timeoutSecs: b.timeoutSecs, status: "PENDING", requestedAt: new Date().toISOString(), decidedAt: null, note: null }; st.approvals.push(a); return send(res, 201, { approval: pubAp(a), created: true }); }
      if (nm[2] === "collect") {
        if (!/^[A-Za-z0-9_.:-]{8,128}$/.test(String(b.idempotencyKey ?? ""))) return E(422, "VALIDATION", "idempotencyKey must be 8-128 characters"); const prev = st.keys.get(`${id}:${b.idempotencyKey}`); if (prev) return send(res, 200, { run: prev, created: false });
        const approved = isFeed ? st.approvals.some((a) => mine(a) && a.kind === "LICENCE" && a.status === "APPROVED") : st.approvals.some((a) => mine(a) && a.kind === "ACTOR" && a.status === "APPROVED" && a.subject === b.apifyActor);
        const base = { id: `7777cccc-0000-4000-8000-${String(st.runs.length + 1).padStart(12, "0")}`.replace("7777cccc", user.email.startsWith("news2") ? "7777dddd" : "7777cccc"), instanceId: id, sourceId: isFeed ? "rss-generic" : "apify", trigger: "MANUAL", startedAt: new Date().toISOString(), finishedAt: new Date().toISOString(), externalRunId: null, actorId: isFeed ? null : b.apifyActor ?? null, costCapUsd: null, estimatedCostUsd: null, actualCostUsd: null };
        const run = approved ? { ...base, status: "PARTIAL", fetched: 5, inserted: 2, duplicates: 1, rejected: 2, errorCode: null, provenance: "LIVE" } : { ...base, status: "BLOCKED", fetched: 0, inserted: 0, duplicates: 0, rejected: 0, errorCode: isFeed ? "LICENCE_APPROVAL_REQUIRED" : "ACTOR_NOT_APPROVED", provenance: "UNAVAILABLE" };
        st.runs.unshift(run); st.keys.set(`${id}:${b.idempotencyKey}`, run); return send(res, 201, { run, created: true });
      }
      return E(404, "NOT_FOUND", "not found");
    }
    // R5 (continued): PLATFORM reference data (administrators only; the real database also refuses a non-administrator). Licence metadata is mandatory.
    if (url.pathname === "/admin/quant/platform") {
      if (user.role !== "ADMIN") return err(res, 403, "FORBIDDEN", "not permitted");
      const E = (st, error, message, reasons = []) => send(res, st, { error, message, reasons });
      if (req.method === "GET") return send(res, 200, { ...DAT.platform, datasets: platformState.datasets, instruments: platformState.instruments, fees: platformState.fees, options: platformState.options, sizingTerms: platformState.sizingTerms, sizingSource: "DATABASE", ...(platformState.contractMaster ? { contractMaster: platformState.contractMaster } : {}) });
      let b; try { b = JSON.parse(raw || "{}"); } catch { return E(422, "VALIDATION", "a JSON object is required"); }
      quantCalls.push({ user: user.email, method: "POST", path: url.pathname, bodyKeys: Object.keys(b), kind: b.kind });
      if (Object.keys(b).some((k) => !["kind", "payload"].includes(k)) || !b.payload) return E(422, "VALIDATION", "the request is not valid", ["validation"]);
      // step 45 (MD-03): a dry run of an instruments file, then its apply carrying the dry run's checksum. SYNTHETIC answers (CM); the rules mirrored are the ones the screen relies on:
      // exactly one of csv / snapshot, a later data date than the stored one (the same date is EXISTS), and an apply only with the dry run's diffSha256 (else a CONFLICT and nothing stored).
      if (b.kind === "CONTRACT_MASTER_DIFF" || b.kind === "CONTRACT_MASTER") { const d = b.payload;
        if (d.format !== "twins-contract-master-import-v1" || !["kite", "dhan"].includes(d.provider) || !/^\d{4}-\d{2}-\d{2}$/.test(String(d.dataDate)) || (d.csv === undefined) === (d.snapshot === undefined)) return E(422, "VALIDATION", "the request is not valid", ["unknown_format"]);
        const last = platformState.contractMaster?.imports[0] ?? null;
        if (last && last.dataDate === d.dataDate) return send(res, 200, { kind: b.kind, status: "EXISTS", id: last.id, count: 0, import: last });
        if (last && last.dataDate > d.dataDate) return E(409, "CONFLICT", "not possible in the current state", ["data_date_not_later"]);
        if (b.kind === "CONTRACT_MASTER_DIFF") return send(res, 200, { ...CM.dryRun, diff: { ...CM.dryRun.diff, provider: d.provider, dataDate: d.dataDate } });
        if (d.expectedDiffSha256 !== CM.dryRun.diff.diffSha256) return E(409, "CONFLICT", "not possible in the current state", ["diff_changed"]);
        const imp = { ...CM.created.import, provider: d.provider, dataDate: d.dataDate, importedAt: new Date().toISOString() };
        platformState.contractMaster = { ...CM.master, imports: [imp], providers: CM.master.providers.map((x) => ({ ...x, provider: d.provider, lastImport: imp, ageDays: 0, listed: x.listed.map((l) => ({ ...l, provider: d.provider })), sizingCrossCheck: x.sizingCrossCheck.map((c) => ({ ...c, provider: d.provider })) })) };
        return send(res, 200, { ...CM.created, import: imp }); }
      if (b.kind === "INSTRUMENTS") { if (b.payload.format !== "twins-quant-instruments-v1" || !Array.isArray(b.payload.instruments)) return E(422, "VALIDATION", "the request is not valid", ["unknown_format"]); let n = 0; for (const t of b.payload.instruments) { if (platformState.instruments.some((x) => x.instrument === t.instrument && x.effectiveFrom === t.effectiveFrom)) continue; n++; platformState.instruments.push({ id: randomUUID(), mine: false, visibility: "PLATFORM", underlying: null, expiry: null, strike: null, optionType: null, effectiveTo: null, ...t, createdAt: new Date().toISOString() }); } return send(res, 200, { kind: b.kind, status: n ? "CREATED" : "EXISTS", id: null, count: n }); }
      // D4: sizing terms from the administrator's form. As on the real server a row is verified only when it names an official reference, the same instrument and start date is left as it is, and the
      // row with the latest start date on or before today decides. Synthetic: nothing here is an exchange's real term.
      if (b.kind === "SIZING_TERMS") { if (b.payload.format !== "twins-sizing-terms-v1" || !Array.isArray(b.payload.terms) || b.payload.terms.length < 1) return E(422, "VALIDATION", "the request is not valid", ["unknown_format"]); let n = 0; const today = new Date(Date.now() + 19_800_000).toISOString().slice(0, 10);
        for (const t of b.payload.terms) { if (Object.keys(t).some((k) => !["exchange", "underlying", "instrumentType", "segment", "lotSize", "tickSize", "freezeQuantity", "maxLots", "officialReference", "note", "effectiveFrom", "effectiveTo"].includes(k))) return E(422, "VALIDATION", "the request is not valid", ["bad_field"]);
          const same = (x) => x.exchange === t.exchange && x.underlying === t.underlying && x.instrumentType === t.instrumentType; if (platformState.sizingTerms.some((x) => same(x) && x.effectiveFrom === t.effectiveFrom)) continue; n++;
          platformState.sizingTerms.push({ id: randomUUID(), exchange: t.exchange, underlying: t.underlying, instrumentType: t.instrumentType, segment: t.segment, lotSize: t.lotSize, tickSize: t.tickSize, freezeQuantity: t.freezeQuantity ?? null, maxLots: t.maxLots ?? null, sourceKind: t.officialReference ? "OFFICIAL" : "OPERATOR_FILE", sourceRef: t.officialReference ?? null, note: t.note, effectiveFrom: t.effectiveFrom, effectiveTo: t.effectiveTo ?? null, createdAt: new Date().toISOString(), inForce: false, verified: !!t.officialReference });
          const group = platformState.sizingTerms.filter(same), decides = group.filter((x) => x.effectiveFrom <= today).sort((x, y) => y.effectiveFrom.localeCompare(x.effectiveFrom))[0]; for (const x of group) x.inForce = x === decides && (x.effectiveTo === null || x.effectiveTo > today); }
        return send(res, 200, { kind: b.kind, status: n ? "CREATED" : "EXISTS", id: null, count: n }); }
      if (b.kind === "FEES") { if (b.payload.format !== "twins-quant-fees-v1" || !Array.isArray(b.payload.schedules) || b.payload.schedules.length < 1) return E(422, "VALIDATION", "the request is not valid", ["unknown_format"]); let n = 0;
        for (const f of b.payload.schedules) { if (f.sourceKind === "FIXTURE") return E(422, "VALIDATION", "the request is not valid", ["licence_required"]); if (platformState.fees.some((x) => x.feeVersion === f.feeVersion && x.segment === f.segment && x.effectiveFrom === new Date(f.effectiveFrom).toISOString())) continue; n++;
          platformState.fees.push({ id: randomUUID(), mine: false, visibility: "PLATFORM", feeVersion: f.feeVersion, segment: f.segment, sourceKind: f.sourceKind, effectiveFrom: new Date(f.effectiveFrom).toISOString(), effectiveTo: f.effectiveTo ? new Date(f.effectiveTo).toISOString() : null, schedule: f, createdAt: new Date().toISOString() }); }
        return send(res, 200, { kind: b.kind, status: n ? "CREATED" : "EXISTS", id: null, count: n }); }
      if (b.kind === "DATASET") { const d = b.payload; if (d.format !== "twins-quant-bars-v1" || !Array.isArray(d.series)) return E(422, "VALIDATION", "the request is not valid", ["unknown_format"]); if (String(d.licenceNote ?? "").trim().length < 20 || !d.retrievedAt || d.provenance === "SIMULATED") return E(422, "VALIDATION", "the request is not valid", ["licence_required"]);
        if (platformState.datasets.some((x) => x.datasetKey === d.datasetKey && x.version === d.version)) return send(res, 200, { kind: b.kind, status: "EXISTS", id: platformState.datasets.find((x) => x.datasetKey === d.datasetKey).id, count: 0 });
        const row = { ...R5.datasets[0], id: randomUUID(), quality: "OK", visibility: "PLATFORM", mine: false, datasetKey: d.datasetKey, version: d.version, provider: d.provider, provenance: d.provenance, licenceNote: d.licenceNote, retrievedAt: new Date(d.retrievedAt).toISOString(), barCount: d.series.reduce((a, x) => a + x.bars.length, 0), createdAt: new Date().toISOString(), series: d.series.map((x) => ({ instrument: x.instrument, intervalSeconds: x.intervalSeconds, bars: x.bars.length, first: new Date(x.bars[0].t).toISOString(), last: new Date(x.bars.at(-1).t).toISOString(), adjustment: x.adjustment ?? "NOT_STATED", warnings: [] })) };
        platformState.datasets.unshift(row); return send(res, 200, { kind: b.kind, status: "CREATED", id: row.id, count: row.barCount }); }
      return E(422, "VALIDATION", "the request is not valid", ["validation"]);
    }
    if (url.pathname === "/quant/options-chain") { // Phase 3: SYNTHETIC, shaped like the persistent instance's Kite chain: open interest and volume per strike, NO implied volatility
      const keys = ["NSE:NIFTY:2031-01-08", "NSE:NIFTY:2031-01-29"], k = url.searchParams.get("key") ?? keys[0];
      if (!keys.includes(k)) return send(res, 200, { status: "NOT_FOUND", source: "kite-rest", asOf: "2031-01-06T04:00:00.000Z", ageSeconds: 1800, available: keys, key: k, underlyingPrice: null, analytics: null, rows: [] });
      const strikes = [24200, 24300, 24400, 24500, 24600], oi = { CE: [900, 1400, 2600, 4200, 3100], PE: [3800, 4100, 2500, 1200, 700] }, tot = (a) => a.reduce((x, y) => x + y, 0);
      const side = (kind, i) => ({ openInterest: oi[kind][i], volume: oi[kind][i] * 3, iv: null, oiSharePct: Math.round((oi[kind][i] / tot(oi[kind])) * 10000) / 100 });
      return send(res, 200, { status: "OK", source: "kite-rest", asOf: "2031-01-06T04:00:00.000Z", ageSeconds: 1800, available: keys, key: k, underlyingPrice: 24410,
        analytics: { coverage: { rows: 10, strikes: 5, withOpenInterest: 10, withVolume: 10, withIv: 0 }, totalCallOpenInterest: 12200, totalPutOpenInterest: 12300, putCallRatioOpenInterest: 1.01, putCallRatioVolume: 1.01, maxPain: { strike: 24400, payout: 120000, distancePct: -0.04 }, callWall: { strike: 24500, openInterest: 4200, sharePct: 34.43 }, putWall: { strike: 24300, openInterest: 4100, sharePct: 33.33 }, atmStrike: 24400, atmIv: null, skew: null, expectedMovePct: null, notes: ["NO_ATM_IV"] },
        rows: strikes.map((s, i) => ({ strike: s, ce: side("CE", i), pe: side("PE", i) })) });
    }
    if (url.pathname === "/quant/options-analytics") return user.role !== "ADMIN" ? err(res, 404, "NOT_FOUND", "not found") /* D25, like the real route */ : send(res, 200, FEED.analytics); // Phase 6 step 7: real view code on a synthetic feed (fixtures/feedAnalytics.sample.json)
    if (url.pathname === "/quant/options-term-structure") { // Phase 2: like the persistent instance's Kite chain, the SYNTHETIC rows carry NO implied volatility, so every expiry says so and no curve is drawn
      const exp = (e, days) => ({ expiry: e, days, rows: 22, rowsWithIv: 0, atmIv: null, usable: false, reason: "NO_IMPLIED_VOLATILITY" });
      return send(res, 200, { status: "OK", version: "iv-term-structure-v1", source: "kite-rest", asOf: "2031-01-06T04:00:00.000Z", ageSeconds: 1800, ivModel: "PROVIDER_IV_ONLY", underlyings: [{ underlying: "NSE:NIFTY", underlyingPrice: 24400, shape: null, frontMinusBackPoints: null, slopesPer30Days: [], notes: ["NO_ATM_IV", "FEWER_THAN_TWO_EXPIRIES"], expiries: [exp("2031-01-08", 2.25), exp("2031-01-29", 23.25)] }] });
    }
    if (url.pathname === "/quant/market-regime") { // G-16: the shape the server returns from the feed's own snapshot (SYNTHETIC values, labelled by source)
      if (req.method !== "GET") return err(res, 405, "FORBIDDEN", "method not allowed");
      if (!user) return err(res, 401, "UNAUTHENTICATED", "sign in");
      if (user.role !== "ADMIN") return err(res, 404, "NOT_FOUND", "not found"); // D25: administrator intelligence
      if (user.email === "adminempty@example.test") return send(res, 200, { status: "NO_SNAPSHOT", version: "quant-regime-v1", source: null, asOf: null, instruments: [] });
      return send(res, 200, { status: "OK", version: "quant-regime-v1", source: "file:fixture-feed", asOf: "2026-11-19T09:00:00.000Z", instruments: [
        { instrument: "NSE:NIFTY 50", intervalSeconds: 86400, bars: 200, lastBarAt: "2026-11-18T18:30:00.000Z", regime: "STRONG_UPTREND", evidence: { trendAtr: 3.1, slopeAtr: 1.4, volPercentile: 0.42 }, lastPrice: { price: 24512.35, asOf: "2026-11-19T09:59:00.000Z", ageSeconds: 60 } },
        { instrument: "NSE:NIFTY BANK", intervalSeconds: 86400, bars: 40, lastBarAt: "2026-11-18T18:30:00.000Z", regime: "INSUFFICIENT_DATA", evidence: { trendAtr: null, slopeAtr: null, volPercentile: null }, lastPrice: null }] });
    }
    // R5 (continued): stub of the quantitative-intelligence routes (private; an administrator gets 404). Responses are the captured real service output; uploads follow the real refusal rules.
    if (/^\/quant\/(knowledge|signal-sets|data-centre|datasets\/(csv|provider)|instruments|fees|options|opportunity-links|learning)(\/|$)/.test(url.pathname) || /^\/quant\/runs\/[0-9a-f-]{36}\/(outcomes|sensitivity)$/.test(url.pathname) || /^\/quant\/strategies\/[0-9a-f-]{36}\/rollback$/.test(url.pathname) || ((user.email === "intel2@example.test" || user.email === "regime1@example.test") && /^\/quant\/strategies(\/[0-9a-f-]{36})?$/.test(url.pathname) && req.method === "GET") || (/^\/quant\/runs\/[0-9a-f-]{36}$/.test(url.pathname) && (intelState.get(user.email)?.replays ?? []).some((r) => url.pathname.endsWith(r.runId)))) {
      if (user.role !== "ADMIN" /* D25: an administrator tool; a trader gets 404 */) return err(res, 404, "NOT_FOUND", "not found");
      const E = (st, error, message = "the request is not valid", reasons = []) => send(res, st, { error, message, reasons }), me = user.email, now = () => new Date().toISOString(), seeded = me === "intel2@example.test";
      const st = intelState.get(me) ?? intelState.set(me, intelFresh()).get(me), q = quantState.get(me) ?? quantState.set(me, { datasets: [], strategies: [], versions: [], events: [], runs: [], configs: [] }).get(me);
      let b = {}; if (req.method === "POST") { try { b = raw ? JSON.parse(raw) : {}; } catch { return E(422, "VALIDATION", "a JSON object is required"); } }
      quantCalls.push({ user: me, method: req.method, path: url.pathname, bodyKeys: Object.keys(b), senderFieldsArrived: /"from"|"from_id"|"text_entities"|"photo"/.test(raw ?? "") });
      const path = url.pathname, id = /[0-9a-f-]{36}/.exec(path)?.[0] ?? null, tick = (r) => { if (r.status === "QUEUED") r.status = "RUNNING"; else if (r.status === "RUNNING") { r.status = "COMPLETED"; r.completedAt = now(); } };
      if (me === "regime1@example.test") { const rid = R15.strategy.strategy.id; // step 15: read-only, the captured output as it is
        if (path === "/quant/opportunity-links") return send(res, 200, R15.opportunityLinks);
        if (path === "/quant/learning") return send(res, 200, R15.learning);
        if (path === `/quant/learning/strategies/${rid}`) return send(res, 200, R15.strategyLearning);
        if (path === "/quant/strategies" && req.method === "GET") return send(res, 200, { strategies: [R15.strategy.strategy] });
        if (path === `/quant/strategies/${rid}` && req.method === "GET") return send(res, 200, R15.strategy);
      }
      const replayView = (r) => ({ runId: r.runId, status: r.status, strategyId: SIG.replay.strategy.id, strategyName: `Replay: ${r.setName}`.slice(0, 80), strategyVersion: 1, completedAt: r.completedAt, summary: r.status === "COMPLETED" ? SIG.run.run.summary : {}, verdict: r.status === "COMPLETED" ? SIG.run.report.verdict : null });
      // D32: learned signal knowledge. A model needs a COMPLETED replay of every chosen history; only a model from REAL histories can be published.
      if (path === "/quant/knowledge" && req.method === "GET") { const cur = st.pubs[0]; return send(res, 200, { ...KN.overview, models: st.models.map((m) => ({ ...m, published: !!cur && cur.action === "PUBLISHED" && cur.modelId === m.id })), publications: st.pubs, published: cur && cur.action === "PUBLISHED" ? cur : null }); }
      if (path === "/quant/knowledge" && req.method === "POST") {
        if (Object.keys(b).some((k) => k !== "name" && k !== "setIds") || typeof b.name !== "string" || !Array.isArray(b.setIds) || b.setIds.length === 0) return E(422, "VALIDATION", undefined, ["validation"]);
        const sets = b.setIds.map((x) => st.sets.find((y) => y.id === x)); if (sets.some((x) => !x)) return E(404, "NOT_FOUND", "not found");
        for (const r of st.replays) tick(r);
        if (sets.some((x) => !st.replays.some((r) => r.setId === x.id && r.status === "COMPLETED"))) return E(409, "CONFLICT", "not possible in the current state", ["no_completed_replay"]);
        const key = [...b.setIds].sort().join(","), ex = st.models.find((m) => m.key === key); if (ex) return send(res, 200, { model: { ...ex, published: false }, created: false });
        const provs = [...new Set(sets.map((x) => x.provenance))], row = { ...KN.built.model, key, id: randomUUID(), name: b.name, provenance: provs.length === 1 ? provs[0] : "MIXED", createdAt: now(), published: false,
          sources: sets.map((x) => ({ ...KN.built.model.sources[0], setId: x.id, setName: x.name, channel: x.sourceLabel, provenance: x.provenance })) };
        st.models.unshift(row); return send(res, 201, { model: row, created: true }); }
      const km = id && path.startsWith("/quant/knowledge/") ? st.models.find((x) => x.id === id) : null;
      if (path.startsWith("/quant/knowledge/") && !km) return E(404, "NOT_FOUND", "not found");
      if (km && path === `/quant/knowledge/${id}` && req.method === "GET") { const cur = st.pubs[0]; return send(res, 200, { model: { ...KN.detail, ...km, published: !!cur && cur.action === "PUBLISHED" && cur.modelId === km.id, model: KN.detail.model } }); }
      if (km && req.method === "POST" && (path.endsWith("/publish") || path.endsWith("/withdraw"))) {
        if (Object.keys(b).some((k) => k !== "reason") || typeof b.reason !== "string" || b.reason.trim().length < 5) return E(422, "VALIDATION", undefined, ["reason"]);
        const pub = path.endsWith("/publish"), cur = st.pubs[0];
        if (pub && km.provenance !== "REAL") return E(409, "CONFLICT", "not possible in the current state", ["not_real_data"]);
        if (!pub && !(cur && cur.action === "PUBLISHED" && cur.modelId === km.id)) return E(409, "CONFLICT", "not possible in the current state", ["not_published"]);
        const sha = (c) => c.repeat(64), row = { id: randomUUID(), modelId: km.id, action: pub ? "PUBLISHED" : "WITHDRAWN", reason: b.reason.trim(), actor: `user:${user.id}`, files: { patterns: { file: "historical-patterns.json", sha256: sha("a"), bytes: 1000 }, outcomes: { file: "historical-outcomes.json", sha256: sha("b"), bytes: 1000 } }, createdAt: now() };
        st.pubs.unshift(row); return send(res, 200, { publication: row }); }
      // signal histories
      if (path === "/quant/signal-sets" && req.method === "GET") return send(res, 200, { ...SIG.signalSets, sets: st.sets, usage: { sets: st.sets.length, messages: st.sets.reduce((a, x) => a + x.messageCount, 0) } });
      if (path === "/quant/signal-sets" && req.method === "POST") { const x = b.set;
        if (Object.keys(b).some((k) => k !== "set") || !x || !Array.isArray(x.content?.messages) || x.content.messages.length === 0) return E(422, "VALIDATION", undefined, ["no_messages"]); if (String(x.permissionNote ?? "").trim().length < 10) return E(422, "VALIDATION", undefined, ["bad_field"]);
        if (x.sourceKind === "TELEGRAM_EXPORT" && x.content.messages.some((m) => m.type === "message" && m.date_unixtime === undefined)) return E(422, "VALIDATION", undefined, ["time_without_offset"]);
        const ex = st.sets.find((y) => y.name === x.name); if (ex) return send(res, 200, { set: ex, created: false });
        const row = { ...SIG.signalSet.set, id: randomUUID(), name: x.name, sourceKind: x.sourceKind, sourceLabel: x.sourceLabel, provenance: x.provenance, permissionNote: x.permissionNote, createdAt: now() }; st.sets.unshift(row); return send(res, 201, { set: row, created: true }); }
      const set = id && path.startsWith("/quant/signal-sets/") ? st.sets.find((x) => x.id === id) : null;
      if (path.startsWith("/quant/signal-sets/") && !set) return E(404, "NOT_FOUND", "not found");
      if (set && path === `/quant/signal-sets/${id}` && req.method === "GET") { const mine = st.replays.filter((r) => r.setId === id); for (const r of mine) tick(r); return send(res, 200, { set, runs: mine.map(replayView) }); }
      if (set && path.endsWith("/reviews")) { // WS-6: one open follow-up per history; a review is appended, the latest wins (as the backend does). The message is never changed.
        st.reviews ??= {}; const list = (st.reviews[id] ??= []), latest = list[list.length - 1] ?? null;
        const item = { seq: 21, sourceRef: "fu-1", messageAt: "2026-01-05T04:10:30.000Z", relation: "EXIT", kind: "FOLLOW_UP", rawText: "Exit now", candidates: ["s0", "s1"], ambiguous: [], review: latest };
        if (req.method === "GET") return send(res, 200, { policyVersion: "signal-review-v1", awaiting: latest ? 0 : 1, resolved: latest ? 1 : 0, items: [item] });
        if (b.sourceRef !== "fu-1" || !["LINK_TO_SIGNAL", "NOT_A_SIGNAL"].includes(b.resolution) || typeof b.reason !== "string" || b.reason.trim().length < 10 || (b.resolution === "LINK_TO_SIGNAL") !== (typeof b.linkToRef === "string")) return E(422, "VALIDATION", undefined, ["bad_review"]);
        if (b.resolution === "LINK_TO_SIGNAL" && !item.candidates.includes(b.linkToRef)) return E(422, "VALIDATION", undefined, ["link_target_not_found"]);
        const review = { id: randomUUID(), setId: id, sourceRef: "fu-1", resolution: b.resolution, linkToRef: b.linkToRef ?? null, reason: b.reason.trim(), policyVersion: "signal-review-v1", createdAt: new Date().toISOString() }; list.push(review); return send(res, 200, { review });
      }
      if (set && path.endsWith("/signals") && req.method === "GET") { const rel = url.searchParams.get("relation"), state = url.searchParams.get("state"); return send(res, 200, { signals: SIG.signals.filter((m) => (!rel || m.relation === rel) && (!state || m.state === state)), nextAfter: null }); }
      if (set && path.endsWith("/replay") && req.method === "POST") { if (!b.spec || !b.datasetId || Object.keys(b.spec.terms ?? {}).length === 0 || !(b.spec.fees ?? []).length || (b.spec.parameterGrid ?? []).length > 0) return E(422, "VALIDATION", undefined, ["bad_spec"]);
        const r = { runId: randomUUID(), setId: id, setName: set.name, status: "QUEUED", completedAt: null, name: b.name }; st.replays.unshift(r); return send(res, 200, { strategy: { ...SIG.replay.strategy, name: `Replay: ${set.name}`.slice(0, 80) }, strategyVersionId: SIG.replay.strategyVersionId, runId: r.runId, configId: SIG.replay.configId }); }
      const replay = id ? st.replays.find((r) => r.runId === id) : null, anyRun = replay ?? (id ? q.runs.find((r) => r.id === id) : null);
      if (/^\/quant\/runs\/[0-9a-f-]{36}$/.test(path) && replay) { tick(replay); const done = replay.status === "COMPLETED"; return send(res, 200, { run: { ...SIG.run.run, id: replay.runId, status: replay.status, progress: done ? 100 : 50, resultChecksum: done ? SIG.run.run.resultChecksum : null, summary: done ? SIG.run.run.summary : {}, completedAt: replay.completedAt }, config: SIG.run.config, metrics: done ? SIG.run.metrics : {}, report: done ? { ...SIG.run.report, runId: replay.runId } : null }); }
      if (path.endsWith("/outcomes")) return replay ? send(res, 200, { outcomes: replay.status === "COMPLETED" ? SIG.outcomes : [] }) : E(404, "NOT_FOUND", "not found");
      if (path.endsWith("/sensitivity")) return anyRun || (seeded && LRN.strategy.reports.some((r) => r.runId === id)) ? send(res, 200, SIG.sensitivity) : E(404, "NOT_FOUND", "not found");
      // the data centre
      if (path === "/quant/data-centre") return send(res, 200, { ...DAT.dataCentre, instruments: [...st.terms, ...platformState.instruments], fees: [...st.fees, ...platformState.fees] });
      if (path === "/quant/instruments" && req.method === "POST") { const t = b.terms; if (Object.keys(b).some((k) => k !== "terms") || t?.format !== "twins-quant-instruments-v1" || !Array.isArray(t.instruments)) return E(422, "VALIDATION", undefined, ["unknown_format"]); let n = 0;
        for (const x of t.instruments) { if (st.terms.some((y) => y.instrument === x.instrument && y.effectiveFrom === x.effectiveFrom)) continue; n++; st.terms.push({ id: randomUUID(), mine: true, visibility: "PRIVATE", underlying: null, expiry: null, strike: null, optionType: null, effectiveTo: null, ...x, createdAt: now() }); } return send(res, 200, { inserted: n, existing: t.instruments.length - n }); }
      if (path === "/quant/fees" && req.method === "POST") { const f = b.fees; if (Object.keys(b).some((k) => k !== "fees") || f?.format !== "twins-quant-fees-v1" || !Array.isArray(f.schedules)) return E(422, "VALIDATION", undefined, ["unknown_format"]); let n = 0;
        for (const x of f.schedules) { if (x.sourceKind === "OFFICIAL" && !x.sourceRef) return E(422, "VALIDATION", undefined, ["bad_fees"]); if (st.fees.some((y) => y.feeVersion === x.feeVersion && y.segment === x.segment)) continue; n++; st.fees.push({ id: randomUUID(), mine: true, visibility: "PRIVATE", feeVersion: x.feeVersion, segment: x.segment, sourceKind: x.sourceKind, effectiveFrom: new Date(x.effectiveFrom).toISOString(), effectiveTo: x.effectiveTo ? new Date(x.effectiveTo).toISOString() : null, schedule: x, createdAt: now() }); } return send(res, 200, { inserted: n, existing: f.schedules.length - n }); }
      if (path === "/quant/datasets/csv" && req.method === "POST") { const f = b.file; if (Object.keys(b).some((k) => k !== "file") || !f || typeof f.csv !== "string") return E(422, "VALIDATION", undefined, ["bad_field"]);
        const lines = f.csv.trim().split(/\r?\n/), head = lines[0].toLowerCase().split(","), rows = lines.slice(1).map((l) => l.split(",")); if (!["open", "high", "low", "close"].every((c) => head.includes(c))) return E(422, "VALIDATION", undefined, ["bad_csv"]); if (rows.length === 0) return E(422, "VALIDATION", undefined, ["no_bars"]);
        const ti = head.findIndex((h) => ["timestamp", "datetime", "date"].includes(h)), local = rows.some((r) => !/(Z|[+-]\d{2}:?\d{2})$/.test(r[ti])); if (/^\d{2}[-/]\d{2}[-/]\d{4}/.test(rows[0][ti])) return E(422, "VALIDATION", undefined, ["unsupported_time_format"]); if (local && !f.timezone) return E(422, "VALIDATION", undefined, ["time_without_offset"]);
        if (new Set(rows.map((r) => r[ti])).size !== rows.length) return E(422, "VALIDATION", undefined, ["duplicate_bar"]); if (q.datasets.some((d) => d.datasetKey === f.datasetKey && d.version === f.version)) return E(409, "CONFLICT", "not possible in the current state", ["version_exists"]);
        const term = st.terms.find((t) => t.instrument === f.instrument), at = (v) => new Date(local ? `${v.replace(" ", "T")}${f.timezone === "UTC" ? "Z" : "+05:30"}` : v).toISOString();
        const row = { ...R5.datasets[0], id: randomUUID(), quality: "OK", visibility: "PRIVATE", mine: true, datasetKey: f.datasetKey, version: f.version, provider: f.provider, provenance: f.provenance, licenceNote: f.licenceNote, retrievedAt: null, barCount: rows.length, createdAt: now(),
          series: [{ instrument: f.instrument, intervalSeconds: f.intervalSeconds, bars: rows.length, first: at(rows[0][ti]), last: at(rows.at(-1)[ti]), adjustment: f.adjustment ?? "NOT_STATED", warnings: [], master: term ? { instrument: f.instrument, status: "IN_MASTER", lotSize: term.lotSize, tickSize: term.tickSize, segment: term.segment, detail: `terms from ${term.effectiveFrom} (${term.source})` } : { instrument: f.instrument, status: "NOT_IN_MASTER", lotSize: null, tickSize: null, segment: null, detail: "no dated terms are recorded for this instrument" } }] };
        q.datasets.unshift(row); return send(res, 201, { dataset: row, created: true }); }
      if (path === "/quant/datasets/provider" && req.method === "POST") return ["kite", "upstox", "dhan"].includes(b.provider) ? send(res, 200, b.provider === "dhan" ? { status: "NOT_SUPPORTED", reason: "No historical-candle adapter exists for Dhan in this codebase: import a file exported from Dhan instead.", dataset: null } : { status: "DISABLED", reason: "provider import is not enabled on this deployment: no external market-data call is made without explicit authorisation", dataset: null }) : E(422, "VALIDATION", undefined, ["validation"]);
      // options
      const coverage = () => { const contracts = st.terms.filter((t) => t.kind === "OPTION"), rows = st.options.reduce((a, d) => a + d.descriptor.rows, 0), empty = { rows: 0, instruments: 0, first: null, last: null, withQuote: 0, withOpenInterest: 0, withImpliedVolatility: 0, greeksProviderReported: 0, greeksModelDerived: 0 };
        return { ...DAT.optionCoverage, contracts: contracts.length, underlyings: [...new Set(contracts.map((c) => c.underlying))].map((u) => ({ underlying: u, contracts: contracts.filter((c) => c.underlying === u).length, expiries: new Set(contracts.filter((c) => c.underlying === u).map((c) => c.expiry)).size, firstExpiry: contracts.filter((c) => c.underlying === u).map((c) => c.expiry).sort()[0], lastExpiry: contracts.filter((c) => c.underlying === u).map((c) => c.expiry).sort().at(-1) })), datasets: st.options, snapshots: rows ? { ...empty, rows, instruments: 1, first: st.options[0].descriptor.first, last: st.options[0].descriptor.last, withQuote: rows, withOpenInterest: rows, withImpliedVolatility: rows } : empty, premiumBars: { instruments: 0, bars: 0 } }; };
      if (path === "/quant/options/coverage") return send(res, 200, coverage());
      if (path === "/quant/options" && req.method === "POST") { const o = b.options; if (Object.keys(b).some((k) => k !== "options") || o?.format !== "twins-quant-options-v1" || !Array.isArray(o.rows) || o.rows.length === 0) return E(422, "VALIDATION", undefined, ["unknown_format"]); if (o.sourceType !== "HISTORICAL_ARCHIVE") return E(422, "VALIDATION", undefined, ["not_historical"]);
        const times = [...new Set(o.rows.map((r) => r.ts))]; if (times.length === 1 && Date.parse(o.retrievedAt) - Date.parse(times[0]) <= 6 * 3_600_000) return E(422, "VALIDATION", undefined, ["current_snapshot_not_history"]); if (o.rows.some((r) => !st.terms.some((t) => t.kind === "OPTION" && t.instrument === r.instrument))) return E(422, "VALIDATION", undefined, ["contract_check_failed"]);
        if (st.options.some((d) => d.datasetKey === o.datasetKey && d.version === o.version)) return send(res, 200, { status: "EXISTS", datasetId: st.options[0].id, rows: o.rows.length, instruments: 1, created: false });
        const row = { id: randomUUID(), visibility: "PRIVATE", datasetKey: o.datasetKey, version: o.version, provider: o.provider, provenance: o.provenance, licenceNote: o.licenceNote, retrievedAt: new Date(o.retrievedAt).toISOString(), descriptor: { kind: "OPTION_SNAPSHOTS", rows: o.rows.length, instruments: new Set(o.rows.map((r) => r.instrument)).size, first: new Date(times.sort()[0]).toISOString(), last: new Date(times.sort().at(-1)).toISOString(), fieldCoverage: { bid: 1, ask: 1, ltp: 1, openInterest: 1, impliedVolatility: 1 } }, createdAt: now() };
        st.options.unshift(row); return send(res, 201, { status: "CREATED", datasetId: row.id, rows: o.rows.length, instruments: row.descriptor.instruments, created: true }); }
      // opportunity validation and learning: the captured real output for the seeded trader, nothing for anyone else
      const sid = LRN.strategy.strategy.id, review = (f) => ({ ...f, review: st.reviews.get(f.id) ?? null }), suspended = [...st.reviews.entries()].some(([fid, r]) => r.decision === "ACCEPTED" && LRN.learning.findings.find((f) => f.id === fid)?.kind === "SUSPENSION_PROPOSAL");
      const stratState = st.rolledBack ? st.rolledBack.state : suspended ? "SUSPENDED" : LRN.strategy.strategy.state, versions = st.rolledBack ? [{ ...LRN.strategy.versions.find((v) => v.version === st.rolledBack.toVersion), id: st.rolledBack.id, version: st.rolledBack.newVersion }, ...LRN.strategy.versions] : LRN.strategy.versions, cur = st.rolledBack ? st.rolledBack.newVersion : LRN.strategy.strategy.currentVersion;
      if (path === "/quant/opportunity-links") return send(res, 200, seeded ? LRN.opportunityLinks : { ...LRN.opportunityLinks, links: [], strategies: [] });
      if (path === "/quant/learning") return send(res, 200, seeded ? { ...LRN.learning, strategies: LRN.learning.strategies.map((x) => ({ ...x, state: stratState })), findings: LRN.learning.findings.map(review) } : { ...LRN.learning, strategies: [], findings: [] });
      if (/^\/quant\/learning\/strategies\//.test(path)) return seeded && id === sid ? send(res, 200, { ...LRN.strategyLearning, state: stratState }) : E(404, "NOT_FOUND", "not found");
      if (/^\/quant\/learning\/findings\/[0-9a-f-]{36}\/review$/.test(path) && req.method === "POST") { const f = seeded ? LRN.learning.findings.find((x) => x.id === id) : null; if (!f) return E(404, "NOT_FOUND", "not found");
        if (Object.keys(b).some((k) => !["decision", "reason"].includes(k)) || !["ACCEPTED", "DISMISSED"].includes(b.decision) || String(b.reason ?? "").trim().length < 5) return E(422, "VALIDATION", undefined, ["validation"]); if (f.kind !== "SUSPENSION_PROPOSAL" && f.kind !== "IMPROVEMENT_PROPOSAL") return E(409, "CONFLICT", "not possible in the current state", ["not_a_proposal"]); if (st.reviews.has(id)) return E(409, "CONFLICT", "not possible in the current state", ["already_reviewed"]);
        st.reviews.set(id, { decision: b.decision, reason: b.reason, actor: `user:${user.id.slice(0, 8)}`, at: now() }); return send(res, 200, { finding: review(f), applied: b.decision === "ACCEPTED" && f.kind === "SUSPENSION_PROPOSAL" ? { to: "SUSPENDED" } : null, notApplied: null }); }
      if (path === "/quant/strategies" && req.method === "GET") return send(res, 200, { strategies: [{ ...LRN.strategy.strategy, state: stratState, currentVersion: cur }] });
      if (/^\/quant\/strategies\/[0-9a-f-]{36}$/.test(path) && req.method === "GET") return id === sid ? send(res, 200, { ...LRN.strategy, strategy: { ...LRN.strategy.strategy, state: stratState, currentVersion: cur }, versions }) : E(404, "NOT_FOUND", "not found");
      if (path.endsWith("/rollback") && req.method === "POST") { if (!seeded || id !== sid) return E(404, "NOT_FOUND", "not found"); if (Object.keys(b).some((k) => !["toVersion", "reason"].includes(k)) || !Number.isInteger(b.toVersion) || String(b.reason ?? "").trim().length < 5) return E(422, "VALIDATION", undefined, ["validation"]);
        const to = LRN.strategy.versions.find((v) => v.version === b.toVersion); if (!to) return E(409, "CONFLICT", "not possible in the current state", ["unknown_version"]); if (to.definitionSha256 === versions.find((v) => v.version === cur).definitionSha256) return E(409, "CONFLICT", "not possible in the current state", ["already_current"]);
        const pass = LRN.strategy.reports.find((r) => r.verdict === "PASS" && LRN.strategy.versions.find((v) => v.id === r.strategyVersionId)?.definitionSha256 === to.definitionSha256); st.rolledBack = { id: randomUUID(), toVersion: b.toVersion, newVersion: cur + 1, state: pass ? "VALIDATED" : "RESEARCH" }; return send(res, 200, { newVersion: cur + 1, state: st.rolledBack.state, carriedReportId: pass?.id ?? null }); }
      return E(404, "NOT_FOUND", "not found");
    }
    // R5: stub of the quant research API (private; an administrator gets 404). Results are the captured real engine output; nothing here is market data.
    if (/^\/quant\//.test(url.pathname)) {
      if (user.role !== "ADMIN" /* D25: an administrator tool; a trader gets 404 */) return err(res, 404, "NOT_FOUND", "not found");
      const E = (st, error, message, reasons = []) => send(res, st, { error, message, reasons }), me = user.email, now = () => new Date().toISOString(), uid = () => randomUUID();
      const q = quantState.get(me) ?? quantState.set(me, { datasets: [], strategies: [], versions: [], events: [], runs: [], configs: [] }).get(me);
      let b = {}; if (req.method === "POST") { try { b = raw ? JSON.parse(raw) : {}; } catch { return E(422, "VALIDATION", "a JSON object is required"); } }
      quantCalls.push({ user: me, method: req.method, path: url.pathname, bodyKeys: Object.keys(b) });
      const m = /^\/quant\/(overview|datasets|strategies|configs|runs)(?:\/([0-9a-f-]{36})(?:\/(versions|transition|trades|chart|cancel))?)?$/.exec(url.pathname); if (!m) return E(404, "NOT_FOUND", "not found");
      const [, coll, id, sub] = m, tick = (r) => { if (r.status === "QUEUED") { r.status = "RUNNING"; r.progress = 50; r.startedAt = now(); r.attempts = 1; r.engineVersion = R5.run.run.engineVersion; } else if (r.status === "RUNNING") { if (r.fail) { r.status = "FAILED"; r.errorCode = "FEES_NOT_IN_EFFECT"; r.completedAt = now(); } else { r.status = "COMPLETED"; r.progress = 100; r.completedAt = now(); r.resultChecksum = R5.run.run.resultChecksum; r.summary = R5.run.run.summary; r.codeCommit = "abc1234def5"; } } };
      const runView = (r) => ({ id: r.id, configId: r.configId, status: r.status, cancelRequested: r.cancelRequested, progress: r.progress, attempts: r.attempts, engineVersion: r.engineVersion, codeCommit: r.codeCommit ?? null, errorCode: r.errorCode, resultChecksum: r.resultChecksum, summary: r.summary, queuedAt: r.queuedAt, startedAt: r.startedAt, completedAt: r.completedAt });
      // GR-10 (mirrored): the other COMPLETED runs of the same strategy version, dataset and spec, and whether each produced the same result checksum
      const rerunsOf = (r) => { const c = q.configs.find((x) => x.id === r.configId); return q.runs.filter((o) => o.id !== r.id && o.status === "COMPLETED" && (() => { const oc = q.configs.find((x) => x.id === o.configId); return oc && c && oc.strategyVersionId === c.strategyVersionId && oc.datasetId === c.datasetId && JSON.stringify(oc.spec) === JSON.stringify(c.spec); })()).slice(0, 10).map((o) => ({ runId: o.id, codeCommit: o.codeCommit ?? null, engineVersion: o.engineVersion, resultChecksum: o.resultChecksum, completedAt: o.completedAt, sameResult: r.resultChecksum && o.resultChecksum ? r.resultChecksum === o.resultChecksum : null })); };
      if (coll === "overview" && req.method === "GET") return send(res, 200, { ...R5.overview, usage: { datasets: q.datasets.length, bars: q.datasets.reduce((a, d) => a + d.barCount, 0), strategies: q.strategies.length, openRuns: q.runs.filter((r) => r.status === "QUEUED" || r.status === "RUNNING").length } });
      if (coll === "datasets" && req.method === "GET") return id ? (q.datasets.find((d) => d.id === id) ? send(res, 200, { dataset: q.datasets.find((d) => d.id === id) }) : E(404, "NOT_FOUND", "not found")) : send(res, 200, { datasets: q.datasets });
      if (coll === "datasets" && req.method === "POST" && !id) {
        const d = b.dataset; if (Object.keys(b).some((k) => k !== "dataset") || !d || d.format !== "twins-quant-bars-v1" || !Array.isArray(d.series)) return E(422, "VALIDATION", "the request is not valid", ["unknown_format"]);
        for (const s of d.series) for (let i = 1; i < s.bars.length; i++) { if (s.bars[i].t === s.bars[i - 1].t) return E(422, "VALIDATION", "the request is not valid", ["duplicate_bar", `${s.instrument}|${s.intervalSeconds} bar ${i}`]); if (Date.parse(s.bars[i].t) < Date.parse(s.bars[i - 1].t)) return E(422, "VALIDATION", "the request is not valid", ["bars_not_ascending"]); }
        const ex = q.datasets.find((x) => x.datasetKey === d.datasetKey && x.version === d.version); if (ex) return send(res, 200, { dataset: ex, created: false });
        const row = { ...R5.datasets[0], id: uid(), quality: "OK", visibility: "PRIVATE", mine: true, datasetKey: d.datasetKey, version: d.version, provider: d.provider, provenance: d.provenance, licenceNote: d.licenceNote, barCount: d.series.reduce((a, s) => a + s.bars.length, 0), createdAt: now(), series: d.series.map((s) => ({ instrument: s.instrument, intervalSeconds: s.intervalSeconds, bars: s.bars.length, first: new Date(s.bars[0].t).toISOString(), last: new Date(s.bars.at(-1).t).toISOString(), adjustment: s.adjustment ?? "NOT_STATED", warnings: [] })) };
        q.datasets.unshift(row); return send(res, 201, { dataset: row, created: true });
      }
      if (coll === "strategies" && req.method === "GET" && !id) return send(res, 200, { strategies: q.strategies });
      const st = id && coll === "strategies" ? q.strategies.find((x) => x.id === id) : null;
      if (coll === "strategies" && id && !st) return E(404, "NOT_FOUND", "not found");
      if (coll === "strategies" && req.method === "GET" && st && !sub) return send(res, 200, { strategy: st, versions: q.versions.filter((v) => v.strategyId === id).sort((a, c) => c.version - a.version), events: q.events.filter((e) => e.strategyId === id).map((e) => ({ at: e.at, from: e.from, to: e.to, reason: e.reason, actor: e.actor, validationReportId: e.validationReportId })), reports: [] });
      if (coll === "strategies" && req.method === "POST" && !id) {
        if (Object.keys(b).some((k) => !["name", "category", "hypothesis"].includes(k)) || typeof b.name !== "string" || typeof b.hypothesis !== "string") return E(422, "VALIDATION", "the request is not valid", ["validation"]);
        const ex = q.strategies.find((x) => x.name === b.name); if (ex) return send(res, 200, { strategy: ex, created: false });
        const row = { id: uid(), name: b.name, category: b.category, hypothesis: b.hypothesis, state: "RESEARCH", currentVersion: 0, createdAt: now(), updatedAt: now() }; q.strategies.unshift(row); q.events.unshift({ strategyId: row.id, at: now(), from: null, to: "RESEARCH", reason: "hypothesis recorded", actor: "user:e2e", validationReportId: null });
        return send(res, 201, { strategy: row, created: true });
      }
      if (coll === "strategies" && st && sub === "versions" && req.method === "POST") {
        const d = b.definition, fam = R5.overview.families.find((f) => f.family === d?.family); if (!fam) return E(422, "VALIDATION", "the request is not valid", ["unknown_family"]);
        const params = Object.fromEntries(Object.entries(fam.params).map(([k, p]) => [k, d.parameters?.[k] ?? p.default])); for (const [k, v] of Object.entries(d.parameters ?? {})) if (!fam.params[k] || v < fam.params[k].min || v > fam.params[k].max) return E(422, "VALIDATION", "the request is not valid", ["bad_parameters", `invalid ${k}`]);
        st.currentVersion += 1; if (st.state !== "RESEARCH") { q.events.unshift({ strategyId: st.id, at: now(), from: st.state, to: "RESEARCH", reason: `version ${st.currentVersion} created: earlier evidence does not apply to it`, actor: "system:versioning", validationReportId: null }); st.state = "RESEARCH"; } st.updatedAt = now();
        const v = { id: uid(), strategyId: st.id, version: st.currentVersion, family: fam.family, definition: { ...R5.strategy.versions[0].definition, family: fam.family, ruleVersion: fam.version, category: fam.category, description: fam.description, parameters: params, universe: d.universe, timeframeSeconds: d.timeframeSeconds }, definitionSha256: R5.strategy.versions[0].definitionSha256, createdAt: now() };
        q.versions.push(v); return send(res, 201, { version: v, created: true });
      }
      if (coll === "strategies" && st && sub === "transition" && req.method === "POST") {
        if (b.to === "VALIDATED") return E(409, "CONFLICT", "not possible in the current state", ["system_only_transition"]); if (!(Q_NEXT[st.state] ?? []).includes(b.to)) return E(409, "CONFLICT", "not possible in the current state", ["illegal_transition"]);
        if ((b.to === "CANDIDATE" || b.to === "VALIDATION_PENDING") && st.currentVersion === 0) return E(409, "CONFLICT", "not possible in the current state", ["no_version"]); if (b.to === "APPROVED_FOR_PAPER") return E(409, "CONFLICT", "not possible in the current state", ["no_passing_validation"]);
        q.events.unshift({ strategyId: st.id, at: now(), from: st.state, to: b.to, reason: b.reason, actor: "user:e2e", validationReportId: null }); st.state = b.to; st.updatedAt = now(); return send(res, 200, { strategy: st });
      }
      if (coll === "configs" && req.method === "GET") return send(res, 200, { configs: q.configs });
      if (coll === "runs" && req.method === "GET" && !id) { for (const r of q.runs) tick(r); return send(res, 200, { runs: q.runs.map((r) => ({ ...runView(r), configName: r.name, strategyVersionId: r.strategyVersionId, datasetId: r.datasetId })) }); }
      if (coll === "runs" && req.method === "POST" && !id) {
        if (Object.keys(b).some((k) => !["strategyVersionId", "datasetId", "name", "spec"].includes(k)) || !q.versions.some((v) => v.id === b.strategyVersionId) || !q.datasets.some((d) => d.id === b.datasetId)) return E(404, "NOT_FOUND", "not found");
        if (q.runs.filter((r) => r.status === "QUEUED" || r.status === "RUNNING").length >= 3) return E(409, "CONFLICT", "not possible in the current state", ["quota", "open runs"]);
        const cfg = { ...R5.run.config, id: uid(), strategyVersionId: b.strategyVersionId, datasetId: b.datasetId, name: b.name, spec: b.spec, createdAt: now() }; q.configs.unshift(cfg);
        const r = { id: uid(), configId: cfg.id, name: b.name, strategyVersionId: b.strategyVersionId, datasetId: b.datasetId, status: "QUEUED", cancelRequested: false, progress: 0, attempts: 0, engineVersion: null, errorCode: null, resultChecksum: null, summary: {}, queuedAt: now(), startedAt: null, completedAt: null, fail: /^fail/i.test(b.name) }; q.runs.unshift(r);
        return send(res, 200, { config: cfg, run: runView(r) });
      }
      const run = id && coll === "runs" ? q.runs.find((r) => r.id === id) : null; if (coll === "runs" && id && !run) return E(404, "NOT_FOUND", "not found");
      if (run && !sub && req.method === "GET") { const done = run.status === "COMPLETED"; return send(res, 200, { run: runView(run), reruns: rerunsOf(run), config: q.configs.find((c) => c.id === run.configId), metrics: done ? R5.run.metrics : {}, report: done ? { ...R5.run.report, runId: run.id, strategyVersionId: run.strategyVersionId } : null }); }
      if (run && sub === "trades" && req.method === "GET") return send(res, 200, { trades: run.status === "COMPLETED" ? R5.trades : [], nextAfter: null });
      // the run chart: SYNTHETIC candles built around the captured trades' own prices (labelled FIXTURE), so the chart has something real-shaped to draw; the trades are the captured engine output
      if (run && sub === "chart" && req.method === "GET") {
        const tr = run.status === "COMPLETED" ? R5.trades : [], inst = tr[0]?.instrument ?? null, step = 900_000;
        const t0 = tr.length ? Date.parse(tr[0].entryAt) - 20 * step : Date.parse(T0), px = tr.length ? Number(tr[0].entryPrice) : 100;
        const bars = inst ? Array.from({ length: 120 }, (_, i) => { const o = px + Math.sin(i / 6) * 2, c = px + Math.sin((i + 1) / 6) * 2; return { t: new Date(t0 + i * step).toISOString(), o: o.toFixed(2), h: (Math.max(o, c) + 0.6).toFixed(2), l: (Math.min(o, c) - 0.6).toFixed(2), c: c.toFixed(2), v: String(1000 + i * 7) }; }) : [];
        // indicators, levels and timeframes come from the REAL compiled module (packages/quant/dist/chartIndicators.js), so the stub draws exactly what the API computes
        const tf = Number(url.searchParams.get("tf") ?? 900); if (!Number.isInteger(tf) || tf % 900 !== 0) return E(422, "VALIDATION", "invalid timeframe", ["tf:INVALID"]);
        const cs = bars.map((b) => ({ t: b.t, o: Number(b.o), h: Number(b.h), l: Number(b.l), c: Number(b.c), v: Number(b.v) })), agg = CI.aggregate(cs, 900, tf / 900), span = tf * 1000, snap = (iso) => new Date(Math.floor(Date.parse(iso) / span) * span).toISOString();
        const outBars = tf === 900 ? bars : agg.bars.map((b) => ({ t: b.t, o: b.o.toFixed(2), h: b.h.toFixed(2), l: b.l.toFixed(2), c: b.c.toFixed(2), v: String(b.v) }));
        return send(res, 200, { runId: run.id, instrument: inst, intervalSeconds: tf, baseIntervalSeconds: 900, timeframes: [900, 3600, 86400], partialLast: agg.partialLast, indicatorsVersion: CI.CHART_INDICATORS_VERSION, provenance: "FIXTURE", truncated: false, bars: outBars,
          indicators: CI.indicators(agg.bars), levels: CI.levels(agg.bars), trades: tr.map((t) => ({ seq: t.seq, segment: t.segment, side: t.side, entryAt: t.entryAt, entryPrice: t.entryPrice, exitAt: t.exitAt, exitPrice: t.exitPrice, exitReason: t.exitReason, netPnl: t.netPnl, entryBarAt: snap(t.entryAt), exitBarAt: snap(t.exitAt) })) });
      }
      if (run && sub === "cancel" && req.method === "POST") { if (run.status === "QUEUED" || run.status === "RUNNING") { run.status = "CANCELLED"; run.cancelRequested = true; run.completedAt = now(); } return send(res, 200, { run: runView(run) }); }
      return E(404, "NOT_FOUND", "not found");
    }
    // Stage 10.2: stub of the integration control plane with the real rules (derived summary, test-before-enable, write-only credentials, status-only providers). The secret is never stored or echoed.
    if (/^\/integrations\//.test(url.pathname)) {
      // D25: both roles, each on their OWN connections; a trader sees and creates only their own broker (and the simulated test provider), mirroring apps/api/src/integrationsApi.ts
      const brokerOnly = user.role === "TRADER", BROKERS = new Set(["kite", "dhan", "upstox", "mock-test"]);
      const E = (st, error, message, reasons = []) => send(res, st, { error, message, reasons }), me = user.email, store = me !== "nostore@example.test", mine = (hubState.get(me) ?? hubState.set(me, new Map()).get(me));
      const MOCK = { id: "mock-test", name: "Test provider (simulated)", version: "1", category: "TEST", classification: "TEST_ONLY", hubSupport: "FULL", authMethod: "API_KEY", capabilities: ["API_KEY", "TEST_CONNECTION"], docUrl: null, summary: "A simulated provider that lets you walk the whole connection lifecycle.", testOnly: true, externalSteps: [], licensingNote: "Test double: no licence, no cost, no real data.",
        fields: [{ key: "label", label: "Connection label", type: "string", required: true, secret: false, enumValues: null, maxLength: 60, help: null }, { key: "mode", label: "Behaviour", type: "enum", required: false, secret: false, enumValues: ["healthy", "no-data"], maxLength: null, help: "healthy delivers simulated data; no-data authenticates but delivers nothing." }, { key: "api_key", label: "API key", type: "string", required: true, secret: true, enumValues: null, maxLength: 128, help: "valid-key-… succeeds; expired-… expires; ratelimit-… is rate limited; anything else is rejected." }] };
      const mf = (id, name, category, authFields, extra) => ({ id, name, version: "1", category, classification: "OFFICIAL_API", hubSupport: "FULL", authMethod: "API_KEY", capabilities: ["API_KEY", "TEST_CONNECTION"], docUrl: null, summary: extra, testOnly: false, externalSteps: [], licensingNote: "Free.", fields: authFields });
      const f = (key, label, secret, extra = {}) => ({ key, label, type: "string", required: true, secret, enumValues: null, maxLength: 120, help: null, ...extra });
      const TGM = mf("telegram-intake", "Telegram bot (message intake)", "TELEGRAM", [f("label", "Connection label", false), f("chat_ids", "Approved chat ids (comma-separated)", false), f("bot_token", "Bot token", true)], "Receives messages from approved chats into the existing intake.");
      const FREDM = mf("fred-macro", "FRED economic data (St. Louis Fed)", "ECONOMIC_DATA", [f("label", "Connection label", false), f("series", "Tracked series (comma-separated ids)", false), f("region", "Region tag", false), f("api_key", "FRED API key", true)], "Macro series into the existing evidence table.");
      const KITE = { id: "kite-market-data", name: "Zerodha Kite Connect: quotes, last price, candles", version: "registry", category: "MARKET_DATA", classification: "LICENSED_SERVICE", hubSupport: "STATUS_ONLY", authMethod: "DEPLOYMENT", capabilities: [], docUrl: "https://kite.trade/docs/connect/v3/", summary: "last price; bid / ask / depth; volume, open interest", testOnly: false, externalSteps: ["Set TWINS_KITE_API_KEY, TWINS_KITE_API_SECRET in the deployment's host-only environment file.", "Complete the daily Kite login with scripts/ops/kite-login.ts.", "Use a Kite Connect plan that includes market data."], licensingNote: "Market data requires a paid Kite Connect subscription; verify current terms with the vendor.", fields: [] };
      const KITE_HUB = { ...mf("kite", "Zerodha Kite Connect", "MARKET_DATA", [{ key: "plan", label: "Kite plan", type: "enum", required: true, secret: false, enumValues: ["personal", "connect"], maxLength: null, help: "Market data needs the paid Connect plan." }, f("api_key", "API key", false, { help: "Zerodha documents it as the public API key." }), f("api_secret", "API secret", true, { required: false }), f("access_token", "Access token (daily)", true, { required: false })], "Official broker API, read-only in TWINS."), authMethod: "API_KEY_SECRET", licensingNote: "Requires a Kite Connect subscription for market data.", login: { codeParam: "request_token", requires: { config: ["api_key"], secret: ["api_secret"] }, produces: "access_token", steps: KITE_STEPS }, tokenExpiry: { field: "access_token", dailyCutoffIst: "06:00" } };
      const summary = (r) => { const d = r.d; if (r.disc) return "DISCONNECTED"; if (d.config === "NOT_CONFIGURED") return "NOT_CONFIGURED"; if (d.auth === "EXPIRED" || d.auth === "REVOKED") return "EXPIRED"; if (d.connectivity === "FAILED") return "FAILED"; if (d.auth === "PENDING") return "AUTHENTICATION_PENDING"; if (d.admin === "DISABLED" && d.auth === "AUTHENTICATED") return "DISABLED"; if (d.ingestion === "RECEIVING") return "RECEIVING_DATA"; if (d.connectivity === "CONNECTED") return "CONNECTED"; if (d.auth === "AUTHENTICATED") return "AUTHENTICATED"; return "CONFIGURED"; };
      const viewOf = (r) => { const sm = summary(r), active = r.creds.find((c) => c.status === "ACTIVE"); return { id: r.id, providerId: r.pid ?? "mock-test", providerName: PROVIDERS[r.pid ?? "mock-test"].name, name: r.name, scope: "USER", hubSupport: "FULL", testOnly: (r.pid ?? "mock-test") === "mock-test", config: r.config, dimensions: { config: r.d.config, auth: r.d.auth, connectivity: r.d.connectivity, ingestion: r.d.ingestion, quality: r.d.quality, admin: r.d.admin }, summary: sm, provenance: sm === "RECEIVING_DATA" || sm === "CONNECTED" ? "SIMULATED" : "UNAVAILABLE", disconnected: r.disc, credential: { state: active ? "ACTIVE" : r.creds.length ? "REVOKED" : "NONE", activeVersion: active ? active.version : null, versions: r.creds.length, storedAt: active ? (active.createdAt ?? T0) : null, fields: active ? Object.entries(r.fields ?? {}).map(([key, h]) => ({ key, hint: h.length === 4 ? h : null })) : [], expiry: active && r.expiry ? { ...r.expiry, passed: Date.parse(r.expiry.at) <= Date.now() } : null, renewal: r.pid === "dhan-data" ? { lastAt: null, lastFailedAt: null, lastErrorCode: null } : null },
        login: r.pid === "kite" && me.startsWith("signin") ? { codeParam: "request_token", ready: !r.disc && !!active && "api_secret" in (r.fields ?? {}), missing: !!active && "api_secret" in (r.fields ?? {}) ? [] : ["secret:api_secret"], tokenStored: !!active && "access_token" in (r.fields ?? {}), steps: KITE_STEPS } : null,
        marketData: r.pid === "dhan-data" ? { instruments: ["NSE:NIFTY 50", "NSE:NIFTY BANK", "BSE:SENSEX"].map((id) => ({ id, verified: true /* all three Dhan security IDs are confirmed against Dhan's own pages and index list (7 Dec 2026) */ })) }
          : r.pid === "kite" || r.pid === "upstox" || r.pid === "upstox-analytics" ? { instruments: ["NSE:NIFTY 50", "NSE:NIFTY BANK", "BSE:SENSEX"].map((id) => ({ id, verified: r.pid === "kite" || me.startsWith("mdv") /* the R4 reconciliation screens are exercised as they will run once the Upstox keys are confirmed */ })) } : null,
        lastTest: r.lastTest, lastVerifiedAt: r.verifiedAt ?? null, lastDataAt: r.dataAt ?? null, createdAt: T0, updatedAt: T0 }; };
      const ev = (r, kind, dimension, from, to) => r.events.unshift({ at: new Date().toISOString(), kind, dimension, from, to, detail: {}, actor: "user:e2e" });
      const im = /^\/integrations\/instances\/([0-9a-f-]{36})(?:\/(history|config|credentials(?:\/revoke)?|test|enable|disable|disconnect|reconnect|login\/start|login\/complete))?$/.exec(url.pathname);
      let b = {}; if (req.method === "POST") { try { b = raw ? JSON.parse(raw) : {}; } catch { return E(422, "VALIDATION", "a JSON object is required"); } }
      hubCalls.push({ user: me, method: req.method, path: url.pathname, bodyKeys: Object.keys(b) });
      if (me.startsWith("mdv") && mine.size === 0) for (const [n, pid] of [[1, "kite"], [2, "upstox"]]) {
        const id = `77770000-0000-4000-8000-00000000000${n}`, at = new Date().toISOString();
        mine.set(id, { id, name: pid === "kite" ? "My Kite" : "My Upstox", config: pid === "kite" ? { plan: "connect" } : { label: "up" }, d: { config: "CONFIGURED", auth: "AUTHENTICATED", connectivity: "CONNECTED", ingestion: "NONE", quality: "UNKNOWN", admin: "DISABLED" }, pid, disc: false, creds: [{ version: 1, status: "ACTIVE", keyId: "k1", createdAt: at, statusChangedAt: at }], events: [], tests: [], lastTest: { at, ok: true, errorCode: null }, keys: new Set() });
      }
      if (url.pathname === "/integrations/readiness" && req.method === "GET") return send(res, 200, { providers: R4.readiness.map((p) => ({ ...p, ...(p.dependents || !R4_DEPENDENTS[p.id] ? {} : { dependents: R4_DEPENDENTS[p.id] }) })).map((p) => (me.startsWith("mdv") ? p : { ...p, you: { ...R4_NO_FACTS, hubSupport: p.you.hubSupport } })) });
      // WS-11 / D15: the owner feed's option-data refresh, a SEPARATE button from the price-bar refresh. The stub has no feed owner, so the gate itself is proven in tests/unit/integrations/ownerOptionFeed.test.ts;
      // here the stub answers as the real route does for a connection that is not switched on, and otherwise with a hand-made result (SYNTHETIC: no provider is read, no file is written).
      if (url.pathname === "/integrations/option-data/refresh" && req.method === "POST") {
        if (Object.keys(b).length !== 1 || typeof b.instanceId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(b.instanceId)) return E(422, "VALIDATION", "choose one of your own market-data connections", ["invalid: instanceId"]);
        const r = mine.get(b.instanceId); if (!r) return E(404, "NOT_FOUND", "not found"); if (r.pid !== "kite") return E(409, "CONFLICT", "this connection cannot supply option data", ["no_option_data"]);
        if (r.d.admin !== "ENABLED") return E(409, "CONFLICT", "turn the connection on first", ["not_enabled"]);
        const at = new Date().toISOString(), h = (c) => c.repeat(64); r.dataAt = at; ev(r, "OPTION_DATA_REFRESHED", "INGESTION", null, null);
        return send(res, 200, { status: "WRITTEN", version: "owner-option-feed-v1", provider: "kite", asOf: at, requests: 3, referenceAsOf: at, instruments: { inScope: 9120, rejected: 0 },
          underlyings: [{ underlying: "NIFTY", status: "OK", detail: null, expiries: ["2031-01-07", "2031-01-14"], contracts: 124 }, { underlying: "BANKNIFTY", status: "NO_INDEX_QUOTE", detail: "stale", expiries: [], contracts: 0 }],
          kinds: [{ kind: "instrument-reference", status: "included", requested: 9117, included: 9117, asOf: at, missing: [] }, { kind: "quotes", status: "included", requested: 126, included: 126, asOf: at, missing: [] }, { kind: "option-quotes", status: "included", requested: 124, included: 122, asOf: at, missing: [{ reason: "stale", count: 2 }] }, { kind: "option-chain", status: "omitted", requested: 2, included: 0, asOf: null, missing: [{ reason: "row_stale", count: 2 }] }],
          written: ["instrument-reference", "quotes", "option-quotes"], snapshots: { "instrument-reference": h("a"), quotes: h("b"), "option-quotes": h("c") } });
      }
      if (url.pathname === "/integrations/market-data/checks" && req.method === "GET") return send(res, 200, { checks: mdvChecks.get(me) ?? [] });
      if (url.pathname === "/integrations/market-data/checks" && req.method === "POST") {
        const ids = Array.isArray(b.instanceIds) ? b.instanceIds : [], own = ids.map((i) => mine.get(i));
        if (Object.keys(b).some((k) => !["instrument", "instanceIds"].includes(k)) || !["NSE:NIFTY 50", "NSE:NIFTY BANK", "BSE:SENSEX"].includes(b.instrument) || ids.length < 1 || ids.length > 2) return E(422, "VALIDATION", "invalid request");
        if (own.some((r) => !r)) return E(404, "NOT_FOUND", "not found");
        if (own.some((r) => r.pid !== "kite" && r.pid !== "upstox")) return E(409, "CONFLICT", "this connection cannot fetch market data", ["not_market_data"]);
        const base = ids.length === 2 ? R4.conflict : R4.checks.find((c) => c.verdict === "VALID"), check = { ...base, id: `88880000-0000-4000-8000-${String((mdvChecks.get(me)?.length ?? 0) + 1).padStart(12, "0")}`, instrument: b.instrument, createdAt: new Date().toISOString(), observations: base.observations.map((o, k) => ({ ...o, instanceId: ids[k] ?? o.instanceId })) };
        mdvChecks.set(me, [check, ...(mdvChecks.get(me) ?? [])]); if (ids.length === 1 && check.verdict === "VALID") own[0].dataAt = check.createdAt; /* as the real service does: only a VALID observation is a record of data received */ return send(res, 200, { check });
      }
      // 0116: which read-only market-data source feeds TWINS (mirrors apps/api/src/integrationsApi.ts: everyone reads their own; only the feed owner changes it; UPSTOX and DHAN each need a working connection)
      if (url.pathname === "/integrations/market-data-source") {
        const feedOwner = user.role === "ADMIN", view = () => { const c = sourceChoice.get(me); return { version: "market-data-source-v1", source: c?.source ?? "KITE", chosenAt: c?.at ?? null, feedOwner, upstoxValidityDays: 365, dhanValidityHours: 24 }; };
        if (req.method === "GET") return send(res, 200, view());
        if (req.method !== "POST") return E(405, "FORBIDDEN", "method not allowed");
        if (Object.keys(b).some((k) => k !== "source") || !["KITE", "UPSTOX", "DHAN"].includes(b.source)) return E(422, "VALIDATION", "choose KITE, UPSTOX or DHAN", ["invalid: source"]);
        if (!feedOwner) return E(403, "FORBIDDEN", "only the market feed owner chooses the market-data source", ["no_licensed_market_feed_for_this_account"]);
        if (b.source === "UPSTOX" && ![...mine.values()].some((x) => x.pid === "upstox-analytics" && !x.disc && x.d.admin === "ENABLED" && x.d.auth === "AUTHENTICATED")) return E(409, "CONFLICT", "connect a working Upstox Analytics Token first", ["upstox_not_ready", "no_upstox_connection"]);
        if (b.source === "DHAN" && ![...mine.values()].some((x) => x.pid === "dhan-data" && !x.disc && x.d.admin === "ENABLED" && x.d.auth === "AUTHENTICATED")) return E(409, "CONFLICT", "connect a working Dhan access token first", ["dhan_not_ready", "no_dhan_connection"]);
        if ((sourceChoice.get(me)?.source ?? "KITE") !== b.source || !sourceChoice.has(me)) sourceChoice.set(me, { source: b.source, at: new Date().toISOString() });
        return send(res, 200, view());
      }
      if (url.pathname === "/integrations/catalogue" && req.method === "GET") { const all = [MOCK, TGM, FREDM, mf("openrouter", "OpenRouter", "AI", [f("label", "Connection label", false), f("api_key", "API key", true)], "TWINS's single AI gateway: one key, many approved models."), KITE, ...(me.startsWith("signin") || me === "mdv2@example.test" ? [KITE_HUB] : []), ...(me === "mdv2@example.test" ? [mf("upstox", "Upstox", "MARKET_DATA", [f("label", "Connection label", false), f("access_token", "Access token (daily)", true)], "Official broker API, read-only in TWINS.")] : [])].filter((m) => !brokerOnly || BROKERS.has(m.id)); return send(res, 200, { manifests: all, secretStore: { configured: store }, grantsApproval: false }); }
      if (url.pathname === "/integrations/instances" && req.method === "GET") return send(res, 200, { instances: [...mine.values()].map(viewOf) });
      if (url.pathname === "/integrations/instances" && req.method === "POST") {
        if (brokerOnly && !BROKERS.has(b.providerId)) return E(403, "FORBIDDEN", "only your own broker can be connected from a trader account; platform sources are connected by an administrator", ["trader_broker_only"]);
        if (b.providerId === "kite-market-data") return E(409, "CONFLICT", "this provider cannot be connected from the hub", ["status_only"]); if (!PROVIDERS[b.providerId] || b.providerId === "openai" || b.providerId === "anthropic" /* D49: retired */) return E(404, "NOT_FOUND", "not found");
        if (b.providerId === "openrouter") { if (!USERS[me]?.superAdmin) return E(409, "CONFLICT", "this connection cannot be created", ["openrouter_platform_owner_only"]); if ([...mine.values()].some((x) => x.pid === "openrouter" && !x.disc)) return E(409, "CONFLICT", "this connection cannot be created", ["openrouter_single_connection"]); } // D49: ONE OpenRouter connection, the platform owner's
        if (typeof b.name !== "string" || b.name.trim().length < 1 || Object.keys(b).some((k) => !["providerId", "name", "config"].includes(k))) return E(422, "VALIDATION", "the request is not valid");
        const cfg = b.config ?? {}; { const bad = cfgOk(b.providerId, cfg); if (bad) return E(422, "VALIDATION", "the configuration is not valid", [`invalid value for ${bad}`]); }
        const dup = [...mine.values()].find((x) => x.name === b.name.trim()); if (dup) return send(res, 200, { instance: viewOf(dup), created: false });
        const id = `66660000-0000-4000-8000-${String(mine.size + 1).padStart(12, "0")}`.replace(/^66660000/, me.startsWith("hub1") ? "66660001" : me.startsWith("hub2") ? "66660002" : "66660003"), r = { id, name: b.name.trim(), config: cfg, d: { config: cfgDone(b.providerId, cfg) ? "CONFIGURED" : "NOT_CONFIGURED", auth: "NONE", connectivity: "UNKNOWN", ingestion: "NONE", quality: "UNKNOWN", admin: "DISABLED" }, pid: b.providerId, disc: false, creds: [], events: [], tests: [], lastTest: { at: null, ok: null, errorCode: null }, keys: new Set() };
        mine.set(id, r); ev(r, "CREATED", "CONFIG", null, r.d.config); return send(res, 201, { instance: viewOf(r), created: true });
      }
      const r = im ? mine.get(im[1]) : null; if (!im || !r) return E(404, "NOT_FOUND", "not found"); const act = im[2];
      if (!act && req.method === "GET") return send(res, 200, { instance: viewOf(r) });
      if (act === "history" && req.method === "GET") return send(res, 200, { events: r.events, tests: r.tests, credentials: r.creds.map((c) => ({ version: c.version, status: c.status, keyId: "k1", createdAt: T0, statusChangedAt: T0 })) });
      if (req.method !== "POST") return E(405, "FORBIDDEN", "method not allowed");
      if (act === "credentials") {
        const kiteHub = r.pid === "kite" && me.startsWith("signin"), kiteOk = kiteHub && typeof b.secret === "object" && b.secret !== null && Object.keys(b.secret).length >= 1 && Object.entries(b.secret).every(([k, v]) => ["api_secret", "access_token"].includes(k) && typeof v === "string" && v.length >= 4);
        if (Object.keys(b).some((k) => !["secret", "idempotencyKey"].includes(k)) || !/^[A-Za-z0-9_.:-]{8,128}$/.test(String(b.idempotencyKey ?? "")) || typeof b.secret !== "object" || b.secret === null || (kiteHub ? !kiteOk : typeof b.secret[PROVIDERS[r.pid ?? "mock-test"].secret] !== "string" || b.secret[PROVIDERS[r.pid ?? "mock-test"].secret].length < 4)) return E(422, "VALIDATION", "the credential is not valid");
        if (r.disc) return E(409, "CONFLICT", "reconnect the integration first", ["disconnected"]); if (!store) return E(503, "DEPENDENCY_UNAVAILABLE", "secure credential storage is not configured on this server", ["secret_store_not_configured"]);
        if (r.keys.has(b.idempotencyKey)) return send(res, 200, { instance: viewOf(r), version: r.creds.length, created: false }); r.keys.add(b.idempotencyKey);
        for (const c of r.creds) if (c.status === "ACTIVE") c.status = "ROTATED"; r.creds.push({ version: r.creds.length + 1, status: "ACTIVE", createdAt: new Date().toISOString(), kind: kiteHub ? (typeof b.secret.access_token === "string" ? (b.secret.access_token.startsWith("valid") ? "valid" : "bad") : "nologin") : credKind(r.pid ?? "mock-test", b.secret[PROVIDERS[r.pid ?? "mock-test"].secret]) });
        r.fields = Object.fromEntries(Object.entries(b.secret).map(([k, v]) => [k, hint4(v)])); r.expiry = kiteHub && "access_token" in b.secret ? { at: nextSixIst(), basis: "DOCUMENTED_DAILY_CUTOFF" } : r.pid === "upstox-analytics" ? { at: upstoxExpiry(r.config.token_generated_on), basis: "DOCUMENTED_VALIDITY" } : r.pid === "dhan-data" ? { at: new Date(Date.now() + 24 * 3_600_000).toISOString(), basis: "DOCUMENTED_VALIDITY" } : null; /* R4.1: metadata only; the value itself is never kept by this stub */
        r.d = { ...r.d, auth: "PENDING", connectivity: "UNKNOWN", ingestion: "NONE", quality: "UNKNOWN", admin: "DISABLED" }; ev(r, r.creds.length === 1 ? "CREDENTIAL_ADDED" : "CREDENTIAL_ROTATED", null, null, null); ev(r, "AUTH_PENDING", "AUTH", "NONE", "PENDING"); return send(res, 200, { instance: viewOf(r), version: r.creds.length, created: true });
      }
      if (act === "login/start") {
        if (r.pid !== "kite" || !me.startsWith("signin")) return E(409, "CONFLICT", "this provider has no sign-in from the hub", ["login_not_supported"]); if (r.disc) return E(409, "CONFLICT", "reconnect the integration first", ["disconnected"]);
        if (!r.creds.some((c) => c.status === "ACTIVE") || !("api_secret" in (r.fields ?? {}))) return E(409, "CONFLICT", "save the configuration and the app secret first", ["login_secret_missing"]);
        r.loginState = `${r.id}.${randomBytes(24).toString("base64url")}`; ev(r, "LOGIN_STARTED", "AUTH", null, null);
        return send(res, 200, { url: `https://kite.zerodha.com/connect/login?v=3&api_key=${encodeURIComponent(r.config.api_key)}&redirect_params=${encodeURIComponent(`state=${r.loginState}`)}`, state: r.loginState, expiresAt: new Date(Date.now() + 600_000).toISOString(), codeParam: "request_token" });
      }
      if (act === "login/complete") {
        if (Object.keys(b).some((k) => !["code", "state"].includes(k)) || typeof b.code !== "string" || typeof b.state !== "string") return E(422, "VALIDATION", "the sign-in code or state is not valid");
        if (!r.loginState || b.state !== r.loginState) return E(409, "CONFLICT", "this sign-in has expired or was already used; start again", ["login_state_invalid"]);
        r.loginState = null; ev(r, "LOGIN_ATTEMPTED", "AUTH", null, null); // single use
        if (!b.code.startsWith("good")) { ev(r, "LOGIN_FAILED", "AUTH", null, null); return send(res, 200, { instance: viewOf(r), result: { ok: false, errorCode: "AUTH_FAILED", version: null } }); }
        for (const c of r.creds) if (c.status === "ACTIVE") c.status = "ROTATED"; r.creds.push({ version: r.creds.length + 1, status: "ACTIVE", createdAt: new Date().toISOString(), kind: "valid" });
        r.fields = { ...r.fields, access_token: "9f3c" }; r.expiry = { at: nextSixIst(), basis: "DOCUMENTED_DAILY_CUTOFF" }; r.d = { ...r.d, auth: "PENDING", connectivity: "UNKNOWN", ingestion: "NONE", quality: "UNKNOWN", admin: "DISABLED" }; ev(r, "LOGIN_COMPLETED", "AUTH", null, "PENDING");
        return send(res, 200, { instance: viewOf(r), result: { ok: true, errorCode: null, version: r.creds.length } });
      }
      if (act === "credentials/revoke") { for (const c of r.creds) c.status = "REVOKED"; r.fields = {}; r.expiry = null; r.d = { ...r.d, auth: "NONE", connectivity: "UNKNOWN", ingestion: "NONE", quality: "UNKNOWN", admin: "DISABLED" }; ev(r, "CREDENTIALS_REVOKED", null, null, null); return send(res, 200, { instance: viewOf(r) }); }
      if (act === "test") {
        const c = r.creds.find((x) => x.status === "ACTIVE"); if (r.disc) return E(409, "CONFLICT", "reconnect the integration first", ["disconnected"]); if (!c) return E(409, "CONFLICT", "add a credential first", ["no_credential"]);
        if (r.d.config !== "CONFIGURED") return E(409, "CONFLICT", "complete the configuration first", ["not_configured"]);
        if (c.kind === "nologin") return E(409, "CONFLICT", "sign in with the provider first", ["login_required"]);
        const kind = c.kind, okk = kind === "valid", code = okk ? null : kind === "expired" ? "CREDENTIAL_EXPIRED" : kind === "ratelimit" ? "RATE_LIMITED" : "AUTH_FAILED", recv = okk ? (((r.pid ?? "mock-test") === "telegram-intake" || AI_IDS.includes(r.pid) || r.pid === "dhan-data" || (r.pid === "kite" && r.config.plan !== "connect")) ? null : r.config.mode !== "no-data") : null; // a token test, an AI key test, Dhan's profile check and Kite's Personal plan measure no data
        if (okk) r.d = { ...r.d, auth: "AUTHENTICATED", connectivity: "CONNECTED", ingestion: recv ? "RECEIVING" : "NONE", quality: recv ? "OK" : r.d.quality }; else if (code === "CREDENTIAL_EXPIRED") r.d = { ...r.d, auth: "EXPIRED", connectivity: "FAILED", ingestion: "NONE", admin: "DISABLED" }; else if (code === "AUTH_FAILED") r.d = { ...r.d, auth: "PENDING", connectivity: "FAILED", ingestion: "NONE", admin: "DISABLED" }; else r.d = { ...r.d, connectivity: "FAILED" };
        if (okk) { r.verifiedAt = new Date().toISOString(); if (recv) r.dataAt = r.verifiedAt; }
        r.lastTest = { at: new Date().toISOString(), ok: okk, errorCode: code }; r.tests.unshift({ at: r.lastTest.at, ok: okk, errorCode: code, latencyMs: 5 }); ev(r, okk ? "TEST_PASSED" : "TEST_FAILED", "CONNECTIVITY", null, r.d.connectivity);
        return send(res, 200, { instance: viewOf(r), result: { ok: okk, errorCode: code, latencyMs: 5, authenticated: okk, receivingData: recv } });
      }
      if (act === "enable") { if (r.d.admin === "ENABLED") return send(res, 200, { instance: viewOf(r) }); if (r.disc || r.d.auth !== "AUTHENTICATED" || r.d.connectivity !== "CONNECTED") return E(409, "CONFLICT", "run a successful connection test before enabling", ["test_required"]); r.d.admin = "ENABLED"; ev(r, "ENABLED", "ADMIN", "DISABLED", "ENABLED"); return send(res, 200, { instance: viewOf(r) }); }
      if (act === "disable") { if (r.d.admin === "DISABLED") return send(res, 200, { instance: viewOf(r) }); r.d.admin = "DISABLED"; ev(r, "DISABLED", "ADMIN", "ENABLED", "DISABLED"); return send(res, 200, { instance: viewOf(r) }); }
      if (act === "disconnect") { if (!r.disc) { for (const c of r.creds) c.status = "REVOKED"; r.fields = {}; r.expiry = null; r.loginState = null; r.d = { ...r.d, auth: "REVOKED", connectivity: "UNKNOWN", ingestion: "NONE", quality: "UNKNOWN", admin: "DISABLED" }; r.disc = true; ev(r, "DISCONNECTED", "AUTH", null, "REVOKED"); } return send(res, 200, { instance: viewOf(r) }); }
      if (act === "reconnect") { if (r.disc) { r.disc = false; r.d = { ...r.d, auth: "NONE", connectivity: "UNKNOWN", ingestion: "NONE", quality: "UNKNOWN", admin: "DISABLED" }; ev(r, "RECONNECTED", "AUTH", "REVOKED", "NONE"); } return send(res, 200, { instance: viewOf(r) }); }
      if (act === "config") { const cfg = b.config ?? {}; if (cfgOk(r.pid ?? "mock-test", cfg)) return E(422, "VALIDATION", "the configuration is not valid"); r.config = cfg; const complete = cfgDone(r.pid ?? "mock-test", cfg); if (r.d.auth === "AUTHENTICATED") r.d = { ...r.d, auth: "PENDING", connectivity: "UNKNOWN", ingestion: "NONE", quality: "UNKNOWN", admin: "DISABLED" }; r.d = { ...r.d, config: complete ? "CONFIGURED" : "NOT_CONFIGURED" }; ev(r, "CONFIG_CHANGED", "CONFIG", null, r.d.config); return send(res, 200, { instance: viewOf(r) }); }
      return E(404, "NOT_FOUND", "not found");
    }
    if (url.pathname === "/data-providers") { // Stage 10: shared, read-only provider status (a fixed sample in the real response shape: one LIVE-labelled news feed, a FIXTURE price feed, an UNAVAILABLE provider, an owner file)
      if (req.method !== "GET") return err(res, 405, "FORBIDDEN", "method not allowed");
      if (user && user.role !== "ADMIN") return err(res, 404, "NOT_FOUND", "not found"); // D33: provider status is administrator intelligence
      const T1 = "2026-11-16T05:29:30.000Z", f = (kind, file, source, label, status = "OK", age = 30) => ({ kind, file, status, code: status === "OK" ? "" : "SNAPSHOT_FILE_MISSING", asOf: status === "MISSING" ? null : T1, ageSeconds: status === "MISSING" ? null : age, source, entries: status === "MISSING" ? null : 3, label });
      const base = { origin: "PROVIDER_API", docUrl: "https://kite.trade/docs/connect/v3/", rateLimit: "quote 1 req/s, historical 3 req/s, everything else 10 req/s", fields: ["last price (indices and the subscribed option window)", "day OHLC and historical candles"], limitations: ["Indices and the option window only: no stock-level quotes"], evidence: "REAL_RESPONSE_SEEN", evidenceNote: "docs/twins/KITE_LIVE_CONNECTIVITY_RUN.md (2026-10-31): every value was stale. Not re-run.", lastIngestedAt: null, lastPass: null, consecutiveFailures: null, notes: [] };
      return send(res, 200, { generatedAt: "2026-11-16T05:30:00.000Z", grantsApproval: false, counts: { LIVE: 1, DELAYED: 1, FIXTURE: 1, UNAVAILABLE: 1 }, providers: [
        { ...base, id: "kite-market-data", name: "Zerodha Kite Connect: quotes, last price, candles", domain: "PRICES", credentials: [{ env: "TWINS_KITE_API_KEY", state: "set" }, { env: "TWINS_KITE_API_SECRET", state: "set" }, { env: "TWINS_KITE_ACCESS_TOKEN", state: "unset" }], configuration: "CONFIGURED", connection: "CONNECTED", label: "FIXTURE", lastSourceTimestamp: T1, dataAgeSeconds: 30, feeds: [f("last-price", "last-price.json", "DEMO-SYNTHETIC-FIXTURE", "FIXTURE")], notes: ["last-price: the declared source is a fixture, so it is never labelled LIVE"],
          runtime: { state: "DEGRADED", updatedAt: T1, ageSeconds: 30, missing: [], lastSuccessAt: "2026-11-16T05:20:00.000Z", lastErrorCode: "RATE_LIMITED", lastErrorAt: T1, consecutiveFailures: 2, rateLimit: { lastSeenAt: T1, count: 4 }, instrumentMaster: { loadedAt: "2026-11-16T03:50:00.000Z", instruments: 5629, indices: 3 }, ticker: { state: "open", ticksAccepted: 300 }, generation: { lastPublished: "kite-20261116052000", lastPublishedAt: "2026-11-16T05:20:00.000Z", kinds: ["last-price", "quotes"], lastNotPublishedReason: "stale_quote" } },
          latestQuote: { key: "NSE:NIFTY", price: "24512.35", exchangeTimestamp: T1, ingestedAt: "2026-11-16T05:29:31.000Z", ageSeconds: 30, source: "DEMO-SYNTHETIC-FIXTURE", label: "FIXTURE" }, quoteFields: { available: ["last", "bid", "ask", "volume"], unavailable: ["avg_volume", "open_interest", "bid_depth", "ask_depth"], instruments: 7 } },
        { ...base, id: "gdelt-news", name: "GDELT DOC 2.0 article list", domain: "NEWS", docUrl: "https://blog.gdeltproject.org/gdelt-doc-2-0-api-debuts/", rateLimit: "one request every 5 s", fields: ["headline, URL, domain, first-seen time"], limitations: ["Discovery metadata only; often answers 429"], credentials: [], configuration: "NOT_REQUIRED", connection: "CONNECTED", label: "LIVE", lastSourceTimestamp: T1, dataAgeSeconds: 30, feeds: [f("news", "news.json", "gdelt-doc", "LIVE")] },
        { ...base, id: "nse-holidays", name: "NSE holiday calendar (owner-supplied CSV)", domain: "REFERENCE", origin: "OWNER_FILE", docUrl: null, rateLimit: "not applicable", fields: ["date, kind, name, early close"], limitations: ["The owner supplies and confirms the dates"], evidence: "CODE_AND_TESTS_ONLY", evidenceNote: "Strict CSV importer.", credentials: [], configuration: "OWNER_FILE", connection: "STALE", label: "DELAYED", lastSourceTimestamp: T1, dataAgeSeconds: 604800, feeds: [f("holidays", "holiday-calendar.json", "owner-csv", "DELAYED", "STALE", 604800)] },
        { ...base, id: "fred-macro", name: "FRED daily series and release dates", domain: "MACRO", docUrl: "https://fred.stlouisfed.org/docs/api/fred/", rateLimit: "exporter spaces requests 600 ms", fields: ["S&P 500, Nasdaq, Dow, Nikkei, USD/INR daily closes"], limitations: ["Daily end-of-day data; requires a free API key"], evidence: "CODE_AND_TESTS_ONLY", evidenceNote: "Host reachable; no keyed response recorded.", credentials: [{ env: "TWINS_FRED_API_KEY", state: "unset" }], configuration: "CREDENTIALS_MISSING", connection: "NOT_CONFIGURED", label: "UNAVAILABLE", lastSourceTimestamp: null, dataAgeSeconds: null, feeds: [f("macro", "macro-context.json", null, "UNAVAILABLE", "MISSING")] },
      ] });
    }
    if (url.pathname === "/admin/auto-release") { // Phase 10 step 42 (0100): over the REAL captured routes; ADMIN only
      if (user.role !== "ADMIN") return err(res, 403, "FORBIDDEN", "not permitted");
      if (req.method === "POST") { let b = {}; try { b = JSON.parse(raw || "{}"); } catch { return err(res, 422, "VALIDATION", "bad body"); }
        if (b.expectedVersion !== (arOn ? AR.releaseOn.current.version : 0)) return err(res, 409, "CONFLICT", "the rule changed since you read it: nothing was written");
        arOn = true; return send(res, 201, AR.releaseApproved); }
      return send(res, 200, arOn ? AR.releaseOn : AR.releaseNone);
    }
    if (url.pathname.startsWith("/admin/signal-history/")) {
      const E = (st, error, message, reasons = []) => send(res, st, { error, message, reasons }); let b = {};
      if (user.role !== "ADMIN") return E(403, "FORBIDDEN", "not permitted");
      if (req.method === "POST") { try { b = raw ? JSON.parse(raw) : {}; } catch { return E(422, "VALIDATION", "a JSON object is required"); } }
      const p = url.pathname.slice("/admin/signal-history".length), now = new Date(), nowIso = now.toISOString(), owner = !!USERS[user.email]?.superAdmin;
      const cap = () => ({ status: tgCapture.lastSeenAt === null ? "NOT_CONNECTED" : tgCapture.authorizationState === "READY" ? "CONNECTED" : tgCapture.authorizationState, authorizationState: tgCapture.authorizationState, lastSeenAt: tgCapture.lastSeenAt, floodWaitUntil: tgCapture.floodWaitUntil });
      // TR-01: the synthetic channel's track record (built by the evaluation) and its measured playbook, as the REAL track-record routes return them
      const LABEL = "telegram:-1009876543210", dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString();
      const trackView = () => ({ channel: LABEL, liveLabel: "tg_chat_-1009876543210", status: "BUILT", asOf: dayStart, tier: "A", tierLabel: "HIGH_TRUST", reason: "SCORECARD", evaluable: 96, scorecardAsOf: dayStart, labelled: 96, skippedMixedBatches: 0, aliasLinked: true, aliasReason: null });
      const trackRow = () => { const c = [...tgChannels.values()].find((x) => x.chatId === "-1009876543210");
        return { channel: LABEL, channelId: c?.id ?? null, title: c?.title ?? null, liveLabel: "tg_chat_-1009876543210", trust: { tier: "A", label: "HIGH_TRUST", reason: "SCORECARD", evaluable: 96, asOf: dayStart, pointInTime: true },
          lastBuild: { at: nowIso, status: "BUILT", trigger: "EVALUATION", aliasLinked: true }, playbook: { latestVersion: SH.pb.latest, playbooks: SH.pb.latest ? 1 : 0, active: SH.pb.active },
          measured: { evaluatedCalls: 96, profileCalls: 28, resolvedOutOfSample: 68, avgR: 0.21, winRate: 0.56, refusals: [] } }; };
      if (p === "/track-records" && req.method === "GET") return send(res, 200, { version: "signal-history-track-record-v1", minimumSample: 30, minimumPlaybookResolved: 30, channels: SH.evaluated ? [trackRow()] : [],
        notes: ["The trust tier is what research reads for a live signal from this channel, point in time: only calls resolved before the signal count.", "Historical association only; not a forecast."] });
      if (p === "/track-records/rebuild" && req.method === "POST") {
        if (Object.keys(b).some((k) => k !== "channel")) return E(422, "VALIDATION", "unknown field");
        if (b.channel !== undefined && (!SH.evaluated || b.channel !== LABEL)) return E(404, "NOT_FOUND", "no imported history for this channel", ["no_history"]);
        return send(res, 200, { asOf: dayStart, trackRecords: SH.evaluated ? [trackView()] : [], failed: [] });
      }
      if (p === "/track-records/playbook" && req.method === "POST") {
        if (!owner) return E(403, "FORBIDDEN", "only the platform owner may change which learned rules the scanner uses", ["owner_only"]);
        if (Object.keys(b).some((k) => !["channel", "expectedVersion", "idempotencyKey", "note"].includes(k))) return E(422, "VALIDATION", "unknown field");
        const note = typeof b.note === "string" ? b.note.trim() : ""; if (note.length < 10 || note.length > 300) return E(422, "VALIDATION", "say why, in 10-300 characters", ["bad_note"]);
        if (typeof b.idempotencyKey !== "string" || !/^[A-Za-z0-9_-]{8,80}$/.test(b.idempotencyKey) || !Number.isInteger(b.expectedVersion)) return E(422, "VALIDATION", "bad body");
        if (!SH.evaluated || b.channel !== LABEL) return E(404, "NOT_FOUND", "no imported history for this channel", ["no_history"]);
        const prior = SH.pb.keys.get(b.idempotencyKey); if (prior) return send(res, 200, { ...prior, replayed: true });
        if (b.expectedVersion !== SH.pb.latest) return E(409, "CONFLICT", "the channel's playbook changed since you read it: nothing was written", ["stale_version"]);
        SH.pb.latest += 1; SH.pb.active = { version: SH.pb.latest, activatedAt: nowIso, resolved: 68, avgR: 0.21, winRate: 0.56 };
        const result = { status: "ACTIVATED", channel: LABEL, playbook: { playbookId: randomUUID(), version: SH.pb.latest, activatedBy: "platform owner" }, evaluation: { resolved: 68, avgR: 0.21, winRate: 0.56, drift: "STABLE", profileCalls: 28, profileWindowEnd: "2029-09-01T04:00:00.000Z", costPerTradeR: 0.05 },
          note: "From now on the strength of this channel's signals includes this playbook's out-of-sample result (the strategy component). Every other check (research, stop-loss, risk, the release gate, each trader's rules) is unchanged." };
        SH.pb.keys.set(b.idempotencyKey, result); return send(res, 201, result);
      }
      const group = (value, calls, traded, wins, e) => ({ value, calls, traded, wins, losses: traded - wins, notTraded: calls - traded, winRate: traded ? wins / traded : null, winRateInterval: traded >= 10 ? { lower: 0.41, upper: 0.66 } : null, expectancyR: traded ? e : null,
        avgWinR: traded ? 1.4 : null, avgLossR: traded ? -0.9 : null, profitFactor: traded ? 1.6 : null, fillRate: calls ? traded / calls : null, sampleSize: traded, reliability: traded >= 100 ? "HIGH" : traded >= 50 ? "MEDIUM" : traded >= 20 ? "LOW" : "INSUFFICIENT" });
      if (p === "/imports" && req.method === "GET") return send(res, 200, { version: "signal-history-v1", capture: cap(), limits: { maxDays: 730, maxMessages: 100000, pagesPerRound: 10, messagesPerPage: 50 }, jobs: SH.jobs.slice().reverse(),
        notes: ["The owner's Telegram account must be signed in to the capture client (the owner signs in once, in their own terminal); TWINS never signs in by itself.", "Imported history is research data: it never becomes a live signal, a risk decision or a trade."] });
      const jm = /^\/imports\/([0-9a-f-]{36})(\/cancel)?$/.exec(p), job = jm ? SH.jobs.find((j) => j.id === jm[1]) : null;
      if (jm && !jm[2] && req.method === "GET") return job ? send(res, 200, { job, capture: cap() }) : E(404, "NOT_FOUND", "not found");
      if (jm && jm[2] && req.method === "POST") {
        if (!job) return E(404, "NOT_FOUND", "not found");
        if (!["REQUESTED", "RUNNING", "WAITING_FLOOD"].includes(job.state)) return E(409, "CONFLICT", "this import has already finished", ["not_active"]);
        job.state = "CANCELLED"; job.finishedAt = nowIso; return send(res, 200, { job });
      }
      if (p === "/imports" && req.method === "POST") {
        if (Object.keys(b).some((k) => !["channelId", "days", "from", "to", "maxMessages"].includes(k))) return E(422, "VALIDATION", "unknown field");
        const days = b.days ?? 365; if (!Number.isInteger(days) || days < 1 || days > 730) return E(422, "VALIDATION", "give days (1-730) or from and to", ["bad_range"]);
        const c = tgChannels.get(String(b.channelId)); if (!c || c.state === "REMOVED") return E(404, "NOT_FOUND", "not found");
        if (c.purpose !== "SIGNAL") return E(409, "CONFLICT", "only a SIGNAL channel's history is imported for learning", ["not_a_signal_channel"]);
        if ((c.state !== "ACTIVE" && c.state !== "PAUSED") || !c.chatId) return E(409, "CONFLICT", "verify the channel first", ["channel_not_verified"]);
        if (tgCapture.authorizationState !== "READY" || !tgCapture.lastSeenAt) return E(409, "CONFLICT", "the owner's Telegram account is not signed in to the capture client", ["telegram_not_signed_in"]);
        if (now.getTime() - Date.parse(tgCapture.lastSeenAt) > 180_000) return E(409, "CONFLICT", "the capture client has not reported in the last 3 minutes", ["capture_offline"]);
        if (SH.jobs.some((j) => j.channelId === c.id && ["REQUESTED", "RUNNING", "WAITING_FLOOD"].includes(j.state))) return E(409, "CONFLICT", "an import of this channel is already running", ["active_job_exists"]);
        const from = new Date(now.getTime() - days * 86_400_000), oldest = new Date(now.getTime() - Math.round(days * 0.25) * 86_400_000);
        const j = { id: randomUUID(), channelId: c.id, state: "RUNNING", rangeFrom: from.toISOString(), rangeTo: nowIso, maxMessages: b.maxMessages ?? 100000, pages: 4, messagesRead: 200, messagesImported: 182, duplicates: 12, revisions: 2, skipped: 4,
          oldestReachedAt: oldest.toISOString(), newestSeenAt: nowIso, floodWaitUntil: null, lastErrorCode: null, errors: [], requestedAt: nowIso, startedAt: nowIso, lastPageAt: nowIso, finishedAt: null, progress: 0.25 };
        SH.jobs.push(j); return send(res, 201, { job: j });
      }
      if (p === "/evaluate" && req.method === "POST") {
        if (Object.keys(b).length) return E(422, "VALIDATION", "unknown field");
        const first = !SH.evaluated; SH.evaluated = true;
        return send(res, 200, { report: { version: "signal-history-eval-v1", channels: 1, messages: 182, calls: 120, inserted: first ? 120 : 0, updated: 0, kept: first ? 0 : 120, byState: { EVALUATED: 96, WAITING_MARKET_DATA: 18, NOT_EVALUABLE: 6 }, waitingFor: [{ need: "BANKNIFTY 44000 CE 2031-01-02 premium", count: 18 }], decode: { originals: 120, followUpsLinked: 34, claims: 120, notEvaluable: 6 } },
          trackRecords: [trackView()],
          note: "Calls waiting for market data are evaluated as soon as their series is stored (fetch from Kite or upload a file, then evaluate again). No price is ever estimated." });
      }
      if (p === "/performance" && req.method === "GET") {
        const dim = url.searchParams.get("dimension") ?? "channel", e = SH.evaluated;
        const rows = !e ? [] : dim === "channel" ? [group("telegram:-1009876543210", 120, 96, 54, 0.21)] : dim === "direction" ? [group("BULLISH", 70, 58, 35, 0.31), group("BEARISH", 50, 38, 19, 0.06)] : [group("OPENING", 60, 50, 31, 0.34), group("MIDDAY", 60, 46, 23, 0.07)];
        return send(res, 200, { performance: { version: "signal-performance-v1", costPerTradeR: 0.05, overall: e ? group("ALL", 120, 96, 54, 0.21) : group("ALL", 0, 0, 0, null), byState: e ? { EVALUATED: 96, WAITING_MARKET_DATA: 18, NOT_EVALUABLE: 6 } : {},
          waitingFor: e ? [{ need: "BANKNIFTY 44000 CE 2031-01-02 premium", count: 18 }] : [], byOutcome: e ? { TARGET: 54, STOP: 42 } : {}, dimensions: { [dim]: rows }, notes: ["A historical record of SYNTHETIC calls, net of 0.05R costs per trade. It does not forecast future results."] } });
      }
      if (p === "/market-data" && req.method === "GET") return send(res, 200, { needs: SH.evaluated ? [{ kind: "OPTION_PREMIUM", symbol: "BANKNIFTY", market: "NFO", strike: 44000, optionType: "CE", expiry: "2031-01-02", from: "2030-12-20T03:45:00.000Z", to: "2031-01-02T10:00:00.000Z", calls: 18, source: "FILE_UPLOAD", label: "BANKNIFTY 44000 CE 2031-01-02 premium" }] : [], series: SH.series,
        notes: ["Index bars (NIFTY, BANKNIFTY, SENSEX) come from the feed owner's read-only Kite connection (Fetch).", "Kite has no history for EXPIRED option contracts: upload their premium bars as a twins-historical-bars-v1 file."] });
      if (p === "/market-data/fetch" && req.method === "POST") return E(409, "CONFLICT", "no market-data source is wired on this server", ["no_market_data_source"]);
      if (p === "/market-data/upload" && req.method === "POST") {
        const ds = b.dataset; if (!ds || ds.format !== "twins-historical-bars-v1" || !Array.isArray(ds.series) || !ds.series.length) return E(422, "VALIDATION", "the dataset is not a valid twins-historical-bars-v1 document", ["dataset_invalid"]);
        const stored = ds.series.map((x) => { const bars = Array.isArray(x.bars) ? x.bars : []; SH.series.push({ id: randomUUID(), kind: String(x.kind ?? "option_premium").slice(0, 20), symbol: String(x.symbol ?? "").slice(0, 30), market: x.market ?? null, strike: x.strike ?? null, optionType: x.option_type ?? null, expiry: x.expiry ?? null, intervalSeconds: x.interval_seconds ?? 300, source: "FILE_UPLOAD", bars: bars.length, firstBarAt: bars[0]?.t ?? null, lastBarAt: bars[bars.length - 1]?.t ?? null });
          return { symbol: String(x.symbol ?? "").slice(0, 30), kind: String(x.kind ?? "").slice(0, 20), inserted: bars.length, ignored: 0, rejected: 0 }; });
        return send(res, 200, { stored });
      }
      if (p === "/learning/run" && req.method === "POST") {
        if (!SH.evaluated) return send(res, 409, { status: "REFUSED", reason: "not enough evaluated calls to learn from", summary: { samples: 0 } });
        const latest = SH.ruleSets[SH.ruleSets.length - 1]; if (latest) return send(res, 200, { status: "UNCHANGED", ruleSet: latest, validated: latest.validatedRules, rejected: 2 });
        const id = randomUUID(), version = SH.ruleSets.length + 1, slice = (trades, wins, e, from, to) => ({ trades, wins, winRate: trades ? wins / trades : null, expectancyR: e, sdR: 0.9, lowerBoundR: e - 0.15, from, to });
        const rs = { id, version, algorithmVersion: "signal-rule-learning-v1", method: SH_METHOD, summary: { rules: 4 }, contentSha256: "c".repeat(64), samples: 96, validatedRules: 2, trainFrom: "2029-01-01T03:45:00.000Z", trainTo: "2030-05-01T10:00:00.000Z",
          holdoutFrom: "2030-05-02T03:45:00.000Z", holdoutTo: "2030-12-31T10:00:00.000Z", state: "PROPOSED", activatedAt: null, retiredAt: null, createdAt: nowIso };
        SH.ruleSets.push(rs);
        SH.rules.set(id, [
          { id: randomUUID(), ruleKey: "direction=BULLISH&timeOfDay=OPENING", conditions: { direction: "BULLISH", timeOfDay: "OPENING" }, status: "VALIDATED", reasons: [], train: { ...slice(38, 24, 0.34, rs.trainFrom, rs.trainTo), folds: [{ trades: 12, expectancyR: 0.3 }, { trades: 13, expectancyR: 0.41 }, { trades: 13, expectancyR: 0.29 }] }, holdout: slice(17, 10, 0.27, rs.holdoutFrom, rs.holdoutTo) },
          { id: randomUUID(), ruleKey: "entryStyle=breakout&rewardRisk=2_3", conditions: { entryStyle: "breakout", rewardRisk: "2_3" }, status: "VALIDATED", reasons: [], train: slice(33, 18, 0.22, rs.trainFrom, rs.trainTo), holdout: slice(16, 9, 0.18, rs.holdoutFrom, rs.holdoutTo) },
          { id: randomUUID(), ruleKey: "direction=BEARISH", conditions: { direction: "BEARISH" }, status: "REJECTED", reasons: ["TRAIN_EXPECTANCY_BELOW_MINIMUM"], train: slice(31, 15, 0.04, rs.trainFrom, rs.trainTo), holdout: slice(0, 0, null, null, null) },
          { id: randomUUID(), ruleKey: "timeOfDay=MIDDAY", conditions: { timeOfDay: "MIDDAY" }, status: "REJECTED", reasons: ["HOLDOUT_SAMPLE_BELOW_MINIMUM"], train: slice(34, 19, 0.15, rs.trainFrom, rs.trainTo), holdout: slice(9, 4, 0.02, rs.holdoutFrom, rs.holdoutTo) },
        ]);
        return send(res, 201, { status: "CREATED", ruleSet: rs, validated: 2, rejected: 2 });
      }
      if (p === "/learning/rule-sets" && req.method === "GET") return send(res, 200, { ruleSets: SH.ruleSets.slice().reverse(), active: SH.ruleSets.find((x) => x.state === "ACTIVE") ?? null, defaultMethod: SH_METHOD });
      const rm2 = /^\/learning\/rule-sets\/([0-9a-f-]{36})(?:\/(activate|retire))?$/.exec(p), rs = rm2 ? SH.ruleSets.find((x) => x.id === rm2[1]) : null;
      if (rm2 && !rm2[2] && req.method === "GET") return rs ? send(res, 200, { ruleSet: rs, rules: SH.rules.get(rs.id) ?? [] }) : E(404, "NOT_FOUND", "not found");
      if (rm2 && rm2[2] && req.method === "POST") {
        if (!owner) return E(403, "FORBIDDEN", "only the platform owner may change which learned rules the scanner uses", ["owner_only"]);
        if (!rs) return E(404, "NOT_FOUND", "not found");
        if (rm2[2] === "retire") { if (rs.state === "RETIRED") return E(409, "CONFLICT", "this rule set is already retired", ["not_active"]); rs.state = "RETIRED"; rs.retiredAt = nowIso; return send(res, 200, { ruleSet: rs }); }
        const note = typeof b.note === "string" ? b.note.trim() : ""; if (note.length < 10 || note.length > 300) return E(422, "VALIDATION", "say why, in 10-300 characters", ["bad_note"]);
        if (rs.state !== "PROPOSED") return E(409, "CONFLICT", "only a proposed rule set can be activated", ["not_proposed"]);
        if (!rs.validatedRules) return E(409, "CONFLICT", "this rule set has no validated rule", ["no_validated_rules"]);
        const prev = SH.ruleSets.find((x) => x.state === "ACTIVE"); if (prev) { prev.state = "RETIRED"; prev.retiredAt = nowIso; }
        rs.state = "ACTIVE"; rs.activatedAt = nowIso;
        return send(res, 200, { ruleSet: rs, retiredVersion: prev ? prev.version : null, note: "The opportunity scanner uses this set's VALIDATED rules from its next scan. A matching setup becomes a research candidate (source INDEPENDENT) and goes through research, stop-loss validation, risk and the release gate like every other." });
      }
      return E(404, "NOT_FOUND", "not found");
    }
    if (url.pathname === "/telegram-link" && req.method === "GET") return send(res, 200, tgLinked.has(user.id) ? TGL.linked : TGL.notLinked); // Phase 10 step 43 (0101): the trader's OWN link
    if (url.pathname === "/telegram-link/code" && req.method === "POST") return send(res, 200, TGL.code);
    if (url.pathname === "/telegram-link/unlink" && req.method === "POST") return send(res, 200, { unlinked: tgLinked.delete(user.id) });
    if (url.pathname === "/trading-mode") { // 0107: the signed-in trader's OWN mode selection over the REAL captured routes; LIVE is always refused
      if (user.role !== "TRADER") return err(res, 404, "NOT_FOUND", "not found");
      if (req.method === "POST") { let b = {}; try { b = JSON.parse(raw || "{}"); } catch { return err(res, 422, "VALIDATION", "bad body"); }
        if (b.mode === "LIVE") { tmRefusals.push(user.id); return send(res, 403, TM.liveRefused.body); }
        if (b.mode !== "PAPER") return err(res, 422, "VALIDATION", "invalid field");
        if (b.expectedVersion !== (tmSet.has(user.id) ? TM.afterSet.selection.version : 0)) return err(res, 409, "CONFLICT", "your selection changed since you read it: nothing was written");
        tmSet.add(user.id); return send(res, 200, TM.setPaper); }
      return send(res, 200, tmSet.has(user.id) ? TM.afterSet : TM.initial);
    }
    if (url.pathname === "/auto-execution") { // Phase 10 step 42 (0100): the signed-in user's OWN rule, over the REAL captured routes; PAPER only
      if (req.method === "POST") { let b = {}; try { b = JSON.parse(raw || "{}"); } catch { return err(res, 422, "VALIDATION", "bad body"); }
        if (b.expectedVersion !== (aeOn.has(user.id) ? AR.execOn.current.version : 0)) return err(res, 409, "CONFLICT", "your rule changed since you read it: nothing was written");
        aeOn.add(user.id); return send(res, 200, AR.execSet); }
      return send(res, 200, aeOn.has(user.id) ? AR.execOn : AR.execNone);
    }
    if (url.pathname === "/admin/management-policy") { // Phase 9 step 38 (EX-06): over the REAL captured routes; ADMIN only
      if (user.role !== "ADMIN") return err(res, 403, "FORBIDDEN", "not permitted");
      if (req.method === "POST") { let b = {}; try { b = JSON.parse(raw || "{}"); } catch { return err(res, 422, "VALIDATION", "bad body"); }
        if (b.expectedVersion !== (mpApproved ? MP.after.current.version : 0)) return err(res, 409, "CONFLICT", "the policy changed since you read it: nothing was written");
        mpApproved = true; return send(res, 201, MP.approved); }
      return send(res, 200, mpApproved ? MP.after : MP.none);
    }
    if (url.pathname === "/admin/emergency-policy") { // Phase 9 step 37 (EX-12): over the REAL captured routes; ADMIN only
      if (user.role !== "ADMIN") return err(res, 403, "FORBIDDEN", "not permitted");
      if (req.method === "POST") { let b = {}; try { b = JSON.parse(raw || "{}"); } catch { return err(res, 422, "VALIDATION", "bad body"); }
        if (b.expectedVersion !== (epApproved ? EP.configured.current.version : 0)) return err(res, 409, "CONFLICT", "the policy changed since you read it: nothing was written");
        epApproved = true; return send(res, 201, EP.approved); }
      return send(res, 200, epApproved ? EP.configured : EP.missing);
    }
    if (url.pathname === "/admin/message-labels" || url.pathname.startsWith("/admin/message-labels/")) { // Phase 9 step 32 (TG-10): over the REAL captured routes (e2e/fixtures/messageLabels.sample.json); ADMIN only
      if (user.role !== "ADMIN") return err(res, 403, "FORBIDDEN", "not permitted");
      const sid = ML.list.samples[0].id, done = ML_LABELS.get(user.email) ?? new Set();
      if (req.method === "POST" && url.pathname === "/admin/message-labels/samples") return send(res, 201, ML.created);
      if (req.method === "POST" && url.pathname === `/admin/message-labels/samples/${sid}/labels`) { let b = {}; try { b = JSON.parse(raw || "{}"); } catch { return err(res, 422, "VALIDATION", "bad body"); }
        const dup = done.has(b.messageId); done.add(b.messageId); ML_LABELS.set(user.email, done); return send(res, dup ? 200 : 201, { status: dup ? "DUPLICATE" : "RECORDED", sampleId: sid, messageId: b.messageId }); }
      if (url.pathname === "/admin/message-labels") return send(res, 200, ML.list);
      if (url.pathname === `/admin/message-labels/samples/${sid}/next`) return send(res, 200, done.has(ML.nextB.next.messageId) ? { ...ML.nextB, next: null, sample: { ...ML.nextB.sample, labelledByMe: ML.nextB.sample.labelledByMe + 1 } } : ML.nextB); // one message to label in the stub, then done
      if (url.pathname === `/admin/message-labels/samples/${sid}/evaluation`) return send(res, 200, ML.evaluation);
      return err(res, 404, "NOT_FOUND", "not found");
    }
    if (url.pathname.startsWith("/admin/operations/")) { // R3: ADMIN session only, like the real routes
      if (user.role !== "ADMIN") return err(res, 403, "FORBIDDEN", "not permitted");
      const sec = url.pathname.slice("/admin/operations/".length);
      if (sec === "reservations/reconcile") {
        if (req.method !== "POST") return err(res, 405, "FORBIDDEN", "method not allowed");
        let b; try { b = raw ? JSON.parse(raw) : {}; } catch { return err(res, 422, "VALIDATION", "a JSON object is required"); } const refuse = (code) => send(res, 422, { error: "VALIDATION", message: "the reconciliation was refused", reasons: [code] });
        if (b.confirm !== "RECONCILE") return send(res, 422, { error: "VALIDATION", message: "confirmation required", reasons: ["confirm must be RECONCILE"] });
        const prior = opsState.keys.get(b.idempotencyKey); if (prior) return prior === `${b.runId}|${b.decision}` ? send(res, 200, { result: "DUPLICATE" }) : refuse("IDEMPOTENCY_KEY_REUSED");
        const item = OPS.real.reservations.items.find((i) => i.runId === b.runId); if (!item) return send(res, 404, { error: "NOT_FOUND", message: "no such reservation", reasons: ["NOT_FOUND"] });
        if (opsState.decided.has(b.runId)) return send(res, 409, { error: "CONFLICT", message: "this reservation is not reconcilable", reasons: ["NOT_RECONCILABLE"] });
        if (b.decision === "RELEASE_NOT_STARTED" && item.externalRunRecorded) return refuse("PROVIDER_RUN_EXISTS");
        if (b.decision === "SETTLE_ACTUAL" && !["PROVIDER_USAGE_REPORT", "PROVIDER_INVOICE", "PROVIDER_RUN_USAGE"].includes(b.evidenceKind)) return refuse("EVIDENCE_REQUIRED");
        const stake = item.category === "AI_UNCERTAIN_COST" ? item.uncertainUsd : item.reservedUsd; if (b.decision === "SETTLE_ACTUAL" && !(b.amountUsd <= stake)) return refuse("AMOUNT_ABOVE_RESERVATION");
        opsState.keys.set(b.idempotencyKey, `${b.runId}|${b.decision}`); if (b.decision !== "ESCALATE") opsState.decided.set(b.runId, b.decision);
        return send(res, 201, { result: "RECORDED" });
      }
      if (req.method !== "GET") return err(res, 405, "FORBIDDEN", "method not allowed");
      if (sec === "reservations") return send(res, 200, { ...OPS.real.reservations, items: OPS.real.reservations.items.filter((i) => !opsState.decided.has(i.runId)) });
      if (sec === "workers") return send(res, 200, OPS.variants.workersWithPrevious); // D-1: the real shape plus the earlier instances a later start replaced
      const body = OPS.real[sec]; return body ? send(res, 200, body) : err(res, 404, "NOT_FOUND", "not found");
    }
    if (url.pathname === "/auth/me") { const rec = USERS[user.email], trader = user.role === "TRADER"; return send(res, 200, { user, profile: { traderId: trader ? (rec?.traderId ?? "TRD-0000-0001") : null, adminId: trader ? null : adminIdOf(rec), traderAdminId: trader && rec ? adminIdOf(USERS[ownerOf(rec)]) : null, emailVerified: !!rec?.verified, superAdmin: !!rec?.superAdmin, signIn: trader ? "ACCESS_CODE" : "EMAIL" } }); }
    if (url.pathname === "/auth/sessions/revoke-others" && req.method === "POST") { let n = 0; for (const [t, u] of sessions) if (u.id === user.id && t !== bearer[1]) { sessions.delete(t); n++; } return send(res, 200, { revoked: n }); }
    const sr = /^\/admin\/users\/([0-9a-f-]{36})\/sessions\/revoke$/.exec(url.pathname);
    if (sr && req.method === "POST") {
      if (user.role !== "ADMIN") return err(res, 403, "FORBIDDEN", "not permitted");
      const target = Object.values(USERS).find((x) => x.user.id === sr[1]); if (!target) return err(res, 404, "NOT_FOUND", "not found");
      if (target.user.role === "ADMIN" && !USERS[user.email]?.superAdmin) return err(res, 403, "FORBIDDEN", "only the platform owner manages administrators");
      let n = 0; for (const [t, u] of sessions) if (u.id === sr[1]) { sessions.delete(t); n++; } traderCalls.push({ by: user.email, kind: "sessions", target: sr[1] }); return send(res, 200, { id: sr[1], revoked: n });
    }
    if (/^\/admin\/(system|users|notifications|observability|audit|data-sources|data-quality)$/.test(url.pathname)) { // Stage 09.5 (+ Phase 6 step 8: data-quality): read-only administrator views; the backend refuses everyone but an ADMIN session
      if (req.method !== "GET") return err(res, 405, "FORBIDDEN", "method not allowed");
      if (user.role !== "ADMIN") return err(res, 403, "FORBIDDEN", "not permitted");
      if (url.pathname === "/admin/users") return send(res, 200, { total: Object.keys(USERS).length, truncated: false, users: Object.values(USERS).map((x) => ({ id: x.user.id, email: x.user.email, displayName: x.user.displayName ?? null, role: x.user.role, isActive: true, createdAt: "2026-11-12T10:00:00.000Z", passwordHash: "scrypt$must-never-reach-the-browser" })) });
      const T0 = "2026-11-13T12:55:35.494Z";
      if (url.pathname === "/admin/notifications") return send(res, 200, { notifications: [{ id: "ctl:KILL_SWITCH_ACTIVE:3", at: "2026-11-13T12:50:00.000Z", kind: "safety_control", severity: "critical", title: "KILL_SWITCH_ACTIVE is ON (last change)", detail: "e2e operator reason", secretField: "never-shown" }, { id: "dl:1", at: "2026-11-13T11:00:00.000Z", kind: "intake", severity: "warning", title: "An intake message was dead-lettered", detail: null }, { id: "apr:1", at: "2026-11-13T10:00:00.000Z", kind: "approval", severity: "info", title: "A risk decision was approved by human ***1234", detail: null }], unavailableSources: ["paper_trade"], note: "System events from audited tables; not the Telegram alert history." });
      if (url.pathname === "/admin/observability") return send(res, 200, { asOf: T0, queues: [{ name: "signal_queue", available: true, counts: { waiting: 2, active: 1, delayed: 0, failed: 3, completed: 40 }, workers: 1, newestJobAt: T0, newestFailedAt: "2026-11-13T09:00:00.000Z" }, { name: "market_queue", available: true, counts: { waiting: 0, active: 0, delayed: 1, failed: 0, completed: 12 }, workers: 0, newestJobAt: null, newestFailedAt: null }, { name: "opportunity_queue", available: false }] });
      if (url.pathname === "/admin/audit") { const n = Number(url.searchParams.get("limit") ?? 50); return send(res, 200, { limit: n, events: Array.from({ length: Math.min(n, 4) }, (_, i) => ({ id: `00000000-0000-4000-8000-0000000007${String(i).padStart(2, "0")}`, at: T0, eventType: i % 2 ? "auth.logout" : "auth.login", entityType: "user", entityId: "11111111-1111-4111-8111-111111111111", actorType: "user", actorId: "11111111-1111-4111-8111-111111111111", chainIndex: 500 - i, hashPrefix: "0123456789ab", metadata: { email: "metadata-must-not-leak@example.test" } })), verification: user.email === "adminempty@example.test" ? { state: "NOT_CONFIGURED", checkedAt: null, lastPassAt: null, firstFailure: null, chains: [] } : { state: "PASS", checkedAt: new Date(Date.now() - 3600_000).toISOString(), lastPassAt: new Date(Date.now() - 3600_000).toISOString(), firstFailure: null, chains: [{ chain: "audit_events", rows: 1313, head: 1313 }, { chain: "system_control_events", rows: 59, head: 59 }] } }); }
      if (url.pathname === "/admin/data-quality") return send(res, 200, storedRecon.state ? { ...FEED.quality, reconciliation: { ...FEED.quality.reconciliation, stored: SRECON[storedRecon.state] } } : FEED.quality); // Phase 6 step 8
      if (url.pathname === "/admin/data-sources") return send(res, 200, { asOf: T0, telegram: { available: true, lastMessageAt: "2026-11-13T12:00:00.000Z", lastMessageAgeSeconds: 3335, messagesLast24h: 14 }, intakeOutbox: { available: true, pending: 1, deadLetter: 0, oldestPendingAt: T0, oldestPendingAgeSeconds: 12 }, scans: { available: true, recent: [{ id: "00000000-0000-4000-8000-000000000801", kind: "OPPORTUNITY", status: "COMPLETED", dataSource: "FIXTURE", startedAt: "2026-11-13T12:30:00.000Z", completedAt: "2026-11-13T12:31:00.000Z", candidateCount: 5, errorKind: null, ageSeconds: 1535 }] } });
      return send(res, 200, { status: "ok", service: "api", uptimeSeconds: 120, database: { ok: true, latencyMs: 2 }, redis: { ok: true, latencyMs: 1 }, runtimeState: { available: true, TRADING_ENABLED: false, INTAKE_ENABLED: true, KILL_SWITCH_ACTIVE: false }, outbox: { available: true, pending: 1, processing: 0, deadLetter: 0, completed: 7 }, lastSuccessfulBackupAt: null, lastSuccessfulAuditVerificationAt: null, hostPath: "/var/secret" });
    }
    // Stage 09.7: approve / reject / cancel, stateful PER TRADER (so parallel tests never share state), mirroring the real engine's state machine, error codes and idempotent replay. Ids: 500 pending+qualified, 505 pending but its risk re-check fails, 506 pending but expired, 507-511 pending, one per journey so parallel tests never share state.
    // Stage 09.8: paper execution preview and request, stateful per trader. 512 fills, 513 is accepted but UNFILLED (no fresh price), 514 is refused by the risk re-check; anything not APPROVED (or invalidated) is refused. Idempotent per decision.
    // Stage 09.9 trade management (stub of the real rules: lot size 10, whole lots, tighten-only stops, entry-order cancel only, no price for mg3).
    const tm = /^\/execution\/(positions|orders)\/([0-9a-f-]{36})\/(exit|stop|cancel)$/.exec(url.pathname);
    if (tm && req.method === "POST") {
      if (user.role !== "TRADER") return err(res, 404, "NOT_FOUND", "not found");
      let b; try { b = JSON.parse(raw); } catch { return err(res, 422, "VALIDATION", "a JSON object is required"); }
      const [, kind, rid, verb] = tm, E = (st, error, message, reasons = []) => send(res, st, { error, message, reasons }), DEC = /^\d{1,12}(\.\d{1,8})?$/; mgCalls.push({ user: user.email, kind, id: rid, verb, body: b });
      if (kind === "positions") {
        const base = [POSITION, PAPER.positionOpenVariant, PAPER.positionClosed].find((x) => x.id === rid); if (!base) return E(404, "NOT_FOUND", "not found");
        const key = `${user.email}/${rid}`, cur = { ...base, ...(posOv.get(key) ?? {}) }, noPrice = user.email === "mg3@example.test";
        if (verb === "exit") {
          if (!/^[A-Za-z0-9_.:-]{8,128}$/.test(String(b.idempotencyKey ?? "")) || Object.keys(b).some((k) => !["idempotencyKey", "quantity"].includes(k)) || (b.quantity !== undefined && (typeof b.quantity !== "string" || !DEC.test(b.quantity)))) return E(422, "VALIDATION", "invalid body");
          const seenKey = `${key}/${b.idempotencyKey}`, prev = posOv.get(seenKey); if (prev) return send(res, 200, { ...prev, duplicate: true });
          if (cur.status !== "OPEN") return E(409, "CONFLICT", "the request conflicts with the current state", ["position_closed"]);
          const open = Number(cur.quantity), q = b.quantity === undefined ? open : Number(b.quantity);
          if (!(q > 0)) return E(422, "VALIDATION", "the request is not valid", ["quantity_not_positive"]); if (q > open) return E(422, "VALIDATION", "the request is not valid", ["quantity_exceeds_open_quantity"]); if (q !== open && q % 10 !== 0) return E(422, "VALIDATION", "the request is not valid", ["quantity_not_whole_lots"]);
          if (noPrice) return E(409, "STALE_DATA", "no fresh price is available from the configured source", ["no usable price: NO_PRICE"]);
          const rem = open - q, closed = rem === 0, out = { mode: "PAPER", simulated: true, positionId: rid, orderId: UID(8000 + (exitOrders.get(user.email)?.length ?? 0)), status: "FILLED", quantity: String(q), filledQuantity: String(q), duplicate: false, positionStatus: closed ? "CLOSED" : "OPEN", remainingQuantity: String(rem), price: { value: "101.00", source: "FIXTURE" } };
          posOv.set(key, closed ? { status: "CLOSED", quantity: "0", exitReason: "MANUAL_EXIT", closedAt: T0, realizedPnl: String((q * 0.5).toFixed(2)) } : { quantity: String(rem), realizedPnl: String((q * 0.5).toFixed(2)) }); posOv.set(seenKey, out);
          exitOrders.set(user.email, [...(exitOrders.get(user.email) ?? []), { id: out.orderId, decisionId: base.decisionId, accountId: base.accountId, positionId: rid, purpose: "EXIT", exitReason: "MANUAL_EXIT", instrument: base.instrument, exchange: "NSE", side: "SELL", orderType: "MARKET", quantity: String(q), limitPrice: null, filledQuantity: String(q), avgFillPrice: "100.9495", status: "FILLED", stateReason: null, createdAt: T0 }]);
          return send(res, 200, out);
        }
        if (verb === "stop") {
          if (typeof b.stopLoss !== "string" || !DEC.test(b.stopLoss) || Object.keys(b).length !== 1) return E(422, "VALIDATION", "invalid body");
          if (cur.status !== "OPEN") return E(409, "CONFLICT", "the request conflicts with the current state", ["position_closed"]);
          if (noPrice) return E(409, "STALE_DATA", "no fresh price is available from the configured source", ["no usable price: NO_PRICE"]);
          const nu = Number(b.stopLoss), old = Number(cur.stopLoss); if (nu === old) return send(res, 200, { mode: "PAPER", simulated: true, positionId: rid, stopLoss: cur.stopLoss, previousStopLoss: cur.stopLoss, changed: false });
          if (nu < old) return E(422, "RISK_BLOCKED", "the request was refused", ["a_stop_can_only_be_tightened"]); if (nu >= 101) return E(422, "RISK_BLOCKED", "the request was refused", ["stop_loss_rule:INVALID:STOP_ABOVE_PRICE"]);
          posOv.set(key, { stopLoss: String(nu) }); return send(res, 200, { mode: "PAPER", simulated: true, positionId: rid, stopLoss: String(nu), previousStopLoss: cur.stopLoss, changed: true });
        }
        return E(404, "NOT_FOUND", "not found");
      }
      if (verb !== "cancel") return E(404, "NOT_FOUND", "not found");
      if (typeof b.reason !== "string" || b.reason.trim().length < 5 || Object.keys(b).length !== 1) return E(422, "VALIDATION", "invalid body");
      const ordr = [...PAPER.orders, PAPER.orderPartialVariant, ...(stopEntries.get(user.email) ?? [])].find((o) => o.id === rid); if (!ordr) return E(404, "NOT_FOUND", "not found");
      const okey = `${user.email}/${rid}`, ocur = { ...ordr, ...(orderOv.get(okey) ?? {}) };
      if (ocur.purpose !== "ENTRY") return E(422, "RISK_BLOCKED", "the request was refused", ["only_entry_orders_can_be_cancelled"]);
      if (ocur.status === "CANCELLED") return send(res, 200, { mode: "PAPER", simulated: true, orderId: rid, status: "CANCELLED", filledQuantity: ocur.filledQuantity, changed: false, positionKept: Number(ocur.filledQuantity) > 0 });
      if (!["ACCEPTED", "PARTIALLY_FILLED"].includes(ocur.status)) return E(409, "CONFLICT", "the request conflicts with the current state", [`order_is_${ocur.status.toLowerCase()}`]);
      orderOv.set(okey, { status: "CANCELLED", stateReason: "cancelled by the owner" }); return send(res, 200, { mode: "PAPER", simulated: true, orderId: rid, status: "CANCELLED", filledQuantity: ocur.filledQuantity, changed: true, positionKept: Number(ocur.filledQuantity) > 0 });
    }
    const xm = /^\/decisions\/([0-9a-f-]{36})\/(execute|execution-preview)$/.exec(url.pathname);
    if (xm) {
      if (user.role !== "TRADER") return err(res, 404, "NOT_FOUND", "not found");
      const [, did, what] = xm, base = DECISIONS.find((x) => x.id === did); if (!base) return err(res, 404, "NOT_FOUND", "not found");
      const key = `${user.email}/${did}`, ov = decOverrides.get(key) ?? {}, cur = ov.workflowState ?? base.workflowState, n = Number(did.slice(-12)), req0 = execRequests.get(key) ?? null;
      if (what === "execution-preview") { if (req.method !== "GET") return err(res, 405, "FORBIDDEN", "method not allowed"); return send(res, 200, { decisionId: did, mode: "PAPER", simulated: true, approved: cur === "APPROVED", invalidated: !!ov.invalidated, expired: false, executionEnabled: true, instrument: "ACME", exchange: "NSE", side: "BUY", quantity: "100", lots: 4, orderType: "MARKET", maxLossAtStop: "1250.50", slippageBps: 5, maxPriceAgeSeconds: 60, fillFraction: 1, priceSource: { name: "stub-fixture", dataSource: "FIXTURE" }, requestState: req0 ? req0.state : null }); }
      if (req.method !== "POST") return err(res, 405, "FORBIDDEN", "method not allowed");
      let b; try { b = JSON.parse(raw); } catch { return err(res, 422, "VALIDATION", "a JSON object is required"); }
      if (!/^[A-Za-z0-9_.:-]{8,128}$/.test(String(b.idempotencyKey ?? "")) || Object.keys(b).some((k) => k !== "idempotencyKey" && k !== "limitPrice" && k !== "stopPrice") || (b.limitPrice !== undefined && !/^\d{1,12}(\.\d{1,8})?$/.test(String(b.limitPrice))) || (b.stopPrice !== undefined && !/^\d{1,12}(\.\d{1,8})?$/.test(String(b.stopPrice)))) return err(res, 422, "VALIDATION", "invalid body"); // Phase 2: an optional LIMIT entry price; step 45: an optional STOP entry trigger
      execCalls.push({ user: user.email, id: did, key: b.idempotencyKey, ...(b.limitPrice !== undefined ? { limitPrice: b.limitPrice } : {}), ...(b.stopPrice !== undefined ? { stopPrice: b.stopPrice } : {}) });
      if (req0) return send(res, 200, { ...req0.out, duplicate: true });
      if (cur !== "APPROVED" || ov.invalidated) return send(res, 422, { error: "RISK_BLOCKED", message: "paper execution was refused", reasons: ["decision_approved"] });
      if (n === 514) return send(res, 422, { error: "RISK_BLOCKED", message: "paper execution was refused", reasons: ["revalidation:risk_evaluation", "revalidation:size_within_current_limits"] });
      // Owner decision 2 Dec 2026: a stop entry WITHOUT a limit is refused (the engine's `stop_entry_needs_limit`) and nothing is created. The real route relays the failed check's NAME only, which is
      // `stop_entry_within_plan` (apps/api/src/userApi.ts, POST /decisions/:id/execute), so the stub answers exactly that. (Simplification: the engine also refuses it on a repeat of a resting order; here a
      // repeat returns the stored answer above, as before.)
      if (b.stopPrice !== undefined && b.limitPrice === undefined) return send(res, 422, { error: "RISK_BLOCKED", message: "paper execution was refused", reasons: ["stop_entry_within_plan"] });
      // Phase C (FE-12) TEST-ONLY trigger values that answer the engine's two stop-entry refusals, as the real route relays them (RISK_BLOCKED with the failed check names only; tests/unit/api/executeStopEntry.test.ts):
      // a trigger of 1000 is "already reached", a trigger of 1 lies "outside the approved plan". Nothing is created by a refusal.
      if (b.stopPrice === "1000") return send(res, 422, { error: "RISK_BLOCKED", message: "paper execution was refused", reasons: ["stop_trigger_not_yet_reached"] });
      if (b.stopPrice === "1") return send(res, 422, { error: "RISK_BLOCKED", message: "paper execution was refused", reasons: ["stop_entry_within_plan"] });
      if (b.stopPrice !== undefined) { const out = { decisionId: did, mode: "PAPER", simulated: true, status: "ORDER_OPEN", requestId: UID(9000 + n), orderId: UID(9500 + n), duplicate: false, filledQuantity: "0", reason: "price has not reached the stop trigger" }; execRequests.set(key, { state: "ELIGIBLE", out });
        stopEntries.set(user.email, [...(stopEntries.get(user.email) ?? []), { ...PAPER.orders[0], id: out.orderId, decisionId: did, instrument: "ACME", accountId: PAPER_ACCOUNT, positionId: null, purpose: "ENTRY", exitReason: null, orderType: "STOP_LIMIT", stopPrice: b.stopPrice, limitPrice: b.limitPrice, filledQuantity: "0", avgFillPrice: null, status: "ACCEPTED", stateReason: "acknowledged by the paper broker (simulated)", createdAt: new Date().toISOString() }]); // the resting order, as the orders route lists it
        return send(res, 200, out); } // step 45: a resting stop entry (mirrors the engine: no fill before the trigger)
      if (b.limitPrice !== undefined ) { const out = { decisionId: did, mode: "PAPER", simulated: true, status: "ORDER_OPEN", requestId: UID(9000 + n), orderId: UID(9500 + n), duplicate: false, filledQuantity: "0", reason: "limit entry resting: the simulated price has not reached it" }; execRequests.set(key, { state: "ELIGIBLE", out }); return send(res, 200, out); } // a resting limit (mirrors the engine: no fill above the limit)
      const open = n === 513, out = { decisionId: did, mode: "PAPER", simulated: true, status: open ? "ORDER_OPEN" : "FILLED", requestId: UID(9000 + n), orderId: UID(9500 + n), duplicate: false, filledQuantity: open ? "0" : "100", ...(open ? { reason: "no usable price: NO_PROVIDER" } : {}) };
      execRequests.set(key, { state: open ? "ELIGIBLE" : "COMPLETED", out }); return send(res, 200, out);
    }
    const wm = /^\/decisions\/([0-9a-f-]{36})\/(approve|reject|cancel)$/.exec(url.pathname);
    if (wm && req.method === "POST") {
      if (user.role !== "TRADER") return err(res, 404, "NOT_FOUND", "not found");
      let b; try { b = JSON.parse(raw); } catch { return err(res, 422, "VALIDATION", "a JSON object is required"); }
      const [, did, verb] = wm, base = DECISIONS.find((x) => x.id === did); if (!base) return err(res, 404, "NOT_FOUND", "not found");
      const ov = decOverrides.get(`${user.email}/${did}`) ?? {}, cur = ov.workflowState ?? base.workflowState, n = Number(did.slice(-12)), reason = typeof b.reason === "string" ? b.reason.trim() : "";
      const refuse = (status, error, message, reasons = []) => send(res, status, { error, state: cur, message, reasons });
      if (verb !== "cancel" && !/^[A-Za-z0-9_.:-]{8,128}$/.test(String(b.idempotencyKey ?? ""))) return err(res, 422, "VALIDATION", "idempotencyKey is required");
      if ((verb !== "approve" || b.reason !== undefined) && (reason.length < 5 || reason.length > 300) && verb !== "approve") return err(res, 422, "VALIDATION", "reason must be 5-300 characters");
      const key = `${user.email}/${did}`, hist = approvalLog.get(key) ?? [];
      approvalLog.set(key, hist); approvalCalls.push({ user: user.email, id: did, verb, key: b.idempotencyKey ?? null });
      if (verb === "cancel") {
        if (cur === "APPROVED" && !ov.invalidated) { decOverrides.set(key, { invalidated: { reasonCode: "APPROVAL_WITHDRAWN", at: new Date().toISOString() } }); hist.push({ verb, reason }); return send(res, 200, { decisionId: did, result: "INVALIDATED" }); }
        if (cur === "PENDING") { decOverrides.set(key, { workflowState: "CANCELLED" }); hist.push({ verb, reason }); return send(res, 200, { decisionId: did, result: "CANCELLED" }); }
        return send(res, 200, { decisionId: did, result: "UNCHANGED" });
      }
      const prior = hist.find((h) => h.verb === verb && h.key === b.idempotencyKey);
      if (prior) return send(res, 200, { decisionId: did, status: verb === "approve" ? "APPROVED" : "REJECTED" }); // exact replay: a no-op
      if (cur !== "PENDING") return refuse(409, cur === "APPROVED" || cur === "REJECTED" ? "ALREADY_ACTIONED" : "NOT_PENDING", `the decision is ${cur}`);
      if (n === 506) return refuse(409, "EXPIRED", "the decision has expired");
      if (verb === "approve") {
        if (base.outcome !== "QUALIFIED") return refuse(409, "NOT_QUALIFIED", "only a QUALIFIED decision can be approved");
        if (n === 505) return refuse(409, "REVALIDATION_FAILED", "risk re-validation failed", ["DAILY_LOSS_LIMIT"]);
      }
      decOverrides.set(key, { workflowState: verb === "approve" ? "APPROVED" : "REJECTED" }); hist.push({ verb, key: b.idempotencyKey, reason });
      return send(res, 200, { decisionId: did, status: verb === "approve" ? "APPROVED" : "REJECTED" });
    }
    // D27/D28 trader management and distribution (mirrors apps/api/src/traderApi.ts; the rules are proven in tests/unit/distribution and against PostgreSQL in tests/integration/distribution).
    // SYNTHETIC: trader@example.test receives three signals (one with a pending decision); an administrator lists the traders, sets policies and reads the log. Policy writes are recorded at __approvals.traders.
    // Approval inbox (migration 0086; mirrors apps/api/src/userApi.ts + inboxOps.ts; the rules are proven against PostgreSQL in tests/integration/auth/traderInboxApi.test.ts). SYNTHETIC: trader@example.test has one
    // request for the pending decision, delivered in TWINS with Telegram not connected. Acting needs the card's fingerprint; a second action is ALREADY_ACTIONED. Actions are recorded at __approvals.inbox.
    if (url.pathname === "/inbox" || url.pathname.startsWith("/inbox/")) {
      if (user.role !== "TRADER") return err(res, 404, "NOT_FOUND", "not found");
      const mine = inboxItems(user);
      if (url.pathname === "/inbox" && req.method === "GET") { const openOnly = url.searchParams.get("open") === "true"; return send(res, 200, { items: mine.filter((i) => !openOnly || ["DELIVERED", "VIEWED", "ACKNOWLEDGED"].includes(i.status)) }); }
      let b = null; try { b = raw ? JSON.parse(raw) : {}; } catch { b = null; }
      if (url.pathname === "/inbox/links/redeem" && req.method === "POST") return send(res, 404, { error: "NOT_FOUND", state: "NOT_FOUND", message: "There is no such approval request for you.", reasons: [] });
      const m = /^\/inbox\/([0-9a-f-]{36})(?:\/(viewed|acknowledged|approve|reject))?$/.exec(url.pathname), it = m ? mine.find((i) => i.id === m[1]) : null;
      if (!m || !it) return err(res, 404, "NOT_FOUND", "no such inbox item");
      if (!m[2] && req.method === "GET") return send(res, 200, it);
      if (req.method !== "POST" || !b) return err(res, 422, "VALIDATION", "invalid body");
      const closed = ["ACTIONED", "EXPIRED", "CANCELLED"].includes(it.status), at = new Date().toISOString();
      if (m[2] === "viewed" || m[2] === "acknowledged") { if (closed || (m[2] === "viewed" && it.status !== "DELIVERED") || it.status === "ACKNOWLEDGED") return send(res, 200, { id: it.id, result: "UNCHANGED" }); if (m[2] === "viewed") { it.status = "VIEWED"; it.viewedAt = at; } else { it.status = "ACKNOWLEDGED"; it.viewedAt ??= at; it.acknowledgedAt = at; } return send(res, 200, { id: it.id, result: "UPDATED" }); }
      if (typeof b.fingerprint !== "string" || !/^[0-9a-f]{64}$/.test(b.fingerprint) || Object.keys(b).some((k) => k !== "fingerprint" && k !== "reason") || (m[2] === "reject" && (typeof b.reason !== "string" || b.reason.trim().length < 5))) return err(res, 422, "VALIDATION", "invalid body");
      if (closed) return send(res, 409, { error: "ALREADY_ACTIONED", state: "ALREADY_ACTIONED", message: "You have already acted on this approval request.", reasons: [] });
      if (b.fingerprint !== it.fingerprint) return send(res, 409, { error: "STALE_VIEW", state: "STALE_VIEW", message: "This request was updated. Reload it and review it again; nothing was approved.", reasons: [] });
      it.status = "ACTIONED"; it.outcome = m[2] === "approve" ? "APPROVED" : "REJECTED"; it.closedAt = at; it.viewedAt ??= at;
      decOverrides.set(`${user.email}/${it.decisionId}`, { workflowState: it.outcome }); inboxCalls.push({ user: user.email, verb: m[2], id: it.id, reason: b.reason ?? null });
      return send(res, 200, { notificationId: it.id, decisionId: it.decisionId, status: it.outcome });
    }
    if (url.pathname === "/signals" || url.pathname === "/trader/policy") {
      if (user.role !== "TRADER") return err(res, 404, "NOT_FOUND", "not found");
      if (url.pathname === "/trader/policy") return send(res, 200, { policy: traderPolicies.get(user.id)?.at(-1) ?? null });
      const sig = (n, dec) => { const c = CANDS[n - 1]; return { candidateId: c.id, distributedAt: T0, source: c.source, underlying: c.underlying, exchange: c.exchange, side: c.side, setup: c.setup, strike: c.strike, optionType: c.optionType, expiry: c.expiry, entryLow: c.entryLow, entryHigh: c.entryHigh, stopLoss: c.stopLoss, targets: c.targets, state: c.state, expiresAt: c.expiresAt, dataSource: c.dataSource, decision: dec }; };
      const mine = user.email === "trader@example.test" ? [sig(1, { id: DECISION.id, workflowState: "PENDING", outcome: DECISION.outcome, validUntil: DECISION.validUntil }), sig(2, null), sig(4, { id: UID(501), workflowState: "REJECTED", outcome: "NO_TRADE", validUntil: DECISION.validUntil })] : [];
      return send(res, 200, { signals: mine, note: "Opportunities your administrator distributed to you. Each is sized with your own capital and risk; nothing is ordered until you approve it." });
    }
    // D29 groups and D30 invitations (administrators). SYNTHETIC; writes are recorded at __approvals.traders.
    if (url.pathname.startsWith("/admin/trader-groups") || url.pathname.startsWith("/admin/invitations") || url.pathname.startsWith("/admin/administrators") || url.pathname.startsWith("/admin/account-requests")) {
      if (user.role !== "ADMIN") return err(res, 403, "FORBIDDEN", "not permitted");
      let b = null; try { b = raw ? JSON.parse(raw) : null; } catch { b = null; }
      if (url.pathname === "/admin/trader-groups" && req.method === "GET") return send(res, 200, { groups: [...traderGroups.values()] });
      if (url.pathname === "/admin/trader-groups" && req.method === "POST") { if (!b || typeof b.name !== "string" || b.name.trim().length < 2) return err(res, 422, "VALIDATION", "invalid field"); if ([...traderGroups.values()].some((g) => g.name === b.name.trim())) return send(res, 409, { error: "CONFLICT", message: "taken", reasons: ["name_taken"] }); const id = UID(960 + traderGroups.size); traderGroups.set(id, { id, name: b.name.trim(), description: b.description ?? null, createdBy: user.id, createdAt: T0, members: [] }); traderCalls.push({ by: user.email, kind: "group", name: b.name.trim() }); return send(res, 200, { id }); }
      const gm = /^\/admin\/trader-groups\/([0-9a-f-]{36})\/(members|policy)$/.exec(url.pathname), g = gm ? traderGroups.get(gm[1]) : null;
      if (gm && !g) return err(res, 404, "NOT_FOUND", "not found");
      if (gm && gm[2] === "members") { if (!b || typeof b.add !== "boolean" || typeof b.memberId !== "string" || "userId" in b) return err(res, 422, "VALIDATION", "invalid field"); b.userId = b.memberId; /* as the real API: a "userId" body field is refused */ g.members = b.add ? [...new Set([...g.members, b.userId])] : g.members.filter((x) => x !== b.userId); traderCalls.push({ by: user.email, kind: "member", add: b.add }); return send(res, 200, { groupId: g.id, userId: b.userId, member: b.add }); }
      if (gm && gm[2] === "policy") { if (!b || typeof b.note !== "string" || b.note.trim().length < 3) return send(res, 422, { error: "VALIDATION", message: "the policy was refused", reasons: ["note:INVALID"] }); const applied = g.members.map((m) => { const list = traderPolicies.get(m) ?? []; list.push({ userId: m, version: list.length + 1, signalsEnabled: b.signalsEnabled, sources: b.sources, underlyings: b.underlyings, maxRiskPct: b.maxRiskPct === null ? null : Number(b.maxRiskPct), maxDailyLoss: b.maxDailyLoss === null ? null : Number(b.maxDailyLoss), maxLots: b.maxLots, paperAllowed: b.paperAllowed, note: b.note, createdBy: user.id, createdAt: T0 }); traderPolicies.set(m, list); return { userId: m, version: list.length }; }); traderCalls.push({ by: user.email, kind: "groupPolicy", body: b }); return send(res, 200, { groupId: g.id, applied, note: "applies from the next cycle" }); }
      const listOf = (role) => [...invitations.values()].filter((i) => i.role === role).map((i) => { const v = { ...i }; delete v.code; return { ...v, status: v.status === "OPEN" && v.failedAttempts >= 10 ? "LOCKED" : v.status }; });
      const superAdmin = !!USERS[user.email]?.superAdmin;
      const delivery = () => ({ channel: mailState.channel, sent: mailState.channel !== "NONE" });
      const deliveryNote = (d) => (d.channel === "SMTP" ? "The e-mail was handed to the mail server." : "The e-mail was written to this server's local outbox only: it has NOT reached the person's inbox.");
      if (url.pathname === "/admin/administrators" && req.method === "GET") { if (!superAdmin) return err(res, 403, "FORBIDDEN", "only the platform owner manages administrators"); return send(res, 200, { administrators: Object.values(USERS).filter((u) => u.user.role === "ADMIN").map((u) => ({ id: u.user.id, email: u.user.email, displayName: u.user.displayName, isActive: u.user.isActive, superAdmin: !!u.superAdmin, adminId: adminIdOf(u), createdAt: T0 })), invitations: listOf("ADMIN"), delivery: mailState.channel }); }
      if (url.pathname === "/admin/administrators/invitations" && req.method === "POST") {
        if (!superAdmin) return err(res, 403, "FORBIDDEN", "only the platform owner manages administrators");
        if (!b || Object.keys(b).some((k) => !["email", "displayName", "expiresInHours", "sendEmail"].includes(k))) return err(res, 422, "VALIDATION", "unknown field");
        const email = String(b.email ?? "").toLowerCase(); if (USERS[email] || [...invitations.values()].some((i) => i.email === email && i.status === "OPEN")) return send(res, 409, { error: "CONFLICT", message: "taken", reasons: ["email_taken"] });
        const id = randomUUID(), at = new Date().toISOString(), expiresAt = new Date(Date.now() + (b.expiresInHours ?? 168) * 3600_000).toISOString(), d = b.sendEmail ? delivery() : null;
        invitations.set(id, { id, email, displayName: b.displayName ?? null, role: "ADMIN", traderId: null, createdBy: user.id, createdAt: at, expiresAt, acceptedAt: null, acceptedUserId: null, revokedAt: null, replacedBy: null, emailSentAt: d ? at : null, failedAttempts: 0, status: "OPEN" });
        traderCalls.push({ by: user.email, kind: "admin-invite", email }); if (d) outbox.push({ to: email, kind: "admin-invitation" });
        return send(res, 200, { invitation: { id, email, role: "ADMIN", expiresAt }, delivery: d, note: "This e-mail may now create an administrator account." });
      }
      // D44/D45 account requests: an administrator sees only the requests addressed to them; the platform owner also sees administrator requests (once the e-mail is confirmed).
      const visible = (r) => (r.kind === "TRADER" ? r.adminEmail === user.email : superAdmin && r.status !== "PENDING_VERIFICATION");
      const reqView = (r) => ({ id: r.id, kind: r.kind, status: r.status, email: r.email, displayName: r.displayName, createdAt: r.createdAt, decidedAt: r.decidedAt, decidedBy: r.decidedBy, reason: r.reason, userId: r.userId, approvedVia: r.approvedVia });
      if (url.pathname === "/admin/account-requests" && req.method === "GET") return send(res, 200, { requests: [...accountRequests.values()].filter(visible).map(reqView), delivery: mailState.channel });
      const rm = /^\/admin\/account-requests\/([0-9a-f-]{36})\/(approve|reject)$/.exec(url.pathname), rq = rm ? accountRequests.get(rm[1]) : null;
      if (rm && req.method === "POST") {
        const keys = rm[2] === "approve" ? ["kind"] : ["kind", "reason"];
        if (!b || Object.keys(b).some((k) => !keys.includes(k)) || !["TRADER", "ADMIN"].includes(b.kind)) return send(res, 422, { error: "VALIDATION", message: "invalid field", reasons: ["kind:INVALID"] });
        if (rm[2] === "reject" && (typeof b.reason !== "string" || b.reason.trim().length < 3)) return send(res, 422, { error: "VALIDATION", message: "a reason is required", reasons: ["reason:REQUIRED"] });
        if (b.kind === "ADMIN" && !superAdmin) return err(res, 403, "FORBIDDEN", "only the platform owner manages administrators");
        if (!rq || rq.kind !== b.kind || !visible(rq)) return err(res, 404, "NOT_FOUND", "not found");
        if (rq.status !== "PENDING_APPROVAL") return send(res, 409, { error: "CONFLICT", message: "this request was already decided", reasons: ["not_pending"] });
        const at = new Date().toISOString();
        if (rm[2] === "reject") { Object.assign(rq, { status: "REJECTED", decidedAt: at, decidedBy: user.id, reason: b.reason.trim(), password: null }); const d = delivery(); outbox.push({ to: rq.email, kind: "declined" }); traderCalls.push({ by: user.email, kind: "reject", email: rq.email }); return send(res, 200, { id: rq.id, status: "REJECTED", delivery: d, note: `Nothing was created. ${deliveryNote(d)}` }); }
        if (USERS[rq.email]) return send(res, 409, { error: "CONFLICT", message: "an account already exists for that e-mail", reasons: ["email_taken"] });
        if (mailState.channel === "NONE" && rq.kind === "TRADER") return send(res, 503, { error: "DEPENDENCY_UNAVAILABLE", message: "e-mail delivery is not configured; nothing was created", reasons: ["email_not_configured"] });
        const u = { password: rq.kind === "ADMIN" ? rq.password : null, user: { id: randomUUID(), email: rq.email, displayName: rq.displayName, role: rq.kind, isActive: true }, verified: rq.kind === "ADMIN", ephemeral: true };
        if (rq.kind === "TRADER") { u.traderId = newTraderId(); u.accessCode = newAccess(); u.accessCodeIssuedAt = at; u.ownerAdmin = user.email; } else u.adminId = `ADM-${idPart(u.user.id, 0, 4)}-${idPart(u.user.id, 4, 8)}`;
        USERS[rq.email] = u; Object.assign(rq, { status: "APPROVED", decidedAt: at, decidedBy: user.id, userId: u.user.id, approvedVia: rq.kind === "TRADER" ? "ADMIN_APPROVAL" : "OWNER_APPROVAL", password: null });
        const d = delivery(); outbox.push(rq.kind === "TRADER" ? { to: rq.email, kind: "credentials", adminId: adminIdOf(USERS[user.email]), traderId: u.traderId, accessCode: u.accessCode } : { to: rq.email, kind: "admin-active", adminId: u.adminId });
        traderCalls.push({ by: user.email, kind: "approve", email: rq.email }); if (rq.kind === "TRADER") { traderEvents.push({ traderUserId: u.user.id, requestId: rq.id, at, type: "trader.request_approved", by: user.email, facts: {} }, { traderUserId: u.user.id, at, type: "trader.access_code_issued", by: user.email, facts: { reason: "approval" } }); }
        return send(res, 200, { id: rq.id, status: "APPROVED", ...(rq.kind === "TRADER" ? { traderId: u.traderId, accessCode: u.accessCode } : { adminId: u.adminId }), delivery: d, note: `The account is active. The Access Code is shown to you once, now. ${deliveryNote(d)}` }); // D52: the code once, to the approving administrator
      }
      const im = /^\/admin\/invitations\/([0-9a-f-]{36})\/(revoke)$/.exec(url.pathname), inv = im ? invitations.get(im[1]) : null;
      if (inv && req.method === "POST" && im[2] === "revoke" && !superAdmin) return err(res, 403, "FORBIDDEN", "only the platform owner manages administrators");
      if (inv && req.method === "POST" && im[2] === "revoke") { if (inv.status !== "OPEN") return send(res, 409, { error: "CONFLICT", message: "not open", reasons: ["not_open"] }); inv.status = "REVOKED"; inv.revokedAt = new Date().toISOString(); return send(res, 200, { id: inv.id, revoked: true }); }
      if (inv && req.method === "POST" && !superAdmin) return err(res, 403, "FORBIDDEN", "only the platform owner manages administrators");
      return err(res, 404, "NOT_FOUND", "not found");
    }
    // Phase 2 (0088) reassignment (mirrors apps/api/src/traderApi.ts; the rules are proven against PostgreSQL in tests/integration/distribution/phase2Workflow.test.ts). SYNTHETIC history; writes recorded at __approvals.reassign.
    if (url.pathname === "/admin/distribution/reassignments" || url.pathname === "/admin/distribution/reassign") {
      if (user.role !== "ADMIN") return err(res, 404, "NOT_FOUND", "not found");
      if (req.method === "GET") return send(res, 200, { reassignments: reassignments });
      let b = null; try { b = raw ? JSON.parse(raw) : null; } catch { b = null; }
      const U = /^[0-9a-f-]{36}$/;
      if (!b || Object.keys(b).some((k) => !["candidateId", "fromTraderId", "toTraderId", "reason"].includes(k)) || ![b.candidateId, b.fromTraderId, b.toTraderId].every((v) => typeof v === "string" && U.test(v)) || typeof b.reason !== "string" || b.reason.trim().length < 5) return err(res, 422, "VALIDATION", "invalid body");
      if (b.fromTraderId === b.toTraderId) return err(res, 422, "VALIDATION", "choose a different trader");
      const row = { id: UID(1900 + reassignments.length), candidateId: b.candidateId, fromUserId: b.fromTraderId, toUserId: b.toTraderId, actorId: user.id, reason: b.reason.trim(), outcome: "APPLIED", refusalCode: null, cancelledDecisions: 1, policyVersion: 1, createdAt: new Date().toISOString() };
      reassignments.unshift(row); reassignCalls.push({ user: user.email, ...b });
      return send(res, 200, { status: "APPLIED", cancelledDecisions: 1, note: "The receiving trader's own engine sizes it at the next cycle; nothing is approved or ordered for them." });
    }
    if (url.pathname.startsWith("/admin/traders") || url.pathname === "/admin/distributions" || url.pathname === "/admin/trader-activity") {
      if (user.role !== "ADMIN") return err(res, 403, "FORBIDDEN", "not permitted");
      const ownerView = !!USERS[user.email]?.superAdmin, traders = Object.values(USERS).filter((u) => u.user.role === "TRADER" && (ownerView || ownerOf(u) === user.email)).map((u) => u.user); // D42: my traders only (the owner: all)
      const view = (u) => { const rec = USERS[u.email]; return { id: u.id, email: u.email, displayName: u.displayName, isActive: traderActive.get(u.id) ?? u.isActive, createdAt: T0, traderId: traderIdOf(rec), adminId: adminIdOf(USERS[ownerOf(rec)]), emailVerified: !!rec?.verified, accessCodeIssuedAt: rec ? issuedAtOf(rec) : null, policy: traderPolicies.get(u.id)?.at(-1) ?? null, accessCodeState: rec && issuedAtOf(rec) ? (rec.codeExpiresAt && Date.parse(rec.codeExpiresAt) <= Date.now() ? "EXPIRED" : "ACTIVE") : rec?.codeRevoked ? "REVOKED" : "NONE", accessCodeExpiresAt: rec && issuedAtOf(rec) ? rec.codeExpiresAt ?? null : null, lastSignInAt: rec?.lastSignInAt ?? null, updatedAt: rec?.updatedAt ?? null }; };
      if (url.pathname === "/admin/distributions") return send(res, 200, { distributions: [{ id: UID(950), candidateId: UID(1), userId: USERS["trader@example.test"].user.id, outcome: "DISTRIBUTED", reason: "policy_allows", policyVersion: 1, createdAt: T0 }, { id: UID(951), candidateId: UID(2), userId: USERS["mg1@example.test"].user.id, outcome: "WITHHELD", reason: "risk_policy_above_trader_ceiling", policyVersion: 2, createdAt: T0 }] });
      if (url.pathname === "/admin/traders" && req.method === "GET") return send(res, 200, { traders: traders.map(view), total: traders.length });
      let b = null; try { b = raw ? JSON.parse(raw) : null; } catch { b = null; }
      // D51 (migration 0085): an administrator creates a trader directly (no password: Admin ID + Trader ID + Access Code, the code e-mailed only), revokes a code, disables, renames, and reads the activity. SYNTHETIC.
      const delivery = () => ({ channel: mailState.channel, sent: mailState.channel !== "NONE" });
      const deliveryNote = (d) => (d.channel === "SMTP" ? "The e-mail was handed to the mail server." : "The e-mail was written to this server's local outbox only: it has NOT reached the person's inbox.");
      const evView = (e) => { const tu = Object.values(USERS).find((u) => u.user.id === e.traderUserId); return { at: e.at, type: e.type, actor: e.by === user.email ? "YOU" : tu && e.by === tu.user.email ? "TRADER" : e.by ? "ADMIN" : "SYSTEM", facts: e.facts, traderUserId: e.traderUserId, name: tu?.user.displayName ?? null }; };
      const mineIds = new Set(traders.map((x) => x.id));
      if (url.pathname === "/admin/trader-activity" && req.method === "GET") { const lim = Number(url.searchParams.get("limit") ?? 20); const keep = ["trader.request_created", "trader.request_approved", "trader.request_rejected", "trader.created_by_admin", "trader.access_code_issued", "trader.access_code_rotated", "trader.access_code_revoked", "auth.active_changed", "trader.profile_updated"]; return send(res, 200, { events: traderEvents.filter((e) => mineIds.has(e.traderUserId) && keep.includes(e.type)).slice(-lim).reverse().map(evView) }); }
      if (url.pathname === "/admin/traders" && req.method === "POST") {
        const keys = ["email", "displayName", "active", "policy", "codeValidDays"];
        if (!b || Object.keys(b).some((k) => !keys.includes(k)) || typeof b.active !== "boolean") return send(res, 422, { error: "VALIDATION", message: "invalid field", reasons: ["active:INVALID"] });
        const email = typeof b.email === "string" ? b.email.trim().toLowerCase() : "", name = typeof b.displayName === "string" ? b.displayName.trim() : "";
        if (!/^[^@\s]{1,64}@[^@\s]{1,189}\.[^@\s]{1,63}$/.test(email)) return send(res, 422, { error: "VALIDATION", message: "invalid field", reasons: ["email:INVALID"] });
        if (!name || name.length > 80) return send(res, 422, { error: "VALIDATION", message: "invalid field", reasons: ["displayName:INVALID"] });
        if (b.policy !== undefined && (typeof b.policy !== "object" || b.policy === null || typeof b.policy.note !== "string" || b.policy.note.trim().length < 3)) return send(res, 422, { error: "VALIDATION", message: "the policy was refused", reasons: ["note:INVALID"] });
        if (mailState.channel === "NONE") return send(res, 503, { error: "DEPENDENCY_UNAVAILABLE", message: "e-mail delivery is not configured; nothing was created", reasons: ["email_not_configured"] });
        if (USERS[email] || [...accountRequests.values()].some((r) => r.email === email && ["PENDING_VERIFICATION", "PENDING_APPROVAL"].includes(r.status))) return send(res, 409, { error: "CONFLICT", message: "an account or an open request already exists for that e-mail", reasons: ["email_taken"] });
        const at = new Date().toISOString(), u = { password: null, user: { id: randomUUID(), email, displayName: name, role: "TRADER", isActive: true }, verified: false, ephemeral: true, traderId: newTraderId(), accessCode: newAccess(), accessCodeIssuedAt: at, codeExpiresAt: b.codeValidDays ? new Date(Date.now() + b.codeValidDays * 86_400_000).toISOString() : null, ownerAdmin: user.email, updatedAt: at };
        USERS[email] = u; const rid = randomUUID(); accountRequests.set(rid, { id: rid, kind: "TRADER", status: "APPROVED", email, displayName: name, adminEmail: user.email, createdAt: at, decidedAt: at, decidedBy: user.id, reason: null, userId: u.user.id, approvedVia: "ADMIN_CREATED" });
        let version = null; if (b.policy) { const p = b.policy; traderPolicies.set(u.user.id, [{ userId: u.user.id, version: 1, signalsEnabled: p.signalsEnabled, sources: p.sources, underlyings: p.underlyings, maxRiskPct: p.maxRiskPct === null ? null : Number(p.maxRiskPct), maxDailyLoss: p.maxDailyLoss === null ? null : Number(p.maxDailyLoss), maxLots: p.maxLots, paperAllowed: p.paperAllowed, note: p.note, createdBy: user.id, createdAt: at, maxCapital: p.maxCapital == null ? null : Number(p.maxCapital) }]); version = 1; }
        if (!b.active) traderActive.set(u.user.id, false);
        traderEvents.push({ traderUserId: u.user.id, at, type: "trader.created_by_admin", by: user.email, facts: {} }, { traderUserId: u.user.id, at, type: "trader.access_code_issued", by: user.email, facts: { reason: "created" } });
        if (version) traderEvents.push({ traderUserId: u.user.id, at, type: "trader.policy_set", by: user.email, facts: { version: 1 } });
        if (!b.active) traderEvents.push({ traderUserId: u.user.id, at, type: "auth.active_changed", by: user.email, facts: { isActive: false, wasActive: true } });
        const d = delivery(); outbox.push({ to: email, kind: "credentials", created: true, adminId: adminIdOf(USERS[user.email]), traderId: u.traderId, accessCode: u.accessCode }); traderCalls.push({ by: user.email, kind: "create", email, active: b.active, policy: !!b.policy });
        return send(res, 200, { id: u.user.id, traderId: u.traderId, adminId: adminIdOf(USERS[user.email]), isActive: b.active, policyVersion: version, accessCode: u.accessCode, expiresAt: u.codeExpiresAt, delivery: d, note: `The trader account exists and is ${b.active ? "active" : "suspended"}. The Access Code is shown to you once, now. ${deliveryNote(d)}` });
      }
      // (the D35-retired POST /admin/traders took a password the administrator chose; D51's creation above takes none)
      const tm = /^\/admin\/traders\/([0-9a-f-]{36})\/(active|policy|access-code|access-code\/revoke|disable|profile|activity|portfolio)$/.exec(url.pathname), t = tm ? traders.find((x) => x.id === tm[1]) : null;
      if (!tm || !t) return err(res, 404, "NOT_FOUND", "not found");
      if (tm[2] === "access-code" && req.method === "POST") { // D43: the old code stops working, the password path closes, every session ends; the new code goes only to the trader's e-mail
        if (b && (Object.keys(b).some((k) => k !== "validDays") || (b.validDays != null && !(Number.isInteger(b.validDays) && b.validDays >= 1 && b.validDays <= 365)))) return send(res, 422, { error: "VALIDATION", message: "invalid field", reasons: ["validDays:INVALID"] });
        if (!(traderActive.get(t.id) ?? t.isActive)) return send(res, 409, { error: "CONFLICT", message: "the trader is suspended", reasons: ["suspended"] });
        if (mailState.channel === "NONE") return send(res, 503, { error: "DEPENDENCY_UNAVAILABLE", message: "e-mail delivery is not configured; nothing changed", reasons: ["email_not_configured"] });
        const rec = USERS[t.email]; rec.accessCode = newAccess(); rec.accessCodeIssuedAt = new Date().toISOString(); rec.codeExpiresAt = b?.validDays ? new Date(Date.now() + b.validDays * 86_400_000).toISOString() : null; rec.password = null; rec.noCode = false; rec.traderId = traderIdOf(rec); for (const [k, u] of sessions) if (u.id === t.id) sessions.delete(k);
        outbox.push({ to: t.email, kind: "credentials", reissue: true, adminId: adminIdOf(USERS[ownerOf(rec)]), traderId: rec.traderId, accessCode: rec.accessCode }); traderEvents.push({ traderUserId: t.id, at: rec.accessCodeIssuedAt, type: "trader.access_code_rotated", by: user.email, facts: { firstIssue: !!rec.codeRevoked || false } }); rec.codeRevoked = false; traderCalls.push({ by: user.email, kind: "access-code", id: t.id });
        const d = { channel: mailState.channel, sent: true }; return send(res, 200, { id: t.id, traderId: rec.traderId, status: "ISSUED", accessCode: rec.accessCode, expiresAt: rec.codeExpiresAt, delivery: d, note: "The previous Access Code no longer works. The new code is shown to you once, now." });
      }
      // D53: read-only paper portfolio of one of my traders (SYNTHETIC: the seeded trader has one paper account and one open position); every read is recorded in the trader's activity
      if (tm[2] === "portfolio" && req.method === "GET") {
        traderEvents.push({ traderUserId: t.id, at: new Date().toISOString(), type: "trader.portfolio_viewed", by: user.email, facts: {} });
        const seeded = t.email === "trader@example.test";
        return send(res, 200, { traderId: t.id, accounts: seeded ? [{ id: UID(960), name: "paper account", tradingMode: "paper", isActive: true, openPositions: 1, closedPositions: 2, openOrders: 0, lastActivityAt: T0 }] : [],
          openPositions: seeded ? [{ accountId: UID(960), symbol: "NIFTY24DEC24500CE", exchange: "NFO", quantity: "75", averagePrice: "120.5", openedAt: T0 }] : [], note: "Paper trading only. Read-only. This view is recorded in the trader's activity." });
      }
      if (tm[2] === "activity" && req.method === "GET") return send(res, 200, { traderId: t.id, events: traderEvents.filter((e) => e.traderUserId === t.id).slice(-Number(url.searchParams.get("limit") ?? 50)).reverse().map(evView) });
      if ((tm[2] === "access-code/revoke" || tm[2] === "disable") && req.method === "POST") {
        if (!b || Object.keys(b).some((k) => k !== "reason") || typeof b.reason !== "string" || b.reason.trim().length < 3 || b.reason.trim().length > 300) return send(res, 422, { error: "VALIDATION", message: "a reason of 3 to 300 characters is required", reasons: ["reason:INVALID"] });
        const rec = USERS[t.email], had = !!accessOf(rec), at = new Date().toISOString(); let n = 0;
        if (tm[2] === "access-code/revoke" && !had) return send(res, 409, { error: "CONFLICT", message: "this trader holds no Access Code", reasons: ["no_code"] });
        if (had) { rec.accessCode = null; rec.accessCodeIssuedAt = null; rec.codeExpiresAt = null; rec.noCode = true; rec.codeRevoked = true; rec.updatedAt = at; for (const [k, x] of sessions) if (x.id === t.id) { sessions.delete(k); n++; } traderEvents.push({ traderUserId: t.id, at, type: "trader.access_code_revoked", by: user.email, facts: { sessionsRevoked: n, reason: b.reason.trim() } }); }
        traderCalls.push({ by: user.email, kind: tm[2] === "disable" ? "disable" : "revoke", id: t.id });
        if (tm[2] === "access-code/revoke") return send(res, 200, { id: t.id, status: "REVOKED", sessionsRevoked: n, note: "The Access Code no longer works and every session of the trader ended. They cannot sign in until you issue a new code." });
        traderActive.set(t.id, false); traderEvents.push({ traderUserId: t.id, at, type: "auth.active_changed", by: user.email, facts: { isActive: false, wasActive: true } });
        return send(res, 200, { id: t.id, isActive: false, codeRevoked: had, sessionsRevoked: n, note: "The trader is disabled: suspended, with no working Access Code. Re-enabling needs Reactivate and a new Access Code." });
      }
      if (tm[2] === "profile" && req.method === "POST") {
        const name = b && typeof b.displayName === "string" ? b.displayName.trim() : ""; if (!b || Object.keys(b).some((k) => k !== "displayName") || !name || name.length > 80) return send(res, 422, { error: "VALIDATION", message: "invalid field", reasons: ["displayName:INVALID"] });
        const rec = USERS[t.email], changed = rec.user.displayName !== name; if (changed) { if (rec.seedName === undefined && !rec.ephemeral) rec.seedName = rec.user.displayName; rec.user.displayName = name; rec.updatedAt = new Date().toISOString(); traderEvents.push({ traderUserId: t.id, at: rec.updatedAt, type: "trader.profile_updated", by: user.email, facts: { displayName: name } }); }
        traderCalls.push({ by: user.email, kind: "profile", id: t.id }); return send(res, 200, { id: t.id, displayName: name, changed });
      }
      if (tm[2] === "policy" && req.method === "GET") return send(res, 200, { traderId: t.id, versions: [...(traderPolicies.get(t.id) ?? [])].reverse() });
      if (tm[2] === "active" && req.method === "POST") { if (!b || typeof b.active !== "boolean") return send(res, 422, { error: "VALIDATION", message: "invalid field", reasons: ["active:INVALID"] }); const was = traderActive.get(t.id) ?? t.isActive; traderActive.set(t.id, b.active); if (!b.active) for (const [k, x] of sessions) if (x.id === t.id) sessions.delete(k); traderEvents.push({ traderUserId: t.id, at: new Date().toISOString(), type: "auth.active_changed", by: user.email, facts: { isActive: b.active, wasActive: was } }); traderCalls.push({ by: user.email, kind: "active", id: t.id, active: b.active }); return send(res, 200, { id: t.id, isActive: b.active }); }
      if (tm[2] === "policy" && req.method === "POST") {
        const keys = ["signalsEnabled", "sources", "underlyings", "maxRiskPct", "maxDailyLoss", "maxLots", "paperAllowed", "note"];
        if (!b || keys.some((k) => !(k in b)) || Object.keys(b).some((k) => ![...keys, "maxCapital"].includes(k)) || typeof b.note !== "string" || b.note.trim().length < 3) return send(res, 422, { error: "VALIDATION", message: "the policy was refused", reasons: ["note:INVALID"] });
        const list = traderPolicies.get(t.id) ?? [], v = list.length + 1; list.push({ userId: t.id, version: v, signalsEnabled: b.signalsEnabled, sources: b.sources, underlyings: b.underlyings, maxRiskPct: b.maxRiskPct === null ? null : Number(b.maxRiskPct), maxDailyLoss: b.maxDailyLoss === null ? null : Number(b.maxDailyLoss), maxLots: b.maxLots, paperAllowed: b.paperAllowed, note: b.note, createdBy: user.id, createdAt: T0, maxCapital: b.maxCapital == null ? null : Number(b.maxCapital) }); traderPolicies.set(t.id, list);
        traderEvents.push({ traderUserId: t.id, at: new Date().toISOString(), type: "trader.policy_set", by: user.email, facts: { version: v } }); traderCalls.push({ by: user.email, kind: "policy", id: t.id, body: b }); return send(res, 200, { traderId: t.id, version: v, note: "Takes effect at the next evaluation cycle." });
      }
      return err(res, 405, "METHOD_NOT_ALLOWED", "method not allowed");
    }
    if (PRIVATE.some((p) => p.test(url.pathname))) {
      if (user.role !== "TRADER") return err(res, 404, "NOT_FOUND", "not found"); // an ADMIN holds no private permission
      if (url.pathname === "/accounts") return send(res, 200, { accounts: ACCOUNTS });
      if (url.pathname === "/counterfactuals") return send(res, 200, CF.traderA); // every stub trader sees the captured trader A response
      // v8 P&L calendar (mirrors apps/api/src/userApi.ts GET /analytics/daily-pnl; the sums are proven on PostgreSQL in tests/integration/auth/dailyPnlApi.test.ts). SYNTHETIC: a deterministic
      // pattern of trading days for any requested month, one day of test (FIXTURE) money; the summary is computed here exactly as the server does (real days only), in paise to stay exact.
      if (url.pathname === "/analytics/daily-pnl") {
        const from = url.searchParams.get("from") ?? "", to = url.searchParams.get("to") ?? "", DAY = /^\d{4}-\d{2}-\d{2}$/;
        if (!DAY.test(from) || !DAY.test(to) || to < from) return err(res, 422, "VALIDATION", "from and to are required dates (YYYY-MM-DD)");
        const PATTERN = { 2: 412050, 3: -118000, 6: 905075, 7: 120000, 8: -640025, 9: 1520000, 10: 233000, 13: 98000, 14: -287550, 15: 1104000, 16: 341000, 17: -56000, 20: 617218, 21: 154000, 22: -910000, 23: 288000 };
        const days = [], month = from.slice(0, 7), last = Number(to.slice(8, 10));
        for (let d = 1; d <= last; d++) { const p = PATTERN[d]; if (p === undefined) continue; const day = `${month}-${String(d).padStart(2, "0")}`; if (day > to) break; days.push({ day, netPnl: (p / 100).toFixed(2), trades: 1 + (d % 3), fixtureNetPnl: null, fixtureTrades: 0, partial: d === 23 ? 1 : 0, missing: 0, corrected: 0 }); }
        if (last >= 24) days.push({ day: `${month}-24`, netPnl: null, trades: 0, fixtureNetPnl: "1250.00", fixtureTrades: 1, partial: 0, missing: 0, corrected: 0 });
        const real = days.filter((d) => d.netPnl !== null), paise = (v) => Math.round(Number(v) * 100), total = real.reduce((t, d) => t + paise(d.netPnl), 0);
        const best = real.filter((d) => paise(d.netPnl) > 0).sort((x, y) => paise(y.netPnl) - paise(x.netPnl))[0] ?? null, worst = real.filter((d) => paise(d.netPnl) < 0).sort((x, y) => paise(x.netPnl) - paise(y.netPnl))[0] ?? null;
        return send(res, 200, { from, to, timeZone: "Asia/Kolkata", mode: "PAPER", accountId: url.searchParams.get("accountId"), days,
          summary: { netPnl: real.length ? (total / 100).toFixed(2) : null, profitDays: real.filter((d) => paise(d.netPnl) > 0).length, lossDays: real.filter((d) => paise(d.netPnl) < 0).length, flatDays: real.filter((d) => paise(d.netPnl) === 0).length, best: best && { day: best.day, netPnl: best.netPnl }, worst: worst && { day: worst.day, netPnl: worst.netPnl } } });
      }
      if (url.pathname === "/approvals") return send(res, 200, { pending: [{ ...DECISION, expired: false, action: { available: true } }], history: [] });
      if (url.pathname === "/decisions") {
        const sc = SCENARIO[user.email], k = `${user.email}/decisions`;
        if (sc === "broken" && url.searchParams.get("limit") === "200" && !s094Seen.has(k)) { s094Seen.add(k); return err(res, 500, "INTERNAL", "internal error"); }
        const st = url.searchParams.get("state"), lim = Number(url.searchParams.get("limit") ?? 50);
        if (st && !["PENDING", "APPROVED", "REJECTED", "EXPIRED", "SUPERSEDED", "CANCELLED"].includes(st)) return err(res, 422, "VALIDATION", "unknown state");
        const eff = (d) => ({ ...d, ...(decOverrides.get(`${user.email}/${d.id}`) ?? {}) }), rows = sc === "empty" ? [] : DECISIONS.map(eff).filter((d) => !st || d.workflowState === st).slice(0, lim);
        return send(res, 200, { decisions: rows });
      }
      const dm = /^\/decisions\/([0-9a-f-]{36})(\/comparables)?$/.exec(url.pathname);
      if (dm) {
        const n = Number(dm[1].slice(-12));
        if (n === 598) return err(res, 500, "INTERNAL", "internal error");
        const d = DECISIONS.find((x) => x.id === dm[1]); if (!d) return err(res, 404, "NOT_FOUND", "not found");
        if (dm[2]) { if (n === 503 && !s094Seen.has(`${user.email}/cmp`)) { s094Seen.add(`${user.email}/cmp`); return err(res, 500, "INTERNAL", "internal error"); } return send(res, 200, { decisionId: d.id, comparables: COMPARABLES(d.id) }); }
        { const e = { ...d, ...(decOverrides.get(`${user.email}/${d.id}`) ?? {}) }; return send(res, 200, { decision: e, events: DEC_EVENTS, approval: e.workflowState === "APPROVED" || e.workflowState === "REJECTED" ? { action: e.workflowState === "APPROVED" ? "APPROVE" : "REJECT", at: T0 } : null, watching: false }); }
      }
      if (url.pathname === "/capital/profile") { const row = { id: "00000000-0000-4000-8000-000000000901", accountId: ACCOUNTS[0].id, version: 2, totalCapital: "2500000", availableCapital: "2100000.50", maxPositionNotionalPct: "25", currency: "INR", effectiveFrom: "2026-11-12T04:36:00.000Z", createdBy: "operator:never-shown" }; return send(res, 200, { accountId: url.searchParams.get("accountId"), isolation: "PER_USER_ACCOUNT", effective: row, versions: [row] }); }
      if (url.pathname === "/risk/policy") return send(res, 200, { accountId: url.searchParams.get("accountId"), ceilings: { maxRiskPct: 1, maxRiskAmount: null, maxExposurePct: 100, maxGroupRiskPct: 3 }, policy: { id: "00000000-0000-4000-8000-000000000902", accountId: ACCOUNTS[0].id, version: 2, riskPercent: "1", maxRiskPerTrade: null, maxDailyLoss: "50000", maxConcurrentPositions: 6, maxLots: 20, minRewardToRisk: "1.5", allowedUnderlyings: ["NIFTY"], maxDrawdownPct: "10", maxPortfolioExposurePct: null, maxCorrelatedRiskPct: "3", effectiveFrom: "2026-11-12T04:36:00.000Z", createdBy: "operator:never-shown" } });
      // B-11: the stress test (shape of portfolioStress in packages/risk/src/stress/portfolio.ts; the real output is parsed by the relay schema in tests/integration/api-contracts). TEST-ONLY data.
      if (url.pathname === "/risk/stress") {
        const acct = url.searchParams.get("accountId") ?? "", T = "2031-01-06T05:00:00.000Z", sc = SCENARIO[user.email];
        const base = { accountId: acct, mode: "PAPER", asOf: T, version: "portfolio-stress-v1", method: "scenario-stress-v1", assumptions: ["Each position moves with the market (beta 1): no beta source is configured.", "A position's stop caps its loss at the stop distance plus the scenario's gap-through; without a stop the full move is taken.", "Prices are each position's latest fresh mark, by the same rule as the Trading screen; a position without one is left out and listed.", "Option positions are left out until a risk-free rate is configured for their Greeks (decision D9).", "The limit is your maximum daily loss as a percent of your available capital."] };
        if (sc === "empty") return send(res, 200, { ...base, state: "NO_OPEN_POSITIONS", reason: null, capital: 500000, maxLossPct: 2, report: null, stressed: [], excluded: [] });
        const R = (id, label, pnl, worst, breach) => ({ id, label, pnl, pnlPctOfCapital: Math.round((pnl / 500000) * 10000) / 100, worstPosition: worst, breachesLimit: breach });
        const results = [R("MARKET_DOWN_3", "Market -3%", -3561, { symbol: "RELIANCE", pnl: -2700 }, false), R("MARKET_DOWN_7", "Market -7%", -6040, { symbol: "RELIANCE", pnl: -4280 }, false), R("MARKET_UP_5", "Market +5%", 5935, null, false), R("GAP_DOWN_10", "Gap down -10%", -11870, { symbol: "RELIANCE", pnl: -7700 }, true), R("VOL_SPIKE", "Volatility spike, flat market", 0, null, false)];
        return send(res, 200, { ...base, state: "OK", reason: null, capital: 500000, maxLossPct: 2,
          report: { version: "scenario-stress-v1", capital: 500000, maxLossPct: 2, results, worst: results[3], anyBreach: true, limitations: ["Linear moves scaled by a supplied beta; no correlation breakdown or liquidity gaps beyond the stated gap-through.", "Scenarios are fixed what-ifs, not probabilities or forecasts."], grantsApproval: false },
          stressed: [{ instrument: "RELIANCE", exchange: "NSE", side: "BUY", quantity: 30, price: 3000, priceAsOf: T, priceSource: "memory-fixture", stop: 2850 }, { instrument: "INFY", exchange: "NSE", side: "BUY", quantity: 40, price: 1450, priceAsOf: T, priceSource: "memory-fixture", stop: 1380 }],
          excluded: [{ instrument: "NIFTY 24500 CE", exchange: "NFO", reason: "OPTION_NEEDS_RATE" }],
          // RA-07 (step 31): the event section as the real route sends it on a system with no calendar history and no platform daily bars (the state of :3180 on 28 Nov 2026)
          events: { version: "event-scenario-v1", state: "NOT_AVAILABLE", instrument: "NSE:NIFTY", missing: ["NO_EVENT_CALENDAR", "NO_PRICE_HISTORY"], calendar: null, dataset: null, measurement: null, stress: null } });
      }
      if (url.pathname === "/risk/controls") return send(res, 200, { controls: SCENARIO[user.email] === "capital" ? [{ id: "00000000-0000-4000-8000-000000000903", userId: user.id, scope: "USER", scopeKey: null, kind: "DAILY_LOSS_HALT", reason: "daily loss limit reached", setAt: "2026-11-12T05:00:00.000Z", expiresAt: "2026-11-13T00:00:00.000Z" }] : [] });
      { const r = paperFor(url, user); if (r) return send(res, r.status, r.body); }
      const an = /^\/analytics\/([a-z-]+)$/.exec(url.pathname); if (an) { const r = analyticsFor(an[1], url, user); if (r) return send(res, r.status, r.body); }
      return send(res, 200, {});
    }
    // D22 "you pick it" (mirrors apps/api/src/contractChoiceApi.ts; the rules are proven in tests/unit/opportunity/contractChoice.test.ts and against PostgreSQL in
    // tests/integration/opportunity/contractChoice.test.ts). SYNTHETIC quotes. Mirrored: TRADER only, a scanner candidate without a contract, quoted calls for a bullish setup,
    // the person's premium levels checked (stop below entry and above zero, targets above entry in order, contract in the list), a NEW candidate id. NOT mirrored: supersession.
    const cc = /^\/opportunities\/candidates\/([0-9a-f-]{36})\/(contracts|contract)$/.exec(url.pathname);
    if (cc) {
      if (user.role !== "ADMIN") return err(res, 404, "NOT_FOUND", "not found"); if (false) return err(res, 403, "FORBIDDEN", "market-derived data is licensed to another account");
      const c = CANDS.find((x) => x.id === cc[1]); if (!c) return err(res, 404, "NOT_FOUND", "not found");
      const why = c.source !== "INDEPENDENT" ? "not_a_scanner_candidate" : c.strike !== null ? "already_names_a_contract" : !["NEW", "IN_RESEARCH", "READY_FOR_DECISION"].includes(c.state) ? "candidate_not_active" : null;
      const quoted = [{ exchange: "NSE", underlying: c.underlying, expiry: "2031-01-30", strike: 100, optionType: "CE", premium: 6.5, bid: 6.4, ask: 6.6, asOf: T0 }, { exchange: "NSE", underlying: c.underlying, expiry: "2031-01-30", strike: 105, optionType: "CE", premium: 3.9, bid: 3.8, ask: 4.0, asOf: T0 }];
      if (cc[2] === "contracts" && req.method === "GET") return send(res, 200, { candidateId: c.id, underlying: c.underlying, setupSide: c.side, optionType: "CE", available: why === null, reason: why, quotesAsOf: T0, contracts: why ? [] : quoted, note: "Only contracts the latest option-data press quoted, bought in the setup's direction." });
      if (cc[2] === "contract" && req.method === "POST") {
        let b = null; try { b = raw ? JSON.parse(raw) : null; } catch { b = null; }
        const keys = ["expiry", "strike", "optionType", "entry", "stopLoss", "targets"];
        if (!b || typeof b !== "object" || Object.keys(b).some((k) => !keys.includes(k)) || keys.some((k) => !(k in b))) return err(res, 422, "VALIDATION", "invalid body");
        choiceCalls.push({ user: user.email, id: c.id, body: b });
        if (why) return send(res, 422, { error: "VALIDATION", message: "the choice was refused", reasons: [why] });
        const reasons = [];
        if (!quoted.some((q) => q.expiry === b.expiry && q.strike === b.strike && q.optionType === b.optionType)) reasons.push("contract_not_quoted");
        if (!(b.stopLoss > 0 && b.stopLoss < b.entry)) reasons.push("stop_loss_wrong_side");
        if (!Array.isArray(b.targets) || b.targets.some((t, i) => t <= b.entry || (i > 0 && t <= b.targets[i - 1]))) reasons.push("targets_not_above_entry_in_order");
        if (reasons.length) return send(res, 422, { error: "VALIDATION", message: "the choice was refused", reasons });
        return send(res, 200, { candidateId: UID(31), parentCandidateId: c.id, contract: { expiry: b.expiry, strike: b.strike, optionType: b.optionType }, levels: { entry: b.entry, stopLoss: b.stopLoss, targets: b.targets, basis: "premium" }, note: "A new candidate: it is researched, evaluated and decided like any other, and needs your approval before any paper order." });
      }
      return err(res, 405, "METHOD_NOT_ALLOWED", "method not allowed");
    }
    // D33 (as the server): shared intelligence lists are the administrator's; a trader may read only one candidate's detail or research (the server also requires that it was distributed to them)
    if (user && user.role !== "ADMIN" && req.method === "GET" && (/^\/(intelligence|opportunities|research)\//.test(url.pathname) || url.pathname === "/data-providers")
      && !/^\/opportunities\/candidates\/[0-9a-f-]{36}$|^\/research\/candidates\/[0-9a-f-]{36}\/package$|^\/research\/packages\/[0-9a-f-]{36}$/.test(url.pathname)) return err(res, 404, "NOT_FOUND", "not found");
    // Phase 7 step 9 (GR-04): an administrator's own idea. Mirrored: ADMIN only (403 otherwise), unknown fields refused, the protective-stop, profit-side-target and minimum reward:risk (1.5, worst entry) rules with the
    // server's codes, and a NEW candidate of origin ADMIN_IDEA. NOT mirrored: the structure screen and the safety state (the stub has no feed and no runtime state): both are proven in tests/integration/opportunity/adminIdea.test.ts.
    // The created idea is kept apart from the shared candidate list so parallel tests never see it; its detail is served.
    if (url.pathname === "/admin/opportunities/ideas" && req.method === "POST") {
      if (!user || user.role !== "ADMIN") return err(res, 403, "FORBIDDEN", "not permitted");
      let b = null; try { b = raw ? JSON.parse(raw) : {}; } catch { b = null; }
      const OK = ["underlying", "exchange", "side", "entryKind", "entryLow", "entryHigh", "stopLoss", "targets", "invalidationPrice", "invalidationCondition", "thesis", "timeframe", "ttlMinutes", "family"];
      if (!b || typeof b !== "object" || Array.isArray(b) || Object.keys(b).some((k) => !OK.includes(k))) return send(res, 422, { error: "VALIDATION", message: "unknown field", reasons: [] });
      const long = b.side === "BUY", worst = long ? b.entryHigh : b.entryLow, t = Array.isArray(b.targets) ? b.targets : [], why = [];
      if (long ? !(b.stopLoss < b.entryLow) : !(b.stopLoss > b.entryHigh)) why.push("stopLoss:NOT_PROTECTIVE");
      if (!t.every((x) => (long ? x > b.entryHigh : x < b.entryLow))) why.push("targets:NOT_ON_PROFIT_SIDE");
      const ref = t[1] ?? t[0], rr = Math.abs(worst - b.stopLoss) > 0 ? (long ? ref - worst : worst - ref) / Math.abs(worst - b.stopLoss) : 0;
      if (!(rr >= 1.5 - 1e-9)) why.push("rewardRisk:BELOW_1.5");
      if (why.length) return send(res, 422, { error: "VALIDATION", message: "the idea was refused by the same rules as any candidate", reasons: why });
      const id = `00000000-0000-4000-9000-${String(ideaCands.size + 1).padStart(12, "0")}`, at = new Date().toISOString();
      ideaCands.set(id, { id, source: "ADMIN_IDEA", state: "NEW", stateReason: "ADMIN_IDEA_SUBMITTED", supersededBy: null, underlying: String(b.underlying).toUpperCase(), exchange: b.exchange ?? "NSE", setup: "OTHER", side: b.side, entryKind: b.entryKind, entryLow: b.entryLow, entryHigh: b.entryHigh,
        stopLoss: b.stopLoss, targets: t, strike: null, optionType: null, expiry: null, rankScore: null, dataSource: "FIXTURE", createdAt: at, expiresAt: new Date(Date.now() + b.ttlMinutes * 60_000).toISOString(), lastValidatedAt: null, researchAttempts: 0 });
      return send(res, 200, { state: "CREATED", candidateId: id, origin: "ADMIN_IDEA", validationStatus: "UNVERIFIED", missingInformation: ["structureCheck", "multiTimeframe", "correlation"], structureChecked: false, structureReason: "no market feed is configured", note: "A NEW candidate of origin Admin idea. It is revalidated, researched and risk-checked like any other, and nothing is approved or ordered." });
    }
    // Phase 8 step 10 (GR-05): the administrator's approval before distribution. Mirrored: ADMIN only (403 otherwise), unknown fields and query parameters refused, a rejection needs a reason (5+ characters),
    // one FINAL review per candidate (409 ALREADY_REVIEWED), a candidate no longer READY_FOR_DECISION refused (409 CANDIDATE_NOT_ACTIVE), the queue lists READY candidates with no review. NOT mirrored: the
    // feed-owner gate, the safety state that holds approvals, and the database door and its row-level security: all proven in tests/integration/distribution/adminApprovalGate.test.ts.
    if (url.pathname === "/admin/opportunities/review-queue" && req.method === "GET") {
      if (!user || user.role !== "ADMIN") return err(res, 403, "FORBIDDEN", "not permitted");
      if ([...url.searchParams.keys()].some((k) => k !== "limit")) return send(res, 422, { error: "VALIDATION", message: "unknown query parameter", reasons: [] });
      const view = (c) => ({ candidateId: c.id, source: c.source, state: c.state, underlying: c.underlying, exchange: c.exchange, side: c.side, setup: c.setup, entryLow: c.entryLow, entryHigh: c.entryHigh, stopLoss: c.stopLoss, targets: c.targets, rankScore: c.rankScore, dataSource: c.dataSource, createdAt: c.createdAt, expiresAt: c.expiresAt });
      // Owner decision 5 Dec 2026 (0114), SYNTHETIC: every pending candidate carries its release screen (held back below the rule's threshold, or not screened yet), the rule in force and two
      // automatic releases (the option candidate 2 and candidate 8, which are never pending here). The shape is the real route's (tests/integration/distribution/autoReleaseDefault75.test.ts).
      const rule = arRule(), ready = CANDS.filter((c) => c.state === "READY_FOR_DECISION" && c.strike === null && !REVIEWS.has(c.id)).slice(0, 50);
      const pending = ready.map((c, i) => { const sc = 60 + (i % 10); return { ...view(c), release: i % 7 === 6
        ? { status: "NOT_SCREENED", outcome: null, successScore: null, threshold: rule.threshold, label: "waiting for the next pipeline tick", reason: null, screenedAt: null }
        : { status: "HELD_BACK", outcome: "HELD_BELOW_THRESHOLD", successScore: SSCORE(sc), threshold: rule.threshold, label: `held back (score ${sc} < ${rule.threshold})`, reason: null, screenedAt: T0 } }; });
      const autoReleased = [CANDS[1], CANDS[7]].map((c, i) => ({ candidateId: c.id, successScore: SSCORE(i ? 78.5 : 82), threshold: rule.threshold, ruleSource: rule.source, ruleVersion: rule.version, releasedAt: T0, candidate: view(c) }));
      const reviewed = [...REVIEWS.values()].reverse().map((r) => ({ ...r, candidate: view(CANDS.find((c) => c.id === r.candidateId)) }));
      return send(res, 200, { mode: "required", pending, reviewed, autoRelease: { ...rule, comparison: "score >= threshold", scoreModel: "confidence-strength-v1" }, autoReleased,
        note: `A candidate scoring ${rule.threshold} or more is released to traders automatically; below that it waits here as held back, and you can release it anyway. A rejection withholds it from every trader. A review is final.` });
    }
    const rvm = /^\/admin\/opportunities\/([0-9a-f-]{36})\/review$/.exec(url.pathname);
    if (rvm && req.method === "POST") {
      if (!user || user.role !== "ADMIN") return err(res, 403, "FORBIDDEN", "not permitted");
      let b = null; try { b = raw ? JSON.parse(raw) : {}; } catch { b = null; }
      if (!b || typeof b !== "object" || Array.isArray(b) || Object.keys(b).some((k) => !["decision", "reason"].includes(k))) return send(res, 422, { error: "VALIDATION", message: "unknown field", reasons: [] });
      const reason = typeof b.reason === "string" && b.reason.trim() ? b.reason.trim() : null;
      if (!["APPROVED", "REJECTED"].includes(b.decision) || (b.decision === "REJECTED" && (!reason || reason.length < 5))) return send(res, 422, { error: "VALIDATION", message: "a rejection needs a reason of at least 5 characters", reasons: [] });
      const c = CANDS.find((x) => x.id === rvm[1]); if (!c) return err(res, 404, "NOT_FOUND", "no such candidate");
      if (REVIEWS.has(c.id)) return send(res, 409, { error: "CONFLICT", message: "This candidate already has a review; a review is final.", reasons: ["ALREADY_REVIEWED"] });
      if (c.state !== "READY_FOR_DECISION") return send(res, 409, { error: "CONFLICT", message: "This candidate is no longer waiting for a decision.", reasons: ["CANDIDATE_NOT_ACTIVE"] });
      const reviewId = `00000000-0000-4000-a000-${String(REVIEWS.size + 1).padStart(12, "0")}`;
      REVIEWS.set(c.id, { reviewId, candidateId: c.id, decision: b.decision, reason, reviewedBy: user.id, reviewedAt: new Date().toISOString(), candidateState: c.state, candidateSource: c.source });
      return send(res, 200, { state: "APPLIED", reviewId, candidateId: c.id, decision: b.decision, note: b.decision === "APPROVED" ? "Approved. The distribution step offers it to each trader whose own policy allows it; their risk gates and their own approval still apply." : "Rejected. It is withheld from every trader." });
    }
    if (url.pathname === "/opportunities/candidates") {
      const src = url.searchParams.get("source"), st = url.searchParams.get("state"), lim = Number(url.searchParams.get("limit") ?? 50), off = Number(url.searchParams.get("offset") ?? 0);
      const rows = CANDS.filter((c) => (!src || c.source === src) && (!st || c.state === st)).slice(off, off + lim);
      return send(res, 200, { state: rows.length ? "OK" : "EMPTY", candidates: rows, note: "Candidates are proposals for research. None carries an order, an approval or a size." });
    }
    const cm = /^\/opportunities\/candidates\/([0-9a-f-]{36})$/.exec(url.pathname);
    if (cm) {
      if (cm[1] === UID(98)) return err(res, 500, "INTERNAL", "internal error");
      const idea = ideaCands.get(cm[1]);
      if (idea) return send(res, 200, { candidate: idea, lifecycle: [{ from: null, to: "NEW", reason: "ADMIN_IDEA_SUBMITTED", at: idea.createdAt }], research: { status: "NOT_STARTED", packageId: null, packageVersion: null, assessment: null },
        evidence: [{ kind: "admin_idea", policy: "admin-idea-v1", origin: "ADMIN_IDEA", ranked: false }, { kind: "evidence_balance", version: "evidence-balance-v1", supporting: [], contradicting: [], neutral: [], missing: ["STRUCTURE_UNCHECKED: no market feed is configured", "REWARD_RISK_SCREEN_OFF"], counts: { supporting: 0, contradicting: 0, neutral: 0, missing: 2 }, note: "Evidence sorted, not weighed: this is not a verdict." }] });
      const c = CANDS.find((x) => x.id === cm[1]); if (!c) return err(res, 404, "NOT_FOUND", "not found");
      return send(res, 200, { candidate: c, lifecycle: [{ from: null, to: "NEW", reason: null, at: T0 }], evidence: EVIDENCE, research: { status: "READY", packageId: UID(9), packageVersion: 1, assessment: "RESEARCH_CAUTION" } });
    }
    // "Scan now": the feed owner's hand-requested scan. Mirrored: TRADER only (an ADMIN gets 404), an EMPTY body, one request per UTC minute. NOT mirrored: the feed-owner gate and the "no scanner running" refusal
    // (the stub has neither a feed owner nor a queue); both are proven in tests/unit/api/scanNow.test.ts. The stub's scan list does not change: no scan runs here.
    if (url.pathname === "/opportunities/scans" && req.method === "POST") {
      if (user.role !== "ADMIN") return err(res, 404, "NOT_FOUND", "not found");
      let b = null; try { b = raw ? JSON.parse(raw) : {}; } catch { b = null; }
      if (!b || typeof b !== "object" || Array.isArray(b) || Object.keys(b).length !== 0) return err(res, 422, "VALIDATION", "unknown field");
      const now = new Date(), minute = now.toISOString().slice(0, 16) + "Z", again = scanMinutes.has(minute); scanMinutes.add(minute);
      return send(res, 200, { status: again ? "ALREADY_REQUESTED" : "QUEUED", slot: `manual-${minute}`, requestedAt: now.toISOString(), note: "One scan of the configured universe on the latest feed snapshot. It creates research candidates only: no order, approval or size." });
    }
    if (url.pathname === "/opportunities/scans") return send(res, 200, { state: "OK", scans: [{ id: UID(50), kind: "TECHNICAL_UNIVERSE", slot: "slot", status: "COMPLETED", dataSource: "FIXTURE", detectorVersion: "v1", universeSize: 30, candidates: 15, errorKind: null, skipped: [{ underlying: "ZZZ", reason: "NO_DATA" }], parameters: {}, startedAt: T0, completedAt: T0 }] });
    // Telegram channel and claim intelligence: REAL captured service output (e2e/fixtures/r6.telegram.json, synthetic channel content); the fixture's own channel and claim only
    { const m = /^\/intelligence\/(channels|claims)\/([0-9a-f-]{36})(?:\/(performance|historical-matches))?$/.exec(url.pathname);
      if (m) { const [, kind, xid, sub] = m, ok = kind === "channels" ? xid === TG.channelId : xid === TG.claimId; if (!ok) return err(res, 404, "NOT_FOUND", "not found");
        return send(res, 200, kind === "channels" ? (sub === "performance" ? TG.performance : TG.channel) : (sub === "historical-matches" ? TG.matches : TG.claim)); } }
    if (url.pathname === "/intelligence/claims") { const c = url.searchParams.get("channelId"), k = url.searchParams.get("kind"); return send(res, 200, { claims: c && c !== TG.channelId ? [] : TG.claims.claims.filter((x) => !k || x.resultKind === k) }); }
    if (url.pathname === "/intelligence/pipeline") return send(res, 200, TG.pipeline);
    if (url.pathname === "/intelligence/candidates") return send(res, 200, TG.candidates);
    if (url.pathname === "/intelligence/archive/channels") return send(res, 200, TG.archive);
    if (url.pathname === "/intelligence/channels" && user.email === "tgchan@example.test") return send(res, 200, TG.channels); // the captured channel list for the Telegram channels screen
    if (url.pathname === "/intelligence/channels") return send(res, 200, { channels: CHANNELS, reliabilityNote: "Channel reliability needs resolved real outcomes and is not available yet." });
    const rm = /^\/research\/candidates\/([0-9a-f-]{36})\/package$/.exec(url.pathname);
    if (rm) { const r = researchFor(rm[1]); return send(res, r.status, r.body); }
    if (/^\/research\/packages\/[0-9a-f-]{36}$/.test(url.pathname)) { return url.pathname.endsWith(UID(900)) ? send(res, 200, RES.packageById) : err(res, 404, "NOT_FOUND", "not found"); }
    if (url.pathname === "/research/agents") { const k = `${user.email}/research/agents`; if (SCENARIO[user.email] === "broken" && !brokenSeen.has(k)) { brokenSeen.add(k); return err(res, 500, "INTERNAL", "internal error"); } return send(res, 200, RES.agents); }
    if (url.pathname === "/intelligence/playbooks") {
      const sc = SCENARIO[user.email], k = `${user.email}/playbooks`;
      if (sc === "broken" && !s094Seen.has(k)) { s094Seen.add(k); return err(res, 500, "INTERNAL", "internal error"); }
      const lim = Number(url.searchParams.get("limit") ?? 50), off = Number(url.searchParams.get("offset") ?? 0), rows = sc === "empty" ? [] : PBS.slice(off, off + lim);
      return send(res, 200, { state: rows.length ? "OK" : "EMPTY", playbooks: rows });
    }
    const pm = /^\/intelligence\/playbooks\/([0-9a-f-]{36})$/.exec(url.pathname);
    if (pm) { if (pm[1] === UID(798)) return err(res, 500, "INTERNAL", "internal error"); const r = pbDetail(pm[1]); return r ? send(res, 200, r) : err(res, 404, "NOT_FOUND", "not found"); }
    if (SHARED.some((p) => p.test(url.pathname))) return send(res, 200, { items: [] });
    return err(res, 404, "NOT_FOUND", "not found");
  });
}).listen(Number(process.env.STUB_PORT ?? 4010), "127.0.0.1", () => console.log("stub backend listening"));
