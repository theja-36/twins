/**
 * AI-06 (Phase C): one budget authority. A real model can be called ONLY through apps/api/src/ai/aiService.ts, which reserves the worst case in the database
 * (reserveAiBudgetPolicy -> twins_ai_reserve_policy, the D50 $10 monthly hard stop) before the call. This test fails when:
 *  - production code imports the package gateway (`createAiGateway`, packages/ai: fixture-only, a per-day sum, no database reservation);
 *  - the raw OpenRouter client is created outside its two reviewed users (aiService: completions; the Hub adapter: the key check only);
 *  - anything but aiService calls a completion, or aiService's completion call no longer follows its reservation;
 *  - production code names a model API endpoint outside the reviewed client.
 * And at run time the package gateway refuses any provider that is not a FIXTURE.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createAiGateway, FixtureLlmProvider, LiveProviderRefused, MemoryUsageSink, PromptRegistry, type LlmProvider } from "../../../packages/ai/src/index";

const PRODUCTION_ROOTS = ["apps/", "packages/", "services/", "scripts/", "frontend/src/", "tools/"];
const isTest = (f: string): boolean => /(^|\/)(tests?|__tests__|e2e)\//.test(f) || /\.(test|spec)\.[cm]?[jt]sx?$/.test(f) || /(^|\/)test_[^/]+\.py$/.test(f);
const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
  .split("\n")
  .filter((f) => PRODUCTION_ROOTS.some((r) => f.startsWith(r)) && /\.(ts|tsx|js|mjs|cjs|py)$/.test(f) && !/(^|\/)(dist|node_modules|\.next|build)\//.test(f) && !isTest(f));
const read = (f: string): string => { try { return readFileSync(f, "utf8"); } catch { return ""; } };
const using = (re: RegExp): string[] => files.filter((f) => re.test(read(f))).sort();

describe("AI-06: the package gateway is fenced off from production", () => {
  it("scans a real file set", () => {
    expect(files.length).toBeGreaterThan(200);
    expect(files).toContain("apps/api/src/ai/aiService.ts");
  });
  it("no production code outside packages/ai creates the package gateway", () => {
    expect(using(/\bcreateAiGateway\b/).filter((f) => !f.startsWith("packages/ai/src/"))).toEqual([]);
  });
  it("the raw OpenRouter client is created only by its two reviewed users", () => {
    expect(using(/\bcreateOpenRouterClient\b/)).toEqual(["apps/api/src/ai/aiService.ts", "apps/api/src/ai/openrouter.ts", "apps/api/src/integrations/adapters/aiProviders.ts"]);
  });
  it("only aiService asks for a completion, and only after its database reservation", () => {
    expect(read("apps/api/src/integrations/adapters/aiProviders.ts")).not.toMatch(/\.complete\(/);
    const svc = read("apps/api/src/ai/aiService.ts");
    const reserve = svc.indexOf("reserveAiBudgetPolicy(this.d.db"), complete = svc.indexOf("this.or.complete(");
    expect(reserve).toBeGreaterThan(0);
    expect(complete).toBeGreaterThan(reserve);
    expect(svc.indexOf("this.or.complete(", complete + 1)).toBe(-1); // exactly one completion call
  });
  it("no production code names a model API endpoint outside the reviewed client", () => {
    expect(using(/\/chat\/completions|\/v1\/messages\b|\/v1\/completions\b/)).toEqual(["apps/api/src/ai/openrouter.ts"]);
    expect(using(/api\.openai\.com|api\.anthropic\.com|generativelanguage\.googleapis\.com|api\.mistral\.ai|api\.cohere\.(?:ai|com)|api\.groq\.com|api\.together\.xyz/)).toEqual([]);
  });
});

describe("AI-06: the package gateway refuses a live provider at run time", () => {
  const prompts = new PromptRegistry();
  const base = { routes: {}, prompts, prices: {}, dailyBudgetUsd: 1, usage: new MemoryUsageSink() };
  it("a FIXTURE provider is accepted", () => {
    expect(() => createAiGateway({ ...base, providers: { f: new FixtureLlmProvider("f", () => "{}", ["m"]) } })).not.toThrow();
  });
  it("a LIVE provider, or one that cannot say, is refused before anything runs", () => {
    const live: LlmProvider = { name: "or", capabilities: () => ({ name: "or", source: "LIVE", models: ["m"], structuredOutput: true, maxContextTokens: 1 }), complete: async () => { throw new Error("must never be called"); } };
    const broken: LlmProvider = { name: "x", capabilities: () => { throw new Error("no"); }, complete: async () => { throw new Error("never"); } };
    expect(() => createAiGateway({ ...base, providers: { or: live } })).toThrow(LiveProviderRefused);
    expect(() => createAiGateway({ ...base, providers: { x: broken } })).toThrow(LiveProviderRefused);
  });
});
