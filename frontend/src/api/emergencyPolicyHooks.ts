"use client";
/**
 * Phase 9 step 37 (EX-12): the owner's emergency-position policy. Reads through the authenticated relay (the backend answers only an administrator) and the one write: approving a new version.
 * Nothing polls. The write carries the version the administrator saw, so it can never overwrite a policy they did not read.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, getSessionRoute } from "./client";
import { CONTROL_QUERY } from "./controlHooks";
import type { ApiError } from "@/state/dataState";
import type { ApprovePolicyResultT, ApprovePolicyT, EmergencyPolicyT } from "./emergencyPolicyTypes";

export const useEmergencyPolicy = () => useQuery({ queryKey: ["emergency-policy"], queryFn: () => getSessionRoute<EmergencyPolicyT>("/admin/emergency-policy"), ...CONTROL_QUERY });
export const useApproveEmergencyPolicy = () => {
  const qc = useQueryClient();
  return useMutation<ApprovePolicyResultT, ApiError, ApprovePolicyT>({ mutationFn: (body) => apiFetch("/api/session/admin/emergency-policy", { method: "POST", body }), onSettled: () => qc.invalidateQueries({ queryKey: ["emergency-policy"] }) });
};
