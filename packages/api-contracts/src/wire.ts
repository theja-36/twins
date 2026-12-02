/**
 * Response shapes as the backend sends them over HTTP (JSON: a Date is an ISO-8601 string).
 * EVIDENCE for each shape is named in its comment; a field typed `unknown` is deliberately NOT guaranteed (see docs/frontend/contracts-verification.md for what would verify it).
 *
 * MONEY: values typed `DecimalString` are decimal strings; values typed `number` are numbers on the wire. The interface DISPLAYS both and never calculates with them
 * (no totals, P&L, R-multiples, sizing, exposure or validity checks in browser code).
 */
export type DecimalString = string;
export type IsoTimestamp = string;
export type Uuid = string;

/** GET /accounts (`listUserAccounts`, packages/database/src/stores/planningStore.ts:137). */
export interface AccountView { id: Uuid; name: string; tradingMode: string; baseCurrency: string; isActive: boolean }
export interface AccountsResponse { accounts: AccountView[] }

/** `StoredCapitalProfile` (planningStore.ts:15) with `effectiveFrom` serialised. */
export interface CapitalProfileView { id: Uuid; accountId: Uuid; version: number; totalCapital: DecimalString; availableCapital: DecimalString; maxPositionNotionalPct: DecimalString | null; currency: string; effectiveFrom: IsoTimestamp; createdBy: string }
/** GET /capital/profile?accountId (userApi.ts:81-86). `effective` is null when no profile is in force (the store returns null; exercised as null in tests/unit/api/userApi.test.ts is not asserted, so null is TYPED but UNVERIFIED by a test). */
export interface CapitalProfileResponse { accountId: Uuid; isolation: "PER_USER_ACCOUNT"; effective: CapitalProfileView | null; versions: CapitalProfileView[] }

/** `StoredRiskPolicy` (planningStore.ts:36-37). */
export interface RiskPolicyView { id: Uuid; accountId: Uuid; version: number; riskPercent: DecimalString; maxRiskPerTrade: DecimalString | null; maxDailyLoss: DecimalString; maxConcurrentPositions: number; maxLots: number; minRewardToRisk: DecimalString; allowedUnderlyings: string[]; maxDrawdownPct: DecimalString | null; maxPortfolioExposurePct: DecimalString | null; maxCorrelatedRiskPct: DecimalString | null; effectiveFrom: IsoTimestamp; createdBy: string }
/** GET /risk/policy?accountId (userApi.ts:87-91). */
/** The platform's ceilings a trader's own policy must stay within (D5): from the operator's sizing setting and the platform defaults. */
export interface RiskCeilingsView { maxRiskPct: number; maxRiskAmount: number | null; maxExposurePct: number; maxGroupRiskPct: number }
export interface RiskPolicyResponse { accountId: Uuid; policy: RiskPolicyView | null; ceilings: RiskCeilingsView }
/** The trader's own paper account: opened now (`created`) or the one already open. */
export interface PaperAccountResponse { accountId: Uuid; created: boolean; tradingMode: "paper" }
/** D5: a trader's own capital profile or risk policy was saved as this new version. */
export interface SettingSavedResponse { accountId: Uuid; version: number }
/** `ActiveControlRow` (planningStore.ts:124; `ControlRef` at :112). GET /risk/controls (userApi.ts:98). */
export interface ActiveControlView { id: Uuid; userId: string | null; scope: "USER" | "MARKET" | "SOURCE" | "STRATEGY"; scopeKey: string | null; kind: "RESTRICTION" | "DAILY_LOSS_HALT" | "DRAWDOWN_HALT" | "KILL_SWITCH"; reason: string; setAt: string; expiresAt: string | null }
export interface RiskControlsResponse { controls: ActiveControlView[] }
/** B-11: GET /risk/stress?accountId (userApi.ts). `portfolioStress` (packages/risk/src/stress/portfolio.ts) on THIS account's open paper positions; a what-if, never an approval. */
export interface StressScenarioView { id: string; label: string; pnl: number; pnlPctOfCapital: number; worstPosition: { symbol: string; pnl: number } | null; breachesLimit: boolean }
export interface RiskStressResponse {
  accountId: Uuid; mode: "PAPER"; asOf: IsoTimestamp; version: "portfolio-stress-v1"; method: "scenario-stress-v1";
  state: "OK" | "NO_OPEN_POSITIONS" | "NOTHING_STRESSABLE" | "UNAVAILABLE"; reason: string | null; capital: number | null; maxLossPct: number | null;
  report: { version: "scenario-stress-v1"; capital: number; maxLossPct: number; results: StressScenarioView[]; worst: StressScenarioView | null; anyBreach: boolean; limitations: string[]; grantsApproval: false } | null;
  stressed: Array<{ instrument: string; exchange: string; side: "BUY" | "SELL"; quantity: number; price: number; priceAsOf: IsoTimestamp; priceSource: string; stop: number | null }>;
  excluded: Array<{ instrument: string; exchange: string; reason: "NO_FRESH_MARK" | "OPTION_NEEDS_RATE" | "UNKNOWN_INSTRUMENT_KIND" | "INVALID_POSITION" }>;
  assumptions: string[];
}

