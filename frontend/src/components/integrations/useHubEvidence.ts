"use client";
/** Facts about connections that the server records outside the connection row: the last market-data check of each provider (readiness) and each Telegram connection's intake health. Read-only. */
import { useQueries, useQuery } from "@tanstack/react-query";
import { getSessionRoute } from "@/api/client";
import { useProviderReadiness } from "@/api/integrationHooks";
import type { IntegrationInstanceT, ReadinessRowT } from "@/api/integrationTypes";
import type { TelegramStatusT } from "@/api/panelTypes";
import type { NewsSourcesT, SourceLifecycleT } from "@/api/newsTypes";
import type { HubEvidence } from "./hubModel";

export function useHubEvidence(instances: readonly IntegrationInstanceT[]): { evidenceFor: (inst: IntegrationInstanceT | null, providerId: string) => HubEvidence; readinessFor: (providerId: string) => ReadinessRowT | null } {
  const readiness = useProviderReadiness(), tg = instances.filter((i) => i.providerId === "telegram-intake" && !i.disconnected && i.dimensions.auth === "AUTHENTICATED");
  const statuses = useQueries({ queries: tg.map((i) => ({ queryKey: ["tg-status", i.id, false], queryFn: () => getSessionRoute<TelegramStatusT>(`/telegram-connections/${i.id}/status`), staleTime: 10_000, retry: false, refetchOnWindowFocus: false })) });
  const readinessFor = (providerId: string): ReadinessRowT | null => readiness.data?.providers.find((p) => p.hubProviderIds.includes(providerId)) ?? null;
  // 21 Nov 2026: news feeds and websites carry their server-derived lifecycle (approval, data received) in the sources answer; read only when such a connection exists
  const hasSources = instances.some((i) => i.providerId === "news-feed" || i.providerId === "web-crawler");
  const sources = useQuery({ queryKey: ["news-sources"], enabled: hasSources, queryFn: () => getSessionRoute<NewsSourcesT>("/news/sources"), staleTime: 10_000, retry: false, refetchOnWindowFocus: false });
  const lifecycle = new Map<string, SourceLifecycleT>();
  for (const src of sources.data?.sources ?? []) for (const c of src.connections) if (c.lifecycle) lifecycle.set(c.id, c.lifecycle);
  const evidenceFor = (inst: IntegrationInstanceT | null, providerId: string): HubEvidence => {
    const row = readinessFor(providerId), k = inst ? tg.findIndex((i) => i.id === inst.id) : -1;
    return { lastCheck: row?.you.lastCheckAt && row.you.lastCheckVerdict ? { at: row.you.lastCheckAt, verdict: row.you.lastCheckVerdict } : null, telegramHealth: k >= 0 ? (statuses[k]?.data?.intake.health ?? null) : null,
      sourceLifecycle: inst ? (lifecycle.get(inst.id) ?? null) : null };
  };
  return { evidenceFor, readinessFor };
}
