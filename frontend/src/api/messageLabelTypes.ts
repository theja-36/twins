/** Phase 9 step 32 (TG-10): data types for the Message labels screen, derived from the relay schemas. Types only: browser code imports THIS file, never the BFF module itself. */
import type { CreateSampleResultT, CreateSampleT, LabelEvaluationT, LabelNextT, MessageLabelsT, RecordLabelResultT, RecordLabelT } from "@/bff/schemas.messageLabels";

export type { CreateSampleResultT, CreateSampleT, LabelEvaluationT, LabelNextT, MessageLabelsT, RecordLabelResultT, RecordLabelT };
export const HUMAN_LABEL_CHOICES = ["NEW_SIGNAL", "REVISION", "CANCEL", "EXIT_UPDATE", "TARGET_UPDATE", "PERFORMANCE_CLAIM", "COMMENTARY", "UNSURE"] as const;
