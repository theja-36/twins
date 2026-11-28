/** The hub's presentation model: every status is earned from server facts, VERIFIED most of all; the wizard's steps follow those facts; the instant expert answers from them and never guesses. */
import { describe, expect, it } from "vitest";
import type { IntegrationInstanceT, IntegrationManifestT } from "@/api/integrationTypes";
import { HUB_CATEGORIES, HUB_STATUSES, SHORT_REASON, SIMPLE_STATUSES, SIMPLE_TEXT, STATUS_TEXT, activityText, canVerify, cardAction, currentStep, expertBrief, guideFor, hubStatus, leadConnection, notBefore, setupComplete, simpleStatus, splitFields, suggestName, wizardSteps } from "./hubModel";

const T0 = "2026-11-14T10:00:00.000Z", T1 = "2026-11-14T10:05:00.000Z", T2 = "2026-11-14T10:10:00.000Z";
const f = (key: string, secret: boolean, required = true): IntegrationManifestT["fields"][number] => ({ key, label: key, type: "string", required, secret, enumValues: null, maxLength: 60, help: null });
const man = (id: string, o: Partial<IntegrationManifestT> = {}): IntegrationManifestT => ({ id, name: id, version: "1", category: "MARKET_DATA", classification: "OFFICIAL_API", hubSupport: "FULL", authMethod: "API_KEY", capabilities: [], docUrl: null, summary: "s", testOnly: false, externalSteps: [], licensingNote: "l", fields: [f("label", false), f("api_key", true)], login: null, tokenExpiry: null, ...o });
const KITE = man("kite", { authMethod: "API_KEY_SECRET", fields: [f("plan", false), f("api_key", false), f("api_secret", true, false), f("access_token", true, false)], login: { codeParam: "request_token", requires: { config: ["api_key"], secret: ["api_secret"] }, produces: "access_token", steps: [] } });
const FRED = man("fred-macro", { fields: [f("label", false), f("series", false), f("region", false), f("api_key", true)] }), TG = man("telegram-intake"), DHAN = man("dhan"), FEED = man("news-feed", { authMethod: "NONE", fields: [f("source", false), f("feed_url", false)] }), MOCK = man("mock-test", { testOnly: true });
type Over = Partial<Omit<IntegrationInstanceT, "dimensions" | "credential">> & { dimensions?: Partial<IntegrationInstanceT["dimensions"]>; credential?: Partial<IntegrationInstanceT["credential"]> };
const inst = (providerId: string, o: Over = {}): IntegrationInstanceT => ({ id: "11111111-1111-4111-8111-111111111111", providerId, providerName: providerId, name: "mine", scope: "USER", hubSupport: "FULL", testOnly: providerId === "mock-test", config: {}, summary: "CONFIGURED", provenance: "UNAVAILABLE", disconnected: false,
  login: null, marketData: null, lastTest: { at: null, ok: null, errorCode: null }, lastVerifiedAt: null, lastDataAt: null, createdAt: T0, updatedAt: T0, ...o,
  dimensions: { config: "CONFIGURED", auth: "NONE", connectivity: "UNKNOWN", ingestion: "NONE", quality: "UNKNOWN", admin: "DISABLED", ...o.dimensions }, credential: { state: "NONE", activeVersion: null, versions: 0, storedAt: null, fields: [], expiry: null, ...o.credential } });
const stored = { state: "ACTIVE" as const, activeVersion: 1, versions: 1, storedAt: T0 }, ok = { auth: "AUTHENTICATED", connectivity: "CONNECTED" };
const proven = (providerId: string, o: Over = {}) => inst(providerId, { summary: "DISABLED", lastTest: { at: T1, ok: true, errorCode: null }, lastVerifiedAt: T1, ...o, dimensions: { ...ok, ...o.dimensions }, credential: { ...stored, ...o.credential } });

