/**
 * THE SOURCE LIFECYCLE of a news-feed or website connection (21 Nov 2026). DERIVED, never stored: it reads the facts TWINS already records (the connection's dimensions, its last test and the
 * evidence fields that test recorded, the licence / terms approval, the reviewed access status of the source, the extraction-rule approval of a website, and the collection runs) and answers
 * three questions in fixed codes: what STATE the connection is in, WHY, and the NEXT permitted action. Rules (owner directive):
 *  - an answer from the provider is not data, data is not verification, verification is not approval, approval is not "active";
 *  - "data received" is proven ONLY by a collection that stored evidence (never by a connection test);
 *  - nothing turns into "stale" because time passed: every state below is a fact, not an age;
 *  - a source the provider refuses, or whose terms forbid it, is BLOCKED whatever else is true; the next action is then outside TWINS (permission), never a workaround.
 * Pure: no I/O, so every state is unit-tested (tests/unit/integrations/sourceLifecycle.test.ts).
 */
export const SOURCE_STATES = ["NOT_CONFIGURED", "CONFIGURED", "CONNECTION_FAILED", "TEST_PASSED", "WAITING_FOR_DATA", "VERIFIED", "WAITING_FOR_LICENCE_APPROVAL", "ACTIVE", "PAUSED", "BLOCKED", "DISCONNECTED"] as const;
export type SourceState = (typeof SOURCE_STATES)[number];
export const NEXT_ACTIONS = ["COMPLETE_SETTINGS", "RUN_TEST", "FIX_ADDRESS", "RETRY_LATER", "WAIT_FOR_PUBLISHER", "REQUEST_APPROVAL_WITH_TIME_ZONE", "REQUEST_APPROVAL", "WAIT_FOR_ADMIN", "REQUEST_APPROVAL_AGAIN", "REQUEST_TERMS_REVIEW", "WAIT_FOR_RULES_APPROVAL", "TURN_ON", "COLLECT", "OBTAIN_PERMISSION", "NONE", "RECONNECT"] as const;
export type NextAction = (typeof NEXT_ACTIONS)[number];
export type ApprovalStage = "NOT_REQUIRED" | "NOT_REQUESTED" | "PENDING" | "APPROVED" | "REJECTED" | "REVOKED" | "NOT_AVAILABLE";

export interface LifecycleFacts {
  kind: "FEED" | "WEBSITE";
  disconnected: boolean; configured: boolean; enabled: boolean; everEnabled: boolean;
  /** the reviewed access status of the source (catalogue), and whether it blocks (BLOCKING_ACCESS) */
  access: { status: string; blocks: boolean; note: string };
  /** the catalogue licence status of the source: NOT_PERMITTED / LICENCE_REQUIRED mean nothing can be approved */
  licenceStatus: string;
  /** the newest licence (feed) or terms (website) approval of THIS connection: null = never requested */
  approval: { status: "PENDING" | "APPROVED" | "REJECTED" | "REVOKED"; declaredTimeZone: boolean; withEvidence: boolean } | null;
  /** websites only: an approved extraction-rule version written for the website the connection points at now */
  rulesApproved: boolean | null;
  lastTest: { passed: boolean; at: string; detail: Record<string, unknown> } | null;
  lastRun: { status: string; at: string | null; inserted: number; rejected: number; errorCode: string | null; httpStatus: number | null; responseClass: string | null } | null;
  lastSuccessAt: string | null; lastDataAt: string | null;
}
export interface SourceLifecycle {
  state: SourceState; reason: string; next: NextAction;
  /** each stage on its own, so a person sees what succeeded and what did not */
  stages: {
    configured: boolean;
    reached: boolean | null;
    authentication: "NOT_REQUIRED";
    /** what the last test saw in the feed (null = not measured) */
    data: { items: number | null; usable: number | null; noZone: number | null; noTime: number | null; badTime: number | null } | null;
    verified: boolean | null;
    approval: ApprovalStage;
    active: boolean;
    dataReceived: boolean;
  };
  test: { at: string; passed: boolean; check: string | null; http: string | null; redirectHost: string | null; redirectAllowed: boolean | null; errorCode: string | null; webCheck: string | null } | null;
  collection: { lastAt: string | null; lastStatus: string | null; lastHttpStatus: number | null; lastResponseClass: string | null; lastInserted: number | null; lastRejected: number | null; lastErrorCode: string | null; lastSuccessAt: string | null; lastDataAt: string | null };
  access: { status: string; note: string };
}

