"use client";
/** Phase 9 step 38 (EX-06, RE-06): the owner's management policy. Reads through the authenticated relay (the backend answers only an administrator) and the one write, which carries the version shown. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, getSessionRoute } from "./client";
import { CONTROL_QUERY } from "./controlHooks";
import type { ApiError } from "@/state/dataState";
import type { ApproveManagementResultT, ApproveManagementT, ManagementPolicyT } from "./managementPolicyTypes";

export const useManagementPolicy = () => useQuery({ queryKey: ["management-policy"], queryFn: () => getSessionRoute<ManagementPolicyT>("/admin/management-policy"), ...CONTROL_QUERY });
export const useApproveManagementPolicy = () => {
  const qc = useQueryClient();
  return useMutation<ApproveManagementResultT, ApiError, ApproveManagementT>({ mutationFn: (body) => apiFetch("/api/session/admin/management-policy", { method: "POST", body }), onSettled: () => qc.invalidateQueries({ queryKey: ["management-policy"] }) });
};
