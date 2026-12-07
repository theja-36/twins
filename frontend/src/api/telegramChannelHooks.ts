"use client";
/**
 * ADR-030: Telegram signal and news channels, and the shared source monitoring. Every control calls a real backend route through the same-origin relay. The browser never talks to Telegram and
 * never handles a Telegram login: the capture client carries out what an administrator asks, and the screen follows the server's records.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, getSessionRoute } from "./client";
import { ApiError } from "@/state/dataState";
import type { SourceMonitoringT, TelegramChannelDetailT, TelegramChannelsT, TelegramChannelT } from "./telegramChannelTypes";
export type { SourceMonitoringT, TelegramChannelDetailT, TelegramChannelsT, TelegramChannelT } from "./telegramChannelTypes";
const Q = { staleTime: 5_000, retry: false, refetchOnWindowFocus: false } as const;
export const useTelegramChannels = () => useQuery({ queryKey: ["telegram-channels"], queryFn: () => getSessionRoute<TelegramChannelsT>("/integrations/telegram/channels"), ...Q });
export const useTelegramChannel = (id: string | null) => useQuery({ queryKey: ["telegram-channel", id], enabled: id !== null, queryFn: () => getSessionRoute<TelegramChannelDetailT>(`/integrations/telegram/channels/${id}`), ...Q });
export const useSourceMonitoring = () => useQuery({ queryKey: ["source-monitoring"], queryFn: () => getSessionRoute<SourceMonitoringT>("/integrations/monitoring"), ...Q });
function useRefresh() { const qc = useQueryClient(); return () => { for (const k of ["telegram-channels", "telegram-channel", "source-monitoring"]) void qc.invalidateQueries({ queryKey: [k] }); }; }
const post = <T,>(path: string, body: Record<string, unknown>) => apiFetch<T>(`/api/session/integrations/telegram/${path}`, { method: "POST", body });
const enc = encodeURIComponent;
export const useTelegramAdd = () => { const r = useRefresh(); return useMutation<{ channel: TelegramChannelT }, ApiError, { channel: string; purpose: "SIGNAL" | "NEWS"; note?: string }>({ mutationFn: (v) => post("channels", { channel: v.channel, purpose: v.purpose, ...(v.note ? { note: v.note } : {}) }), onSettled: r }); };
export const useTelegramVerify = () => { const r = useRefresh(); return useMutation<{ channel: TelegramChannelT }, ApiError, { id: string }>({ mutationFn: (v) => post(`channels/${enc(v.id)}/verify`, {}), onSettled: r }); };
export const useTelegramState = () => { const r = useRefresh(); return useMutation<{ channel: TelegramChannelT; previousState: string }, ApiError, { id: string; action: "pause" | "resume" | "disconnect" | "remove"; note?: string }>({ mutationFn: (v) => post(`channels/${enc(v.id)}/state`, { action: v.action, ...(v.note ? { note: v.note } : {}) }), onSettled: r }); };
export const useTelegramBackfill = () => { const r = useRefresh(); return useMutation<{ channel: TelegramChannelT }, ApiError, { id: string; maxMessages: number; maxDays: number }>({ mutationFn: (v) => post(`channels/${enc(v.id)}/backfill`, { maxMessages: v.maxMessages, maxDays: v.maxDays }), onSettled: r }); };
