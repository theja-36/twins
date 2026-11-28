"use client";
/** Phase 10 step 43 (0101): the trader's own Telegram link. Reads through the authenticated relay; the two writes carry an empty body (the session says who is asking). */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, getSessionRoute } from "./client";
import { CONTROL_QUERY } from "./controlHooks";
import type { ApiError } from "@/state/dataState";
import type { TelegramLinkCodeT, TelegramLinkT, TelegramUnlinkT } from "./telegramLinkTypes";

export const useTelegramLink = () => useQuery({ queryKey: ["telegram-link"], queryFn: () => getSessionRoute<TelegramLinkT>("/telegram-link"), ...CONTROL_QUERY });
export const useTelegramLinkCode = () => useMutation<TelegramLinkCodeT, ApiError, void>({ mutationFn: () => apiFetch("/api/session/telegram-link/code", { method: "POST", body: {} }) });
export const useTelegramUnlink = () => {
  const qc = useQueryClient();
  return useMutation<TelegramUnlinkT, ApiError, void>({ mutationFn: () => apiFetch("/api/session/telegram-link/unlink", { method: "POST", body: {} }), onSettled: () => qc.invalidateQueries({ queryKey: ["telegram-link"] }) });
};
