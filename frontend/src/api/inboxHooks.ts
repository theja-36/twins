"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ApiError } from "@/state/dataState";
import type { InboxItemT } from "./inboxTypes";
import { apiFetch, getSessionRoute } from "./client";

/** The trader's approval inbox (migration 0086). Reads refresh every 30 s while the screen is open; every write refreshes the inbox, the signals and the decisions it touches. */
export const useInbox = (open = true) => useQuery({ queryKey: ["inbox", open], queryFn: () => getSessionRoute<{ items: InboxItemT[] }>(`/inbox?open=${open}&limit=50`), refetchInterval: 30_000, retry: false, staleTime: 10_000 });
const useRefresh = () => { const qc = useQueryClient(); return () => { void qc.invalidateQueries({ queryKey: ["inbox"] }); void qc.invalidateQueries({ queryKey: ["signals"] }); void qc.invalidateQueries({ queryKey: ["decisions"] }); void qc.invalidateQueries({ queryKey: ["approvals"] }); void qc.invalidateQueries({ queryKey: ["decision-history"] }); void qc.invalidateQueries({ queryKey: ["analytics", "daily-pnl"] }); }; };
export const useInboxMark = () => { const r = useRefresh(); return useMutation<{ id: string; result: string }, ApiError, { id: string; to: "viewed" | "acknowledged" }>({ mutationFn: (v) => apiFetch(`/api/session/inbox/${encodeURIComponent(v.id)}/${v.to}`, { method: "POST", body: {} }), onSettled: r }); };
export const useInboxAct = () => {
  const r = useRefresh();
  return useMutation<{ notificationId: string; decisionId: string; status: "APPROVED" | "REJECTED" }, ApiError, { id: string; verb: "approve" | "reject"; fingerprint: string; reason?: string }>({
    mutationFn: (v) => apiFetch(`/api/session/inbox/${encodeURIComponent(v.id)}/${v.verb}`, { method: "POST", body: { fingerprint: v.fingerprint, ...(v.reason ? { reason: v.reason } : {}) } }), onSettled: r,
  });
};
