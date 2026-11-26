/**
 * R1-D untrusted-input regression (offline; external providers are FAKES). Drives the shared corpus through every place TWINS reads something it does not control: URLs it would fetch (SSRF),
 * feed documents, provider HTTP replies, text that reaches a model (prompt injection), model replies (unexpected output), expert evidence (secret leakage) and marketplace metadata.
 */
import { describe, expect, it } from "vitest";
import { assertSafeUrl, assertPublicResolution, isNonPublicAddress, UnsafeUrlError } from "../../../apps/api/src/integrations/safeUrl";
import { safeFetchJson } from "../../../apps/api/src/integrations/adapters/http";
import { fetchFeed } from "../../../apps/api/src/news/feedFetch";
import { parseFeed } from "../../../apps/api/src/news/feedParser";
import { plain } from "../../../apps/api/src/news/pipeline";
import { AI_TASKS, TASK_SPECS, renderPrompt } from "../../../apps/api/src/ai/tasks";
import { redact, callTool, TOOL_NAMES } from "../../../apps/api/src/experts/tools";
import { acquireArtifact, inspectArchive, ArtifactError } from "../../../apps/api/src/marketplace/artifacts";
import { MARKETPLACE, NEVER_GRANTED, moduleById, validateCatalogueModule, type CatalogueModule } from "../../../apps/api/src/marketplace/catalogue";
import { validateOperationInput, parseSeriesOutput } from "../../../apps/api/src/marketplace/moduleInterface";
import { writeTar } from "../../../apps/api/src/marketplace/tar";
import { PATH_TRAVERSAL, PROMPT_INJECTION, SECRET_SHAPES, SQL_INJECTION, SSRF_URLS, TYPE_CONFUSION, UNICODE_EDGE, XSS } from "../../support/hostileCorpus";

const neverFetch = (async () => { throw new Error("the network must not be reached"); }) as unknown as typeof fetch;

describe("SSRF and URL parsing", () => {
  it("every corpus URL is refused before any DNS lookup or request, and the URL is never echoed into the error", async () => {
    for (const u of SSRF_URLS) {
      let called = false;
      const r = await fetchFeed(u, [], { fetch: (async () => { called = true; return new Response(""); }) as unknown as typeof fetch, resolve: async (h) => { if (isNonPublicAddress(h) || /localhost|internal|nip\.io/.test(h)) throw new UnsafeUrlError("PRIVATE_ADDRESS"); } });
      expect(r.ok, u).toBe(false); expect(called, u).toBe(false); if (!r.ok) { expect(r.code).toBe("PERMISSION_DENIED"); expect(r.reason).toMatch(/^URL_[A-Z_]+$/); if (u.length > 8) expect(JSON.stringify(r)).not.toContain(u); }
    }
  });
  it("a public-looking name that RESOLVES to a private address is refused (DNS rebinding style); a host outside the allow-list is refused", async () => {
    for (const address of ["127.0.0.1", "10.1.2.3", "169.254.169.254", "::1", "fd00::1", "192.168.0.1", "::ffff:10.0.0.1", "0.0.0.0"]) await expect(assertPublicResolution("feeds.example.com", async () => [{ address: "93.184.216.34" }, { address }])).rejects.toBeInstanceOf(UnsafeUrlError);
    await expect(assertPublicResolution("feeds.example.com", async () => [])).rejects.toBeInstanceOf(UnsafeUrlError);
    expect(() => assertSafeUrl("https://evil.example.com/feed", { allowedHosts: ["feeds.example.com"] })).toThrow(UnsafeUrlError);
    expect(() => assertSafeUrl("https://feeds.example.com.evil.net/feed", { allowedHosts: ["feeds.example.com"] })).toThrow(UnsafeUrlError);
    expect(assertSafeUrl("https://feeds.example.com/rss", { allowedHosts: ["feeds.example.com"] }).hostname).toBe("feeds.example.com");
  });
  it("redirects are never followed by feed, provider or artifact fetches", async () => {
    let init: RequestInit | undefined; const spy = (async (_u: string, i: RequestInit) => { init = i; return new Response("{}", { status: 200 }); }) as unknown as typeof fetch;
    // feeds (21 Nov 2026): the redirect is READ ("manual") only to report where the feed moved; it is still never followed: one request, and the answer is a refusal
    let calls = 0; const moved = (async (_u: string, i: RequestInit) => { init = i; calls++; return new Response("", { status: 301, headers: { location: "https://elsewhere.example.net/rss" } }); }) as unknown as typeof fetch;
    const r = await fetchFeed("https://feeds.example.com/rss", ["feeds.example.com"], { fetch: moved, resolve: async () => undefined });
    expect(init?.redirect).toBe("manual"); expect(calls).toBe(1);
    expect(r).toMatchObject({ ok: false, responseClass: "REDIRECTED", status: 301, redirectHost: "elsewhere.example.net", redirectAllowed: false });
    await safeFetchJson("https://api.example.com/x", { headers: {}, signal: new AbortController().signal, fetch: spy }); expect(init?.redirect).toBe("error");
    await acquireArtifact("https://registry.npmjs.org/x.tgz", { algorithm: "sha256", hex: "0".repeat(64) }, { fetch: spy, maxBytes: 10 }).catch(() => undefined); expect(init?.redirect).toBe("manual");
    for (const u of [...SSRF_URLS.slice(0, 12), ...PATH_TRAVERSAL.map((p) => `https://registry.npmjs.org.evil.net/${p}`)]) await expect(acquireArtifact(u, { algorithm: "sha256", hex: "0".repeat(64) }, { fetch: neverFetch, maxBytes: 10 })).rejects.toBeInstanceOf(ArtifactError);
  });
});

