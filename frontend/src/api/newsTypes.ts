import type { z } from "zod";
import type { AdminNewsApprovalsRelay, NewsActorDetailRelay, NewsActorStoreRelay, NewsApproval, NewsApprovalEvidenceRelay, NewsErrorsRelay, NewsRun, NewsSourcesRelay, SourceLifecycle, TermsEvidence } from "@/bff/schemas.news";

export type NewsSourcesT = z.infer<typeof NewsSourcesRelay>;
export type NewsSourceT = NewsSourcesT["sources"][number];
export type SourceLifecycleT = z.infer<typeof SourceLifecycle>;
export type NewsRunT = z.infer<typeof NewsRun>;
export type NewsApprovalT = z.infer<typeof NewsApproval>;
export type NewsErrorsT = z.infer<typeof NewsErrorsRelay>["errors"][number];
export type AdminNewsApprovalT = z.infer<typeof AdminNewsApprovalsRelay>["approvals"][number];
export type TermsEvidenceT = z.infer<typeof TermsEvidence>;
export type ApprovalEvidenceT = z.infer<typeof NewsApprovalEvidenceRelay>;
/** 26 Nov 2026: Apify Actor discovery (GET only). */
export type ActorStoreT = z.infer<typeof NewsActorStoreRelay>;
export type ActorDetailT = z.infer<typeof NewsActorDetailRelay>;