/** `AccountPortfolioFacts` (planningStore.ts:144). Contains NO unrealised P&L, mark price or live balance: none exists in the backend. */
export interface PortfolioFacts { accountId: Uuid; openPositions: number; allocatedNotional: DecimalString; realizedPnl: DecimalString; totalCapital: DecimalString | null; availableCapital: DecimalString | null; unallocatedCapital: DecimalString | null; capitalProfileVersion: number | null }
/** GET /portfolio?accountId (userApi.ts:92-97). `facts` is typed nullable because the store can return null; the route passes it through verbatim. */
/** Open positions of the account, valued only from a fresh price (the same rule as /execution/positions); the total covers marked positions only. */
export interface PortfolioOpenMarks { positions: number; marked: number; unmarked: number; unrealizedPnl: string | null; oldestMarkAt: string | null; sources: string[] }
export interface PortfolioResponse { accountId: Uuid; mode: "PAPER"; isolation: "PER_USER_ACCOUNT"; facts: PortfolioFacts | null; open: PortfolioOpenMarks; notes: string[] }

/** `permittedSize` from the decision engine (packages/decision/src/engine.ts:29): strings for money, numbers for counts and ratios. */
export interface PermittedSize { lots: number; quantity: number; maxLossAtStop: DecimalString; riskPerLot: DecimalString; grossExposure: DecimalString; sizeMultiplier: number; binding: string }
/** `decisionView` (userApi.ts:45-49). Fields typed `unknown` are not guaranteed: their inner shape is not asserted by any contract test. */
export interface DecisionView {
  id: Uuid; accountId: Uuid; candidateId: Uuid; outcome: string; workflowState: string;
  explanation: unknown; stopLossValidation: unknown; permittedSize: PermittedSize | null; evidenceRefs: unknown; versions: unknown;
  validFrom: IsoTimestamp; validUntil: IsoTimestamp; supersedesId: Uuid | null; createdAt: IsoTimestamp;
  invalidated: { reasonCode: string; at: IsoTimestamp } | null; simulationId: unknown; riskAssessmentId: unknown;
}
/** R2-E: `nextCursor` is the opaque position after the last row (pass it back as `?cursor=`); null on the last page. Absent from responses of servers older than R2. */
export interface DecisionsResponse { decisions: DecisionView[]; nextCursor?: string | null }
/** Pending items carry the server's verdict on expiry and on whether the action is available; the interface must follow it and never recompute it. */
export interface PendingApprovalView extends DecisionView { expired: boolean; action: { available: boolean } }
/** GET /approvals (userApi.ts:113-118). */
export interface ApprovalsResponse { pending: PendingApprovalView[]; history: DecisionView[] }
export interface DecisionEventView { fromState: string | null; toState: string; actor: string; reason: string | null; at: IsoTimestamp }
/** GET /decisions/:id (userApi.ts:107-112). `approval` is `{ action, at }` or null. */
export interface DecisionDetailResponse { decision: DecisionView; events: DecisionEventView[]; approval: { action: string; at: IsoTimestamp } | null; watching: boolean; /** PB-01 (Phase 9 step 36): the precise event a probability would be about (probability-event-v1); its probability is always null, not estimated */ probabilityEvent: { version: "probability-event-v1"; event: "FIRST_TARGET_BEFORE_STOP"; measurable: boolean; statement: string; probability: null; [k: string]: unknown } | null; /** PL-02 (Phase 9 step 39): the case's TWINS_PLAN (twins-plan-v1), separate from the source's plan, or null */ twinsPlan: Record<string, unknown> | null; /** Phase 10 step 42: the candidate's strength (confidence strength 0-100, not a probability), or null */ strength: { score: number; model: string; calibrationStatus: string } | null }
/** GET /decisions/:id/comparables (userApi.ts:134-139). The `comparables` body is not contract-guaranteed. */
export interface ComparablesResponse { decisionId: Uuid; comparables: unknown }

