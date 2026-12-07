/** Stage 10.1: the six independent dimensions, the derived summary and provenance, config/secret validation, URL safety, and the test provider. Pure. */
import { describe, expect, it } from "vitest";
import { FRESH_DIMENSIONS, canEnable, deriveSummary, onCredentialStored, onCredentialsRevoked, onDisconnected, onReconnected, onTestResult, provenanceFor, SUMMARY_STATES } from "../../../apps/api/src/integrations/lifecycle";
import { validateConfig, validateSecret, type TestResult } from "../../../apps/api/src/integrations/contract";
import { MOCK_MANIFEST, mockAdapter } from "../../../apps/api/src/integrations/adapters/mock";
import { buildCatalogue } from "../../../apps/api/src/integrations/catalogue";
import { assertPublicResolution, assertSafeUrl, isNonPublicAddress, UnsafeUrlError } from "../../../apps/api/src/integrations/safeUrl";

const D = FRESH_DIMENSIONS, ok = (o: Partial<TestResult> = {}): TestResult => ({ ok: true, errorCode: null, latencyMs: 5, authenticated: true, receivingData: true, ...o });
const bad = (code: TestResult["errorCode"]): TestResult => ({ ok: false, errorCode: code, latencyMs: 5, authenticated: false, receivingData: null });

describe("lifecycle: derived summary", () => {
  it("walks NOT_CONFIGURED -> CONFIGURED -> AUTHENTICATION_PENDING -> AUTHENTICATED/CONNECTED -> RECEIVING_DATA, and every state is one of the twelve", () => {
    let d = D(); expect(deriveSummary(d, false)).toBe("NOT_CONFIGURED");
    d = { ...d, configState: "CONFIGURED" }; expect(deriveSummary(d, false)).toBe("CONFIGURED");
    d = onCredentialStored(d); expect(deriveSummary(d, false)).toBe("AUTHENTICATION_PENDING");
    d = onTestResult(d, ok({ receivingData: null })); expect(deriveSummary({ ...d, adminState: "ENABLED" }, false)).toBe("CONNECTED"); // authenticated and connected, data not measured
    d = onTestResult(d, ok()); expect(d.ingestionState).toBe("RECEIVING"); expect(deriveSummary({ ...d, adminState: "ENABLED" }, false)).toBe("RECEIVING_DATA");
    for (const s of [deriveSummary(D(), true), deriveSummary({ ...d, adminState: "DISABLED" }, false), deriveSummary({ ...d, qualityState: "DEGRADED", adminState: "ENABLED" }, false), deriveSummary({ ...d, ingestionState: "DELAYED", adminState: "ENABLED" }, false)]) expect(SUMMARY_STATES).toContain(s);
  });
  it("authentication, connectivity and ingestion are independent: a login without data is AUTHENTICATED/CONNECTED, never RECEIVING_DATA; a connected provider with no feed is never LIVE", () => {
    const d = onTestResult(onCredentialStored({ ...D(), configState: "CONFIGURED" }), ok({ receivingData: false }));
    expect(d).toMatchObject({ authState: "AUTHENTICATED", connectivityState: "CONNECTED", ingestionState: "NONE" }); const enabled = { ...d, adminState: "ENABLED" as const };
    expect(deriveSummary(enabled, false)).toBe("CONNECTED"); expect(provenanceFor("CONNECTED", enabled, {})).toBe("UNAVAILABLE");
  });
  it("failures map to the right dimension: auth failures need new credentials, expiry is EXPIRED, transient errors fail connectivity only, and a failed test always switches a bad credential off", () => {
    const base = onTestResult(onCredentialStored({ ...D(), configState: "CONFIGURED" }), ok()), on = { ...base, adminState: "ENABLED" as const };
    expect(onTestResult(on, bad("AUTH_FAILED"))).toMatchObject({ authState: "PENDING", connectivityState: "FAILED", adminState: "DISABLED", ingestionState: "NONE" });
    expect(deriveSummary(onTestResult(on, bad("CREDENTIAL_EXPIRED")), false)).toBe("EXPIRED");
    const transient = onTestResult(on, bad("RATE_LIMITED")); expect(transient).toMatchObject({ authState: "AUTHENTICATED", connectivityState: "FAILED", ingestionState: "DELAYED" }); expect(deriveSummary(transient, false)).toBe("FAILED");
    expect(deriveSummary(onTestResult(on, bad("TIMEOUT")), false)).toBe("FAILED");
  });
  it("credential store resets what was measured and switches off; revoke and disconnect clear everything; reconnect needs a new credential", () => {
    const live = { configState: "CONFIGURED" as const, authState: "AUTHENTICATED" as const, connectivityState: "CONNECTED" as const, ingestionState: "RECEIVING" as const, qualityState: "OK" as const, adminState: "ENABLED" as const };
    expect(onCredentialStored(live)).toMatchObject({ authState: "PENDING", connectivityState: "UNKNOWN", ingestionState: "NONE", qualityState: "UNKNOWN", adminState: "DISABLED" });
    expect(onCredentialsRevoked(live)).toMatchObject({ authState: "NONE", adminState: "DISABLED" }); expect(onDisconnected(live)).toMatchObject({ authState: "REVOKED", adminState: "DISABLED" }); expect(deriveSummary(onDisconnected(live), true)).toBe("DISCONNECTED");
    expect(onReconnected(onDisconnected(live))).toMatchObject({ authState: "NONE", connectivityState: "UNKNOWN", adminState: "DISABLED" });
  });
  it("enabling requires a proven connection", () => {
    expect(canEnable(D(), false)).toBe("NOT_CONFIGURED"); expect(canEnable({ ...D(), configState: "CONFIGURED" }, false)).toBe("TEST_REQUIRED"); expect(canEnable({ ...D(), configState: "CONFIGURED", authState: "AUTHENTICATED" }, false)).toBe("TEST_REQUIRED");
    expect(canEnable({ ...D(), configState: "CONFIGURED", authState: "AUTHENTICATED", connectivityState: "CONNECTED" }, false)).toBeNull(); expect(canEnable({ ...D(), configState: "CONFIGURED", authState: "AUTHENTICATED", connectivityState: "CONNECTED" }, true)).toBe("DISCONNECTED");
  });
});

