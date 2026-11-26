import type { z } from "zod";
import type { FredObservationsRelay, FredSearchRelay, FredSeriesRelay, TelegramStatusRelay } from "@/bff/schemas.panels";

export type TelegramStatusT = z.infer<typeof TelegramStatusRelay>;
export type FredSearchT = z.infer<typeof FredSearchRelay>;
export type FredSeriesT = z.infer<typeof FredSeriesRelay>;
export type FredObservationsT = z.infer<typeof FredObservationsRelay>;
