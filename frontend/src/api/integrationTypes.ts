import type { z } from "zod";
import type { IntegrationBrokerAccountRelay, IntegrationCatalogueRelay, IntegrationHistoryRelay, IntegrationInstance, IntegrationReadinessRelay, IntegrationTestRelay, MarketDataCheck } from "@/bff/schemas.integrations";

export type IntegrationCatalogue = z.infer<typeof IntegrationCatalogueRelay>;
export type IntegrationManifestT = IntegrationCatalogue["manifests"][number];
export type IntegrationInstanceT = z.infer<typeof IntegrationInstance>;
export type IntegrationHistoryT = z.infer<typeof IntegrationHistoryRelay>;
export type IntegrationTestT = z.infer<typeof IntegrationTestRelay>;
export type ReadinessRowT = z.infer<typeof IntegrationReadinessRelay>["providers"][number];
export type MarketDataCheckT = z.infer<typeof MarketDataCheck>;
export type BrokerAccountT = z.infer<typeof IntegrationBrokerAccountRelay>;