const int = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null);
const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 && v.length <= 64 ? v : null);
const RETRYABLE = new Set(["RATE_LIMITED", "SERVER_ERROR", "NETWORK_ERROR", "TIMEOUT"]);
const PROVIDER_REFUSES = new Set(["HTTP_REFUSED"]);

export function deriveSourceLifecycle(f: LifecycleFacts): SourceLifecycle {
  const d = f.lastTest?.detail ?? {};
  const check = str(d["ev_feedCheck"]), webCheck = str(d["ev_webCheck"]), errorCode = str(d["errorCode"]);
  const items = int(d["ev_feedItems"]), usable = int(d["ev_feedUsable"]), noZone = int(d["ev_feedNoZone"]);
  // a test before the feed facts existed recorded only receivingData: usable is then known only as "some" / "none"
  const legacyUsable = d["receivingData"] === true ? true : d["receivingData"] === false ? false : null;
  const sawUsable = usable !== null ? usable > 0 : legacyUsable;
  const approvalNeeded = f.licenceStatus !== "APPROVED_TERMS";
  const approval: ApprovalStage = f.licenceStatus === "NOT_PERMITTED" || f.licenceStatus === "LICENCE_REQUIRED" || f.access.blocks ? "NOT_AVAILABLE" : !approvalNeeded ? "NOT_REQUIRED" : f.approval ? f.approval.status : "NOT_REQUESTED";
  const reached = f.lastTest ? (f.lastTest.passed ? true : check === "ADDRESS_REFUSED" || webCheck === "TERMS_NOT_APPROVED" ? null : false) : null;
  const verified = f.kind === "FEED" ? (f.lastTest?.passed ? sawUsable : f.lastTest ? false : null) : f.lastTest?.passed ? (f.rulesApproved === true) : f.lastTest ? false : null;
  const dataReceived = f.lastDataAt !== null;
  const stages: SourceLifecycle["stages"] = {
    configured: f.configured, reached, authentication: "NOT_REQUIRED",
    data: f.lastTest?.passed && f.kind === "FEED" ? { items, usable, noZone, noTime: int(d["ev_feedNoTime"]), badTime: int(d["ev_feedBadTime"]) } : null,
    verified, approval, active: f.enabled && !f.disconnected, dataReceived,
  };
  const test = f.lastTest ? { at: f.lastTest.at, passed: f.lastTest.passed, check, http: str(d["ev_feedHttp"]), redirectHost: str(d["ev_feedRedirectHost"]), redirectAllowed: typeof d["ev_feedRedirectAllowed"] === "boolean" ? (d["ev_feedRedirectAllowed"] as boolean) : null, errorCode, webCheck } : null;
  const collection = { lastAt: f.lastRun?.at ?? null, lastStatus: f.lastRun?.status ?? null, lastHttpStatus: f.lastRun?.httpStatus ?? null, lastResponseClass: f.lastRun?.responseClass ?? null, lastInserted: f.lastRun?.inserted ?? null, lastRejected: f.lastRun?.rejected ?? null, lastErrorCode: f.lastRun?.errorCode ?? null, lastSuccessAt: f.lastSuccessAt, lastDataAt: f.lastDataAt };
  const out = (state: SourceState, reason: string, next: NextAction): SourceLifecycle => ({ state, reason, next, stages, test, collection, access: { status: f.access.status, note: f.access.note } });

  if (f.disconnected) return out("DISCONNECTED", "DISCONNECTED", "RECONNECT");
  // BLOCKED: the reviewed access status, the licence register, or the provider's own refusal. Nothing TWINS does may work around it, so it is said first (even before unfinished settings).
  if (f.access.blocks) return out("BLOCKED", `ACCESS_${f.access.status}`, "OBTAIN_PERMISSION");
  if (f.licenceStatus === "NOT_PERMITTED" || f.licenceStatus === "LICENCE_REQUIRED") return out("BLOCKED", `LICENCE_${f.licenceStatus}`, "OBTAIN_PERMISSION");
  if (!f.configured) return out("NOT_CONFIGURED", "SETTINGS_INCOMPLETE", "COMPLETE_SETTINGS");
  if (f.lastTest && !f.lastTest.passed && (check && PROVIDER_REFUSES.has(check) || webCheck === "ROBOTS_DISALLOWED" || webCheck === "ROBOTS_REFUSED" || webCheck === "PAGE_REFUSED")) return out("BLOCKED", check ? `PROVIDER_${check}${test?.http ? `_${test.http}` : ""}` : `PROVIDER_${webCheck}`, "OBTAIN_PERMISSION");
  // websites: the terms are approved (with the reviewed text) BEFORE anything is fetched, so that comes first
  if (f.kind === "WEBSITE" && !(f.approval?.status === "APPROVED" && f.approval.withEvidence)) {
    const s = f.approval?.status;
    return out("WAITING_FOR_LICENCE_APPROVAL", s === "PENDING" ? "TERMS_PENDING" : s === "REJECTED" ? "TERMS_REJECTED" : s === "REVOKED" ? "TERMS_REVOKED" : "TERMS_NOT_REQUESTED", s === "PENDING" ? "WAIT_FOR_ADMIN" : s === "REJECTED" || s === "REVOKED" ? "REQUEST_APPROVAL_AGAIN" : "REQUEST_TERMS_REVIEW");
  }
  if (!f.lastTest) return out("CONFIGURED", "NOT_TESTED", "RUN_TEST");
  if (!f.lastTest.passed) {
    if (check === "REDIRECTED") return out("CONNECTION_FAILED", test?.redirectAllowed ? "FEED_MOVED" : "REDIRECT_TO_OTHER_HOST", "FIX_ADDRESS");
    if (check === "NOT_A_FEED" || check === "FEED_UNSAFE_CONSTRUCT" || check === "HTTP_ERROR" || check === "ADDRESS_REFUSED") return out("CONNECTION_FAILED", check === "NOT_A_FEED" ? "NOT_A_FEED" : check, "FIX_ADDRESS");
    if (check && RETRYABLE.has(check)) return out("CONNECTION_FAILED", check, "RETRY_LATER");
    return out("CONNECTION_FAILED", check ?? webCheck ?? errorCode ?? "TEST_FAILED", f.kind === "FEED" ? "FIX_ADDRESS" : "RUN_TEST");
  }
  if (f.kind === "WEBSITE" && f.rulesApproved !== true) return out("WAITING_FOR_LICENCE_APPROVAL", "RULES_NOT_APPROVED", "WAIT_FOR_RULES_APPROVAL");
  if (f.kind === "FEED" && sawUsable === false && !f.approval?.declaredTimeZone) {
    if (check === "FEED_EMPTY" || items === 0) return out("WAITING_FOR_DATA", "FEED_EMPTY", "WAIT_FOR_PUBLISHER");
    if (noZone !== null && noZone > 0) return out("WAITING_FOR_DATA", "TIMES_WITHOUT_ZONE", approval === "PENDING" ? "WAIT_FOR_ADMIN" : "REQUEST_APPROVAL_WITH_TIME_ZONE");
    return out("WAITING_FOR_DATA", "NO_USABLE_ENTRIES", "RUN_TEST");
  }
  if (f.kind === "FEED" && sawUsable === null && !f.approval?.declaredTimeZone) return out("TEST_PASSED", "DATA_NOT_MEASURED", "RUN_TEST");
  if (approvalNeeded && f.approval?.status !== "APPROVED") {
    const s = f.approval?.status;
    return out("WAITING_FOR_LICENCE_APPROVAL", s === "PENDING" ? "LICENCE_PENDING" : s === "REJECTED" ? "LICENCE_REJECTED" : s === "REVOKED" ? "LICENCE_REVOKED" : "LICENCE_NOT_REQUESTED", s === "PENDING" ? "WAIT_FOR_ADMIN" : s === "REJECTED" || s === "REVOKED" ? "REQUEST_APPROVAL_AGAIN" : "REQUEST_APPROVAL");
  }
  if (!f.enabled) return f.everEnabled ? out("PAUSED", "TURNED_OFF", "TURN_ON") : out("VERIFIED", "READY_TO_TURN_ON", "TURN_ON");
  // turned on: the newest collection decides whether it needs attention (its classification, never its age)
  const run = f.lastRun;
  if (run && run.status === "FAILED") {
    if (run.responseClass && PROVIDER_REFUSES.has(run.responseClass)) return out("BLOCKED", `PROVIDER_HTTP_REFUSED${run.httpStatus ? `_${run.httpStatus}` : ""}`, "OBTAIN_PERMISSION");
    return out("CONNECTION_FAILED", `LAST_COLLECTION_${run.responseClass ?? run.errorCode ?? "FAILED"}`, run.responseClass && RETRYABLE.has(run.responseClass) ? "RETRY_LATER" : "FIX_ADDRESS");
  }
  return out("ACTIVE", dataReceived ? "DATA_RECEIVED" : "NO_COLLECTION_YET", f.kind === "FEED" ? "COLLECT" : "NONE");
}
