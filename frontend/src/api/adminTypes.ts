/** Types of the administrator relay responses, derived from the strict relay schemas (type-only: no schema code reaches the browser bundle). */
import type { z } from "zod";
import type { AdminAuditRelay, AdminDataSourcesRelay, AdminNotificationsRelay, AdminObservabilityRelay, AdminSystemRelay, AdminUsersRelay } from "@/bff/schemas.admin";

export type AdminUsersResponse = z.infer<typeof AdminUsersRelay>;
export type AdminUserT = AdminUsersResponse["users"][number];
export type AdminSystemResponse = z.infer<typeof AdminSystemRelay>;
export type AdminNotificationsResponse = z.infer<typeof AdminNotificationsRelay>;
export type AdminNotificationT = AdminNotificationsResponse["notifications"][number];
export type AdminObservabilityResponse = z.infer<typeof AdminObservabilityRelay>;
export type QueueRowT = AdminObservabilityResponse["queues"][number];
export type AdminAuditResponse = z.infer<typeof AdminAuditRelay>;
export type AuditRowT = AdminAuditResponse["events"][number];
export type AdminDataSourcesResponse = z.infer<typeof AdminDataSourcesRelay>;