describe("statuses come only from server facts", () => {
  it("covers the statuses a person reads, each with a plain meaning", () => { expect(HUB_STATUSES).toHaveLength(16); for (const s of HUB_STATUSES) { expect(STATUS_TEXT[s].label.length).toBeGreaterThan(3); expect(STATUS_TEXT[s].meaning).toMatch(/\.$/); } });
  it.each([
    ["no connection", null, "NOT_CONNECTED"], ["created, nothing stored", inst("kite"), "SETUP_REQUIRED"], ["configuration incomplete", inst("kite", { summary: "NOT_CONFIGURED", dimensions: { config: "NOT_CONFIGURED" } }), "SETUP_REQUIRED"],
    ["credential stored, not tested", inst("kite", { summary: "AUTHENTICATION_PENDING", dimensions: { auth: "PENDING" }, credential: stored }), "AUTHENTICATION_PENDING"],
    ["test passed, no data on record", proven("kite"), "VERIFICATION_REQUIRED"], ["data recorded after the credential was stored", proven("kite", { lastDataAt: T2 }), "VERIFIED"],
    ["the server says expired", inst("kite", { summary: "EXPIRED", dimensions: { auth: "EXPIRED" }, credential: stored }), "AUTHENTICATION_EXPIRED"],
    ["the expiry time has passed", proven("kite", { lastDataAt: T2, credential: { expiry: { at: T1, basis: "DOCUMENTED_DAILY_CUTOFF", passed: true } } }), "AUTHENTICATION_EXPIRED"],
    ["the last test failed", inst("kite", { summary: "FAILED", dimensions: { auth: "PENDING", connectivity: "FAILED" }, credential: stored, lastTest: { at: T1, ok: false, errorCode: "AUTH_FAILED" } }), "CONNECTION_FAILED"],
    ["disconnected", inst("kite", { summary: "DISCONNECTED", disconnected: true }), "DISCONNECTED"], ["data arriving late", proven("kite", { summary: "DELAYED", lastDataAt: T2 }), "DATA_NOT_FLOWING"],
    ["verified and turned on (verified is not active; active is turned on)", proven("kite", { lastDataAt: T2, dimensions: { admin: "ENABLED" } }), "ACTIVE"],
    ["turned on but never verified stays unverified", proven("kite", { dimensions: { admin: "ENABLED" } }), "VERIFICATION_REQUIRED"],
  ] as const)("%s", (_n, i, want) => { expect(hubStatus(i, KITE)).toBe(want); });
  it("VERIFIED needs data recorded with the credential stored NOW: data from before a rotation proves nothing", () => {
    expect(hubStatus(proven("kite", { lastDataAt: T2, credential: { storedAt: T2 } }), KITE)).toBe("VERIFIED");
    expect(hubStatus(proven("kite", { lastDataAt: T1, credential: { storedAt: T2 } }), KITE)).toBe("VERIFICATION_REQUIRED");
    expect(hubStatus(proven("kite", { lastDataAt: "yesterday" }), KITE)).toBe("VERIFICATION_REQUIRED"); // a time that cannot be compared proves nothing
    expect(notBefore(T1, T0)).toBe(true); expect(notBefore(T0, T1)).toBe(false); expect(notBefore(T0, T0)).toBe(true); expect(notBefore(null, T0)).toBe(false); expect(notBefore("2026-11-14T10:00:00Z", T0)).toBe(false); expect(notBefore("2026-11-14T10:00:01Z", T0)).toBe(true);
  });
  it("a failed data check after the credential was stored is DATA NOT FLOWING; an older one is ignored", () => {
    expect(hubStatus(proven("kite"), KITE, { lastCheck: { at: T2, verdict: "STALE" } })).toBe("DATA_NOT_FLOWING"); expect(hubStatus(proven("kite", { credential: { storedAt: T2 } }), KITE, { lastCheck: { at: T1, verdict: "STALE" } })).toBe("VERIFICATION_REQUIRED");
    expect(hubStatus(proven("kite"), KITE, { lastCheck: { at: T2, verdict: "VALID" } })).toBe("VERIFICATION_REQUIRED"); // the check's verdict alone is not the server's record of data for this connection
  });
  it("a provider whose test fetches data: a passing test that left no data on record means none was delivered", () => { expect(hubStatus(proven("fred-macro"), FRED)).toBe("DATA_NOT_FLOWING"); expect(hubStatus(proven("fred-macro", { lastDataAt: T1 }), FRED)).toBe("VERIFIED"); expect(hubStatus(proven("news-feed", { credential: { state: "NONE", storedAt: null }, lastDataAt: T1 }), FEED)).toBe("VERIFIED"); });
  it("a provider TWINS cannot verify is CONNECTED at best, never VERIFIED, even with a data time on record", () => { for (const m of [DHAN, man("upstox"), man("apify"), man("openai"), man("anthropic"), man("openrouter")]) expect(hubStatus(proven(m.id, { lastDataAt: T2 }), m), m.id).toBe("CONNECTED"); });
  it("Telegram is verified only by a real delivery (the intake's own health), never by the token test", () => {
    expect(hubStatus(proven("telegram-intake"), TG)).toBe("VERIFICATION_REQUIRED"); expect(hubStatus(proven("telegram-intake"), TG, { telegramHealth: "WAITING_FOR_FIRST_UPDATE" })).toBe("VERIFICATION_REQUIRED");
    expect(hubStatus(proven("telegram-intake"), TG, { telegramHealth: "RECEIVING" })).toBe("VERIFIED"); expect(hubStatus(proven("telegram-intake"), TG, { telegramHealth: "STALE" })).toBe("DATA_NOT_FLOWING");
  });
  it("a simulated provider is never VERIFIED, whatever it reports", () => { expect(hubStatus(proven("mock-test", { summary: "RECEIVING_DATA", provenance: "SIMULATED", lastDataAt: T2, dimensions: { ingestion: "RECEIVING", admin: "ENABLED" } }), MOCK)).toBe("CONNECTED"); });
  it("a platform feed is operator-managed and offers no Connect", () => { const feed = man("kite-market-data", { hubSupport: "STATUS_ONLY", authMethod: "DEPLOYMENT", fields: [] }); expect(hubStatus(null, feed)).toBe("OPERATOR_MANAGED"); expect(simpleStatus("OPERATOR_MANAGED")).toBe("NOT_CONNECTED"); expect(guideFor(feed).verify.kind).toBe("NONE"); expect(canVerify(null, feed)).toBe(false); });
  it("the card's action follows the status, and the lead connection is the one furthest along", () => {
    expect(cardAction("NOT_CONNECTED")).toBe("Connect"); expect(cardAction("DISCONNECTED")).toBe("Reconnect"); for (const s of ["SETUP_REQUIRED", "AUTHENTICATION_PENDING", "VERIFICATION_REQUIRED"] as const) expect(cardAction(s)).toBe("Continue");
    for (const s of ["CONNECTED", "VERIFIED"] as const) expect(cardAction(s)).toBe("Manage"); for (const s of ["AUTHENTICATION_EXPIRED", "CONNECTION_FAILED", "DATA_NOT_FLOWING"] as const) expect(cardAction(s)).toBe("Fix");
    expect(leadConnection([{ status: "DISCONNECTED" as const, n: 1 }, { status: "VERIFIED" as const, n: 2 }, { status: "SETUP_REQUIRED" as const, n: 3 }])?.n).toBe(2); expect(leadConnection([])).toBeNull();
  });
});

