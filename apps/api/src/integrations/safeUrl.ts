/** The SSRF guard now lives in @twins/shared (packages/shared/src/http/safeUrl.ts) so the API and the worker's crawler share one implementation. Unchanged behaviour; this path is kept for existing imports. */
export { UnsafeUrlError, isNonPublicAddress, assertSafeUrl, assertPublicResolution } from "@twins/shared";
