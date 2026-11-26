"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ApiError } from "@/state/dataState";
import { apiFetch, getSessionRoute } from "./client";

/** Recommendation reassignment (administrators, migration 0088). The database door decides; these hooks only ask and show the answer. Shapes are declared here so browser code imports no BFF module. */
export interface ReassignmentT { id: string; candidateId: string; fromUserId: string; toUserId: string; actorId: string; reason: string; outcome: "APPLIED" | "REFUSED"; refusalCode: string | null; cancelledDecisions: number; policyVersion: number | null; createdAt: string }
export const useReassignments = () => useQuery({ queryKey: ["admin-reassignments"], queryFn: () => getSessionRoute<{ reassignments: ReassignmentT[] }>("/admin/distribution/reassignments?limit=100"), retry: false, staleTime: 15_000 });
export const useReassign = () => {
  const qc = useQueryClient();
  return useMutation<{ status: "APPLIED"; cancelledDecisions: number; note: string }, ApiError, { candidateId: string; fromTraderId: string; toTraderId: string; reason: string }>({
    mutationFn: (b) => apiFetch("/api/session/admin/distribution/reassign", { method: "POST", body: b }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["admin-reassignments"] }); void qc.invalidateQueries({ queryKey: ["admin-distributions"] }); },
  });
};
