/**
 * Stage 10.9: one plain-language guide for a failure code shown anywhere in the Integration Hub or the marketplace. It answers the operator's questions without inventing anything: is it temporary or
 * blocked, is a retry safe, does someone else (an administrator) have to act, and is the last good data still usable. Unknown codes are reported as UNKNOWN, never guessed.
 */
export type FailureKind = "TEMPORARY" | "CREDENTIAL" | "CONFIGURATION" | "PROVIDER" | "BLOCKED" | "REVIEW" | "UNKNOWN";
export interface FailureGuide { kind: FailureKind; what: string; retrySafe: boolean | null; adminAction: boolean; dataNote: string }
const G = (kind: FailureKind, what: string, retrySafe: boolean | null, adminAction: boolean, dataNote = ""): FailureGuide => ({ kind, what, retrySafe, adminAction, dataNote });
const STALE = "Data received earlier is kept with its original time; nothing new arrives until this is fixed.";
const GUIDE: Record<string, FailureGuide> = {
  // provider adapter error codes (the integration contract's closed ERROR_CODES list)
  AUTH_FAILED: G("CREDENTIAL", "The provider rejected the credential.", false, false, STALE), PERMISSION_DENIED: G("CREDENTIAL", "The credential works but lacks the permission this needs.", false, false, STALE),
  CREDENTIAL_EXPIRED: G("CREDENTIAL", "The credential has expired; the connection was disabled. Store a new one, test, then enable.", false, false, STALE),
  RATE_LIMITED: G("TEMPORARY", "The provider is limiting requests.", true, false, STALE), TIMEOUT: G("TEMPORARY", "The provider did not answer in time.", true, false, STALE),
  NETWORK: G("TEMPORARY", "The provider could not be reached.", true, false, STALE), SERVER_ERROR: G("PROVIDER", "The provider reported an internal error.", true, false, STALE),
  BAD_RESPONSE: G("PROVIDER", "The provider answered with data TWINS cannot trust; it was not used.", true, false, STALE), NOT_SUPPORTED: G("CONFIGURATION", "TWINS cannot do this with this provider.", false, false),
  // marketplace jobs
  RUNTIME_BLOCKED: G("BLOCKED", "The isolated runtime cannot enforce its policy on this host, so nothing ran.", false, true), RUNTIME_UNAVAILABLE_DURING_RECOVERY: G("REVIEW", "The runtime could not be inspected after a runner stopped, so the job is held rather than guessed.", false, true),
  APPROVAL_NOT_ACTIVE: G("BLOCKED", "The approval for this exact version is no longer active.", false, true), APPROVAL_PERMISSIONS_MISMATCH: G("BLOCKED", "The approved permissions differ from the catalogue.", false, true),
  ATTEMPTS_EXHAUSTED: G("REVIEW", "Runners stopped repeatedly while handling this job; it is held for review instead of running again.", false, true),
  VOLUME_IDENTITY_MISMATCH: G("REVIEW", "The runtime holds files under this module's name that belong to something else; nothing was changed.", false, true),
  CONTAINERS_NOT_RECONCILED: G("REVIEW", "Leftover containers of this job could not be removed.", false, true), PARTIAL_STAGING_NOT_REMOVED: G("REVIEW", "A partly staged copy could not be removed.", false, true),
  DATABASE_ALREADY_AT_TARGET: G("REVIEW", "The record already shows the target version; the job is held instead of guessing.", false, true), JOB_TARGET_UNKNOWN: G("REVIEW", "The job's target is unknown.", false, true), ARTIFACT_UNVERIFIABLE: G("REVIEW", "The artifact could not be verified during recovery.", false, true),
  MEMORY_LIMIT: G("BLOCKED", "The module exceeded its memory limit and was stopped.", false, false), OUTPUT_TOO_LARGE: G("BLOCKED", "The module produced too much output and was stopped.", false, false),
  OUTPUT_PROTOCOL_VIOLATION: G("BLOCKED", "The module's output did not follow the protocol and was refused.", false, false), MODULE_EXIT_NONZERO: G("PROVIDER", "The module reported an error.", true, false),
  POLICY_VIOLATION: G("BLOCKED", "The container did not match the isolation policy and was not started.", false, true), CLEANUP_UNVERIFIED: G("REVIEW", "Cleanup could not be verified; the module was not marked uninstalled.", true, true),
  ARTIFACT_DIGEST_MISMATCH: G("BLOCKED", "The artifact did not match its pinned digest and was refused.", false, true), STAGED_DIGEST_MISMATCH: G("TEMPORARY", "The staged files did not match the artifact; nothing was installed.", true, false),
  MODULE_DISABLED: G("CONFIGURATION", "Enable the module before running it.", true, false), NOT_INSTALLED: G("CONFIGURATION", "The module is not installed.", false, false), CANCELLED_BY_OWNER: G("CONFIGURATION", "You cancelled this job before it started.", true, false),
  RUNNER_ERROR: G("UNKNOWN", "The runner failed unexpectedly.", null, true),
};
export function failureGuide(code: string | null | undefined): FailureGuide | null {
  if (!code) return null;
  return GUIDE[code] ?? G("UNKNOWN", `Unrecognised failure (${code.slice(0, 40)}).`, null, false);
}
export const KIND_TEXT: Record<FailureKind, string> = { TEMPORARY: "Temporary", CREDENTIAL: "Credential", CONFIGURATION: "Needs a change", PROVIDER: "Provider problem", BLOCKED: "Blocked", REVIEW: "Held for review", UNKNOWN: "Unknown" };
export const retryText = (g: FailureGuide): string => (g.retrySafe === true ? "Retrying is safe." : g.retrySafe === false ? "Retrying will not help until this is fixed." : "Whether a retry is safe is unknown.");
