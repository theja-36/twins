/** Phase 9 step 32 (TG-10): data types for the Message labels screen, derived from the relay schemas. Types only: browser code imports THIS file, never the BFF module itself. */
import type { CreateSampleResultT, CreateSampleT, LabelEvaluationT, LabelNextT, MessageLabelsT, RecordLabelResultT, RecordLabelT } from "@/bff/schemas.messageLabels";

export type { CreateSampleResultT, CreateSampleT, LabelEvaluationT, LabelNextT, MessageLabelsT, RecordLabelResultT, RecordLabelT };
export const HUMAN_LABEL_CHOICES = ["NEW_SIGNAL", "REVISION", "CANCEL", "EXIT_UPDATE", "TARGET_UPDATE", "PERFORMANCE_CLAIM", "COMMENTARY", "UNSURE"] as const;
/**
 * The TG-10 pilot the owner decided on 28 Nov 2026 ("Pilot all 96 now"; 97 stored at the pin): every stored live message with text in the 30 days before 08:54 UTC, PILOT (never
 * accuracy evidence), the owner labelling all of them and a second administrator the first 50. The server refuses the draw unless it finds exactly `expect` messages.
 */
export const TG10_PILOT = { size: 97, seed: "tg10-pilot-20261128", days: 30, kind: "PILOT", asOf: "2026-11-28T08:54:00.000Z", expect: 97, agreementSet: 50 } as const;
