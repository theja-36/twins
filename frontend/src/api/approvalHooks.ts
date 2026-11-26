"use client";
/**
 * Stage 09.7: browser mutations for approve / reject / cancel. One idempotency key is minted per ATTEMPT (a dialog opening) and REUSED on every retry of that attempt, so a double click, a retry after a network
 * failure or a replayed request can never approve twice: the backend treats the same key and action as a no-op. The browser never names a user; the session decides who acts. Nothing here executes a paper order.
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "./client";
import { ApiError } from "@/state/dataState";

export type ApprovalVerb = "approve" | "reject" | "cancel";
export interface ApprovalOutcome { decisionId: string; status?: "APPROVED" | "REJECTED"; result?: "CANCELLED" | "INVALIDATED" | "UNCHANGED" }

/** A fresh key for one attempt. crypto.randomUUID needs a secure context; the fallback keeps local HTTP working. */
export function newIdempotencyKey(): string {
  const c = typeof crypto !== "undefined" ? crypto : undefined;
  if (c && typeof c.randomUUID === "function") return `ui-${c.randomUUID()}`;
  const b = new Uint8Array(16); if (c) c.getRandomValues(b);
  return `ui-${Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("")}`;
}

export interface ApprovalRequest { id: string; verb: ApprovalVerb; idempotencyKey: string; reason?: string }
export const approvalBody = (r: ApprovalRequest): Record<string, string> => r.verb === "cancel" ? { reason: r.reason ?? "" } : { idempotencyKey: r.idempotencyKey, ...(r.reason ? { reason: r.reason } : {}) };

export function useApprovalAction() {
  const qc = useQueryClient();
  return useMutation<ApprovalOutcome, ApiError, ApprovalRequest>({
    mutationFn: (r) => apiFetch<ApprovalOutcome>(`/api/session/decisions/${encodeURIComponent(r.id)}/${r.verb}`, { method: "POST", body: approvalBody(r) }),
    onSettled: (_d, _e, r) => {
      // success or conflict: the server is the truth, so re-read the queue, the decision and its linked paper activity
      void qc.invalidateQueries({ queryKey: ["decision-history"] });
      void qc.invalidateQueries({ queryKey: ["decision-detail", r.id] });
    },
  });
}

/** Plain-language copy for every refusal the backend can give. Unknown codes fall back to a generic, honest line. */
export function refusalCopy(e: unknown): { tone: "conflict" | "validation" | "failure"; title: string; detail: string } {
  if (!(e instanceof ApiError)) return { tone: "failure", title: "Something went wrong", detail: "The request could not be completed. Nothing was changed that you can see; reload to check." };
  const by: Record<string, [("conflict" | "validation" | "failure"), string, string]> = {
    NOT_PENDING: ["conflict", "No longer pending", "This decision is no longer waiting for approval, so nothing was changed."],
    ALREADY_ACTIONED: ["conflict", "Already actioned", "This decision was already approved or rejected. The latest state is shown."],
    EXPIRED: ["conflict", "Decision expired", "The validity window of this decision has passed. It can no longer be approved."],
    NOT_QUALIFIED: ["conflict", "Not eligible", "Only a QUALIFIED decision can be approved."],
    REVALIDATION_FAILED: ["conflict", "Risk re-check failed", "The risk and safety controls were re-checked at this moment and the decision no longer passes. Nothing was approved."],
    NOT_PERMITTED: ["failure", "Not permitted", "You are not permitted to do this."],
    NOT_FOUND: ["failure", "Not found", "This decision does not exist, or it is not yours."],
    VALIDATION: ["validation", "Check your input", "The request was rejected as invalid. A reason of 5 to 300 characters is required to reject or cancel."],
    CSRF: ["failure", "Session check failed", "Your session check expired. Reload the page and try again."],
    RATE_LIMITED: ["failure", "Too many attempts", "Too many requests. Wait a moment and try again."],
    RISK_BLOCKED: ["conflict", "Refused by a safety check", "A risk, capital, market-session or approval check failed when the paper order was requested. Nothing was created."],
    EXECUTION_DISABLED: ["failure", "Paper execution is off", "Paper execution is switched off on the server, so no order can be requested."],
    UNAUTHENTICATED: ["failure", "Signed out", "Your session has ended. Sign in again."],
  };
  const hit = by[e.code] ?? (e.status === 429 ? by["RATE_LIMITED"] : e.status === 401 ? by["UNAUTHENTICATED"] : e.status === 403 ? by["CSRF"] : undefined);
  const base = hit ?? ["failure" as const, "Request failed", "The action could not be completed. Try again, or reload to see the current state."];
  return { tone: base[0], title: base[1], detail: e.reasons.length ? `${base[2]} Failed checks: ${e.reasons.join(", ")}.` : base[2] };
}
