import type { IntegrationDimensions } from "@twins/database";
import type { ErrorCode, ProviderManifest, TestResult } from "./contract.js";

/**
 * THE LIFECYCLE (Stage 10.1): six INDEPENDENT dimensions (configuration, authentication, connectivity, ingestion, data quality, administrative) are stored; the single summary a person reads is DERIVED from them and never stored.
 * Provenance (LIVE / DELAYED / SIMULATED / UNAVAILABLE) is a separate derivation: a successful login is never data, and a connected provider with no valid recent feed is never LIVE. Everything here is pure.
 */
export const SUMMARY_STATES = ["NOT_CONFIGURED", "CONFIGURED", "AUTHENTICATION_PENDING", "AUTHENTICATED", "CONNECTED", "RECEIVING_DATA", "DELAYED", "DEGRADED", "FAILED", "EXPIRED", "DISCONNECTED", "DISABLED"] as const;
export type SummaryState = (typeof SUMMARY_STATES)[number];
export type Provenance = "LIVE" | "DELAYED" | "SIMULATED" | "UNAVAILABLE";
export const FRESH_DIMENSIONS = (): IntegrationDimensions => ({ configState: "NOT_CONFIGURED", authState: "NONE", connectivityState: "UNKNOWN", ingestionState: "NONE", qualityState: "UNKNOWN", adminState: "DISABLED" });

/** Precedence is deliberate: disconnection and missing configuration first, then expiry and failure, then authentication progress, then "authenticated but switched off", then data quality and flow. */
export function deriveSummary(d: IntegrationDimensions, disconnected: boolean): SummaryState {
  if (disconnected) return "DISCONNECTED";
  if (d.configState === "NOT_CONFIGURED") return "NOT_CONFIGURED";
  if (d.authState === "EXPIRED" || d.authState === "REVOKED") return "EXPIRED";
  if (d.connectivityState === "FAILED") return "FAILED";
  if (d.authState === "PENDING") return "AUTHENTICATION_PENDING";
  if (d.adminState === "DISABLED" && d.authState === "AUTHENTICATED") return "DISABLED"; // works, but switched off
  if (d.qualityState === "DEGRADED" || d.qualityState === "INVALID") return "DEGRADED";
  if (d.ingestionState === "DELAYED" || d.ingestionState === "STALE") return "DELAYED";
  if (d.ingestionState === "RECEIVING") return "RECEIVING_DATA";
  if (d.connectivityState === "CONNECTED") return "CONNECTED";
  if (d.authState === "AUTHENTICATED") return "AUTHENTICATED";
  return "CONFIGURED";
}
/** LIVE only when data is actually being received with OK quality from a real (not test-only) provider. A test double is SIMULATED, never LIVE. */
export function provenanceFor(summary: SummaryState, d: IntegrationDimensions, m: Pick<ProviderManifest, "testOnly">): Provenance {
  if (m.testOnly) return summary === "RECEIVING_DATA" || summary === "CONNECTED" ? "SIMULATED" : "UNAVAILABLE";
  if (summary === "RECEIVING_DATA" && d.qualityState === "OK" && d.adminState === "ENABLED") return "LIVE";
  if (summary === "DELAYED") return "DELAYED";
  return "UNAVAILABLE";
}

/** A credential was stored or rotated: authentication is PENDING until a test proves it, and everything measured about the old credential is forgotten. */
export const onCredentialStored = (d: IntegrationDimensions): IntegrationDimensions => ({ ...d, authState: "PENDING", connectivityState: "UNKNOWN", ingestionState: "NONE", qualityState: "UNKNOWN", adminState: "DISABLED" });
/** Credentials revoked: nothing can be authenticated, and the integration is switched off. */
export const onCredentialsRevoked = (d: IntegrationDimensions): IntegrationDimensions => ({ ...d, authState: "NONE", connectivityState: "UNKNOWN", ingestionState: "NONE", qualityState: "UNKNOWN", adminState: "DISABLED" });
export const onDisconnected = (d: IntegrationDimensions): IntegrationDimensions => ({ ...d, authState: "REVOKED", connectivityState: "UNKNOWN", ingestionState: "NONE", qualityState: "UNKNOWN", adminState: "DISABLED" });
export const onReconnected = (d: IntegrationDimensions): IntegrationDimensions => ({ ...d, authState: "NONE", connectivityState: "UNKNOWN", ingestionState: "NONE", qualityState: "UNKNOWN", adminState: "DISABLED" });

const AUTH_CODES: readonly ErrorCode[] = ["AUTH_FAILED", "PERMISSION_DENIED"];
/** Folds a connection-test result into the dimensions. Authentication, connectivity and ingestion are set separately: an authenticated provider that is not (measurably) delivering data stays ingestion NONE. */
export function onTestResult(d: IntegrationDimensions, r: TestResult, o: { dataProof?: "COLLECTION" } = {}): IntegrationDimensions {
  // a source whose data is proven by COLLECTION (feeds, websites): a passing test proves it can be read, never that data was received; ingestion and quality stay what collections made them
  if (r.ok && o.dataProof === "COLLECTION") return { ...d, authState: r.authenticated ? "AUTHENTICATED" : d.authState, connectivityState: "CONNECTED" };
  if (r.ok) return { ...d, authState: r.authenticated ? "AUTHENTICATED" : d.authState, connectivityState: "CONNECTED", ingestionState: r.receivingData === true ? "RECEIVING" : r.receivingData === false ? "NONE" : d.ingestionState, qualityState: r.receivingData === true ? "OK" : d.qualityState };
  const code = r.errorCode;
  if (code === "CREDENTIAL_EXPIRED") return { ...d, authState: "EXPIRED", connectivityState: "FAILED", ingestionState: "NONE", adminState: "DISABLED" };
  if (code && AUTH_CODES.includes(code)) return { ...d, authState: "PENDING", connectivityState: "FAILED", ingestionState: "NONE", adminState: "DISABLED" };
  return { ...d, connectivityState: "FAILED", ingestionState: d.ingestionState === "RECEIVING" ? "DELAYED" : d.ingestionState };
}
/** Enabling requires a proven connection: authenticated AND connected. */
export const canEnable = (d: IntegrationDimensions, disconnected: boolean): string | null => (disconnected ? "DISCONNECTED" : d.configState !== "CONFIGURED" ? "NOT_CONFIGURED" : d.authState !== "AUTHENTICATED" || d.connectivityState !== "CONNECTED" ? "TEST_REQUIRED" : null);
