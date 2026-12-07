"use client";
/**
 * R5 (continued): queries and mutations for signal histories, the data centre, opportunity validation status, learning, options coverage and platform reference data. Everything goes through this
 * app's own origin. A replay is only QUEUED from here (the worker scores it). Nothing here touches browser storage, and nothing here can place, size or approve a trade.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, getSessionRoute } from "./client";
import type { ApiError } from "@/state/dataState";
import type { QuantDatasetT, QuantSpecT, QuantStrategyT } from "./quantTypes";
import type { KnowledgeDetailT, KnowledgeModelT, KnowledgePublicationT, KnowledgeT } from "./quantIntelTypes";
import type { ContractMasterIngestT } from "./quantIntelTypes";
import type { DataCentreT, FindingT, LearningT, OpportunityLinksT, OptionCoverageT, PlatformDataT, SensitivityT, SignalOutcomeT, SignalReviewQueueT, SignalReviewT, SignalSetDetailT, SignalSetT, SignalSetsT, SignalT, StrategyLearningT } from "./quantIntelTypes";

const Q = { staleTime: 5_000, retry: false, refetchOnWindowFocus: false } as const;
const post = <T,>(path: string, body: unknown): Promise<T> => apiFetch<T>(`/api/session${path}`, { method: "POST", body });
function useRefresh(keys: readonly string[]) { const qc = useQueryClient(); return () => { for (const k of keys) void qc.invalidateQueries({ queryKey: [k] }); }; }
const running = (d: SignalSetDetailT | undefined): boolean => !!d?.runs.some((r) => r.status === "QUEUED" || r.status === "RUNNING");

export const useSignalSets = () => useQuery({ queryKey: ["quant-signal-sets"], queryFn: () => getSessionRoute<SignalSetsT>("/quant/signal-sets"), ...Q });
/** Re-read every 2 seconds while a replay of this history is queued or running. */
export const useSignalSet = (id: string | null) => useQuery({ queryKey: ["quant-signal-set", id], enabled: id !== null, queryFn: () => getSessionRoute<SignalSetDetailT>(`/quant/signal-sets/${id}`), ...Q, refetchInterval: (q) => (running(q.state.data) ? 2000 : false) });
export const useSignals = (id: string | null, filter: { relation?: string; state?: string }) => useQuery({ queryKey: ["quant-signals", id, filter.relation ?? "", filter.state ?? ""], enabled: id !== null, queryFn: () => getSessionRoute<{ signals: SignalT[]; nextAfter: number | null }>(`/quant/signal-sets/${id}/signals?limit=200${filter.relation ? `&relation=${filter.relation}` : ""}${filter.state ? `&state=${filter.state}` : ""}`), ...Q });
export const useRunOutcomes = (runId: string | null) => useQuery({ queryKey: ["quant-run-outcomes", runId], enabled: runId !== null, queryFn: () => getSessionRoute<{ outcomes: SignalOutcomeT[] }>(`/quant/runs/${runId}/outcomes?limit=200`), ...Q });
export const useRunSensitivity = (runId: string | null) => useQuery({ queryKey: ["quant-run-sensitivity", runId], enabled: runId !== null, queryFn: () => getSessionRoute<SensitivityT>(`/quant/runs/${runId}/sensitivity`), ...Q });
export const useDataCentre = () => useQuery({ queryKey: ["quant-data-centre"], queryFn: () => getSessionRoute<DataCentreT>("/quant/data-centre"), ...Q });
export const useOptionCoverage = () => useQuery({ queryKey: ["quant-option-coverage"], queryFn: () => getSessionRoute<OptionCoverageT>("/quant/options/coverage"), ...Q });
export const useOpportunityLinks = () => useQuery({ queryKey: ["quant-opportunity-links"], queryFn: () => getSessionRoute<OpportunityLinksT>("/quant/opportunity-links"), ...Q });
export const useLearning = () => useQuery({ queryKey: ["quant-learning"], queryFn: () => getSessionRoute<LearningT>("/quant/learning"), ...Q });
export const useStrategyLearning = (id: string | null) => useQuery({ queryKey: ["quant-strategy-learning", id], enabled: id !== null, queryFn: () => getSessionRoute<StrategyLearningT>(`/quant/learning/strategies/${id}`), ...Q });
export const usePlatformData = () => useQuery({ queryKey: ["quant-platform"], queryFn: () => getSessionRoute<PlatformDataT>("/admin/quant/platform"), ...Q });

