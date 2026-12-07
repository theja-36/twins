"use client";
/**
 * Phase 10 step 42 (0100): the administrator's AUTO-RELEASE rule and a trader's OWN AUTO-EXECUTION rule (paper only). Reads through the authenticated relay; each write carries the version shown,
 * so a rule changed elsewhere is never overwritten (the server answers 409).
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, getSessionRoute } from "./client";
import { CONTROL_QUERY } from "./controlHooks";
import type { ApiError } from "@/state/dataState";
import type { ApproveAutoReleaseResultT, ApproveAutoReleaseT, AutoExecutionT, AutoReleaseT, SetAutoExecutionResultT, SetAutoExecutionT } from "./autoRulesTypes";

export const useAutoRelease = () => useQuery({ queryKey: ["auto-release"], queryFn: () => getSessionRoute<AutoReleaseT>("/admin/auto-release"), ...CONTROL_QUERY });
export const useApproveAutoRelease = () => {
  const qc = useQueryClient();
  return useMutation<ApproveAutoReleaseResultT, ApiError, ApproveAutoReleaseT>({ mutationFn: (body) => apiFetch("/api/session/admin/auto-release", { method: "POST", body }), onSettled: () => qc.invalidateQueries({ queryKey: ["auto-release"] }) });
};
export const useAutoExecution = () => useQuery({ queryKey: ["auto-execution"], queryFn: () => getSessionRoute<AutoExecutionT>("/auto-execution"), ...CONTROL_QUERY });
export const useSetAutoExecution = () => {
  const qc = useQueryClient();
  return useMutation<SetAutoExecutionResultT, ApiError, SetAutoExecutionT>({ mutationFn: (body) => apiFetch("/api/session/auto-execution", { method: "POST", body }), onSettled: () => qc.invalidateQueries({ queryKey: ["auto-execution"] }) });
};
