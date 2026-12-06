"use client";
/**
 * 5 Dec 2026 (owner decision): the trader's OWN broker connections and live trading. Reads through the authenticated relay; every write is a strict relayed POST.
 * Credentials typed by the trader are sent once (connect / session) and never come back: no hook here returns a secret. A live order is two steps: usePreviewLiveOrder, then
 * useConfirmLiveOrder with the terms hash of that preview. Cancelling (one or all) is never blocked.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, getSessionRoute } from "./client";
import { CONTROL_QUERY } from "./controlHooks";
import type { ApiError } from "@/state/dataState";
import type { BrokersT, CancelAllT, ConfirmT, ConnectBodyT, ConnectionT, DisconnectResultT, LimitsBodyT, LiveFundsT, LiveLimitsT, LiveOrdersT, LivePositionsT, ModeBodyT, ModeResultT, PreviewBodyT, PreviewT, SessionBodyT } from "./brokerTypes";

const LIVE_KEYS = [["brokers"], ["live-orders"], ["live-positions"], ["live-funds"], ["live-limits"], ["trading-mode"]] as const;
const LIVE_QUERY = { ...CONTROL_QUERY, staleTime: 5_000 } as const;
export const useBrokers = () => useQuery({ queryKey: ["brokers"], queryFn: () => getSessionRoute<BrokersT>("/brokers"), ...CONTROL_QUERY });
export const useLiveLimits = () => useQuery({ queryKey: ["live-limits"], queryFn: () => getSessionRoute<LiveLimitsT>("/live/limits"), ...CONTROL_QUERY });
export const useLiveOrders = (enabled = true) => useQuery({ queryKey: ["live-orders"], queryFn: () => getSessionRoute<LiveOrdersT>("/live/orders"), enabled, ...LIVE_QUERY });
export const useLivePositions = (enabled = true) => useQuery({ queryKey: ["live-positions"], queryFn: () => getSessionRoute<LivePositionsT>("/live/positions"), enabled, ...LIVE_QUERY });
export const useLiveFunds = (enabled = true) => useQuery({ queryKey: ["live-funds"], queryFn: () => getSessionRoute<LiveFundsT>("/live/funds"), enabled, ...LIVE_QUERY });

function useLiveWrite<Res, Body>(path: (b: Body) => string, body: (b: Body) => unknown = (b) => b) {
  const qc = useQueryClient();
  return useMutation<Res, ApiError, Body>({ mutationFn: (b) => apiFetch<Res>(`/api/session${path(b)}`, { method: "POST", body: body(b) }), onSettled: () => { for (const k of LIVE_KEYS) void qc.invalidateQueries({ queryKey: [...k] }); } });
}
export const useConnectBroker = () => useLiveWrite<{ connection: ConnectionT }, ConnectBodyT>(() => "/brokers/connections");
export const useBrokerSignIn = () => useLiveWrite<{ loginUrl: string }, { id: string }>((b) => `/brokers/connections/${b.id}/sign-in`, () => ({}));
export const useBrokerSession = () => useLiveWrite<{ connection: ConnectionT }, SessionBodyT & { id: string }>((b) => `/brokers/connections/${b.id}/session`, (b) => ({ params: b.params, ...(b.state !== undefined ? { state: b.state } : {}) }));
export const useVerifyBroker = () => useLiveWrite<{ connection: ConnectionT }, { id: string }>((b) => `/brokers/connections/${b.id}/verify`, () => ({}));
export const useDisconnectBroker = () => useLiveWrite<DisconnectResultT, { id: string }>((b) => `/brokers/connections/${b.id}/disconnect`, () => ({}));
export const useSelectTradingMode = () => useLiveWrite<ModeResultT, ModeBodyT>(() => "/brokers/mode");
export const useSetLiveLimits = () => useLiveWrite<{ limits: NonNullable<LiveLimitsT["limits"]> }, LimitsBodyT>(() => "/live/limits");
export const usePreviewLiveOrder = () => useLiveWrite<PreviewT, PreviewBodyT>(() => "/live/orders/preview");
export const useConfirmLiveOrder = () => useLiveWrite<ConfirmT, { ticketId: string; termsHash: string }>((b) => `/live/orders/${b.ticketId}/confirm`, (b) => ({ termsHash: b.termsHash }));
export const useCancelLiveOrder = () => useLiveWrite<{ ok: boolean; reason: string | null }, { id: string }>((b) => `/live/orders/${b.id}/cancel`, () => ({}));
export const useCancelAllLiveOrders = () => useLiveWrite<CancelAllT, Record<string, never>>(() => "/live/orders/cancel-all", () => ({}));
