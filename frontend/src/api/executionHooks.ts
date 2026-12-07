"use client";
/**
 * Stage 09.8: the explicit PAPER execution request. Approval never calls this. The body carries ONLY an idempotency key (minted per attempt, reused on retry); mode, instrument, side, quantity and price are decided by the server from the
 * approved decision, and the server re-checks risk, capital, the market session and the price source before accepting. Nothing here computes a fill or a price.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, getSessionRoute } from "./client";
import { ApiError } from "@/state/dataState";

/** The shapes the BFF relays (schemas.approval.ts / schemas.decisions.ts parse them strictly); declared here so browser code imports no BFF module. */
export interface ExecuteOutcome { decisionId: string; mode: "PAPER"; simulated: true; status: "ORDER_OPEN" | "PARTIALLY_FILLED" | "FILLED"; requestId: string; orderId: string; duplicate: boolean; filledQuantity: string; reason?: string }
export interface ExecutionPreview { decisionId: string; mode: "PAPER"; simulated: true; approved: boolean; invalidated: boolean; expired: boolean; executionEnabled: boolean; instrument: string; exchange: string; side: "BUY" | "SELL"; quantity: string | null; lots: number | null; orderType: "MARKET"; maxLossAtStop: string | null; slippageBps: number; maxPriceAgeSeconds: number; fillFraction: number; priceSource: { name: string; dataSource: "FIXTURE" | "LIVE" | "HISTORICAL" } | null; requestState: string | null }

export const useExecutionPreview = (id: string, enabled: boolean) => useQuery({ queryKey: ["execution-preview", id], enabled, retry: false, staleTime: 15_000, refetchOnWindowFocus: false, queryFn: () => getSessionRoute<ExecutionPreview>(`/decisions/${encodeURIComponent(id)}/execution-preview`) });

export function useExecuteRequest() {
  const qc = useQueryClient();
  return useMutation<ExecuteOutcome, ApiError, { id: string; idempotencyKey: string; limitPrice?: string; /** step 45: a STOP entry trigger */ stopPrice?: string }>({
    mutationFn: (r) => apiFetch<ExecuteOutcome>(`/api/session/decisions/${encodeURIComponent(r.id)}/execute`, { method: "POST", body: { idempotencyKey: r.idempotencyKey, ...(r.limitPrice ? { limitPrice: r.limitPrice } : {}), ...(r.stopPrice ? { stopPrice: r.stopPrice } : {}) } }),
    onSettled: (_d, _e, r) => {
      for (const k of [["execution-preview", r.id], ["paper-orders-decision", r.id], ["decision-detail", r.id], ["paper-orders"], ["paper-positions"], ["portfolio"]]) void qc.invalidateQueries({ queryKey: k });
    },
  });
}
