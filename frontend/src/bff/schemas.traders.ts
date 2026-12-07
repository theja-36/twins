/**
 * D27/D28 trader management and distribution: STRICT relay schemas. The administrator's writes name a trader by the id in the path only; a body can never name an actor, a role or another
 * account. The trader's own reads (policy, signals) carry no other trader's data. The backend and the database doors decide everything again.
 */
import { z } from "zod";

const id = z.string().max(64), ts = z.string().max(40), sym = z.string().regex(/^[A-Z0-9&._-]{1,30}$/), dec = z.string().regex(/^\d{1,12}(\.\d{1,6})?$/);
export const TraderPolicyView = z.object({ userId: id, version: z.number().int().min(1), signalsEnabled: z.boolean(), sources: z.array(z.enum(["TELEGRAM", "INDEPENDENT"])).max(2).nullable(), underlyings: z.array(sym).max(100).nullable(),
  maxRiskPct: z.number().positive().max(100).nullable(), maxDailyLoss: z.number().positive().nullable(), maxLots: z.number().int().min(1).nullable(), paperAllowed: z.boolean(), note: z.string().max(400), createdBy: id, createdAt: ts,
  /** D39: ceiling on the trader's own declared capital (optional: an older backend omits it) */ maxCapital: z.number().positive().nullable().optional() });
const traderIdRe = /^TRD-[0-9A-Z]{4}-[0-9A-Z]{4}$/, adminIdRe = /^ADM-[0-9A-Z]{4}-[0-9A-Z]{4}$/;
/** D42: an administrator's OWN traders (the platform owner: every trader), each with their Trader ID, the Admin ID they belong to and when their Access Code was last issued (never the code). */
export const AdminTradersRelay = z.object({ traders: z.array(z.object({ id, email: z.string().max(254), displayName: z.string().max(120).nullable(), isActive: z.boolean(), createdAt: ts, traderId: z.string().regex(traderIdRe).nullable().optional(), adminId: z.string().regex(adminIdRe).nullable().optional(),
  emailVerified: z.boolean().optional(), accessCodeIssuedAt: ts.nullable().optional(), policy: TraderPolicyView.nullable(),
  /** D51: whether the trader holds a working Access Code (ACTIVE), had it revoked (REVOKED) or never received one (NONE); the last successful sign-in; the last change to the account. */
  accessCodeState: z.enum(["ACTIVE", "EXPIRED", "REVOKED", "NONE"]).optional(), /** D52: when the current code stops working (null: until replaced) */ accessCodeExpiresAt: ts.nullable().optional(), lastSignInAt: ts.nullable().optional(), updatedAt: ts.nullable().optional() })).max(1000), total: z.number().int().min(0) });
export const AdminTraderPolicyRelay = z.object({ traderId: id, versions: z.array(TraderPolicyView).max(100) });
export const DistributionView = z.object({ id, candidateId: id, userId: id, outcome: z.enum(["DISTRIBUTED", "WITHHELD"]), reason: z.string().regex(/^[a-z_]{3,60}$/), policyVersion: z.number().int().nullable(), createdAt: ts });
export const AdminDistributionsRelay = z.object({ distributions: z.array(DistributionView).max(200) });
export const OwnTraderPolicyRelay = z.object({ policy: TraderPolicyView.nullable() });
const num = z.number().finite();
export const TraderSignalView = z.object({ candidateId: id, distributedAt: ts, source: z.enum(["TELEGRAM", "INDEPENDENT", "ADMIN_IDEA"]), underlying: z.string().max(30), exchange: z.string().max(10), side: z.enum(["BUY", "SELL"]), setup: z.string().max(60).nullable(),
  strike: num.nullable(), optionType: z.enum(["CE", "PE"]).nullable(), expiry: z.string().max(10).nullable(), entryLow: num.nullable(), entryHigh: num.nullable(), stopLoss: num.nullable(), targets: z.array(num).max(10), state: z.string().max(40), expiresAt: ts,
  dataSource: z.enum(["LIVE", "DELAYED", "FIXTURE", "UNAVAILABLE"]), decision: z.object({ id, workflowState: z.string().max(40), outcome: z.string().max(40), validUntil: ts }).nullable() });
export const TraderSignalsRelay = z.object({ signals: z.array(TraderSignalView).max(200), note: z.string().max(300) });