describe("provenance: LIVE only for real, enabled, healthy data; a test provider is SIMULATED, never LIVE", () => {
  const full = { configState: "CONFIGURED" as const, authState: "AUTHENTICATED" as const, connectivityState: "CONNECTED" as const, ingestionState: "RECEIVING" as const, qualityState: "OK" as const, adminState: "ENABLED" as const };
  it("cases", () => {
    expect(provenanceFor("RECEIVING_DATA", full, {})).toBe("LIVE"); expect(provenanceFor("RECEIVING_DATA", full, { testOnly: true })).toBe("SIMULATED");
    expect(provenanceFor("RECEIVING_DATA", { ...full, adminState: "DISABLED" }, {})).toBe("UNAVAILABLE"); expect(provenanceFor("RECEIVING_DATA", { ...full, qualityState: "UNKNOWN" }, {})).toBe("UNAVAILABLE");
    expect(provenanceFor("DELAYED", { ...full, ingestionState: "DELAYED" }, {})).toBe("DELAYED"); for (const s of ["FAILED", "EXPIRED", "DISCONNECTED", "CONFIGURED", "AUTHENTICATED"] as const) expect(provenanceFor(s, full, {})).toBe("UNAVAILABLE");
  });
});

describe("configuration and secret validation", () => {
  it("accepts a complete config, flags an incomplete one, and refuses unknown keys, wrong types, bad patterns, control characters and secret fields in config", () => {
    expect(validateConfig(MOCK_MANIFEST, { label: "My test", mode: "healthy" })).toMatchObject({ ok: true, complete: true }); expect(validateConfig(MOCK_MANIFEST, {})).toMatchObject({ ok: true, complete: false });
    for (const c of [{ label: 5 }, { label: "bad/chars" }, { label: "x".repeat(61) }, { label: "ok", mode: "turbo" }, { label: "ok", extra: 1 }, { label: "ok", api_key: "valid-key-1234" }, { label: "line\nbreak" }, [], null, "x"]) expect(validateConfig(MOCK_MANIFEST, c).ok, JSON.stringify(c)).toBe(false);
    expect(JSON.stringify((validateConfig(MOCK_MANIFEST, { api_key: "valid-key-SECRETVALUE" }) as { reasons: string[] }).reasons)).not.toContain("SECRETVALUE"); // reasons never echo values
  });
  it("secret validation: exactly the secret fields, required present, strings of bounded length without whitespace or control characters", () => {
    expect(validateSecret(MOCK_MANIFEST, { api_key: "valid-key-1234" })).toMatchObject({ ok: true });
    for (const s of [{}, { api_key: "abc" }, { api_key: "has space in it" }, { api_key: "x".repeat(129) }, { api_key: 12345678 }, { api_key: "valid-key-1234", label: "x" }, { api_key: "valid\nkey-1234" }, [], null]) expect(validateSecret(MOCK_MANIFEST, s).ok, JSON.stringify(s)).toBe(false);
    expect(JSON.stringify((validateSecret(MOCK_MANIFEST, { api_key: "bad key SECRETVALUE" }) as { reasons: string[] }).reasons)).not.toContain("SECRETVALUE");
  });
});

