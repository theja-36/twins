/** Types of the Operations Centre relay responses, derived from the strict relay schemas (type-only: no schema code reaches the browser bundle). */
import type { z } from "zod";
import type { OpsAlertsRelay, OpsApiRelay, OpsAuditRelay, OpsBackupsRelay, OpsBudgetsRelay, OpsCanaryRelay, OpsCaptureRelay, OpsDatabaseRelay, OpsOverviewRelay, OpsProvidersRelay, OpsReconciliationsRelay, OpsRedisRelay, OpsReservationsRelay, OpsSchedulerRelay, OpsStateE, OpsWorkersRelay, ReconcileBody } from "@/bff/schemas.ops";

export type OpsState = z.infer<typeof OpsStateE>;
export type OpsOverview = z.infer<typeof OpsOverviewRelay>;
export type OpsApi = z.infer<typeof OpsApiRelay>;
export type OpsDatabase = z.infer<typeof OpsDatabaseRelay>;
export type OpsRedis = z.infer<typeof OpsRedisRelay>;
export type OpsWorkers = z.infer<typeof OpsWorkersRelay>;
export type OpsScheduler = z.infer<typeof OpsSchedulerRelay>;
export type OpsProviders = z.infer<typeof OpsProvidersRelay>;
export type OpsBudgets = z.infer<typeof OpsBudgetsRelay>;
export type OpsReservations = z.infer<typeof OpsReservationsRelay>;
export type UncertainItemT = OpsReservations["items"][number];
export type OpsReconciliations = z.infer<typeof OpsReconciliationsRelay>;
export type OpsAlerts = z.infer<typeof OpsAlertsRelay>;
export type OpsBackups = z.infer<typeof OpsBackupsRelay>;
export type OpsCanary = z.infer<typeof OpsCanaryRelay>;
export type OpsCapture = z.infer<typeof OpsCaptureRelay>;
export type CaptureChannelT = OpsCapture["channels"][number];
export type OpsAudit = z.infer<typeof OpsAuditRelay>;
export type ReconcileInput = z.infer<typeof ReconcileBody>;
