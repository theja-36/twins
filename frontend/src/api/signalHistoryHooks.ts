"use client";
/**
 * 5 Dec 2026: the administrator's SIGNAL HISTORY: archive imports of a followed Telegram signal channel (resumable, up to two years), the decoded calls' evaluation and performance, the market
 * data they need, and the versioned learned rules (activating a set is the platform owner's; the server checks). Reads through the authenticated relay; every write invalidates what it changes.
 * An import in progress is polled every 15 seconds while one is RUNNING or REQUESTED.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, getSessionRoute } from "./client";
import { CONTROL_QUERY } from "./controlHooks";
import type { ApiError } from "@/state/dataState";
import type {
  ActivateRuleSetResultT, ActivateRuleSetT, LearnSignalRulesResultT, LearnSignalRulesT, RetireRuleSetResultT, SignalEvaluateT, SignalFetchT, SignalImportsT, SignalImportT, SignalJobT, SignalMarketDataT, SignalPerformanceT,
  SignalPerformanceDimension, SignalRuleSetsT, SignalRuleSetT, SignalUploadT, StartSignalImportT, UploadSignalBarsT, SignalTrackRecordsT, TrackRecordRebuildT, TrackRecordRebuildResultT, PlaybookActivateT, PlaybookActivateResultT,
} from "./signalHistoryTypes";

const KEY = ["signal-history"] as const;
const BASE = "/admin/signal-history";
const active = (d: SignalImportsT | undefined): boolean => !!d?.jobs.some((j) => j.state === "RUNNING" || j.state === "REQUESTED");

export const useSignalImports = (channelId?: string) => useQuery({
  queryKey: [...KEY, "imports", channelId ?? "all"], queryFn: () => getSessionRoute<SignalImportsT>(`${BASE}/imports${channelId ? `?channelId=${encodeURIComponent(channelId)}` : ""}`), ...CONTROL_QUERY,
  refetchInterval: (q) => (active(q.state.data as SignalImportsT | undefined) ? 15_000 : false),
});
export const useSignalImport = (id: string | null) => useQuery({ queryKey: [...KEY, "import", id], queryFn: () => getSessionRoute<SignalImportT>(`${BASE}/imports/${id ?? ""}`), enabled: !!id, ...CONTROL_QUERY });
export const useSignalPerformance = (o: { channel?: string; dimension?: SignalPerformanceDimension } = {}) => {
  const q = new URLSearchParams(); if (o.channel) q.set("channel", o.channel); if (o.dimension) q.set("dimension", o.dimension);
  const qs = q.toString();
  return useQuery({ queryKey: [...KEY, "performance", o.channel ?? "", o.dimension ?? ""], queryFn: () => getSessionRoute<SignalPerformanceT>(`${BASE}/performance${qs ? `?${qs}` : ""}`), ...CONTROL_QUERY });
};
export const useSignalMarketData = () => useQuery({ queryKey: [...KEY, "market-data"], queryFn: () => getSessionRoute<SignalMarketDataT>(`${BASE}/market-data`), ...CONTROL_QUERY });
export const useSignalRuleSets = () => useQuery({ queryKey: [...KEY, "rule-sets"], queryFn: () => getSessionRoute<SignalRuleSetsT>(`${BASE}/learning/rule-sets`), ...CONTROL_QUERY });
/** TR-01: each archived channel's track record as research reads it, and the channel playbook in use. */
export const useSignalTrackRecords = () => useQuery({ queryKey: [...KEY, "track-records"], queryFn: () => getSessionRoute<SignalTrackRecordsT>(`${BASE}/track-records`), ...CONTROL_QUERY });
export const useSignalRuleSet = (id: string | null) => useQuery({ queryKey: [...KEY, "rule-set", id], queryFn: () => getSessionRoute<SignalRuleSetT>(`${BASE}/learning/rule-sets/${id ?? ""}`), enabled: !!id, ...CONTROL_QUERY });

const write = <R, B>(path: (v: B) => string, body: (v: B) => unknown) => () => {
  const qc = useQueryClient();
  return useMutation<R, ApiError, B>({ mutationFn: (v) => apiFetch<R>(`/api/session${path(v)}`, { method: "POST", body: body(v) }), onSettled: () => qc.invalidateQueries({ queryKey: KEY }) });
};
export const useStartSignalImport = write<SignalJobT, StartSignalImportT>(() => `${BASE}/imports`, (v) => v);
export const useCancelSignalImport = write<SignalJobT, { id: string }>((v) => `${BASE}/imports/${v.id}/cancel`, () => ({}));
export const useEvaluateSignalHistory = write<SignalEvaluateT, Record<string, never>>(() => `${BASE}/evaluate`, () => ({}));
export const useFetchSignalMarketData = write<SignalFetchT, Record<string, never>>(() => `${BASE}/market-data/fetch`, () => ({}));
export const useUploadSignalBars = write<SignalUploadT, UploadSignalBarsT>(() => `${BASE}/market-data/upload`, (v) => v);
export const useLearnSignalRules = write<LearnSignalRulesResultT, LearnSignalRulesT>(() => `${BASE}/learning/run`, (v) => v);
export const useActivateRuleSet = write<ActivateRuleSetResultT, ActivateRuleSetT & { id: string }>((v) => `${BASE}/learning/rule-sets/${v.id}/activate`, (v) => ({ note: v.note }));
export const useRetireRuleSet = write<RetireRuleSetResultT, { id: string }>((v) => `${BASE}/learning/rule-sets/${v.id}/retire`, () => ({}));
export const useRebuildTrackRecord = write<TrackRecordRebuildResultT, TrackRecordRebuildT>(() => `${BASE}/track-records/rebuild`, (v) => v);
export const useActivateMeasuredPlaybook = write<PlaybookActivateResultT, PlaybookActivateT>(() => `${BASE}/track-records/playbook`, (v) => v);