describe("the test provider and the catalogue", () => {
  const run = (key: string, mode: string = "healthy") => mockAdapter.test({ config: { label: "x", mode }, secret: { api_key: key }, now: () => new Date(), signal: new AbortController().signal });
  it("is deterministic by key prefix: success with data, success without data, expired, rate limited, rejected", async () => {
    expect(await run("valid-key-1")).toMatchObject({ ok: true, authenticated: true, receivingData: true }); expect(await run("valid-key-1", "no-data")).toMatchObject({ ok: true, authenticated: true, receivingData: false });
    expect(await run("expired-1234")).toMatchObject({ ok: false, errorCode: "CREDENTIAL_EXPIRED" }); expect(await run("ratelimit-1")).toMatchObject({ ok: false, errorCode: "RATE_LIMITED" }); expect(await run("whatever-1")).toMatchObject({ ok: false, errorCode: "AUTH_FAILED", authenticated: false });
  });
  it("the test provider is offered ONLY when the deployment opts in; registry-derived entries are STATUS_ONLY with external steps and never a form; every entry states licensing honestly", () => {
    const off = buildCatalogue({}), on = buildCatalogue({ TWINS_INTEGRATIONS_TEST_PROVIDER: "true" });
    expect(off.manifests.some((m) => m.id === "mock-test")).toBe(false); expect(on.manifests.some((m) => m.id === "mock-test")).toBe(true); expect(off.adapters.size).toBe(0);
    for (const m of off.manifests) { expect(m.hubSupport, m.id).toBe("STATUS_ONLY"); expect(m.fields, m.id).toEqual([]); expect(m.externalSteps?.length ?? 0, m.id).toBeGreaterThan(0); expect(m.licensingNote.length, m.id).toBeGreaterThan(10); }
    expect(off.manifests.length).toBe(11); // + telegram-user-capture (3 Dec 2026: TDLib capture shown apart from the Bot API webhook) expect(off.manifests.find((m) => m.id === "kite-market-data")?.externalSteps?.join(" ")).toMatch(/kite-login/);
  });
});

describe("SSRF guard", () => {
  it("accepts a public https URL and refuses everything else: http, credentials in the URL, odd ports, local names, private/loopback/link-local/metadata/CGNAT addresses (including mapped IPv6), allow-list misses", () => {
    expect(assertSafeUrl("https://api.example.com/path?x=1").hostname).toBe("api.example.com");
    const code = (u: string, o?: { allowedHosts?: string[] }): string => { try { assertSafeUrl(u, o); return "ok"; } catch (e) { return e instanceof UnsafeUrlError ? e.code : "OTHER"; } };
    expect(code("http://api.example.com")).toBe("NOT_HTTPS"); expect(code("ftp://x.com")).toBe("NOT_HTTPS"); expect(code("https://user:pw@api.example.com")).toBe("HAS_CREDENTIALS"); expect(code("https://api.example.com:8443")).toBe("BAD_PORT"); expect(code("not a url")).toBe("BAD_URL");
    for (const h of ["localhost", "foo.localhost", "db.internal", "printer.local", "metadata.google.internal", "box.lan"]) expect(code(`https://${h}/`), h).toBe("LOCAL_NAME");
    for (const ip of ["127.0.0.1", "10.0.0.5", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "0.0.0.0", "100.64.0.1", "224.0.0.1", "[::1]", "[fc00::1]", "[fe80::1]", "[::ffff:127.0.0.1]", "[::ffff:a9fe:a9fe]"]) expect(code(`https://${ip}/`), ip).toBe("PRIVATE_ADDRESS");
    expect(code("https://2130706433/")).toBe("PRIVATE_ADDRESS"); expect(code("https://8.8.8.8/")).toBe("ok"); expect(code("https://api.example.com", { allowedHosts: ["other.example.com"] })).toBe("HOST_NOT_ALLOWED"); expect(code("https://api.example.com", { allowedHosts: ["api.example.com"] })).toBe("ok");
  });
  it("a name that resolves to ANY private address is refused (DNS rebinding), unresolvable names are refused, public resolution passes", async () => {
    const mk = (...a: string[]) => async () => a.map((address) => ({ address })), code = async (l: () => Promise<Array<{ address: string }>>): Promise<string> => { try { await assertPublicResolution("x.example.com", l); return "ok"; } catch (e) { return e instanceof UnsafeUrlError ? e.code : "OTHER"; } };
    expect(await code(mk("93.184.216.34"))).toBe("ok"); expect(await code(mk("93.184.216.34", "10.0.0.1"))).toBe("PRIVATE_ADDRESS"); expect(await code(mk("169.254.169.254"))).toBe("PRIVATE_ADDRESS"); expect(await code(mk())).toBe("UNRESOLVABLE"); expect(await code(async () => { throw new Error("nx"); })).toBe("UNRESOLVABLE");
    expect(isNonPublicAddress("8.8.8.8")).toBe(false); expect(isNonPublicAddress("2606:4700::1111")).toBe(false); expect(isNonPublicAddress("garbage")).toBe(true);
  });
});
