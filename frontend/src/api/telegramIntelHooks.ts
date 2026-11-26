"use client";
/** Telegram channel and claim intelligence (administrator, D25/D33): read-only queries through this app's own relay. Nothing here writes, approves, sizes or orders. */
import { useQuery } from "@tanstack/react-query";
import { getSessionRoute } from "./client";
import type { ArchiveChannelsT, ChannelDetailT, ChannelPerformanceT, HistoricalMatchesT, TgCandidatesT, TgClaimT, TgPipelineT } from "./telegramIntelTypes";

export type { ArchiveChannelsT, ChannelDetailT, ChannelPerformanceT, HistoricalMatchesT, TgCandidatesT, TgClaimT, TgPipelineT };
const Q = { staleTime: 15_000, retry: false, refetchOnWindowFocus: false } as const;
export const useChannelDetail = (id: string | null) => useQuery({ queryKey: ["tg-channel", id], enabled: id !== null, queryFn: () => getSessionRoute<ChannelDetailT>(`/intelligence/channels/${id}`), ...Q });
export const useChannelPerformance = (id: string | null) => useQuery({ queryKey: ["tg-channel-performance", id], enabled: id !== null, queryFn: () => getSessionRoute<ChannelPerformanceT>(`/intelligence/channels/${id}/performance`), ...Q });
export const useChannelClaims = (id: string | null, kind: "" | "claim" | "ambiguous" | "unsupported") => useQuery({ queryKey: ["tg-claims", id, kind], enabled: id !== null, queryFn: () => getSessionRoute<{ claims: TgClaimT[] }>(`/intelligence/claims?channelId=${id}${kind ? `&kind=${kind}` : ""}&limit=100`), ...Q });
export const useHistoricalMatches = (claimId: string | null) => useQuery({ queryKey: ["tg-matches", claimId], enabled: claimId !== null, queryFn: () => getSessionRoute<HistoricalMatchesT>(`/intelligence/claims/${claimId}/historical-matches`), ...Q });
export const useTgPipeline = () => useQuery({ queryKey: ["tg-pipeline"], queryFn: () => getSessionRoute<TgPipelineT>("/intelligence/pipeline"), ...Q });
export const useTgCandidates = (enabled: boolean) => useQuery({ queryKey: ["tg-candidates"], enabled, queryFn: () => getSessionRoute<TgCandidatesT>("/intelligence/candidates?limit=100"), ...Q });
export const useArchiveChannels = (enabled: boolean) => useQuery({ queryKey: ["tg-archive"], enabled, queryFn: () => getSessionRoute<ArchiveChannelsT>("/intelligence/archive/channels?limit=50"), ...Q });