/** POST approve / reject -> 200 (userApi.ts:128-132 area): `status` is present only when the operation returned one. */
export interface ApprovalActionResponse { decisionId: Uuid; status?: string }
/** POST /decisions/:id/execute -> 200: PAPER only, simulated. `status` is the order state after the one fill attempt (ORDER_OPEN = accepted, no fill yet, e.g. no fresh price). A refusal is a 4xx platform error, never a 200. */
export interface ExecuteResponse { decisionId: Uuid; mode: "PAPER"; simulated: true; status: "ORDER_OPEN" | "PARTIALLY_FILLED" | "FILLED"; requestId: Uuid; orderId: Uuid; duplicate: boolean; filledQuantity: string; reason?: string }
/** GET /decisions/:id/execution-preview: display only, the authoritative checks run when the request is made. */
export interface ExecutionPreviewResponse { decisionId: Uuid; mode: "PAPER"; simulated: true; approved: boolean; invalidated: boolean; expired: boolean; executionEnabled: boolean; instrument: string; exchange: string; side: "BUY" | "SELL"; quantity: string | null; lots: number | null; orderType: "MARKET"; maxLossAtStop: string | null; slippageBps: number; maxPriceAgeSeconds: number; fillFraction: number; priceSource: { name: string; dataSource: "FIXTURE" | "LIVE" | "HISTORICAL" } | null; requestState: string | null }
/** POST /execution/positions/:id/exit -> 200 (PAPER, simulated). A retry with the same key returns the stored order with `duplicate: true`. */
export interface ExitResponse { mode: "PAPER"; simulated: true; positionId: Uuid; orderId: Uuid; status: "FILLED" | "PARTIALLY_FILLED" | "ORDER_OPEN"; quantity: DecimalString; filledQuantity: DecimalString; duplicate: boolean; positionStatus: "OPEN" | "CLOSED"; remainingQuantity: DecimalString; price: { value: DecimalString; source: "FIXTURE" | "LIVE" | "HISTORICAL" } | null }
/** POST /execution/positions/:id/stop -> 200: a stop can only be tightened; `changed` is false when the stop already had that value. */
export interface StopMoveResponse { mode: "PAPER"; simulated: true; positionId: Uuid; stopLoss: DecimalString; previousStopLoss: DecimalString; changed: boolean }
/** POST /execution/orders/:id/cancel -> 200: only an open ENTRY order; a partial fill keeps its position. */
export interface OrderCancelResponse { mode: "PAPER"; simulated: true; orderId: Uuid; status: string; filledQuantity: DecimalString; changed: boolean; positionKept: boolean }
/** POST cancel -> 200. */
export interface CancelResponse { decisionId: Uuid; result: string }
/** POST watch / unwatch -> 200 (userApi.ts:140-146). A watch is a private bookmark and never an approval. */
/** GET / POST /alerts/read-marker -> 200. The time up to which this user has acknowledged their alerts, kept on the server (null: nothing acknowledged yet). It carries no alert content. */
export interface AlertReadMarkerResponse { scope: "TRADER_ALERTS"; seenThrough: IsoTimestamp | null }
export interface WatchResponse { decisionId: Uuid; status: "RECORDED" | "DUPLICATE"; watching: boolean; grantsApproval: false }

