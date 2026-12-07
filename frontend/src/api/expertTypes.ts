import type { z } from "zod";
import type { AdminExpertsRelay, ExpertContextRelay, ExpertDiagnoseRelay, ExpertsRelay } from "@/bff/schemas.experts";

export type ExpertsT = z.infer<typeof ExpertsRelay>;
export type ExpertAgentT = ExpertsT["agents"][number];
export type ExpertContextT = z.infer<typeof ExpertContextRelay>;
export type ExpertDiagnoseT = z.infer<typeof ExpertDiagnoseRelay>;
export type AdminExpertsT = z.infer<typeof AdminExpertsRelay>;
