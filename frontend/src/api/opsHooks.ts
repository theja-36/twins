"use client";
/**
 * R3 Operations Centre reads (GET only, through the authenticated relay; the backend answers everyone but an administrator with 403) and the ONE write, the evidenced reconciliation.
 * Nothing polls and nothing refetches on focus: each section has a Refresh button. A section is fetched only while it is open.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, getSessionRoute } from "./client";
import { CONTROL_QUERY } from "./controlHooks";
import type { ApiError } from "@/state/dataState";
import type { OpsAlerts, OpsApi, OpsAudit, OpsBackups, OpsCanary, OpsCapture, OpsBudgets, OpsDatabase, OpsOverview, OpsProviders, OpsReconciliations, OpsRedis, OpsReservations, OpsScheduler, OpsWorkers, ReconcileInput } from "./opsTypes";

export const OPS_SECTIONS = ["overview", "api", "database", "redis", "workers", "scheduler", "providers", "budgets", "reservations", "alerts", "history", "reconciliations", "audit"] as const;
export type OpsSection = (typeof OPS_SECTIONS)[number];
const q = <T,>(key: string, path: string, enabled: boolean) => ({ queryKey: ["ops", key], queryFn: () => getSessionRoute<T>(path), enabled, ...CONTROL_QUERY });
export const useOpsOverview = (on = true) => useQuery(q<OpsOverview>("overview", "/admin/operations/overview", on));
export const useOpsApi = (on = true) => useQuery(q<OpsApi>("api", "/admin/operations/api", on));
export const useOpsDatabase = (on = true) => useQuery(q<OpsDatabase>("database", "/admin/operations/database", on));
export const useOpsRedis = (on = true) => useQuery(q<OpsRedis>("redis", "/admin/operations/redis", on));
export const useOpsWorkers = (on = true) => useQuery(q<OpsWorkers>("workers", "/admin/operations/workers", on));
export const useOpsScheduler = (on = true) => useQuery(q<OpsScheduler>("scheduler", "/admin/operations/scheduler", on));
export const useOpsProviders = (on = true) => useQuery(q<OpsProviders>("providers", "/admin/operations/providers", on));
export const useOpsBudgets = (on = true) => useQuery(q<OpsBudgets>("budgets", "/admin/operations/budgets", on));
export const useOpsReservations = (on = true) => useQuery(q<OpsReservations>("reservations", "/admin/operations/reservations", on));
export const useOpsReconciliations = (on = true) => useQuery(q<OpsReconciliations>("reconciliations", "/admin/operations/reconciliations", on));
export const useOpsAlerts = (on = true) => useQuery(q<OpsAlerts>("alerts", "/admin/operations/alerts", on));
export const useOpsBackups = (on = true) => useQuery(q<OpsBackups>("backups", "/admin/operations/backups", on));
export const useOpsCanary = (on = true) => useQuery(q<OpsCanary>("canary", "/admin/operations/canary", on));
export const useOpsCapture = (on = true) => useQuery(q<OpsCapture>("capture", "/admin/operations/capture", on));
export const useOpsAudit = (on = true) => useQuery(q<OpsAudit>("audit", "/admin/operations/audit", on));
export const useReconcile = () => {
  const qc = useQueryClient();
  return useMutation<{ result: "RECORDED" | "DUPLICATE" }, ApiError, ReconcileInput>({
    mutationFn: (body) => apiFetch("/api/session/admin/operations/reservations/reconcile", { method: "POST", body }),
    onSettled: () => { for (const k of ["reservations", "reconciliations", "budgets", "overview", "audit"]) void qc.invalidateQueries({ queryKey: ["ops", k] }); },
  });
};

/** Plain-language text for every refusal the reconciliation door can give (the database decides; the screen only explains). */
export const RECONCILE_REFUSAL: Record<string, string> = {
  EVIDENCE_REQUIRED: "This decision needs provider evidence of the right kind (usage report, invoice or run usage to settle; a provider confirmation to release or confirm not billed).",
  AMOUNT_REQUIRED: "Settling needs the provider-reported amount.", AMOUNT_NOT_ALLOWED: "Only a settlement carries an amount.", AMOUNT_ABOVE_RESERVATION: "The amount is above what this reservation could have cost; it was refused.",
  PROVIDER_RUN_EXISTS: "A provider run id was recorded for this collection, which proves a run started: it can never be released as 'not started'. Settle it on the run's reported usage instead.",
  NOT_APPLICABLE: "This decision does not apply to this kind of reservation.", INVALID_INPUT: "Some field is missing or malformed.", INVALID_EVIDENCE_REF: "The evidence reference must be 4-120 characters of letters, digits and . : / # _ -.",
  IDEMPOTENCY_KEY_REUSED: "This request key was already used for a different decision. Close the dialog and start again.", NOT_RECONCILABLE: "This reservation is no longer reconcilable: it was already decided, is no longer uncertain, or is too recent.",
  NOT_FOUND: "No such reservation.", DENIED: "Only an active administrator may reconcile.",
};