/** Request bodies (userApi.ts: `body(req, allowed, required)`); unknown keys are refused with 422. */
export interface ApproveRequest { idempotencyKey: string; reason?: string }
export type RejectRequest = ApproveRequest;
export interface CancelRequest { reason: string }
export type WatchRequest = ApproveRequest;
export interface LoginRequest { email: string; password: string }
export interface ChangePasswordRequest { currentPassword: string; newPassword: string }

/** `PaperOrderRow` (packages/database/src/stores/executionStore.ts:33), returned verbatim by GET /execution/orders. */
export interface PaperOrderView { id: Uuid; decisionId: Uuid; accountId: Uuid; positionId: Uuid | null; purpose: "ENTRY" | "EXIT"; exitReason: string | null; instrument: string; exchange: string; side: "BUY" | "SELL"; orderType: string; quantity: DecimalString; limitPrice: DecimalString | null; /** step 45 (0103): the trigger of a STOP / STOP_LIMIT entry (it may fill only on an observed price at or through it); null for every other order */ stopPrice: DecimalString | null; /** Phase 9 step 29 (OL-07, 0095): the level an EXIT was meant to achieve (the stop in force, the target reached, or the observed price of a time, expiry or manual exit); null for an entry or an exit from before 0095 */ intendedPrice: DecimalString | null; filledQuantity: DecimalString; avgFillPrice: DecimalString | null; status: string; stateReason: string | null; createdAt: IsoTimestamp }
export interface OrdersResponse { orders: PaperOrderView[]; nextCursor?: string | null }
/** `listPaperFills` (executionStore.ts:82). */
export interface PaperFillView { id: Uuid; quantity: DecimalString; price: DecimalString; costs: DecimalString; priceSource: string; filledAt: IsoTimestamp }
export interface FillsResponse { fills: PaperFillView[] }
/** `PaperPositionRow` (executionStore.ts:86), returned verbatim by GET /execution/positions. */
export interface PaperPositionView { id: Uuid; userId: Uuid; accountId: Uuid; decisionId: Uuid; instrument: string; exchange: string; side: "BUY" | "SELL"; quantity: DecimalString; initialQuantity: DecimalString; avgEntryPrice: DecimalString; initialStop: DecimalString; stopLoss: DecimalString; targets: DecimalString[]; rules: Record<string, unknown>; realizedPnl: DecimalString; realizedCosts: DecimalString; status: "OPEN" | "CLOSED"; exitReason: string | null; /** CS-03 (Phase 9 step 34): the holding deadline its own rules set (intraday square-off, maximum hold or expiry), or null */ holdUntil: { at: IsoTimestamp; reason: "SESSION_CLOSE" | "MAX_HOLD" | "EXPIRY" } | null; /** EX-06 (Phase 9 step 38): the management-policy-v1 version it is bound to, or null (the fixed rules only) */ managementPolicyVersion: number | null; openedAt: IsoTimestamp; closedAt: IsoTimestamp | null;
  /** Read-time mark for an OPEN position from the configured price source (declared by `source`), or null when no fresh price exists. `unrealizedPnl` derives from it; realised P&L is separate and stored. */
  mark: { price: DecimalString; asOf: IsoTimestamp; source: "FIXTURE" | "LIVE" | "HISTORICAL" } | null; unrealizedPnl: DecimalString | null }
