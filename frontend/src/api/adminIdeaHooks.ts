/** Phase 7 step 9 (GR-04): an administrator's own idea. Types derived from the strict relay schemas (type-only: no schema code reaches the browser bundle). */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { z } from "zod";
import type { AdminIdeaBody, AdminIdeaRelay } from "@/bff/schemas.adminIdea";
import { ApiError } from "@/state/dataState";
import { apiFetch } from "./client";

export type AdminIdeaBodyT = z.infer<typeof AdminIdeaBody>;
export type AdminIdeaAnswerT = z.infer<typeof AdminIdeaRelay>;
export function useSubmitAdminIdea() {
  const qc = useQueryClient();
  return useMutation<AdminIdeaAnswerT, ApiError, AdminIdeaBodyT>({ mutationFn: (b) => apiFetch<AdminIdeaAnswerT>("/api/session/admin/opportunities/ideas", { method: "POST", body: b }), onSuccess: () => { void qc.invalidateQueries({ queryKey: ["candidates"] }); } });
}