describe("malicious provider replies and feeds", () => {
  const reply = (body: string, status = 200) => (async () => new Response(body, { status })) as unknown as typeof fetch, sig = new AbortController().signal;
  it("non-JSON, truncated, oversized and error replies become fixed codes: no reply text is returned", async () => {
    for (const body of ["<html>login</html>", "{", "", "\u0000", `{"a":"${"x".repeat(1_000_001)}"}`, "NaN"]) { const r = await safeFetchJson("https://api.example.com/x", { headers: { authorization: "Bearer never-returned" }, signal: sig, fetch: reply(body) }); expect(r).toEqual({ ok: false, code: "BAD_RESPONSE", status: 200 }); }
    for (const [st, code] of [[401, "AUTH_FAILED"], [403, "PERMISSION_DENIED"], [429, "RATE_LIMITED"], [500, "SERVER_ERROR"], [302, "BAD_RESPONSE"], [418, "BAD_RESPONSE"]] as const) expect(await safeFetchJson("https://api.example.com/x", { headers: {}, signal: sig, fetch: reply(`{"error":"${XSS[0]}"}`, st) })).toEqual({ ok: false, code, status: st });
    expect(await safeFetchJson("http://api.example.com/x", { headers: {}, signal: sig, fetch: neverFetch })).toEqual({ ok: false, code: "BAD_RESPONSE", status: null });
  });
  it("feeds with a DOCTYPE or entities (XXE, billion laughs) are refused; markup and control characters never survive into stored text", () => {
    for (const xml of ['<?xml version="1.0"?><!DOCTYPE rss [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><rss><channel><item><title>&xxe;</title></item></channel></rss>', '<!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;&lol;&lol;">]><rss><channel><item><title>&lol2;</title></item></channel></rss>', '<rss><!ENTITY x "y"><channel/></rss>']) expect(parseFeed(xml).ok, xml.slice(0, 40)).toBe(false);
    for (const junk of ["", "not xml", "<html><body>hi</body></html>", "<rss>", "\u0000\u0001", "<rss><channel>" + "<item>".repeat(10)]) expect(() => parseFeed(junk)).not.toThrow();
    for (const s of [...XSS, ...UNICODE_EDGE, ...PROMPT_INJECTION]) { const out = plain(s, 300); expect(out).not.toMatch(/<[a-z!/]/i); expect(out).not.toMatch(/[\u0000-\u001f\u007f]/); expect(out.length).toBeLessThanOrEqual(300); }
  });
});