export const TraderActiveBody = z.object({ active: z.boolean() }).strict();
export const TraderPolicyBody = z.object({ signalsEnabled: z.boolean(), sources: z.array(z.enum(["TELEGRAM", "INDEPENDENT"])).min(1).max(2).nullable(), underlyings: z.array(sym).min(1).max(100).nullable(),
  maxRiskPct: dec.nullable(), maxDailyLoss: dec.nullable(), maxLots: z.number().int().min(1).max(100_000).nullable(), paperAllowed: z.boolean(), note: z.string().min(3).max(400), maxCapital: dec.nullable().optional() }).strict();
export const TraderActiveRelay = z.object({ id, isActive: z.boolean() });
export const TraderPolicySetRelay = z.object({ traderId: id, version: z.number().int().min(1), note: z.string().max(300) });

/** D29 groups; D34 administrator pre-authorizations (ADMIN invitations: no code exists for the person to type; the e-mail is matched once they confirm it). */
export const TraderGroupView = z.object({ id, name: z.string().max(60), description: z.string().max(200).nullable(), createdBy: id, createdAt: ts, members: z.array(id).max(1000) });
export const InvitationView = z.object({ id, email: z.string().max(254), displayName: z.string().max(80).nullable(), role: z.enum(["TRADER", "ADMIN"]), traderId: z.string().regex(traderIdRe).nullable(), createdBy: id, createdAt: ts, expiresAt: ts, acceptedAt: ts.nullable(), acceptedUserId: id.nullable(),
  revokedAt: ts.nullable(), replacedBy: id.nullable(), emailSentAt: ts.nullable(), failedAttempts: z.number().int().min(0).max(1000), status: z.enum(["OPEN", "ACCEPTED", "REVOKED", "EXPIRED", "LOCKED"]) });
export const AdministratorView = z.object({ id, email: z.string().max(254), displayName: z.string().max(120).nullable(), isActive: z.boolean(), superAdmin: z.boolean(), adminId: z.string().regex(adminIdRe).nullable().optional(), createdAt: ts });
/** D44/D45: an account request as the deciding administrator sees it. No password, code or hash is ever in it. */
export const AccountRequestView = z.object({ id, kind: z.enum(["TRADER", "ADMIN"]), status: z.enum(["PENDING_VERIFICATION", "PENDING_APPROVAL", "APPROVED", "REJECTED", "EXPIRED"]), email: z.string().max(254), displayName: z.string().max(120), createdAt: ts,
  decidedAt: ts.nullable(), decidedBy: id.nullable(), reason: z.string().max(300).nullable(), userId: id.nullable(), approvedVia: z.enum(["ADMIN_APPROVAL", "OWNER_APPROVAL", "OWNER_INVITATION", "ADMIN_CREATED"]).nullable() });
/** How a message left the server: SMTP, or LOCAL_OUTBOX (a file on the server: NOT the person's inbox), or NONE. */
export const DeliveryView = z.object({ channel: z.enum(["SMTP", "LOCAL_OUTBOX", "NONE"]), sent: z.boolean(), queued: z.boolean().optional(), codeIncluded: z.boolean().optional() });
const deliveryChannel = z.enum(["SMTP", "LOCAL_OUTBOX", "NONE"]);
export const CreateGroupBody = z.object({ name: z.string().min(2).max(60), description: z.string().max(200).optional() }).strict();
export const GroupMemberBody = z.object({ memberId: z.string().uuid(), add: z.boolean() }).strict();
export const InviteAdministratorBody = z.object({ email: z.string().email().max(254), displayName: z.string().min(1).max(80).optional(), expiresInHours: z.number().int().min(1).max(720).optional(), sendEmail: z.boolean().optional() }).strict();
export const ApproveRequestBody = z.object({ kind: z.enum(["TRADER", "ADMIN"]) }).strict();
export const RejectRequestBody = z.object({ kind: z.enum(["TRADER", "ADMIN"]), reason: z.string().trim().min(3).max(300) }).strict();
export const EmptyBody = z.object({}).strict();
/** D51 (migration 0085): the activity of a trader. Who acted is a kind (YOU / TRADER / ADMIN / SYSTEM), never another person's id; facts are a fixed whitelist of plain values. */
const FactValue = z.union([z.string().max(300), z.number().finite(), z.boolean()]);
export const TraderActivityView = z.object({ at: ts, type: z.string().regex(/^[a-z_]{2,20}\.[a-z_.]{2,60}$/), actor: z.enum(["YOU", "TRADER", "ADMIN", "SYSTEM"]), facts: z.partialRecord(z.enum(["isActive", "wasActive", "firstIssue", "sessionsRevoked", "version", "reason", "scope", "count", "displayName", "expiresAt"]), FactValue),
  traderUserId: id.nullable().optional(), name: z.string().max(120).nullable().optional() });
