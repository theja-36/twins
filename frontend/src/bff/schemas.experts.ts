/** Stage 10.7: STRICT relay schemas for the Integration Expert Centre. Undeclared fields are stripped; a diagnosis is forwarded only when it is labelled AI_DERIVED; bodies are rebuilt from parsed values. */
import { z } from "zod";

const txt = (n = 300) => z.string().max(n), ts = z.string().max(40), KEY = /^[A-Za-z0-9_.:-]{8,128}$/, UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const Pair = z.object({ provider: txt(20), model: txt(160) });
export const ExpertAgent = z.object({
  id: txt(40), name: txt(80), version: txt(20), category: z.enum(["MARKET_DATA", "NEWS_RESEARCH", "COMMUNICATION", "AI_INFRASTRUCTURE"]), providerId: txt(40).nullable(), capabilities: z.array(txt(120)).max(12),
  tools: z.array(z.object({ tool: txt(40), provider: txt(40).nullable(), description: txt(300) })).max(12), requiredPermissions: z.array(txt(40)).max(6), tasks: z.array(txt(40)).max(2), contextRequirements: z.array(txt(80)).max(10), outputSchema: txt(40),
  modelRequirements: txt(300), budgetPolicy: txt(300), limits: z.object({ maxToolCalls: z.number().int(), maxEvidenceChars: z.number().int(), maxQuestionChars: z.number().int() }), availability: z.enum(["AVAILABLE", "NOT_IMPLEMENTED"]), unavailableReason: txt(300).nullable(), enabled: z.boolean(), sampleQuestions: z.array(txt(200)).max(6),
});
const Catalogue = { agents: z.array(ExpertAgent).max(30), route: z.object({ enabled: z.boolean(), primary: Pair.nullable(), fallback: Pair.nullable() }).nullable(), toolAllowList: z.array(z.object({ tool: txt(40), description: txt(300), readOnly: z.literal(true) })).max(30) };
export const ExpertsRelay = z.object(Catalogue);
export const AdminExpertsRelay = z.object({ ...Catalogue, usage: z.array(z.object({ agentId: txt(40), status: txt(20), diagnoses: z.number().int(), toolCalls: z.number().int() })).max(100) });
const Evidence = z.object({ id: txt(4), tool: txt(40), provider: txt(40).nullable(), observedAt: ts, missing: txt(200).nullable(), truncated: z.boolean(), data: z.unknown() });
const ToolCall = z.object({ evidenceId: txt(4), tool: txt(40), args: z.record(z.string().max(20), txt(40)), ok: z.boolean(), count: z.number().int().optional(), missing: z.boolean().optional(), code: txt(40).optional() });
export const ExpertContextRelay = z.object({ agentId: txt(40), connectionId: txt(64).nullable(), evidence: z.array(Evidence).max(12), toolCalls: z.array(ToolCall).max(12), label: z.literal("TWINS_RECORDS") });
const S300 = z.array(txt(300)).max(8);
const Diagnosis = z.object({ summary: txt(800), observedFacts: z.array(z.object({ fact: txt(300), evidence: z.array(txt(4)).max(5) })).max(12), evidenceRefs: z.array(txt(4)).max(40), diagnosis: txt(600), confidence: z.enum(["VERIFIED", "LIKELY", "POSSIBLE", "UNKNOWN"]), possibleCauses: z.array(z.object({ cause: txt(300), likelihood: z.enum(["LIKELY", "POSSIBLE", "UNKNOWN"]) })).max(6), nextSteps: S300, userActions: S300, warnings: S300, limitations: S300, evidenceInsufficient: z.boolean(), label: z.literal("AI_DERIVED"), advisory: z.literal(true) });
const Record_ = z.object({ id: txt(64), agentId: txt(40), agentVersion: txt(20), connectionId: txt(64).nullable(), question: txt(500), status: z.enum(["RUNNING", "COMPLETED", "BLOCKED", "FAILED", "OUTPUT_REJECTED"]), toolCalls: z.array(ToolCall).max(12), evidence: z.array(Evidence).max(12), aiRunId: txt(64).nullable(), diagnosis: Diagnosis.nullable(), label: z.literal("AI_DERIVED"), errorCode: txt(60).nullable(), createdAt: ts, completedAt: ts.nullable() });
const AiRun = z.object({ id: txt(64), status: txt(20), provider: txt(20).nullable(), model: txt(160).nullable(), promptId: txt(60).nullable(), promptVersion: txt(20).nullable(), attempts: z.array(z.object({ provider: txt(20), model: txt(160), outcome: txt(20), reason: txt(40).optional(), code: txt(40).optional(), ms: z.number().optional() })).max(5), inputTokens: z.number().int().nullable(), outputTokens: z.number().int().nullable(), costClass: txt(12).nullable(), actualCostUsd: z.number().nullable(), estimatedCostUsd: z.number().nullable(), errorCode: txt(60).nullable(), requestedAt: ts, respondedAt: ts.nullable() }).nullable();
export const ExpertDiagnoseRelay = z.object({ diagnosis: Record_, aiRun: AiRun, created: z.boolean() });
export const ExpertDiagnosesRelay = z.object({ diagnoses: z.array(z.object({ diagnosis: Record_, aiRun: AiRun })).max(50) });
export const ExpertAgentRelay = z.object({ agent: ExpertAgent });
export const EXPERT_RELAY_SCHEMAS = { "experts.list": ExpertsRelay, "experts.context": ExpertContextRelay, "experts.diagnoses": ExpertDiagnosesRelay, "admin.experts": AdminExpertsRelay } as const;
export const ExpertDiagnoseBody = z.object({ agentId: z.string().regex(/^[a-z][a-z0-9-]{1,40}$/), question: z.string().min(3).max(500).regex(/^[^\u0000-\u0008\u000b\u000c\u000e-\u001f]*$/), idempotencyKey: z.string().regex(KEY), connectionId: z.string().regex(UUID).optional() }).strict();
export const ExpertSettingsBody = z.object({ agentId: z.string().regex(/^[a-z][a-z0-9-]{1,40}$/), enabled: z.boolean(), note: z.string().max(500).regex(/^[^\u0000-\u001f]*$/).optional() }).strict();
export const EXPERT_WRITE_BODIES = { "experts.diagnose": ExpertDiagnoseBody, "admin.experts.settings": ExpertSettingsBody } as const;
export const EXPERT_WRITE_RESPONSES = { "experts.diagnose": ExpertDiagnoseRelay, "admin.experts.settings": ExpertAgentRelay } as const;