describe("a news feed's or website's status is the server's derived lifecycle (21 Nov 2026)", () => {
  const lc = (state: string, extra: Record<string, unknown> = {}) => ({ state, reason: "X", next: "NONE", stages: { configured: true, reached: true, authentication: "NOT_REQUIRED", data: null, verified: true, approval: "NOT_REQUESTED", active: false, dataReceived: false }, test: null, collection: { lastAt: null, lastStatus: null, lastHttpStatus: null, lastResponseClass: null, lastInserted: null, lastRejected: null, lastErrorCode: null, lastSuccessAt: null, lastDataAt: null }, access: { status: "AVAILABLE", note: "" }, ...extra }) as never;
  it.each([
    ["CONFIGURED", "SETUP_REQUIRED", "Connecting"], ["CONNECTION_FAILED", "CONNECTION_FAILED", "Needs attention"], ["TEST_PASSED", "CONNECTED", "Connected"], ["WAITING_FOR_DATA", "WAITING_FOR_DATA", "Waiting for data"],
    ["VERIFIED", "VERIFIED", "Verified"], ["WAITING_FOR_LICENCE_APPROVAL", "WAITING_FOR_APPROVAL", "Waiting for approval"], ["ACTIVE", "ACTIVE", "Active"], ["PAUSED", "PAUSED", "Paused"],
    ["BLOCKED", "BLOCKED", "Blocked by provider"], ["DISCONNECTED", "DISCONNECTED", "Not connected"],
  ] as const)("%s -> %s", (state, hub, label) => {
    const s = hubStatus(proven("news-feed", { lastDataAt: T2 }), FEED, { sourceLifecycle: lc(state) });
    expect(s).toBe(hub); expect(SIMPLE_TEXT[simpleStatus(s)].label).toBe(label);
  });
  it("a feed test that saw usable entries is never 'data received', and the Verify step follows the server's verified stage", () => {
    const i = proven("news-feed", { lastDataAt: T2 });
    expect(expertBrief(i, FEED, { sourceLifecycle: lc("WAITING_FOR_LICENCE_APPROVAL", { stages: { configured: true, reached: true, authentication: "NOT_REQUIRED", data: { items: 20, usable: 20, noZone: 0, noTime: 0, badTime: 0 }, verified: true, approval: "NOT_REQUESTED", active: false, dataReceived: false } }) }, { secretStore: true }).answers.find((a) => a.q === "Is real data arriving?")?.a).toMatch(/^Not yet\. The last test saw 20 usable entries/);
    expect(expertBrief(i, FEED, { sourceLifecycle: lc("ACTIVE") }, { secretStore: true }).answers.find((a) => a.q === "Did authentication succeed?")?.a).toMatch(/^Not needed/);
    expect(wizardSteps(i, FEED, { sourceLifecycle: lc("WAITING_FOR_DATA", { stages: { configured: true, reached: true, authentication: "NOT_REQUIRED", data: null, verified: false, approval: "NOT_REQUESTED", active: false, dataReceived: false } }) }, { intro: true }).find((x) => x.key === "verify")?.state).not.toBe("done");
  });
  it("Active is data proof only where TWINS can prove data: an Active provider it cannot check still says so", () => {
    const ai = expertBrief(proven("dhan", { dimensions: { admin: "ENABLED" } }), DHAN, {}, { secretStore: true });
    expect(ai.status).toBe("ACTIVE"); expect(ai.answers.find((a) => a.q === "Is real data arriving?")?.a).toMatch(/cannot be proven here/);
    const kite = expertBrief(proven("kite", { lastDataAt: T2, dimensions: { admin: "ENABLED" } }), KITE, {}, { secretStore: true });
    expect(kite.status).toBe("ACTIVE"); expect(kite.answers.find((a) => a.q === "Is real data arriving?")?.a).toMatch(/^Yes\./);
  });
  it("an Active or Verified connection is ranked first when a person has several", () => {
    expect(leadConnection([{ id: 1, status: "BLOCKED" as const }, { id: 2, status: "ACTIVE" as const }, { id: 3, status: "VERIFIED" as const }])?.id).toBe(2);
  });
});

