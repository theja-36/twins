/** Stage 10.7: Integration Expert framework without a database: contract validation, the tool allow-list (unknown, disallowed and malformed calls refused), redaction, and static guards against state-changing or unsafe capabilities. */
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EXPERT_AGENTS, agentById, validateAgent, type ExpertAgent } from "../../../apps/api/src/experts/registry";
import { TOOLS, TOOL_NAMES, ToolRefusal, callTool, redact, type ToolContext } from "../../../apps/api/src/experts/tools";
import { TASK_SPECS } from "../../../apps/api/src/ai/tasks";

const ctx = { userId: "00000000-0000-4000-8000-000000000001", connection: null, deps: { db: {} as never, catalogue: { manifests: [{ id: "kite", name: "Kite", category: "MARKET_DATA", hubSupport: "FULL", authMethod: "API_KEY_SECRET", capabilities: ["API_KEY"], fields: [{ key: "api_key", required: true, secret: true }], licensingNote: "x" }], adapters: new Map() } as never, platformStatus: async () => ({ providers: [], generatedAt: "", counts: {}, grantsApproval: false }) as never } } as ToolContext;
const refused = async (p: Promise<unknown>, code: string) => { await expect(p).rejects.toBeInstanceOf(ToolRefusal); await expect(p).rejects.toMatchObject({ code }); };

describe("contract and registry", () => {
  it("twelve specialists, all valid; only providers with an adapter are AVAILABLE; ids are unique", () => {
    expect(EXPERT_AGENTS).toHaveLength(12); for (const a of EXPERT_AGENTS) expect(validateAgent(a), a.id).toEqual([]); expect(new Set(EXPERT_AGENTS.map((a) => a.id)).size).toBe(12);
    expect(EXPERT_AGENTS.filter((a) => a.availability === "NOT_IMPLEMENTED").map((a) => a.id).sort()).toEqual(["notification-expert", "upstox-expert"]); expect(agentById("nope")).toBeUndefined(); expect(agentById(42)).toBeUndefined();
  });
  it("a contract naming an unknown tool, another task, unbounded limits, a bad version, or an available agent without tools is refused", () => {
    const k = agentById("kite-expert") as ExpertAgent;
    expect(validateAgent({ ...k, tools: [{ tool: "run_sql" }] })).toContain("unknown tool run_sql"); expect(validateAgent({ ...k, tasks: ["GENERAL_ASSISTANT"] as never })).toContain("unsupported task");
    expect(validateAgent({ ...k, limits: { ...k.limits, maxEvidenceChars: 100000 } })).toContain("limits out of bounds"); expect(validateAgent({ ...k, version: "v1" })).toContain("bad version"); expect(validateAgent({ ...k, tools: [] })).toContain("an available agent needs tools");
  });
  it("the diagnosis output is closed: extra fields, unknown confidence labels, malformed evidence ids and over-long text are refused", () => {
    const g = TASK_SPECS.INTEGRATION_DIAGNOSIS.guard, ok = { summary: "s", observedFacts: [{ fact: "f", evidence: ["E1"] }], evidenceRefs: ["E1"], diagnosis: "d", confidence: "LIKELY", possibleCauses: [{ cause: "c", likelihood: "POSSIBLE" }], nextSteps: ["n"], userActions: ["u"], warnings: [], limitations: ["l"], evidenceInsufficient: false };
    expect(g(ok)).toBe(true); expect(g({ ...ok, actionsTaken: ["x"] })).toBe(false); expect(g({ ...ok, confidence: "CERTAIN" })).toBe(false); expect(g({ ...ok, evidenceRefs: ["DROP TABLE"] })).toBe(false); expect(g({ ...ok, possibleCauses: [{ cause: "c", likelihood: "VERIFIED" }] })).toBe(false); expect(g({ ...ok, summary: "s".repeat(801) })).toBe(false); expect(g({ ...ok, score: 0.97 })).toBe(false);
  });
});