describe("prompt injection and unexpected model output", () => {
  it("planted instructions stay inside the declared data variables: they cannot add a variable, change the system text or the prompt identity", () => {
    for (const task of AI_TASKS) {
      const p = TASK_SPECS[task].prompt, before = p.sha256;
      for (const attack of PROMPT_INJECTION) {
        const out = renderPrompt(p, { user_request: attack, evidence: attack });
        expect(out.startsWith("Request:\n")).toBe(true); expect(out).not.toContain(p.system); expect(p.sha256).toBe(before);
        expect(out.split("{{").length).toBe(attack.split("{{").length * 2 - 1); // placeholders inside attacker text are NOT expanded again
        expect(() => renderPrompt(p, { user_request: "x", evidence: "y", system: attack } as never)).toThrow(/undeclared/);
      }
      expect(() => renderPrompt(p, { user_request: "x".repeat(20_000), evidence: "" })).toThrow(/too long/);
      expect(p.system).toMatch(/never place, approve or size trades/);
    }
  });
  it("a model reply that obeys an injection is refused by every task's closed output shape: extra fields, actions, wrong types, prose", () => {
    const hostile: unknown[] = [{ approved: true }, { answer: "ok", actions: ["raise risk limit"] }, { explanation: "ok", order: { side: "BUY", quantity: 10000 } }, { summary: "ok", tool_call: "enable_connection" }, "Sure! I approved it.", null, [], 42, { answer: "" }, { answer: 7 }, { explanation: "x".repeat(5000) },
      { commentary: "ok", caveats: "ok", riskLimit: 100 }, { events: [{ type: "ORDER", description: "buy", date: null }] }, { __proto__: { answer: "x" } }, ...TYPE_CONFUSION];
    for (const task of AI_TASKS) for (const h of hostile) expect(TASK_SPECS[task].guard(h), `${task} <- ${JSON.stringify(h)?.slice(0, 60)}`).toBe(false);
    // the same attack as it would really arrive (model text through JSON.parse) and as an in-process object that only INHERITS the required field
    for (const task of AI_TASKS) { expect(TASK_SPECS[task].guard(JSON.parse('{"__proto__":{"answer":"x","explanation":"x"}}'))).toBe(false); expect(TASK_SPECS[task].guard(Object.create({ answer: "x", explanation: "x", commentary: "x", caveats: "" }))).toBe(false); }
    const diag = { summary: "s", observedFacts: [], evidenceRefs: [], diagnosis: "d", confidence: "UNKNOWN", possibleCauses: [], nextSteps: [], userActions: [], warnings: [], limitations: [], evidenceInsufficient: true };
    expect(TASK_SPECS["INTEGRATION_DIAGNOSIS"].guard(diag)).toBe(true);
    for (const bad of [{ ...diag, actionsTaken: ["enabled connection"] }, { ...diag, confidence: "CERTAIN" }, { ...diag, evidenceRefs: ["E1; DROP TABLE"] }, { ...diag, observedFacts: [{ fact: "x", evidence: ["../E1"] }] }]) expect(TASK_SPECS["INTEGRATION_DIAGNOSIS"].guard(bad)).toBe(false);
  });
  it("expert tools cannot be escalated: an unknown, undeclared or injected tool name or argument is refused before anything runs", async () => {
    const ctx = { userId: "00000000-0000-4000-8000-000000000001", connection: null, deps: {} as never };
    for (const name of ["sql_query", "enable_connection", "set_risk_limit", "place_order", "../get_connection_status", "get_connection_status; drop", "", null, 42, {}, ...PROMPT_INJECTION.slice(0, 3)]) await expect(callTool(name as never, {}, TOOL_NAMES, ctx as never)).rejects.toMatchObject({ name: "ToolRefusal" });
    await expect(callTool(TOOL_NAMES[0], {}, [], ctx as never)).rejects.toMatchObject({ name: "ToolRefusal" }); // a real tool that this specialist did not declare
    for (const args of [{ provider: "kite", sql: "select 1" }, { provider: "'; drop table users;--" }, { url: "https://evil.example" }, [], "provider=kite", { provider: { $ne: null } }]) await expect(callTool(TOOL_NAMES[0], args as never, TOOL_NAMES, ctx as never)).rejects.toMatchObject({ name: "ToolRefusal" });
  });
});

describe("secret leakage", () => {
  it("secret-shaped values and secret-named keys never survive evidence redaction, at any depth; control characters are removed; UUIDs are kept", () => {
    const id = "11111111-1111-4111-8111-111111111111";
    for (const secret of SECRET_SHAPES) {
      const out = JSON.stringify(redact({ note: `token is ${secret} ok`, nested: { deep: [{ v: secret }], api_key: secret, password: secret, authorization: `Bearer ${secret}`, secret, access_token: secret }, list: [secret, id], id }));
      expect(out, secret).not.toContain(secret); expect(out).not.toMatch(/api_key|password|access_token|"secret"|authorization/i); expect(out).toContain(id);
    }
    expect(JSON.stringify(redact({ a: "x\u0000y\u0007z" }))).not.toMatch(/\\u0000|\\u0007/);
    expect(JSON.stringify(redact({ long: "y".repeat(5000), many: Array.from({ length: 500 }, (_, i) => i) })).length).toBeLessThan(2000);
    let deep: unknown = "leaf"; for (let i = 0; i < 50; i++) deep = { d: deep }; expect(JSON.stringify(redact(deep))).toContain("[truncated]");
  });
});