export interface PositionsResponse { positions: PaperPositionView[]; nextCursor?: string | null }
/** `listPositionEvents` (executionStore.ts:175). `payload` is not contract-guaranteed. */
export interface PositionEventView { kind: string; payload: unknown; at: IsoTimestamp }
export interface PositionEventsResponse { events: PositionEventView[] }

/** GET /auth/me and the `user` of login (`PublicUser`, packages/auth/src/service.ts:14). A single role; NO permission list. */
export interface PublicUser { id: Uuid; email: string; displayName: string | null; role: "TRADER" | "ADMIN"; isActive: boolean }
/** D34: the signed-in person's own public facts: their Trader ID (traders), whether their e-mail is verified, and whether they are the platform owner. */
/** D43: a trader signs in with an Access Code ("ACCESS_CODE"); an administrator, and a trader from before D43 who has not been issued a code, with e-mail and password ("EMAIL"). */
export interface AccountProfile { traderId: string | null; adminId: string | null; traderAdminId: string | null; emailVerified: boolean; superAdmin: boolean; signIn: "EMAIL" | "ACCESS_CODE" }
export interface MeResponse { user: PublicUser; profile?: AccountProfile }
/** POST /auth/login (authApi.ts:48-52). The BFF consumes `token`; it must never reach browser JavaScript. */
export interface LoginResponse { token: string; expiresAt: IsoTimestamp; user: PublicUser }
/** D22: the option contracts a person may choose for a scanner candidate on an index (only those the latest option-data press quoted, bought in the setup's direction). */
export interface ContractChoicesResponse { candidateId: Uuid; underlying: string; setupSide: "BUY" | "SELL"; optionType: "CE" | "PE"; available: boolean; reason: string | null; quotesAsOf: string | null; contracts: Array<{ exchange: string; underlying: string; expiry: string; strike: number; optionType: "CE" | "PE"; premium: number | null; bid: number | null; ask: number | null; asOf: string }>; note: string }
/** D22: the person's choice became this new candidate; the index candidate is superseded by it. */
export interface ContractChosenResponse { candidateId: Uuid; parentCandidateId: Uuid; contract: { expiry: string; strike: number; optionType: "CE" | "PE" }; levels: { entry: number; stopLoss: number; targets: number[]; basis: "premium" }; note: string }

/** Phase 7 step 9 (GR-04): the answer to an administrator's idea. A refusal is an error answer (422) naming the rules it broke as `field:CODE`. */
/** Phase 8 step 10 (GR-05): a candidate as the administrator's approval queue shows it. */
export interface AdminReviewCandidate {
  candidateId: Uuid; source: "TELEGRAM" | "INDEPENDENT" | "ADMIN_IDEA"; state: string; underlying: string; exchange: string; side: "BUY" | "SELL"; setup: string | null; entryLow: number | null; entryHigh: number | null;
  stopLoss: number | null; targets: number[]; rankScore: number | null; dataSource: "FIXTURE" | "LIVE" | "HISTORICAL"; createdAt: IsoTimestamp; expiresAt: IsoTimestamp;
}
export interface AdminReviewQueueResponse {
  mode: "required" | "off"; pending: AdminReviewCandidate[];
  reviewed: Array<{ reviewId: Uuid; candidateId: Uuid; decision: "APPROVED" | "REJECTED"; reason: string | null; reviewedBy: Uuid; reviewedAt: IsoTimestamp; candidateState: string; candidateSource: "TELEGRAM" | "INDEPENDENT" | "ADMIN_IDEA"; candidate: AdminReviewCandidate | null }>;
  note: string;
}
export interface AdminReviewResponse { state: "APPLIED"; reviewId: Uuid; candidateId: Uuid; decision: "APPROVED" | "REJECTED"; note: string }
export interface AdminIdeaResponse {
  state: "CREATED" | "DUPLICATE"; candidateId: Uuid; origin: "ADMIN_IDEA"; validationStatus: "UNVERIFIED" | "PARTIALLY_VERIFIED"; missingInformation: string[];
  structureChecked: boolean; structureReason: string | null; note: string;
}
