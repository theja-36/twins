"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ApiError } from "@/state/dataState";
import { apiFetch } from "./client";

export interface ScanRequestT { status: "QUEUED" | "ALREADY_REQUESTED"; slot: string; requestedAt: string }
/** How long after an accepted request the scan list and the candidates are read again. A scan takes a few seconds; nothing polls beyond these. */
export const SCAN_RECHECK_MS = [3_000, 10_000, 25_000] as const;

/**
 * "Scan now": asks the server for one scan. The request carries nothing; the server decides who may ask and what is scanned. After an accepted request the latest scan and the candidate list are read
 * again a few times so the result appears without a manual reload.
 */
export function useScanNow() {
  const qc = useQueryClient();
  return useMutation<ScanRequestT, ApiError, void>({
    mutationFn: () => apiFetch<ScanRequestT>("/api/session/opportunities/scans", { method: "POST", body: {} }),
    onSuccess: () => { for (const ms of SCAN_RECHECK_MS) setTimeout(() => { void qc.invalidateQueries({ queryKey: ["scans"] }); void qc.invalidateQueries({ queryKey: ["candidates"] }); }, ms); },
  });
}