describe("the simple statuses", () => {
  it("are the labels a trader reads, and every precise status has a one-sentence reason", () => {
    expect(SIMPLE_STATUSES.map((s) => SIMPLE_TEXT[s].label)).toEqual(["Not connected", "Connecting", "Connected", "Verification needed", "Verified", "Needs attention", "Waiting for data", "Waiting for approval", "Active", "Paused", "Blocked by provider"]);
    for (const s of HUB_STATUSES) { expect(SHORT_REASON[s]).toMatch(/\.$/); expect(SHORT_REASON[s].length).toBeLessThanOrEqual(60); }
  });
  it("only group the precise statuses: nothing but VERIFIED is ever shown as Verified, and nothing unproven is shown as Connected", () => {
    for (const s of HUB_STATUSES) expect(simpleStatus(s) === "VERIFIED", s).toBe(s === "VERIFIED");
    expect(HUB_STATUSES.filter((s) => simpleStatus(s) === "CONNECTED")).toEqual(["CONNECTED"]);
    expect(HUB_STATUSES.filter((s) => simpleStatus(s) === "NEEDS_ATTENTION")).toEqual(["DATA_NOT_FLOWING", "AUTHENTICATION_EXPIRED", "CONNECTION_FAILED"]);
    expect(HUB_STATUSES.filter((s) => simpleStatus(s) === "CONNECTING")).toEqual(["SETUP_REQUIRED", "AUTHENTICATION_PENDING"]); expect(simpleStatus("VERIFICATION_REQUIRED")).toBe("VERIFICATION_NEEDED"); expect(simpleStatus("DISCONNECTED")).toBe("NOT_CONNECTED");
  });
  it("a proven sign-in with no data on record reads Verification needed, never Verified", () => { expect(simpleStatus(hubStatus(proven("kite"), KITE))).toBe("VERIFICATION_NEEDED"); expect(simpleStatus(hubStatus(proven("mock-test", { lastDataAt: T2 }), MOCK))).toBe("CONNECTED"); expect(simpleStatus(hubStatus(proven("dhan", { lastDataAt: T2 }), DHAN))).toBe("CONNECTED"); });
});

