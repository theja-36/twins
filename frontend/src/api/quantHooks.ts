"use client";
/**
 * R5: Quant Lab queries and mutations. Everything goes through this app's own origin; a backtest is only QUEUED from here (the worker runs it) and its status is re-read until it finishes.
 * Nothing here touches browser storage, and nothing here can place, size or approve a trade.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, getSessionRoute } from "./client";
import { ApiError } from "@/state/dataState";
import type { QuantConfigT, QuantDatasetT, QuantOverviewT, QuantRunDetailT, QuantRunT, QuantSpecT, QuantStrategyDetailT, QuantStrategyT, QuantTradeT, QuantVersionT, QuantRunChartT } from "./quantTypes";

const Q = { staleTime: 5_000, retry: false, refetchOnWindowFocus: false } as const;
export type QuantRunListT = QuantRunT & { configName: string; strategyVersionId: string; datasetId: string };
const open = (runs: readonly QuantRunT[] | undefined): boolean => !!runs?.some((r) => r.status === "QUEUED" || r.status === "RUNNING");
export const useQuantOverview = () => useQuery({ queryKey: ["quant-overview"], queryFn: () => getSessionRoute<QuantOverviewT>("/quant/overview"), ...Q });
export const useQuantDatasets = () => useQuery({ queryKey: ["quant-datasets"], queryFn: () => getSessionRoute<{ datasets: QuantDatasetT[] }>("/quant/datasets"), ...Q });
export const useQuantStrategies = () => useQuery({ queryKey: ["quant-strategies"], queryFn: () => getSessionRoute<{ strategies: QuantStrategyT[] }>("/quant/strategies"), ...Q });
export const useQuantStrategy = (id: string | null) => useQuery({ queryKey: ["quant-strategy", id], enabled: id !== null, queryFn: () => getSessionRoute<QuantStrategyDetailT>(`/quant/strategies/${id}`), ...Q });
/** Re-read every 2 seconds while a run is queued or running, so progress and completion appear without a reload. */
export const useQuantRuns = () => useQuery({ queryKey: ["quant-runs"], queryFn: () => getSessionRoute<{ runs: QuantRunListT[] }>("/quant/runs"), ...Q, refetchInterval: (q) => (open(q.state.data?.runs) ? 2000 : false) });
export const useQuantRun = (id: string | null) => useQuery({ queryKey: ["quant-run", id], enabled: id !== null, queryFn: () => getSessionRoute<QuantRunDetailT>(`/quant/runs/${id}`), ...Q, refetchInterval: (q) => (q.state.data && open([q.state.data.run]) ? 2000 : false) });
/** The run drawn as candles with its trades (read once the run has completed). */
export const useQuantRunChart = (id: string | null, enabled: boolean, tf: number | null = null) => useQuery({ queryKey: ["quant-run-chart", id, tf], enabled: id !== null && enabled, queryFn: () => getSessionRoute<QuantRunChartT>(`/quant/runs/${id}/chart${tf ? `?tf=${tf}` : ""}`), ...Q });
export const useQuantTrades = (id: string | null, enabled: boolean) => useQuery({ queryKey: ["quant-trades", id], enabled: id !== null && enabled, queryFn: () => getSessionRoute<{ trades: QuantTradeT[]; nextAfter: number | null }>(`/quant/runs/${id}/trades?limit=200`), ...Q });

function useRefresh(keys: readonly string[]) { const qc = useQueryClient(); return () => { for (const k of keys) void qc.invalidateQueries({ queryKey: [k] }); }; }
const post = <T,>(path: string, body: unknown): Promise<T> => apiFetch<T>(`/api/session${path}`, { method: "POST", body });
export const useImportDataset = () => { const r = useRefresh(["quant-datasets", "quant-overview"]); return useMutation<{ dataset: QuantDatasetT; created: boolean }, ApiError, { dataset: unknown }>({ mutationFn: (b) => post("/quant/datasets", b), onSettled: r }); };
export const useCreateStrategy = () => { const r = useRefresh(["quant-strategies", "quant-overview"]); return useMutation<{ strategy: QuantStrategyT; created: boolean }, ApiError, { name: string; category: string; hypothesis: string }>({ mutationFn: (b) => post("/quant/strategies", b), onSettled: r }); };
export const useAddVersion = () => { const r = useRefresh(["quant-strategies", "quant-strategy"]); return useMutation<{ version: QuantVersionT; created: boolean }, ApiError, { id: string; definition: Record<string, unknown> }>({ mutationFn: (v) => post(`/quant/strategies/${encodeURIComponent(v.id)}/versions`, { definition: v.definition }), onSettled: r }); };
export const useTransitionStrategy = () => { const r = useRefresh(["quant-strategies", "quant-strategy"]); return useMutation<{ strategy: QuantStrategyT }, ApiError, { id: string; to: string; reason: string }>({ mutationFn: (v) => post(`/quant/strategies/${encodeURIComponent(v.id)}/transition`, { to: v.to, reason: v.reason }), onSettled: r }); };
export const useQueueRun = () => { const r = useRefresh(["quant-runs", "quant-overview"]); return useMutation<{ config: QuantConfigT; run: QuantRunT }, ApiError, { strategyVersionId: string; datasetId: string; name: string; spec: QuantSpecT }>({ mutationFn: (b) => post("/quant/runs", b), onSettled: r }); };
export const useCancelRun = () => { const r = useRefresh(["quant-runs", "quant-run"]); return useMutation<{ run: QuantRunT }, ApiError, { id: string }>({ mutationFn: (v) => post(`/quant/runs/${encodeURIComponent(v.id)}/cancel`, {}), onSettled: r }); };

