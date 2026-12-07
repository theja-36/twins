import type { z } from "zod";
import type { DataProvidersRelay, MarketRegimeT, OptionChainT, TermStructureT } from "@/bff/schemas.providers";

export type { MarketRegimeT, OptionChainT, TermStructureT };

export type DataProvidersResponse = z.infer<typeof DataProvidersRelay>;
export type ProviderRow = DataProvidersResponse["providers"][number];
