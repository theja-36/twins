/**
 * R5 (continued): the relay schemas against REAL service output. The fixtures under e2e/fixtures/r5b.*.json were captured from the real quant service running on PostgreSQL
 * (tests/integration/quant, R5_CAPTURE=1); their content is SYNTHETIC and labelled FIXTURE. Every response the screens read must pass its schema unchanged in meaning, and every request body
 * must be rebuilt from declared fields only.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { QUANT_RELAY_SCHEMAS } from "./schemas.quant";
import { AdminPlatformBody, QUANT_INTEL_BODY_LIMITS, QUANT_INTEL_RELAY_SCHEMAS as S, QUANT_INTEL_WRITE_BODIES as B, QUANT_INTEL_WRITE_RESPONSES as W, QuantSignalSetBody } from "./schemas.quantIntel";
import { WRITE_ROUTE_IDS } from "./allowlist";
import { RELAY_RESPONSE_SCHEMAS } from "./schemas";
import { WRITE_BODY_SCHEMAS, WRITE_RESPONSE_SCHEMAS } from "./schemas.approval";

const load = (name: string): Record<string, unknown> => JSON.parse(readFileSync(`e2e/fixtures/${name}`, "utf8")) as Record<string, unknown>;
const signals = load("r5b.signals.sample.json"), learning = load("r5b.learning.sample.json"), data = load("r5b.data.sample.json");
const ok = (schema: { safeParse(v: unknown): { success: boolean; error?: { issues: unknown[] } } }, v: unknown, what: string): void => { const r = schema.safeParse(v); expect(r.success ? [] : r.error?.issues.slice(0, 3), what).toEqual([]); };

describe("real service output passes the relay schemas", () => {
  it("signal histories, their messages, replay outcomes, the run and its gate sensitivity", () => {
    ok(S["quant.signalSets"], signals["signalSets"], "signalSets"); ok(S["quant.signalSet"], signals["signalSet"], "signalSet"); ok(S["quant.signals"], { signals: signals["signals"], nextAfter: null }, "signals");
    ok(S["quant.runOutcomes"], { outcomes: signals["outcomes"] }, "outcomes"); ok(S["quant.runSensitivity"], signals["sensitivity"], "sensitivity"); ok(QUANT_RELAY_SCHEMAS["quant.run"], signals["run"], "replay run"); ok(W["quant.signalReplay"], signals["replay"], "replay response");
    const parsed = S["quant.signals"].parse({ signals: signals["signals"], nextAfter: null });
    expect(parsed.signals.length).toBeGreaterThan(20); expect(parsed.signals.every((m) => m.rawText.length > 0 && /^[0-9a-f]{64}$/.test(m.textSha256))).toBe(true); // the preserved source text survives the relay
    const outcomes = S["quant.runOutcomes"].parse({ outcomes: signals["outcomes"] }).outcomes; expect(outcomes.some((o) => o.outcome === "UNVERIFIABLE" && o.netPnl === null)).toBe(true); expect(outcomes.filter((o) => o.netPnl !== null).every((o) => Array.isArray((o.evidence as { legs?: unknown[] }).legs))).toBe(true);
  });
  it("the data centre, option coverage and the administrator's platform view", () => {
    ok(S["quant.dataCentre"], data["dataCentre"], "dataCentre"); ok(S["quant.optionCoverage"], data["optionCoverage"], "optionCoverage"); ok(S["admin.quant.platform"], data["platform"], "platform"); ok(QUANT_RELAY_SCHEMAS["quant.datasets"], { datasets: data["datasets"] }, "datasets");
    const ds = QUANT_RELAY_SCHEMAS["quant.datasets"].parse({ datasets: data["datasets"] }).datasets; expect(ds.some((d) => d.series[0]?.master?.status === "IN_MASTER")).toBe(true); expect(ds.some((d) => d.series[0]?.master?.status === "NOT_IN_MASTER")).toBe(true); // the master finding reaches the screen
    expect(S["quant.optionCoverage"].parse(data["optionCoverage"])).toMatchObject({ realDataValidation: "BLOCKED", snapshots: { rows: 3 } });
  });
  it("opportunity validation status and learning", () => {
    ok(S["quant.opportunityLinks"], learning["opportunityLinks"], "opportunityLinks"); ok(S["quant.learning"], learning["learning"], "learning"); ok(S["quant.strategyLearning"], learning["strategyLearning"], "strategyLearning"); ok(QUANT_RELAY_SCHEMAS["quant.strategy"], learning["strategy"], "strategy");
    const l = S["quant.strategyLearning"].parse(learning["strategyLearning"]); expect(l.report).toMatchObject({ status: "ASSESSED", attributed: 20, severity: "ALERT" }); expect(l.report.signals.map((s) => s.code)).toContain("NEGATIVE_EXPECTANCY");
    const links = S["quant.opportunityLinks"].parse(learning["opportunityLinks"]); expect(links.gate).toMatchObject({ mode: "ENFORCE", appliesTo: "INDEPENDENT" }); expect(new Set(links.links.map((x) => x.status)).has("ELIGIBLE")).toBe(true);
  });
  it("a response that carries anything undeclared loses it; one that lacks a required field is refused", () => {
    const sets = signals["signalSets"] as { sets: Array<Record<string, unknown>> };
    const leaked = S["quant.signalSets"].parse({ ...sets, sets: sets.sets.map((s) => ({ ...s, userId: "00000000-0000-4000-8000-000000000001", secret: "x" })) });
    expect(JSON.stringify(leaked)).not.toMatch(/userId|secret/);
    expect(S["quant.optionCoverage"].safeParse({ ...(data["optionCoverage"] as object), realDataValidation: "VERIFIED" }).success).toBe(false); // the screen can never be told options data is verified
    expect(S["quant.signalSet"].safeParse({ runs: [] }).success).toBe(false);
  });
});

describe("request bodies: rebuilt from declared fields, strictly", () => {
  const set = { name: "My channel", sourceKind: "TELEGRAM_EXPORT", sourceLabel: "My channel", provenance: "REAL", permissionNote: "My own channel; I may use its history.", defaultMarket: "NSE", content: { name: "My channel", type: "public_channel", id: 1, messages: [{ id: 11, type: "message", date: "2026-01-05T09:20:00", date_unixtime: "1767585000", from: "A Person", from_id: "user123456", text: [{ type: "bold", text: "BUY X", href: "https://example.invalid" }, " @ 1"], text_entities: [{ type: "plain", text: "x" }], photo: "(File not included)" }] } };
  it("a chat export keeps only what the reconstruction reads: sender names, sender ids, media and entities are dropped", () => {
    const p = QuantSignalSetBody.parse({ set }), out = JSON.stringify(p);
    expect(out).not.toMatch(/A Person|user123456|text_entities|photo|href|public_channel/); expect(p.set.content.messages[0]).toEqual({ id: 11, type: "message", date_unixtime: "1767585000", text: [{ text: "BUY X" }, " @ 1"] });
  });
  it("refuses an owner, an unknown top-level field, a short rights statement and an oversized history", () => {
    for (const bad of [{ set: { ...set, userId: "x" } }, { set, extra: 1 }, { set: { ...set, permissionNote: "mine" } }, { set: { ...set, provenance: "DELAYED" } }, { set: { ...set, content: { messages: [] } } }]) expect(QuantSignalSetBody.safeParse(bad).success, JSON.stringify(bad).slice(0, 60)).toBe(false);
    expect(B["quant.findingReview"].safeParse({ decision: "ACCEPTED", reason: "ok" }).success).toBe(false); expect(B["quant.findingReview"].safeParse({ decision: "MAYBE", reason: "long enough" }).success).toBe(false); expect(B["quant.strategyRollback"].safeParse({ toVersion: 0, reason: "long enough" }).success).toBe(false);
    expect(B["quant.signalReplay"].safeParse({ datasetId: "00000000-0000-4000-8000-000000000001", name: "x", spec: {}, parameters: { lookahead: 1 } }).success).toBe(false); expect(B["quant.datasetProviderImport"].safeParse({ provider: "binance", datasetKey: "ab", version: "1", request: {} }).success).toBe(false);
    expect(B["quant.datasetCsvImport"].safeParse({ file: { datasetKey: "ab", version: "1", provider: "px", provenance: "FIXTURE", licenceNote: "x", intervalSeconds: 300, csv: "a,b\n", userId: "x" } }).success).toBe(false);
  });
  it("the administrator's platform body is one declared kind with that kind's own payload schema", () => {
    const terms = { format: "twins-quant-instruments-v1", instruments: [{ instrument: "NSE:TEST", kind: "EQUITY", lotSize: 1, tickSize: "0.05", segment: "EQ", effectiveFrom: "2025-01-01", source: "circular" }] };
    expect(AdminPlatformBody.safeParse({ kind: "INSTRUMENTS", payload: terms }).success).toBe(true); expect(AdminPlatformBody.safeParse({ kind: "FEES", payload: terms }).success).toBe(false); expect(AdminPlatformBody.safeParse({ kind: "USERS", payload: {} }).success).toBe(false); expect(AdminPlatformBody.safeParse({ kind: "INSTRUMENTS", payload: terms, visibility: "PRIVATE" }).success).toBe(false);
  });
  it("every new route is registered once: a relay schema for each read, a body and a response schema for each write, and a size ceiling only where an upload needs one", () => {
    for (const k of Object.keys(S)) expect(RELAY_RESPONSE_SCHEMAS[k], k).toBe(S[k as keyof typeof S]);
    for (const k of Object.keys(B)) { expect(WRITE_BODY_SCHEMAS[k as keyof typeof WRITE_BODY_SCHEMAS], k).toBeDefined(); expect(WRITE_RESPONSE_SCHEMAS[k as keyof typeof WRITE_RESPONSE_SCHEMAS], k).toBeDefined(); expect(WRITE_ROUTE_IDS as readonly string[], k).toContain(k); }
    expect(Object.keys(B).sort()).toEqual(Object.keys(W).sort()); expect(Object.keys(QUANT_INTEL_BODY_LIMITS).every((k) => k in B)).toBe(true); expect(QUANT_INTEL_BODY_LIMITS["quant.findingReview"]).toBeUndefined(); // a review keeps the 4 096 default
  });
});