/** Plain-language text for the stable codes the quant service returns. An unknown code is shown as given, never hidden. */
const REASON: Record<string, string> = {
  quota: "A limit was reached (datasets, bars, strategies, or runs waiting). Finish or cancel something first.", version_exists: "This dataset key and version already holds different content. A version is immutable: choose a new version.",
  retired: "This strategy is retired.", illegal_transition: "The strategy cannot move from its current state to that one.", system_only_transition: "Only a validation report can mark a strategy validated: a person cannot assert it.",
  no_version: "Add a version to the strategy first.", no_completed_replay: "A chosen history has no completed replay yet. Replay it first: a model learns only from measured outcomes.", knowledge_empty: "Nothing to learn from: no signal in the chosen histories was scored.", not_real_data: "Only a model built entirely from real channel histories can reach the research agents.", not_published: "This model is not the one the research agents use.", snapshot_write_failed: "The research agents' files could not be written, so nothing was recorded. Check the snapshot folder and try again.", no_passing_validation: "There is no passing validation report for the strategy's current version.", series_not_in_dataset: "The dataset does not hold that instrument at that timeframe.",
  bad_spec: "The backtest settings are not valid.", bad_parameters: "A strategy parameter is unknown or out of range.", unknown_family: "That strategy family does not exist.", unknown_format: "The file is not a twins-quant-bars-v1 dataset.",
  duplicate_bar: "The file contains the same bar time twice. Nothing is de-duplicated: fix the file.", bars_not_ascending: "The bars are not in ascending time order. Nothing is re-ordered: fix the file.", bad_bar_values: "A bar has impossible prices (high below low, or open/close outside the range).",
  time_without_offset: "A bar time has no UTC offset, so the moment is ambiguous.", outside_session: "An intraday bar lies outside the 09:15-15:30 IST session.", off_grid: "A bar time is not on the timeframe grid.", weekend_bar: "A bar falls on a weekend.", bad_price: "A price is not a plain decimal number.",
  too_many_bars: "The file has too many bars for one import.", bad_field: "A dataset field is missing or malformed.", validation: "A field is missing or malformed.",
  // R5 continued: signal histories, the data centre, options, learning
  no_messages: "The file holds no messages with text.", too_many_messages: "The history has too many messages for one import.", duplicate_message_id: "The file contains the same message id twice.", unknown_source_kind: "Choose a Telegram export or a structured file.", bad_message: "A message in the file is malformed.", bad_message_id: "A message has no usable id.",
  bad_csv: "The CSV file is malformed.", unsupported_time_format: "A time is in a day-first or month-first form, which is ambiguous. Use ISO-8601 or YYYY-MM-DD HH:MM.", file_too_large: "The file is too large for one import.", no_bars: "The file holds no bars.", bad_instrument: "An instrument is missing or not in EXCHANGE:SYMBOL form.", bad_interval: "That timeframe is not supported.",
  price_off_tick: "A price is not a multiple of the tick size recorded for that instrument. The file contradicts the instrument master and was refused.", bars_after_expiry: "The file holds bars after the contract's recorded expiry.", overlapping_terms: "Two rows for one instrument cover overlapping dates.", overlapping_fees: "Two fee schedules for one segment cover overlapping dates.", bad_fees: "A fee schedule is incomplete or malformed.",
  licence_required: "Platform data needs real licence metadata: a licence note of at least 20 characters and the retrieval time. Simulated data is refused.", not_historical: "Only a historical archive is accepted. A live or current option chain is not history.", current_snapshot_not_history: "Every row is one moment, taken when the file was retrieved: that is a current option chain, not a historical record.",
  contract_check_failed: "An option row names a contract that is not in the instrument master, or is observed after its expiry. Save the contract terms first.", greeks_basis_required: "Greeks need a stated basis (provider reported or model derived).", greeks_model_required: "Model-derived Greeks need the model and its inputs.", crossed_quote: "A row has an ask below its bid.", observation_after_retrieval: "A row is dated after the file was retrieved.",
  already_reviewed: "This proposal has already been decided.", not_a_proposal: "Only a proposal can be accepted or dismissed.", unknown_version: "That version does not exist.", already_current: "The current version already has that definition.", sealed: "This record is sealed and cannot be added to.",
};
export const quantError = (e: unknown): { title: string; detail: string } => {
  if (!(e instanceof ApiError)) return { title: "Something went wrong", detail: "The request could not be completed. Reload to see the current state." };
  const known = e.reasons.filter((r) => REASON[r]).map((r) => REASON[r] as string), extra = e.reasons.filter((r) => !REASON[r] && /^[\x20-\x7e]{1,160}$/.test(r));
  const why = [...known, ...extra].join(" ");
  if (e.status === 422) return { title: "Not accepted", detail: why || "The request was refused as invalid. Nothing was stored." };
  if (e.status === 409) return { title: "Not possible now", detail: why || "The current state does not allow this." };
  if (e.status === 404) return { title: "Not found", detail: "This item does not exist, or it is not yours." };
  if (e.status === 403) return { title: "Session check failed", detail: "Reload the page and try again." };
  return { title: "Request failed", detail: "The action could not be completed. Reload to see the current state." };
};