describe("guides", () => {
  it("every provider the hub can connect has a plain-language guide in one of the eight categories (plus the sandbox)", () => {
    expect(HUB_CATEGORIES.map((c) => c.title)).toEqual(["Broker & Market Data", "Telegram & Signal Sources", "News & Research", "AI Gateway", "Economic Data", "Data Collection Services", "Notifications", "Historical Data Providers", "Sandbox"]);
    const want: Record<string, string> = { kite: "BROKER", upstox: "BROKER", dhan: "BROKER", "telegram-intake": "SIGNALS", "telegram-signals": "NOTIFY", "news-feed": "NEWS", apify: "COLLECTION", "fred-macro": "ECONOMIC", openrouter: "AI", "mock-test": "SANDBOX" }; // D49: OpenAI and Anthropic are retired (history only, below)
    for (const [id, cat] of Object.entries(want)) { const g = guideFor(man(id)); expect(g.category, id).toBe(cat); expect(g.needs.length, id).toBeGreaterThan(0); expect(g.usedIn.length, id).toBeGreaterThan(0); expect(g.uses, id).toMatch(/\.$/); expect(g.purpose, id).toMatch(/^[^.]+\.( Nothing here is real\.)?$/); expect(g.purpose.length, id).toBeLessThanOrEqual(64); expect(g.need.length, id).toBeGreaterThan(0); for (const n of g.need) expect(n.length, n).toBeLessThanOrEqual(44); }
    expect(HUB_CATEGORIES.map((c) => c.short)).toEqual(["Brokers", "Signals", "News", "AI", "Economic data", "Data collection", "Notifications", "Historical data", "Practice"]);
    for (const id of ["openai", "anthropic"]) { const g = guideFor(man(id)); expect(g.purpose, id).toMatch(/^Retired: TWINS uses OpenRouter/); expect(g.needs, id).toEqual([]); expect(g.usedIn.every((u) => !u.active), id).toBe(true); }
    expect(guideFor(man("openrouter")).usedIn[0]).toMatchObject({ href: "/admin/ai", active: true });
  });
  it("is honest about what a broker connection feeds: the hub's own checks, and not the market screens", () => { for (const id of ["kite", "upstox", "dhan"]) { const u = guideFor(man(id)).usedIn; expect(u.find((x) => x.active)?.label).toMatch(/Integration Hub/); expect(u.find((x) => !x.active)?.note).toMatch(/does not feed them/); } });
  it("an unknown provider is described from its manifest and verified only by the server's record of data", () => { const g = guideFor(man("new-thing", { category: "AI", name: "New Thing", summary: "Does X." })); expect(g.category).toBe("AI"); expect(g.mark).toBe("NT"); expect(g.what).toBe("Does X."); expect(g.verify.kind).toBe("TEST"); });
  it("splits settings: what sign-in needs goes to Connect, the rest to Configure, and a label comes from the connection name", () => {
    const k = splitFields(KITE); expect(k.connect.map((x) => x.key)).toEqual(["api_key"]); expect(k.configure.map((x) => x.key)).toEqual(["plan"]); expect(k.secret.map((x) => x.key)).toEqual(["api_secret", "access_token"]); expect(k.label).toBe(false);
    const r = splitFields(FRED); expect(r.connect).toEqual([]); expect(r.configure.map((x) => x.key)).toEqual(["series", "region"]); expect(r.label).toBe(true);
  });
});

