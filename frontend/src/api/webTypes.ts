import type { z } from "zod";
import type { AdminWebGovernanceRelay, AdminWebRule, AdminWebRulesRelay, WebJob, WebJobDetailRelay, WebPreviewRelay, WebProposeRelay, WebQueue, WebSourceDetailRelay, WebSourcesRelay, WebTerms, WebVersion } from "@/bff/schemas.web";
import type { AdminWebTermsHistoryRelay } from "@/bff/schemas.news";

export type WebSourcesT = z.infer<typeof WebSourcesRelay>;
export type WebSourceRowT = WebSourcesT["sources"][number];
export type WebSourceDetailT = z.infer<typeof WebSourceDetailRelay>;
export type WebVersionT = z.infer<typeof WebVersion>;
export type WebJobT = z.infer<typeof WebJob>;
export type WebJobDetailT = z.infer<typeof WebJobDetailRelay>;
export type WebPreviewT = z.infer<typeof WebPreviewRelay>;
export type WebProposeT = z.infer<typeof WebProposeRelay>;
export type WebQueueT = z.infer<typeof WebQueue>;
export type WebTermsT = z.infer<typeof WebTerms>;
export type AdminWebGovernanceT = z.infer<typeof AdminWebGovernanceRelay>;
export type AdminWebRuleT = z.infer<typeof AdminWebRule>;
export type AdminWebRulesT = z.infer<typeof AdminWebRulesRelay>;
export type AdminWebTermsHistoryT = z.infer<typeof AdminWebTermsHistoryRelay>;
