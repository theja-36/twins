/** 5 Dec 2026: data types for the administrator's signal history routes, derived from the relay schemas. Types only: browser code imports THIS file, never the BFF module itself. */
import type {
  ActivateRuleSetResultT, ActivateRuleSetT, LearnSignalRulesResultT, LearnSignalRulesT, RetireRuleSetResultT, SignalEvaluateT, SignalFetchT, SignalImportsT, SignalImportT, SignalJobT, SignalMarketDataT, SignalPerformanceT,
  SignalRuleSetsT, SignalRuleSetT, SignalUploadT, StartSignalImportT, UploadSignalBarsT, SignalTrackRecordsT, TrackRecordRebuildT, TrackRecordRebuildResultT, PlaybookActivateT, PlaybookActivateResultT,
} from "@/bff/schemas.signalHistory";

export type {
  ActivateRuleSetResultT, ActivateRuleSetT, LearnSignalRulesResultT, LearnSignalRulesT, RetireRuleSetResultT, SignalEvaluateT, SignalFetchT, SignalImportsT, SignalImportT, SignalJobT, SignalMarketDataT, SignalPerformanceT,
  SignalRuleSetsT, SignalRuleSetT, SignalUploadT, StartSignalImportT, UploadSignalBarsT, SignalTrackRecordsT, TrackRecordRebuildT, TrackRecordRebuildResultT, PlaybookActivateT, PlaybookActivateResultT,
};
/** The performance dimensions the server accepts. */
export const SIGNAL_PERFORMANCE_DIMENSIONS = ["channel", "instrumentType", "setup", "timeOfDay", "rewardRisk", "holding", "direction", "underlying"] as const;
export type SignalPerformanceDimension = (typeof SIGNAL_PERFORMANCE_DIMENSIONS)[number];
