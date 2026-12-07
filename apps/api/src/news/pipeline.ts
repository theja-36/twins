/** The pure news normalisation stage now lives in @twins/ingestion (packages/ingestion/src/newsNormalise.ts) so the worker's web crawler uses the same rules. Unchanged behaviour; this path is kept for existing imports. */
export { plain, urlDedupeKey, parsePublished, normaliseCandidates } from "@twins/ingestion";
export type { RawCandidate, RejectReason, NormalisedNews, NormaliseResult, NormaliseOptions } from "@twins/ingestion";
