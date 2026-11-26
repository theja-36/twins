"use client";
/** The signed-in trader's "alerts read up to" marker, kept on the server (WS-5) so it follows them across browsers. One timestamp: no alert content is stored or sent. Nothing polls. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError } from "@/state/dataState";
import { apiFetch, getSessionRoute } from "./client";
import { CONTROL_QUERY } from "./controlHooks";

export interface AlertReadMarker { scope: "TRADER_ALERTS"; seenThrough: string | null }
const KEY = ["alert-read-marker"] as const;
export const useAlertReadMarker = () => useQuery({ queryKey: KEY, queryFn: () => getSessionRoute<AlertReadMarker>("/alerts/read-marker"), ...CONTROL_QUERY });
export function useMarkAlertsRead() {
  const qc = useQueryClient();
  return useMutation<AlertReadMarker, ApiError, { seenThrough: string }>({
    mutationFn: (b) => apiFetch<AlertReadMarker>("/api/session/alerts/read-marker", { method: "POST", body: b }),
    onSuccess: (d) => { qc.setQueryData(KEY, d); }, // the server's answer is the marker in force (it never moves backwards)
  });
}