describe("the wizard steps", () => {
  const states = (i: IntegrationInstanceT | null, m: IntegrationManifestT, seen = { intro: false }) => wizardSteps(i, m, {}, seen).map((s) => `${s.key}:${s.state}`).join(" ");
  it("before a connection exists the first unread step is next; nothing later is done", () => {
    expect(states(null, KITE)).toBe("intro:current connect:todo configure:todo test:todo verify:todo activate:todo");
    expect(states(null, KITE, { intro: true })).toBe("intro:done connect:current configure:todo test:todo verify:todo activate:todo"); expect(wizardSteps(null, KITE).map((s) => `${s.n} ${s.title}`)).toEqual(["1 Start", "2 Connect", "3 Settings", "4 Test", "5 Verify", "6 Turn on"]);
  });
  it("a sign-in provider: Connect is done only when today's token is stored; then Configure, Test, Verify and Activate follow the server", () => {
    const login = { codeParam: "request_token" as const, ready: true, missing: [], tokenStored: false, steps: [], returnUrl: null }, unconfigured = { summary: "NOT_CONFIGURED" as const, dimensions: { config: "NOT_CONFIGURED", auth: "PENDING" } };
    expect(currentStep(wizardSteps(inst("kite", { ...unconfigured, credential: stored, login }), KITE))).toBe("connect");
    expect(currentStep(wizardSteps(inst("kite", { ...unconfigured, credential: stored, login: { ...login, tokenStored: true } }), KITE))).toBe("configure");
    expect(currentStep(wizardSteps(inst("kite", { summary: "AUTHENTICATION_PENDING", dimensions: { auth: "PENDING" }, credential: stored, login: { ...login, tokenStored: true } }), KITE))).toBe("test");
    expect(currentStep(wizardSteps(proven("kite"), KITE))).toBe("verify"); expect(currentStep(wizardSteps(proven("kite", { lastDataAt: T2 }), KITE))).toBe("activate");
    expect(states(proven("kite", { summary: "RECEIVING_DATA", lastDataAt: T2, dimensions: { admin: "ENABLED" } }), KITE)).toBe("intro:done connect:done configure:done test:done verify:done activate:done"); expect(setupComplete(wizardSteps(proven("kite", { summary: "RECEIVING_DATA", lastDataAt: T2, dimensions: { admin: "ENABLED" } }), KITE))).toBe(true); expect(setupComplete(wizardSteps(proven("kite", { summary: "RECEIVING_DATA", dimensions: { admin: "ENABLED" } }), KITE))).toBe(false); // switched on but unverified is not complete
  });
  it("a step that does not apply is left out, never shown as done: no Verify for a provider TWINS cannot verify or for the simulated provider, no Settings when there are none; a disconnected connection starts again at Connect", () => {
    expect(states(proven("dhan"), DHAN)).toBe("intro:done connect:done test:done activate:current"); expect(wizardSteps(proven("dhan"), DHAN).map((s) => s.n)).toEqual([1, 2, 3, 4]); expect(wizardSteps(proven("mock-test", { lastDataAt: T2 }), MOCK).some((s) => s.key === "verify")).toBe(false);
    expect(canVerify(proven("dhan"), DHAN)).toBe(false); expect(canVerify(proven("mock-test"), MOCK)).toBe(false); expect(canVerify(proven("kite"), KITE)).toBe(true); expect(setupComplete(wizardSteps(proven("dhan", { dimensions: { admin: "ENABLED" } }), DHAN))).toBe(true);
    expect(currentStep(wizardSteps(inst("kite", { summary: "DISCONNECTED", disconnected: true, dimensions: ok }), KITE))).toBe("connect");
    expect(currentStep(wizardSteps(inst("news-feed", { summary: "NOT_CONFIGURED", dimensions: { config: "NOT_CONFIGURED" } }), FEED))).toBe("configure"); // nothing to store: Connect is done as soon as it exists
  });
});