export const TraderActivityRelay = z.object({ traderId: id, events: z.array(TraderActivityView).max(200) });
export const TraderActivityRecentRelay = z.object({ events: z.array(TraderActivityView).max(100) });
/** D53: one trader's paper accounts and open positions, read-only, for their own administrator. Figures are passed through as the server's exact strings (nothing is calculated in the browser). */
const decStr = z.string().regex(/^-?\d{1,15}(\.\d{1,12})?$/);
export const TraderPortfolioRelay = z.object({ traderId: id,
  accounts: z.array(z.object({ id, name: z.string().max(120), tradingMode: z.string().max(20), isActive: z.boolean(), openPositions: z.number().int().min(0), closedPositions: z.number().int().min(0), openOrders: z.number().int().min(0), lastActivityAt: ts.nullable() })).max(50),
  openPositions: z.array(z.object({ accountId: id, symbol: z.string().max(40).nullable(), exchange: z.string().max(20).nullable(), quantity: decStr, averagePrice: decStr, openedAt: ts })).max(200), note: z.string().max(300) });
/** D51: the administrator's own writes. A body never names an actor or another account; the policy is the same strict shape as a policy write. */
export const CreateTraderBody = z.object({ email: z.string().trim().email().max(254), displayName: z.string().trim().min(1).max(80), active: z.boolean(), policy: TraderPolicyBody.optional(), /** D52 */ codeValidDays: z.number().int().min(1).max(365).nullable().optional() }).strict();
/** D52: a new Access Code may carry a validity in whole days; absent = until replaced. */
export const AccessCodeBody = z.object({ validDays: z.number().int().min(1).max(365).nullable().optional() }).strict();
export const ReasonBody = z.object({ reason: z.string().trim().min(3).max(300) }).strict();
export const TraderProfileBody = z.object({ displayName: z.string().trim().min(1).max(80) }).strict();
export const TRADER_RELAY_SCHEMAS = { "admin.traderGroups.list": z.object({ groups: z.array(TraderGroupView).max(500) }), "admin.accountRequests.list": z.object({ requests: z.array(AccountRequestView).max(1000), delivery: deliveryChannel }),
  "admin.administrators.list": z.object({ administrators: z.array(AdministratorView).max(200), invitations: z.array(InvitationView).max(500), delivery: deliveryChannel }), "admin.traders.list": AdminTradersRelay, "admin.traders.policy": AdminTraderPolicyRelay, "admin.traders.activity": TraderActivityRelay, "admin.traders.activityRecent": TraderActivityRecentRelay, "admin.traders.portfolio": TraderPortfolioRelay, "admin.distributions": AdminDistributionsRelay, "trader.policy": OwnTraderPolicyRelay, "trader.signals": TraderSignalsRelay } as const;
/** Phase 2 (0088): reassignment. Strict body (two trader ids by their own names, never "userId"); the history passes the declared fields only. */
const uuidStr = z.string().regex(/^[0-9a-f-]{36}$/);
export const ReassignBody = z.object({ candidateId: uuidStr, fromTraderId: uuidStr, toTraderId: uuidStr, reason: z.string().trim().min(5).max(300) }).strict();
export const ReassignRelay = z.object({ status: z.literal("APPLIED"), cancelledDecisions: z.number().int().min(0).max(1000), note: z.string().max(300) });
export const ReassignmentsRelay = z.object({ reassignments: z.array(z.object({ id: uuidStr, candidateId: uuidStr, fromUserId: uuidStr, toUserId: uuidStr, actorId: uuidStr, reason: z.string().max(300), outcome: z.enum(["APPLIED", "REFUSED"]), refusalCode: z.string().max(40).nullable(), cancelledDecisions: z.number().int().min(0), policyVersion: z.number().int().nullable(), createdAt: ts })).max(200) });
export const TRADER_WRITE_BODIES = { "admin.reassign": ReassignBody, "admin.traderGroups.create": CreateGroupBody, "admin.traderGroups.member": GroupMemberBody, "admin.traderGroups.policy": TraderPolicyBody, "admin.invitations.revoke": EmptyBody, "admin.administrators.invite": InviteAdministratorBody, "admin.users.sessionsRevoke": EmptyBody, "admin.traders.active": TraderActiveBody, "admin.traders.policySet": TraderPolicyBody,
  "admin.accountRequests.approve": ApproveRequestBody, "admin.accountRequests.reject": RejectRequestBody, "admin.traders.accessCode": AccessCodeBody,
  "admin.traders.create": CreateTraderBody, "admin.traders.accessCodeRevoke": ReasonBody, "admin.traders.disable": ReasonBody, "admin.traders.profile": TraderProfileBody } as const;
