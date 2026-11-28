"use client";
/** Administrator reads (GET only, through the authenticated relay; the backend answers everyone but an administrator with 403). Nothing polls and nothing refetches on focus: the screen has a Refresh button. */
import { useQuery } from "@tanstack/react-query";
import { getSessionRoute } from "./client";
import { CONTROL_QUERY } from "./controlHooks";
import type { AdminAuditResponse, AdminDataSourcesResponse, AdminNotificationsResponse, AdminObservabilityResponse, AdminSystemResponse, AdminUsersResponse } from "./adminTypes";
import type { AdminDataQualityT } from "./feedAnalyticsTypes";

export const useAdminUsers = () => useQuery({ queryKey: ["admin-users"], queryFn: () => getSessionRoute<AdminUsersResponse>("/admin/users"), ...CONTROL_QUERY });
export const useAdminSystem = () => useQuery({ queryKey: ["admin-system"], queryFn: () => getSessionRoute<AdminSystemResponse>("/admin/system"), ...CONTROL_QUERY });
export const useAdminNotifications = (limit = 100) => useQuery({ queryKey: ["admin-notifications", limit], queryFn: () => getSessionRoute<AdminNotificationsResponse>(`/admin/notifications?limit=${limit}`), ...CONTROL_QUERY });
export const useAdminObservability = () => useQuery({ queryKey: ["admin-observability"], queryFn: () => getSessionRoute<AdminObservabilityResponse>("/admin/observability"), ...CONTROL_QUERY });
export const useAdminAudit = (limit: number) => useQuery({ queryKey: ["admin-audit", limit], queryFn: () => getSessionRoute<AdminAuditResponse>(`/admin/audit?limit=${limit}`), ...CONTROL_QUERY });
/** Phase 6 step 8: freshness, quality, lineage and reconciliation of the market feed files (administrators, read-only). */
export const useAdminDataQuality = () => useQuery({ queryKey: ["admin-data-quality"], queryFn: () => getSessionRoute<AdminDataQualityT>("/admin/data-quality"), ...CONTROL_QUERY });
export const useAdminDataSources = () => useQuery({ queryKey: ["admin-data-sources"], queryFn: () => getSessionRoute<AdminDataSourcesResponse>("/admin/data-sources"), ...CONTROL_QUERY });
