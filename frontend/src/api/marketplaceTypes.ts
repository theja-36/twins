import type { z } from "zod";
import type { AdminMarketplaceRelay, InstallationDetailRelay, Job, MarketplaceRelay } from "@/bff/schemas.marketplace";

export type MarketplaceT = z.infer<typeof MarketplaceRelay>;
export type MarketModuleT = MarketplaceT["modules"][number];
export type InstallationT = MarketplaceT["installations"][number];
export type InstallationDetailT = z.infer<typeof InstallationDetailRelay>;
export type JobT = z.infer<typeof Job>;
export type AdminMarketplaceT = z.infer<typeof AdminMarketplaceRelay>;
