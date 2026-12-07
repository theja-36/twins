"use client";
/** Stage 10.8: marketplace queries and mutations. Every change only QUEUES a typed job; the separate runner performs it. Jobs are polled until they finish. */
import { useEffect, useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, getSessionRoute } from "./client";
import { ApiError } from "@/state/dataState";
import type { AdminMarketplaceT, InstallationDetailT, InstallationT, JobT, MarketplaceT } from "./marketplaceTypes";

const Q = { staleTime: 5_000, retry: false, refetchOnWindowFocus: false } as const;
export const live = (s: string | undefined) => s === "QUEUED" || s === "RUNNING"; // RECOVERY_REQUIRED is not polled: it waits for review
export const useMarketplace = () => useQuery({ queryKey: ["marketplace"], queryFn: () => getSessionRoute<MarketplaceT>("/marketplace/modules"), ...Q, refetchInterval: (q) => ((q.state.data?.installations ?? []).some((i) => i.status === "PENDING") ? 2000 : false) });
export const useAdminMarketplace = () => useQuery({ queryKey: ["admin-marketplace"], queryFn: () => getSessionRoute<AdminMarketplaceT>("/admin/marketplace"), ...Q });
export const useInstallation = (id: string | null) => useQuery({ queryKey: ["marketplace-installation", id], enabled: !!id, queryFn: () => getSessionRoute<InstallationDetailT>(`/marketplace/installations/${encodeURIComponent(id ?? "")}`), ...Q, refetchInterval: (q) => (q.state.data?.jobs.some((j) => live(j.status)) ? 2000 : false) });
/** Stage 10.10 (D-05): jobs finish asynchronously in the runner. When the last running job of a view finishes, the module list is refreshed so it never shows a stale state (e.g. a module still listed after its uninstall completed). */
export function useRefreshWhenSettled(running: number | undefined): void {
  const qc = useQueryClient(), prev = useRef<number | undefined>(undefined);
  useEffect(() => { if (prev.current !== undefined && prev.current > 0 && running === 0) for (const k of ["marketplace", "admin-marketplace"]) void qc.invalidateQueries({ queryKey: [k] }); prev.current = running; }, [running, qc]);
}
export const useJob = (id: string | null) => useQuery({ queryKey: ["marketplace-job", id], enabled: !!id, queryFn: () => getSessionRoute<{ job: JobT }>(`/marketplace/jobs/${encodeURIComponent(id ?? "")}`), ...Q, refetchInterval: (q) => (live(q.state.data?.job.status) ? 1500 : false) });
function useRefresh() { const qc = useQueryClient(); return () => { for (const k of ["marketplace", "admin-marketplace", "marketplace-installation"]) void qc.invalidateQueries({ queryKey: [k] }); }; }
export const useInstall = () => { const r = useRefresh(); return useMutation<{ installation: InstallationT; job: JobT; created: boolean }, ApiError, { moduleId: string; version: string; idempotencyKey: string }>({ mutationFn: (b) => apiFetch("/api/session/marketplace/installations", { method: "POST", body: b }), onSettled: r }); };
export const useSetEnabled = () => { const r = useRefresh(); return useMutation<{ installation: InstallationT }, ApiError, { id: string; enabled: boolean }>({ mutationFn: ({ id, enabled }) => apiFetch(`/api/session/marketplace/installations/${encodeURIComponent(id)}/state`, { method: "POST", body: { enabled } }), onSettled: r }); };
export const useQueueJob = () => { const r = useRefresh(); return useMutation<{ job: JobT; created: boolean }, ApiError, { id: string; body: Record<string, unknown> }>({ mutationFn: ({ id, body }) => apiFetch(`/api/session/marketplace/installations/${encodeURIComponent(id)}/jobs`, { method: "POST", body }), onSettled: r }); };
export const useCancelJob = () => { const r = useRefresh(); return useMutation<{ job: JobT }, ApiError, { id: string }>({ mutationFn: ({ id }) => apiFetch(`/api/session/marketplace/jobs/${encodeURIComponent(id)}/cancel`, { method: "POST", body: {} }), onSettled: r }); };
export const useDecideModule = () => { const r = useRefresh(); return useMutation<unknown, ApiError, { moduleId: string; version: string; decision: "APPROVED" | "REJECTED" | "REVOKED"; note?: string }>({ mutationFn: (b) => apiFetch("/api/session/admin/marketplace/decisions", { method: "POST", body: b }), onSettled: r }); };

export const MARKET_CODE: Record<string, string> = {
  RUNTIME_BLOCKED: "The isolated runtime is not available on this host, so nothing was run.", APPROVAL_NOT_ACTIVE: "The approval for this exact version is no longer active.", APPROVAL_PERMISSIONS_MISMATCH: "The approved permissions differ from the catalogue entry.",
  MODULE_NOT_INSTALLABLE: "This module is not installable.", ARTIFACT_NOT_IN_CATALOGUE: "This artifact is not in the catalogue.", ARTIFACT_DIGEST_MISMATCH: "The artifact did not match its pinned digest and was refused.", ARTIFACT_SOURCE_UNAVAILABLE: "There is no approved source for this artifact.",
  STAGED_DIGEST_MISMATCH: "The staged files did not match the inspected artifact.", STAGING_FAILED: "Staging into the isolated volume failed.", MODULE_DISABLED: "Enable the module before running it.", NOT_INSTALLED: "The module is not installed.",
  TIMEOUT: "The module exceeded its time limit and was stopped.", MEMORY_LIMIT: "The module exceeded its memory limit and was stopped.", OUTPUT_TOO_LARGE: "The module produced too much output and was stopped.", MODULE_EXIT_NONZERO: "The module reported an error.",
  OUTPUT_PROTOCOL_VIOLATION: "The module's output did not follow the protocol and was refused.", POLICY_VIOLATION: "The container did not match the isolation policy and was not started.", CLEANUP_UNVERIFIED: "Cleanup could not be verified; the module was not marked uninstalled.",
  NO_PREVIOUS_VERSION: "There is no previous version to roll back to.", PREVIOUS_VOLUME_MISSING: "The previous version's files are no longer present.", HEALTH_MISMATCH: "The module did not answer the health probe correctly.", ALREADY_ON_VERSION: "Already on that version.", RUNNER_ERROR: "The runner failed unexpectedly.",
};
export const marketError = (e: unknown): { title: string; detail: string } => {
  if (!(e instanceof ApiError)) return { title: "Something went wrong", detail: "The request could not be completed." };
  const why = e.reasons.map((r) => ({ approval_required: "An administrator has not approved this exact version.", not_installable: "This module is not installable.", already_installed: "This module is already installed.", disabled: "Enable the module first.", busy: "Another change is already queued for this module.", approval_revoked: "The approval for this version was revoked.", limit: "Installation limit reached.", not_queued: "Only a job that has not started can be cancelled.", rate_limited: "Too many runs in a short time.", no_previous: "There is no previous version." } as Record<string, string>)[r] ?? r).join(" ");
  if (e.status === 409) return { title: "Not available", detail: why || "This action is not possible now." };
  if (e.status === 422) return { title: "Check your input", detail: why || "The request was refused as invalid." };
  if (e.status === 404) return { title: "Not found", detail: "That module or installation does not exist, or it is not yours." };
  if (e.status === 503) return { title: "Not available right now", detail: why || "Try again shortly." };
  return { title: "Request failed", detail: why || "The action could not be completed." };
};
