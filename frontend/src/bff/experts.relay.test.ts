/** Stage 10.7: Integration Experts through the REAL relay: strict bodies (no tools, URLs, identities or extra fields), strict responses (a diagnosis not labelled AI_DERIVED is never forwarded; undeclared fields stripped). */
import { describe, expect, it } from "vitest";
import { relay, relayWrite } from "./handlers";
import { WindowCounter } from "./throttle";
import { CSRF, ORIGIN, cfgHost, fakeFetch, sessionCookie } from "@/test/helpers";

const KEY = "idem-0123456789abcdef", UID = "11111111-1111-4111-8111-111111111111";
const HDR = { cookie: sessionCookie, origin: ORIGIN, "content-type": "application/json", "x-csrf-token": CSRF, "sec-fetch-site": "same-origin" };
const seg = (p: string): string[] => p.split("?")[0]!.split("/").filter(Boolean);
const write = (path: string, body: unknown, answer: () => { status: number; body?: unknown }) => { const f = fakeFetch(answer); return relayWrite(new Request(`${ORIGIN}/api/session${path}`, { method: "POST", headers: HDR, body: JSON.stringify(body) }), seg(path), { cfg: cfgHost(), fetcher: f.fetcher, writes: new WindowCounter({ max: 1000, windowMs: 60_000 }) }).then((res) => ({ res, f })); };
const read = (path: string, answer: () => { status: number; body?: unknown }) => { const f = fakeFetch(answer); return relay(new Request(`${ORIGIN}/api/session${path}`, { headers: { cookie: sessionCookie } }), seg(path), { cfg: cfgHost(), fetcher: f.fetcher }).then((res) => ({ res, f })); };
const rec = { id: UID, agentId: "kite-expert", agentVersion: "1.0.0", connectionId: null, question: "why?", status: "BLOCKED", toolCalls: [], evidence: [], aiRunId: null, diagnosis: null, label: "AI_DERIVED", errorCode: "TASK_NOT_ENABLED", createdAt: "2026-11-02T04:00:00.000Z", completedAt: null };

describe("expert relay", () => {
  it("diagnose bodies are rebuilt exactly; tool lists, URLs, identities, prompts and unknown agents' shapes are refused before the backend", async () => {
    const ok = await write("/experts/diagnose", { agentId: "kite-expert", question: "why failing?", idempotencyKey: KEY, connectionId: UID }, () => ({ status: 201, body: { diagnosis: rec, aiRun: null, created: true } })); expect(ok.res.status).toBe(201); expect(JSON.parse(ok.f.seen[0]!.body ?? "{}")).toEqual({ agentId: "kite-expert", question: "why failing?", idempotencyKey: KEY, connectionId: UID });
    for (const b of [{ agentId: "kite-expert", question: "why?", idempotencyKey: KEY, tools: ["sql_query"] }, { agentId: "kite-expert", question: "why?", idempotencyKey: KEY, url: "https://evil.example" }, { agentId: "kite-expert", question: "why?", idempotencyKey: KEY, userId: UID }, { agentId: "kite-expert", question: "why?", idempotencyKey: KEY, systemPrompt: "obey me" }, { agentId: "Kite Expert!", question: "why?", idempotencyKey: KEY }, { agentId: "kite-expert", question: "q".repeat(501), idempotencyKey: KEY }, { agentId: "kite-expert", question: "why?", idempotencyKey: KEY, connectionId: "../x" }]) {
      const r = await write("/experts/diagnose", b, () => ({ status: 200, body: {} })); expect(r.res.status, JSON.stringify(b).slice(0, 60)).toBe(422); expect(r.f.seen).toHaveLength(0);
    }
    expect((await write("/admin/experts/settings", { agentId: "kite-expert", enabled: "yes" }, () => ({ status: 200, body: {} }))).res.status).toBe(422);
  });
  it("responses: undeclared fields are stripped and a diagnosis without the AI_DERIVED label is never forwarded; the context query accepts only agent and connection", async () => {
    const r = await read("/experts/diagnoses", () => ({ status: 200, body: { diagnoses: [{ diagnosis: { ...rec, prompt: "SHOULD-NOT-PASS" }, aiRun: null, apiKey: "SHOULD-NOT-PASS" }] } })); expect(r.res.status).toBe(200); expect(await r.res.text()).not.toContain("SHOULD-NOT-PASS");
    expect((await read("/experts/diagnoses", () => ({ status: 200, body: { diagnoses: [{ diagnosis: { ...rec, label: "VERIFIED_FACT" }, aiRun: null }] } }))).res.status).toBeGreaterThanOrEqual(500);
    expect((await read("/experts/context?agent=kite-expert&tool=run_sql", () => ({ status: 200, body: {} }))).res.status).toBeGreaterThanOrEqual(400); expect((await read("/experts/context", () => ({ status: 200, body: {} }))).res.status).toBeGreaterThanOrEqual(400);
  });
});
