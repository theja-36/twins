"use client";
/** Capital and risk reads (GET only, through the authenticated relay; private to the trader, an ADMIN receives 404 so the screen is never mounted for one). Nothing polls and nothing refetches on focus. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError } from "@/state/dataState";
import { apiFetch, getSessionRoute } from "./client";
import { CONTROL_QUERY } from "./controlHooks";
import type { CapitalProfileResponse, CapitalSetBodyT, PolicySetBodyT, RiskControlsResponse, RiskPolicyResponse, RiskStressResponse, SettingSavedT } from "./capitalTypes";

export const useCapitalProfile = (accountId: string) => useQuery({ queryKey: ["capital-profile", accountId], queryFn: () => getSessionRoute<CapitalProfileResponse>(`/capital/profile?accountId=${encodeURIComponent(accountId)}`), enabled: accountId !== "", ...CONTROL_QUERY });
export const useRiskPolicy = (accountId: string) => useQuery({ queryKey: ["risk-policy", accountId], queryFn: () => getSessionRoute<RiskPolicyResponse>(`/risk/policy?accountId=${encodeURIComponent(accountId)}`), enabled: accountId !== "", ...CONTROL_QUERY });
export const useRiskControls = () => useQuery({ queryKey: ["risk-controls"], queryFn: () => getSessionRoute<RiskControlsResponse>("/risk/controls"), ...CONTROL_QUERY });
/** B-11: the stress test of this account's own open paper positions (a what-if on fresh marks; never an approval). */
export const useRiskStress = (accountId: string) => useQuery({ queryKey: ["risk-stress", accountId], queryFn: () => getSessionRoute<RiskStressResponse>(`/risk/stress?accountId=${encodeURIComponent(accountId)}`), enabled: accountId !== "", refetchOnWindowFocus: false });
/** D5: save the trader's OWN capital profile or risk policy (a new audited version, effective now). The server applies every rule; the screen only reports its answer. */
export function useSaveCapital() {
  const qc = useQueryClient();
  return useMutation<SettingSavedT, ApiError, CapitalSetBodyT>({ mutationFn: (b) => apiFetch<SettingSavedT>("/api/session/capital/profile", { method: "POST", body: b }), onSuccess: (d) => { void qc.invalidateQueries({ queryKey: ["capital-profile", d.accountId] }); void qc.invalidateQueries({ queryKey: ["risk-stress", d.accountId] }); void qc.invalidateQueries({ queryKey: ["portfolio", d.accountId] }); } });
}
export function useSaveRiskPolicy() {
  const qc = useQueryClient();
  return useMutation<SettingSavedT, ApiError, PolicySetBodyT>({ mutationFn: (b) => apiFetch<SettingSavedT>("/api/session/risk/policy", { method: "POST", body: b }), onSuccess: (d) => { void qc.invalidateQueries({ queryKey: ["risk-policy", d.accountId] }); void qc.invalidateQueries({ queryKey: ["risk-stress", d.accountId] }); } });
}
/** The trader opens their own paper account (one per trader; a repeat returns it). Refreshes the account list so every screen picks it up. */
export function useOpenPaperAccount() {
  const qc = useQueryClient();
  return useMutation<{ accountId: string; created: boolean; tradingMode: "paper" }, ApiError, { name?: string }>({ mutationFn: (b) => apiFetch("/api/session/accounts", { method: "POST", body: b }), onSuccess: () => { void qc.invalidateQueries(); } });
}