describe("the instant expert answers from recorded facts", () => {
  const brief = (i: IntegrationInstanceT | null, m: IntegrationManifestT, ev = {}, secretStore = true) => expertBrief(i, m, ev, { secretStore });
  it("always answers the same six questions", () => { expect(brief(proven("kite"), KITE).answers.map((a) => a.q)).toEqual(["Did anything fail?", "Which setup step is incomplete?", "Did authentication succeed?", "Is real data arriving?", "What should I do next?", "Does an administrator need to act?"]); });
  it("a rejected credential: why, that a retry will not help, which step, and that no administrator is needed", () => {
    const b = brief(inst("kite", { summary: "FAILED", dimensions: { auth: "PENDING", connectivity: "FAILED" }, credential: stored, lastTest: { at: T1, ok: false, errorCode: "AUTH_FAILED" } }), KITE);
    expect(b.status).toBe("CONNECTION_FAILED"); expect(b.answers[0]?.a).toBe("The provider rejected the credential. Retrying will not help until this is fixed."); expect(b.answers[1]?.a).toMatch(/^Step 4, Test\./); expect(b.answers[2]?.a).toMatch(/^Not yet proven/); expect(b.answers[5]?.a).toMatch(/^No\./); expect(b.adminNeeded).toBe(false);
  });
  it("authentication succeeded is kept apart from data arriving", () => {
    const b = brief(proven("kite"), KITE, { lastCheck: { at: T2, verdict: "STALE" } }); expect(b.status).toBe("DATA_NOT_FLOWING"); expect(b.answers[2]?.a).toMatch(/^Yes\./); expect(b.answers[3]?.a).toMatch(/^Not proven\./); expect(b.answers[0]?.a).toMatch(/ended stale/); expect(b.next).toMatch(/Verify step/);
    const v = brief(proven("kite", { lastDataAt: T2, summary: "RECEIVING_DATA", dimensions: { admin: "ENABLED" } }), KITE); expect(v.answers[3]?.a).toMatch(/^Yes\./); expect(v.answers[1]?.a).toMatch(/^None\./); expect(v.next).toBe("Nothing is required.");
  });
  it("says when it cannot be proven here, and never calls simulated data real", () => { expect(brief(proven("dhan"), DHAN).answers[3]?.a).toMatch(/^Not proven, and it cannot be proven here\. TWINS cannot verify Dhan market data/); expect(brief(proven("mock-test", { lastDataAt: T2 }), MOCK).answers[3]?.a).toMatch(/simulated provider; its data is never real/); });
  it("names the administrator when one must act: missing secure storage first, then a licence or model approval", () => {
    const s = brief(null, KITE, {}, false); expect(s.adminNeeded).toBe(true); expect(s.answers[5]?.a).toMatch(/Secure credential storage is not configured/); expect(s.next).toMatch(/Ask the operator/);
    expect(brief(null, FEED, {}, false).adminNeeded).toBe(true); expect(brief(null, FEED, {}, false).answers[5]?.a).toMatch(/approve this source's licence/); // a feed stores no credential, so storage is not its blocker
    expect(brief(proven("openrouter"), man("openrouter")).answers[5]?.a).toMatch(/platform owner/); expect(brief(proven("fred-macro", { lastDataAt: T1 }), FRED).adminNeeded).toBe(false);
  });
  it("an expired token says so and sends the person back to Connect", () => { const b = brief(proven("kite", { credential: { expiry: { at: T1, basis: "DOCUMENTED_DAILY_CUTOFF", passed: true } } }), KITE); expect(b.status).toBe("AUTHENTICATION_EXPIRED"); expect(b.answers[0]?.a).toMatch(/passed its expiry time/); expect(b.next).toMatch(/Connect step and sign in again/); expect(b.answers[1]?.a).toMatch(/^Step 2, Connect\./); expect(currentStep(wizardSteps(proven("kite", { lastDataAt: T2, credential: { expiry: { at: T1, basis: "DOCUMENTED_DAILY_CUTOFF", passed: true } } }), KITE))).toBe("connect"); });
});

describe("small helpers", () => {
  it("offers a connection name so the person is not asked to invent one, unique among the names in use and made of allowed characters only", () => {
    expect(suggestName({ name: "Zerodha Kite Connect" }, [])).toBe("Zerodha Kite Connect"); expect(suggestName({ name: "Zerodha Kite Connect" }, ["Zerodha Kite Connect"])).toBe("Zerodha Kite Connect 2");
    expect(suggestName({ name: "FRED economic data (St. Louis Fed)" }, [])).toBe("FRED economic data St. Louis Fed"); expect(suggestName({ name: "RSS / Atom feed" }, ["RSS Atom feed", "RSS Atom feed 2"])).toBe("RSS Atom feed 3"); expect(suggestName({ name: "???" }, [])).toBe("Connection");
  });
  it("says connection events in plain words and never drops one it has no sentence for", () => { expect(activityText("TEST_PASSED")).toBe("Connection test passed"); expect(activityText("CREDENTIAL_ADDED")).toBe("Credential saved"); expect(activityText("ENABLED")).toBe("Turned on"); expect(activityText("SOMETHING_NEW")).toBe("Something new"); });
});
