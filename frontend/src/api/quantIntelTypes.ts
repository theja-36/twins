/** R5 (continued): data types for the signal, data-centre, validation, learning and options screens, derived from the relay schemas. Types only: browser code imports THIS file, never the BFF module itself. */
import type { KnowledgeDetailT, KnowledgeModelT, KnowledgePublicationT, KnowledgeStatsT, KnowledgeT } from "@/bff/schemas.quantIntel";
import type { DataCentreT, FeeRowT, FindingT, InstrumentT, LearningT, OpportunityLinkT, OpportunityLinksT, OptionCoverageT, PlatformDataT, RollingT, SensitivityT, SignalOutcomeT, SignalSetDetailT, SignalSetT, SignalSetsT, SignalT, StrategyLearningT } from "@/bff/schemas.quantIntel";

export type { KnowledgeDetailT, KnowledgeModelT, KnowledgePublicationT, KnowledgeStatsT, KnowledgeT };
/** Step 45 (MD-03): the stored contract master, the dry-run diff of an instruments file against it, and what an import answers. */
export type { ContractMasterDiffT, ContractMasterIngestT, ContractMasterT } from "@/bff/schemas.quantIntel";
export type { DataCentreT, FeeRowT, FindingT, InstrumentT, LearningT, OpportunityLinkT, OpportunityLinksT, OptionCoverageT, PlatformDataT, RollingT, SensitivityT, SignalOutcomeT, SignalSetDetailT, SignalSetT, SignalSetsT, SignalT, StrategyLearningT };

/** WS-6: a hand review of one message, and the queue of messages reconstruction left open. */
export interface SignalReviewT { id: string; setId: string; sourceRef: string; resolution: "LINK_TO_SIGNAL" | "NOT_A_SIGNAL"; linkToRef: string | null; reason: string; policyVersion: string; createdAt: string }
export interface SignalReviewQueueT { policyVersion: string; awaiting: number; resolved: number; items: Array<{ seq: number; sourceRef: string; messageAt: string; relation: string; kind: string; rawText: string; candidates: string[]; ambiguous: string[]; review: SignalReviewT | null }> }
