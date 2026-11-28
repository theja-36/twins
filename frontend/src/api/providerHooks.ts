"use client";
import { useQuery } from "@tanstack/react-query";
import { getSessionRoute } from "./client";
import type { DataProvidersResponse, MarketRegimeT, OptionChainT, TermStructureT } from "./providerTypes";
import type { OptionsAnalyticsT } from "./feedAnalyticsTypes";
/** Phase 3: one expiry of the feed's option chain (reads a file, never a provider); key = MARKET:SYMBOL:YYYY-MM-DD, or the first available. */
export const useOptionChain = (key: string | null) => useQuery({ queryKey: ["option-chain", key], queryFn: () => getSessionRoute<OptionChainT>(`/quant/options-chain${key ? `?key=${encodeURIComponent(key)}` : ""}`), staleTime: 30_000, retry: false, refetchOnWindowFocus: false });
/** Phase 2: the IV term structure of the feed's option-chain snapshot (reads a file, never a provider). */
/** Phase 6 step 7: the calculated options and volatility analytics of the feed (administrators). */
export const useOptionsAnalytics = () => useQuery({ queryKey: ["options-analytics"], queryFn: () => getSessionRoute<OptionsAnalyticsT>("/quant/options-analytics"), staleTime: 30_000, refetchInterval: 60_000, retry: false, refetchOnWindowFocus: false });
export const useTermStructure = () => useQuery({ queryKey: ["term-structure"], queryFn: () => getSessionRoute<TermStructureT>("/quant/options-term-structure"), staleTime: 30_000, refetchInterval: 60_000, retry: false, refetchOnWindowFocus: false });
/** Read-only status; refreshed on demand (and every 30 s while the screen is open): it reads files, never a provider. */
export const useDataProviders = () => useQuery({ queryKey: ["data-providers"], queryFn: () => getSessionRoute<DataProvidersResponse>("/data-providers"), staleTime: 15_000, refetchInterval: 30_000, retry: false, refetchOnWindowFocus: false });
export const useMarketRegime = () => useQuery({ queryKey: ["market-regime"], queryFn: () => getSessionRoute<MarketRegimeT>("/quant/market-regime"), staleTime: 30_000, refetchInterval: 60_000, retry: false, refetchOnWindowFocus: false });
