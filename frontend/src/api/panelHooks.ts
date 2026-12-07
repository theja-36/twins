"use client";
/**
 * Stage 10.5: queries and mutations for the Telegram and FRED panels. Every control calls a real route through the same-origin relay; nothing here holds a credential (those go through the Integration Hub's write-only endpoint).
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, getSessionRoute } from "./client";
import { ApiError } from "@/state/dataState";
import type { NewsErrorsT, NewsRunT } from "./newsTypes";
import type { FredObservationsT, FredSearchT, FredSeriesT, TelegramStatusT } from "./panelTypes";

const Q = { staleTime: 10_000, retry: false, refetchOnWindowFocus: false } as const;
export const useTelegramStatus = (id: string | null, live: boolean) => useQuery({ queryKey: ["tg-status", id, live], enabled: id !== null, queryFn: () => getSessionRoute<TelegramStatusT>(`/telegram-connections/${id}/status${live ? "?live=1" : ""}`), ...Q });
export const useFredRuns = (id: string | null) => useQuery({ queryKey: ["fred-runs", id], enabled: id !== null, queryFn: () => getSessionRoute<{ runs: NewsRunT[] }>(`/fred-connections/${id}/runs`), ...Q });
export const useFredErrors = (id: string | null) => useQuery({ queryKey: ["fred-errors", id], enabled: id !== null, queryFn: () => getSessionRoute<{ errors: NewsErrorsT[] }>(`/fred-connections/${id}/errors`), ...Q });
export const useFredSearch = (id: string | null, text: string) => useQuery({ queryKey: ["fred-search", id, text], enabled: id !== null && text.trim().length >= 2, queryFn: () => getSessionRoute<FredSearchT>(`/fred-connections/${id}/search?q=${encodeURIComponent(text.trim())}&limit=20`), ...Q });
export const useFredSeries = (id: string | null, series: string | null) => useQuery({ queryKey: ["fred-series", id, series], enabled: id !== null && series !== null, queryFn: () => getSessionRoute<FredSeriesT>(`/fred-connections/${id}/series?series=${encodeURIComponent(series ?? "")}`), ...Q });
export const useFredHistory = (id: string | null, series: string | null) => useQuery({ queryKey: ["fred-history", id, series], enabled: id !== null && series !== null, queryFn: () => getSessionRoute<FredObservationsT>(`/fred-connections/${id}/observations?series=${encodeURIComponent(series ?? "")}&limit=24`), ...Q });

function useRefresh() { const qc = useQueryClient(); return () => { for (const k of ["tg-status", "fred-runs", "fred-errors", "fred-history", "integration-instances", "integration-history"]) void qc.invalidateQueries({ queryKey: [k] }); }; }
export const useTelegramWebhook = () => { const r = useRefresh(); return useMutation<TelegramStatusT, ApiError, { id: string; action: "register" | "remove" }>({ mutationFn: (v) => apiFetch(`/api/session/telegram-connections/${encodeURIComponent(v.id)}/webhook/${v.action}`, { method: "POST", body: {} }), onSettled: r }); };
export const useFredCollect = () => { const r = useRefresh(); return useMutation<{ run: NewsRunT; created: boolean }, ApiError, { id: string; idempotencyKey: string }>({ mutationFn: (v) => apiFetch(`/api/session/fred-connections/${encodeURIComponent(v.id)}/collect`, { method: "POST", body: { idempotencyKey: v.idempotencyKey } }), onSettled: r }); };

const REASON: Record<string, string> = {
  webhook_base_not_configured: "This server has no public https address for Telegram to call, so a webhook cannot be registered. An administrator must set TWINS_TELEGRAM_WEBHOOK_BASE. Nothing was changed.", test_required: "Run a successful connection test first.", disconnected: "This connection is disconnected: reconnect it first.", no_credential: "Add a credential first.",
  rate_limited: "Too many requests in a short time (this provider, or this page's own limit). Wait a minute and try again.", decrypt_failed: "The stored credential could not be opened. Store it again.", secret_store_not_configured: "Secure credential storage is not configured on this server.",
  auth_failed: "The provider did not accept the credential.", credential_expired: "The provider says the credential was revoked or has expired.", permission_denied: "The provider refused this request for the account.", timeout: "The provider did not answer in time.", network: "The provider could not be reached.", server_error: "The provider reported a server error.",
  bad_response: "The provider answered in a form TWINS does not trust; nothing was used.", not_supported: "The provider does not know that item.", disabled: "The connection is disabled. Enable it first.", not_configured: "Complete the configuration first.", run_not_recorded: "The run could not be recorded, so nothing was started.",
};
export const panelError = (e: unknown): { title: string; detail: string } => {
  if (!(e instanceof ApiError)) return { title: "Something went wrong", detail: "The request could not be completed. Reload to see the current state." };
  const why = e.reasons.map((r) => REASON[r] ?? r).join(" ");
  if (e.status === 409) return { title: "Not possible right now", detail: why || "The current state does not allow this." };
  if (e.status === 422) return { title: "Check your input", detail: why || "The request was refused as invalid." };
  if (e.status === 404) return { title: "Not found", detail: "This item does not exist, or it is not yours." };
  if (e.status === 503) return { title: "Not available right now", detail: why || "The service is temporarily unavailable. Nothing was changed." };
  return { title: "Request failed", detail: why || "The action could not be completed. Reload to see the current state." };
};