/** WS-6: the review queue of one history, and one hand review (append-only on the server; the message itself is never sent or changed). */
export const useSignalReviews = (id: string | null) => useQuery({ queryKey: ["quant-signal-reviews", id], enabled: id !== null, queryFn: () => getSessionRoute<SignalReviewQueueT>(`/quant/signal-sets/${id}/reviews`), ...Q });
export const useReviewSignal = (id: string) => { const r = useRefresh(["quant-signal-reviews"]); return useMutation<{ review: SignalReviewT }, ApiError, { sourceRef: string; resolution: "LINK_TO_SIGNAL" | "NOT_A_SIGNAL"; linkToRef?: string | null; reason: string }>({ mutationFn: (b) => post(`/quant/signal-sets/${id}/reviews`, b), onSettled: r }); };
export const useImportSignalSet = () => { const r = useRefresh(["quant-signal-sets"]); return useMutation<{ set: SignalSetT; created: boolean }, ApiError, { set: unknown }>({ mutationFn: (b) => post("/quant/signal-sets", b), onSettled: r }); };
export const useQueueReplay = () => { const r = useRefresh(["quant-signal-set", "quant-runs", "quant-strategies", "quant-overview"]); return useMutation<{ strategy: QuantStrategyT; strategyVersionId: string; runId: string; configId: string }, ApiError, { id: string; datasetId: string; name: string; spec: QuantSpecT; parameters: Record<string, number> }>({ mutationFn: (v) => post(`/quant/signal-sets/${encodeURIComponent(v.id)}/replay`, { datasetId: v.datasetId, name: v.name, spec: v.spec, parameters: v.parameters }), onSettled: r }); };
export const useImportCsv = () => { const r = useRefresh(["quant-datasets", "quant-overview"]); return useMutation<{ dataset: QuantDatasetT; created: boolean }, ApiError, { file: Record<string, unknown> }>({ mutationFn: (b) => post("/quant/datasets/csv", b), onSettled: r }); };
export interface ProviderImportResult { status: "CREATED" | "EXISTS" | "NOT_SUPPORTED" | "NOT_CONNECTED" | "ERROR" | "DISABLED"; reason: string | null; dataset: QuantDatasetT | null }
export const useImportProvider = () => { const r = useRefresh(["quant-datasets", "quant-overview"]); return useMutation<ProviderImportResult, ApiError, { provider: string; datasetKey: string; version: string; request: { instrument: string; providerInstrumentId: string; intervalSeconds: number; from: string; to: string } }>({ mutationFn: (b) => post("/quant/datasets/provider", b), onSettled: r }); };
export const useSaveInstruments = () => { const r = useRefresh(["quant-data-centre", "quant-option-coverage"]); return useMutation<{ inserted: number; existing: number }, ApiError, { terms: unknown }>({ mutationFn: (b) => post("/quant/instruments", b), onSettled: r }); };
export const useSaveFees = () => { const r = useRefresh(["quant-data-centre"]); return useMutation<{ inserted: number; existing: number }, ApiError, { fees: unknown }>({ mutationFn: (b) => post("/quant/fees", b), onSettled: r }); };
export const useImportOptions = () => { const r = useRefresh(["quant-option-coverage"]); return useMutation<{ status: "CREATED" | "EXISTS"; datasetId: string; rows: number; instruments: number; created: boolean }, ApiError, { options: unknown }>({ mutationFn: (b) => post("/quant/options", b), onSettled: r }); };
export const useReviewFinding = () => { const r = useRefresh(["quant-learning", "quant-strategy-learning", "quant-strategies", "quant-strategy", "quant-opportunity-links"]); return useMutation<{ finding: FindingT; applied: { to: string } | null; notApplied: string | null }, ApiError, { id: string; decision: "ACCEPTED" | "DISMISSED"; reason: string }>({ mutationFn: (v) => post(`/quant/learning/findings/${encodeURIComponent(v.id)}/review`, { decision: v.decision, reason: v.reason }), onSettled: r }); };
export const useRollbackStrategy = () => { const r = useRefresh(["quant-strategies", "quant-strategy", "quant-opportunity-links", "quant-strategy-learning"]); return useMutation<{ newVersion: number; state: string; carriedReportId: string | null }, ApiError, { id: string; toVersion: number; reason: string }>({ mutationFn: (v) => post(`/quant/strategies/${encodeURIComponent(v.id)}/rollback`, { toVersion: v.toVersion, reason: v.reason }), onSettled: r }); };
/** Step 45 (MD-03): a provider's instruments FILE against the stored contract master. CONTRACT_MASTER_DIFF is the dry run (nothing is written); CONTRACT_MASTER applies the confirmed diff. Nothing is fetched from a provider. */
export const useContractMasterImport = () => { const r = useRefresh(["quant-platform"]); return useMutation<ContractMasterIngestT, ApiError, { kind: "CONTRACT_MASTER_DIFF" | "CONTRACT_MASTER"; payload: unknown }>({ mutationFn: (b) => post("/admin/quant/platform", b), onSuccess: (d) => { if (d.kind === "CONTRACT_MASTER") r(); } }); };
export const usePlatformIngest = () => { const r = useRefresh(["quant-platform"]); return useMutation<{ kind: string; status: "CREATED" | "EXISTS"; id: string | null; count: number }, ApiError, { kind: string; payload: unknown }>({ mutationFn: (b) => post("/admin/quant/platform", b), onSettled: r }); };

/** D32: learned historical signal knowledge. Building stores a model; only an explicit publish with a reason reaches the research agents (the server refuses a model not built from REAL histories). */
export const useKnowledge = () => useQuery({ queryKey: ["quant-knowledge"], queryFn: () => getSessionRoute<KnowledgeT>("/quant/knowledge"), ...Q });
export const useKnowledgeModel = (id: string | null) => useQuery({ queryKey: ["quant-knowledge-model", id], enabled: id !== null, queryFn: () => getSessionRoute<{ model: KnowledgeDetailT }>(`/quant/knowledge/${id}`), ...Q });
export const useBuildKnowledge = () => { const r = useRefresh(["quant-knowledge"]); return useMutation<{ model: KnowledgeModelT; created: boolean }, ApiError, { name: string; setIds: string[] }>({ mutationFn: (b) => post("/quant/knowledge", b), onSettled: r }); };
export const useKnowledgeDecision = (kind: "publish" | "withdraw") => { const r = useRefresh(["quant-knowledge", "quant-knowledge-model"]); return useMutation<{ publication: KnowledgePublicationT }, ApiError, { id: string; reason: string }>({ mutationFn: (v) => post(`/quant/knowledge/${encodeURIComponent(v.id)}/${kind}`, { reason: v.reason }), onSettled: r }); };
