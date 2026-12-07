/** Types of the Phase 6 feed analytics relay responses (step 7 options analytics, step 8 feed quality), derived from the strict relay schemas (type-only). */
import type { z } from "zod";
import type { AdminDataQualityRelay, OptionsAnalyticsRelay } from "@/bff/schemas.feedAnalytics";
export type OptionsAnalyticsT = z.infer<typeof OptionsAnalyticsRelay>;
export type AdminDataQualityT = z.infer<typeof AdminDataQualityRelay>;
export type FeedFileQualityT = AdminDataQualityT["files"][number];
export type FreshnessT = NonNullable<FeedFileQualityT["freshness"]>;
