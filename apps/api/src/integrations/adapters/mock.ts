import type { ProviderAdapter, ProviderManifest, TestContext, TestResult } from "../contract.js";

/**
 * A TEST-ONLY provider used to exercise the whole control plane (configuration, credentials, test, lifecycle) without any external service. It is never offered unless the deployment opts in
 * (TWINS_INTEGRATIONS_TEST_PROVIDER=true), its data is always labelled SIMULATED, and its behaviour is a pure function of the secret's prefix so tests are deterministic. It contacts nothing.
 */
export const MOCK_MANIFEST: ProviderManifest = {
  id: "mock-test", version: "1", name: "Test provider (simulated)", category: "TEST", classification: "TEST_ONLY", hubSupport: "FULL", authMethod: "API_KEY", testOnly: true,
  docUrl: null, summary: "A simulated provider that lets you walk the whole connection lifecycle without any external service. Its data is never real.",
  fields: [
    { key: "label", label: "Connection label", type: "string", required: true, secret: false, pattern: "[A-Za-z0-9 _.-]{1,60}", maxLength: 60, help: "A name for this test connection." },
    { key: "mode", label: "Behaviour", type: "enum", required: false, secret: false, enumValues: ["healthy", "no-data"], help: "healthy: authenticates and delivers simulated data. no-data: authenticates but delivers nothing." },
    { key: "api_key", label: "API key", type: "string", required: true, secret: true, maxLength: 128, help: "Use valid-key-… to succeed, expired-… to simulate an expired key, ratelimit-… for a rate limit, slow-… for a timeout. Anything else fails authentication." },
  ],
  capabilities: ["API_KEY", "TEST_CONNECTION", "DISCONNECT", "CREDENTIAL_ROTATION"], licensingNote: "Test double: no licence, no cost, no real data.",
};
export const mockAdapter: ProviderAdapter = {
  manifest: MOCK_MANIFEST,
  async test(ctx: TestContext): Promise<TestResult> {
    const key = ctx.secret["api_key"] ?? "", ms = 5, fail = (errorCode: NonNullable<TestResult["errorCode"]>): TestResult => ({ ok: false, errorCode, latencyMs: ms, authenticated: false, receivingData: null });
    if (key.startsWith("valid-key")) return { ok: true, errorCode: null, latencyMs: ms, authenticated: true, receivingData: ctx.config["mode"] === "no-data" ? false : true };
    if (key.startsWith("expired")) return fail("CREDENTIAL_EXPIRED");
    if (key.startsWith("ratelimit")) return fail("RATE_LIMITED");
    if (key.startsWith("slow")) return new Promise((_, reject) => { ctx.signal.addEventListener("abort", () => reject(new Error("aborted"))); setTimeout(() => reject(new Error("never")), 60_000); });
    return fail("AUTH_FAILED");
  },
};