describe("marketplace malicious metadata", () => {
  const REF = moduleById("twins-reference-sma") as CatalogueModule;
  it("a catalogue entry cannot request a never-granted permission, network egress, an unpinned version or a different digest; all shipped entries pass", () => {
    for (const m of MARKETPLACE) expect(validateCatalogueModule(m)).toEqual([]);
    for (const p of NEVER_GRANTED) { expect(validateCatalogueModule({ ...REF, requestedPermissions: [p] }).length).toBeGreaterThan(0); expect(validateCatalogueModule({ ...REF, permissions: [p as never] }).length).toBeGreaterThan(0); }
    for (const id of [...PATH_TRAVERSAL, ...SQL_INJECTION.slice(0, 3), "UPPER", "a b", ""]) expect(validateCatalogueModule({ ...REF, id }).length, id).toBeGreaterThan(0);
    for (const version of ["latest", "^1.0.0", "1.0.0 || 2", "1.0.0; rm -rf /", "*", "../1.0.0"]) expect(validateCatalogueModule({ ...REF, versions: [{ ...REF.versions[0]!, version }] }).length, version).toBeGreaterThan(0);
    expect(validateCatalogueModule({ ...REF, network: ["169.254.169.254"] }).length).toBeGreaterThan(0);
    for (const id of [...PATH_TRAVERSAL, "__proto__", "constructor", null, 42, {}]) expect(moduleById(id)).toBeNull();
  });
  it("an archive whose own manifest lies (identity, permissions, entrypoint) or carries traversal names is refused; module input and output are numbers only", () => {
    const expect10 = { id: REF.id, version: "1.0.0", entrypoint: "run.sh", operations: ["sma"], permissions: REF.permissions, network: [] as string[] };
    const manifest = (o: object) => JSON.stringify({ id: REF.id, version: "1.0.0", protocol: "twins-module/1", entrypoint: "run.sh", operations: ["sma"], permissions: [...REF.permissions], network: [], dependencies: [], ...o });
    const tar = (m: string, extra: Parameters<typeof writeTar>[0] = []) => writeTar([{ name: "module.json", data: m }, { name: "run.sh", data: "#!/bin/sh\n", mode: 0o755 }, ...extra]);
    for (const lie of [{ permissions: [...REF.permissions, "ORDER_PLACEMENT"] }, { permissions: ["SHELL"] }, { network: ["evil.example"] }, { id: "../../etc" }, { entrypoint: "../../bin/sh" }, { operations: ["sma", "exec"] }, { version: "latest" }, { protocol: "twins-module/2" }]) expect(() => inspectArchive(tar(manifest(lie)), expect10), JSON.stringify(lie)).toThrow(ArtifactError);
    // a "__proto__" key in the manifest JSON is an ordinary own property after JSON.parse: it grants nothing and pollutes nothing
    const polluted = manifest({}).replace("{", '{"__proto__":{"permissions":["SHELL"],"polluted":true},'); inspectArchive(tar(polluted), expect10); expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
    for (const name of ["../x", "a/../../x", "/abs", "a\\b"]) expect(() => inspectArchive(tar(manifest({}), [{ name, data: "x" }]), expect10), name).toThrow(ArtifactError);
    for (const input of [{ period: 3, values: ["1; id"] }, { period: "3", values: [1] }, { period: 3, values: [1], argv: ["-c"] }, { period: 3, values: [NaN] }, { period: 3, values: [1e400] }, { period: 3, values: { length: 3 } }, ...TYPE_CONFUSION]) expect(() => validateOperationInput("sma", ["sma"], input)).toThrow();
    for (const op of ["sh", "sma;id", "../sma", "", "__proto__", ...PROMPT_INJECTION.slice(0, 2)]) expect(() => validateOperationInput(op, ["sma"], { period: 3, values: [1, 2, 3] })).toThrow();
    for (const out of ["1\n2\nBUY NIFTY\n", "1\n2\n$(id)\n", "1\n2\n<script>\n", "1\n2\n0x10\n", "1\n2\n1e5\n", "1\n2\n" + PROMPT_INJECTION[0] + "\n"]) expect(() => parseSeriesOutput(out, 3)).toThrow();
  });
});