/** D43-D45: a decision's answer. The Trader ID may be shown to the administrator; the Access Code NEVER appears here (it exists only in the e-mail to the trader). */
/** D52 (owner directive of 25 Nov 2026): the issuing administrator sees a new Access Code ONCE, in the answer that issued it. Only these three answers may carry it; every list, detail and activity
 * schema has no such field, so a stray code there would be stripped. The BFF answers no-store; the browser keeps it in memory until the administrator closes the display. */
const accessCode = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){5}$/);
export const RequestDecidedRelay = z.object({ id, status: z.enum(["APPROVED", "REJECTED"]), traderId: z.string().regex(traderIdRe).nullable().optional(), adminId: z.string().regex(adminIdRe).nullable().optional(), accessCode: accessCode.nullable().optional(), delivery: DeliveryView.nullable(), note: z.string().max(400) });
export const AccessCodeIssuedRelay = z.object({ id, traderId: z.string().regex(traderIdRe).nullable(), status: z.literal("ISSUED"), accessCode: accessCode.nullable().optional(), expiresAt: ts.nullable().optional(), delivery: DeliveryView.nullable(), note: z.string().max(400) });
export const AdministratorInvitedRelay = z.object({ invitation: z.object({ id, email: z.string().max(254), role: z.literal("ADMIN"), expiresAt: ts }), delivery: DeliveryView.nullable(), note: z.string().max(400) });
/** D51: the creation answer carries the new Trader ID and the Admin ID it belongs to (public identifiers) and, since D52, the Access Code once. */
export const TraderCreatedRelay = z.object({ id, traderId: z.string().regex(traderIdRe), adminId: z.string().regex(adminIdRe), isActive: z.boolean(), policyVersion: z.number().int().min(1).nullable(), accessCode: accessCode.nullable().optional(), expiresAt: ts.nullable().optional(), delivery: DeliveryView.nullable(), note: z.string().max(500) });
export const AccessCodeRevokedRelay = z.object({ id, status: z.literal("REVOKED"), sessionsRevoked: z.number().int().min(0), note: z.string().max(300) });
export const TraderDisabledRelay = z.object({ id, isActive: z.literal(false), codeRevoked: z.boolean(), sessionsRevoked: z.number().int().min(0), note: z.string().max(300) });
export const TraderProfileRelay = z.object({ id, displayName: z.string().max(80), changed: z.boolean() });
export const TRADER_WRITE_RESPONSES = { "admin.reassign": ReassignRelay, "admin.traderGroups.create": z.object({ id }), "admin.traderGroups.member": z.object({ groupId: id, userId: id, member: z.boolean() }),
  "admin.traderGroups.policy": z.object({ groupId: id, applied: z.array(z.object({ userId: id, version: z.number().int().min(1) })).max(1000), note: z.string().max(300) }),
  "admin.administrators.invite": AdministratorInvitedRelay, "admin.users.sessionsRevoke": z.object({ id, revoked: z.number().int().min(0) }),
  "admin.invitations.revoke": z.object({ id, revoked: z.literal(true) }), "admin.traders.active": TraderActiveRelay, "admin.traders.policySet": TraderPolicySetRelay,
  "admin.accountRequests.approve": RequestDecidedRelay, "admin.accountRequests.reject": RequestDecidedRelay, "admin.traders.accessCode": AccessCodeIssuedRelay,
  "admin.traders.create": TraderCreatedRelay, "admin.traders.accessCodeRevoke": AccessCodeRevokedRelay, "admin.traders.disable": TraderDisabledRelay, "admin.traders.profile": TraderProfileRelay } as const;
export type TraderSignal = z.infer<typeof TraderSignalView>;
export type TraderPolicy = z.infer<typeof TraderPolicyView>;

export type TraderGroupT = z.infer<typeof TraderGroupView>; export type InvitationT = z.infer<typeof InvitationView>; export type AdministratorT = z.infer<typeof AdministratorView>;
export type AccountRequestT = z.infer<typeof AccountRequestView>; export type DeliveryT = z.infer<typeof DeliveryView>; export type RequestDecidedT = z.infer<typeof RequestDecidedRelay>; export type AccessCodeIssuedT = z.infer<typeof AccessCodeIssuedRelay>; export type TraderActivityT = z.infer<typeof TraderActivityView>; export type TraderPortfolioT = z.infer<typeof TraderPortfolioRelay>; export type TraderCreatedT = z.infer<typeof TraderCreatedRelay>; export type AdministratorInvitedT = z.infer<typeof AdministratorInvitedRelay>;