describe("tool governance", () => {
  it("only declared, allow-listed tools with exactly their argument run; everything else is refused before any read", async () => {
    await refused(callTool("run_sql", {}, ["run_sql"], ctx), "UNKNOWN_TOOL"); for (const t of ["http_get", "fetch_url", "exec", "shell", "read_file", "get_credential", "get_secret", "enable_connection", "approve_model", "register_webhook", "place_order", "set_budget"]) await refused(callTool(t, {}, [t], ctx), "UNKNOWN_TOOL");
    await refused(callTool("get_provider_capabilities", { provider: "kite" }, ["get_connection_status"], ctx), "TOOL_NOT_ALLOWED");
    for (const args of [{ provider: "https://evil.example" }, { provider: "kite", url: "https://evil.example" }, { provider: "kite", sql: "select 1" }, { provider: "kite; drop table users" }, [], "x", {}]) await refused(callTool("get_provider_capabilities", args, ["get_provider_capabilities"], ctx), "INVALID_ARGUMENTS");
    await refused(callTool("get_ai_routing", { provider: "kite" }, ["get_ai_routing"], ctx), "INVALID_ARGUMENTS");
    const r = await callTool("get_provider_capabilities", { provider: "kite" }, ["get_provider_capabilities"], ctx); expect(r).toMatchObject({ ok: true, count: 1 }); expect(JSON.stringify(r.data)).not.toMatch(/value/);
    expect(await callTool("get_health_history", {}, ["get_health_history"], ctx)).toMatchObject({ ok: true, data: null, missing: expect.stringMatching(/^NO_CONNECTION/) });
  });
  it("every tool is read-only, and no tool name or module can change state, run code, reach the network or read secrets", () => {
    for (const t of TOOLS.values()) { expect(t.readOnly).toBe(true); expect(t.name).toMatch(/^get_[a-z_]+$/); } expect(TOOL_NAMES).toHaveLength(17);
    for (const f of readdirSync(new URL("../../../apps/api/src/experts/", import.meta.url))) {
      const src = readFileSync(new URL(`../../../apps/api/src/experts/${f}`, import.meta.url), "utf8");
      for (const m of src.matchAll(/from "([^"]+)"/g)) expect(m[1], `${f}: ${m[1]}`).not.toMatch(/execution|decision|risk|planning|paper|orders|stop-loss|child_process|node:fs|node:net|node:http|undici|adapters\/(kite|dhan|apify|telegramBot|aiProviders)|secretCipher/);
      expect(src, f).not.toMatch(/\bfetch\(|createAiClient|cipher\.open|updateIntegrationInstance|setAiModel|updateAiRoute|reserveAiBudget\(|requestApproval|decideApproval|startCollectionRun|saveTelegramWebhookSecret|appendIntegrationCredential|\beval\(|new Function/);
    }
  });
  it("redaction drops secret-named fields and masks secret-shaped values, keeps UUIDs, strips control characters and bounds sizes", () => {
    const id = "6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b";
    const r = redact({ apiKey: "x", api_key: "x", secretEnvelope: "x", bot_token: "x", token: "x", maxOutputTokens: 400, inputTokens: 5, publicRef: "x", note: `use sk-or-${"a".repeat(30)} and 123456789:${"B".repeat(35)} and acc_${"0f".repeat(16)} for ${id}\u0000!`, list: Array.from({ length: 40 }, (_, i) => i), long: "y".repeat(500) }) as Record<string, unknown>;
    expect(Object.keys(r).sort()).toEqual(["inputTokens", "list", "long", "maxOutputTokens", "note"]); expect(r["note"]).not.toMatch(/sk-or|BBBB|0f0f/); expect(r["note"]).toContain(id); expect(r["note"]).not.toContain("\u0000"); expect((r["list"] as unknown[]).length).toBe(25); expect((r["long"] as string).length).toBeLessThanOrEqual(301);
  });
});
