"use client";
/** Stage 10.7: Integration Expert Centre queries and mutations. Experts only read and advise: no hook here changes an integration. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, getSessionRoute } from "./client";
import { ApiError } from "@/state/dataState";
import type { AdminExpertsT, ExpertContextT, ExpertDiagnoseT, ExpertsT } from "./expertTypes";

const Q = { staleTime: 10_000, retry: false, refetchOnWindowFocus: false } as const;
export const useExperts = () => useQuery({ queryKey: ["experts"], queryFn: () => getSessionRoute<ExpertsT>("/experts"), ...Q });
export const useAdminExperts = () => useQuery({ queryKey: ["admin-experts"], queryFn: () => getSessionRoute<AdminExpertsT>("/admin/experts"), ...Q });
export const useExpertHistory = () => useQuery({ queryKey: ["expert-history"], queryFn: () => getSessionRoute<{ diagnoses: Array<Omit<ExpertDiagnoseT, "created">> }>("/experts/diagnoses"), ...Q });
export const useExpertPreview = () => useMutation<ExpertContextT, ApiError, { agent: string; connection: string | null }>({ mutationFn: (v) => getSessionRoute<ExpertContextT>(`/experts/context?agent=${encodeURIComponent(v.agent)}${v.connection ? `&connection=${encodeURIComponent(v.connection)}` : ""}`) });
function useRefresh() { const qc = useQueryClient(); return () => { for (const k of ["experts", "admin-experts", "expert-history", "ai-runs", "ai-usage"]) void qc.invalidateQueries({ queryKey: [k] }); }; }
export const useDiagnose = () => { const r = useRefresh(); return useMutation<ExpertDiagnoseT, ApiError, Record<string, unknown>>({ mutationFn: (b) => apiFetch("/api/session/experts/diagnose", { method: "POST", body: b }), onSettled: r }); };
export const useExpertSetting = () => { const r = useRefresh(); return useMutation<unknown, ApiError, { agentId: string; enabled: boolean; note?: string }>({ mutationFn: (b) => apiFetch("/api/session/admin/experts/settings", { method: "POST", body: b }), onSettled: r }); };
export const EXPERT_CODE: Record<string, string> = {
  TASK_NOT_ENABLED: "An administrator has not routed the diagnosis task to a model yet.", MODEL_NOT_APPROVED: "The routed model is not approved: nothing was sent.", PRICE_UNKNOWN: "The routed model has no verified price, so its cost cannot be bounded.", NO_ENABLED_CONNECTION: "You have no enabled connection to the routed AI provider.", MODEL_NOT_LISTED: "The routed model is no longer listed by its provider.",
  BUDGET_USER_DAILY: "Your daily AI budget would be exceeded.", BUDGET_USER_MONTHLY: "Your monthly AI budget would be exceeded.", BUDGET_PLATFORM_DAILY: "The platform's daily AI budget would be exceeded.", BUDGET_PLATFORM_MONTHLY: "The platform's monthly AI budget would be exceeded.", RATE_LIMITED: "Too many diagnoses in a short time.",
  EVIDENCE_REF_UNKNOWN: "The model cited evidence that was not supplied, so its answer was refused.", CONFIDENCE_UNSUPPORTED: "The model claimed more confidence than its cited evidence supports, so its answer was refused.", OUTPUT_SCHEMA_MISMATCH: "The model's answer did not have the required structure and was refused.", OUTPUT_NOT_JSON: "The model's answer was not in the required format and was refused.", SERVER_ERROR: "The AI provider reported an error.", TIMEOUT: "The AI provider did not answer in time.",
};
export const expertError = (e: unknown): { title: string; detail: string } => {
  if (!(e instanceof ApiError)) return { title: "Something went wrong", detail: "The request could not be completed." };
  const why = e.reasons.map((r) => ({ not_implemented: "This specialist is not implemented: TWINS has no adapter for that provider.", agent_disabled: "An administrator disabled this specialist.", rate_limited: "Too many requests in a short time." } as Record<string, string>)[r] ?? r).join(" ");
  if (e.status === 409) return { title: "Not available", detail: why || "This specialist cannot run now." };
  if (e.status === 422) return { title: "Check your input", detail: why || "The request was refused as invalid." };
  if (e.status === 404) return { title: "Not found", detail: "That specialist or connection does not exist, or it is not yours." };
  if (e.status === 503) return { title: "Not available right now", detail: why || "Try again shortly." };
  return { title: "Request failed", detail: why || "The action could not be completed." };
};
