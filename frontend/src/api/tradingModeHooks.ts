"use client";
/**
 * 0107: the trader's OWN Paper / Live mode selection. Reads through the authenticated relay; the write carries the version shown (409 on a stale write).
 * A LIVE request is answered 403 LIVE_MODE_LOCKED by the API (and audit-logged there); the screen never sends one, because the Live option is disabled.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, getSessionRoute } from "./client";
import { CONTROL_QUERY } from "./controlHooks";
import type { ApiError } from "@/state/dataState";
import type { SetTradingModeResultT, SetTradingModeT, TradingModeT } from "./tradingModeTypes";

export const useTradingMode = () => useQuery({ queryKey: ["trading-mode"], queryFn: () => getSessionRoute<TradingModeT>("/trading-mode"), ...CONTROL_QUERY });
export const useSetTradingMode = () => {
  const qc = useQueryClient();
  return useMutation<SetTradingModeResultT, ApiError, SetTradingModeT>({ mutationFn: (body) => apiFetch("/api/session/trading-mode", { method: "POST", body }), onSettled: () => qc.invalidateQueries({ queryKey: ["trading-mode"] }) });
};
