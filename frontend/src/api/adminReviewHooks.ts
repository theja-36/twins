/** Phase 8 step 10 (GR-05): the administrator's approval before distribution. Types derived from the strict relay schemas (type-only: no schema code reaches the browser bundle). */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { z } from "zod";
import type { ReviewBody, ReviewQueueRelay, ReviewRelay } from "@/bff/schemas.adminReview";
import type { ApiError } from "@/state/dataState";
import { apiFetch, getSessionRoute } from "./client";

export type ReviewQueueT = z.infer<typeof ReviewQueueRelay>;
export type ReviewCandidateT = ReviewQueueT["pending"][number];
/** Owner decision 5 Dec 2026 (0114): why a pending candidate was not released automatically ("held back (score 74.9 < 75)"), and the automatic releases. */
export type ReleaseScreenT = NonNullable<ReviewCandidateT["release"]>;
export type AutoReleasedT = NonNullable<ReviewQueueT["autoReleased"]>[number];
export type ReviewAnswerT = z.infer<typeof ReviewRelay>;
export type ReviewBodyT = z.infer<typeof ReviewBody>;
export const useReviewQueue = () => useQuery({ queryKey: ["admin-review-queue"], queryFn: () => getSessionRoute<ReviewQueueT>("/admin/opportunities/review-queue?limit=50"), retry: false, staleTime: 15_000 });
export function useReviewCandidate() {
  const qc = useQueryClient();
  return useMutation<ReviewAnswerT, ApiError, { candidateId: string } & ReviewBodyT>({
    mutationFn: ({ candidateId, ...b }) => apiFetch<ReviewAnswerT>(`/api/session/admin/opportunities/${candidateId}/review`, { method: "POST", body: b }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["admin-review-queue"] }); void qc.invalidateQueries({ queryKey: ["candidates"] }); },
  });
}
