/** The defensive RSS/Atom parser now lives in @twins/ingestion (packages/ingestion/src/feedParser.ts) so the worker's web crawler uses the same parser. Unchanged behaviour; this path is kept for existing imports. */
export { parseFeed } from "@twins/ingestion";
export type { FeedError } from "@twins/ingestion";
