/**
 * D34-D38 and D43-D46 onboarding and recovery: STRICT bodies for the public auth calls and STRICT relays of what comes back. A body can never carry a role (there is no such field; unknown fields
 * are refused). Every secret the browser sends (setup code, Access Code, e-mail code, reset token) is checked for shape here and again by the backend; nothing here decides whether it is right.
 */
import { z } from "zod";

const email = z.string().trim().min(3).max(254), password = z.string().min(1).max(1024), ts = z.string().max(40);
export const SetupBody = z.strictObject({ setupCode: z.string().min(16).max(64), email, password, displayName: z.string().trim().min(1).max(80).optional() });
const name = z.string().trim().min(1).max(80), adminId = z.string().trim().min(8).max(32);
/** D43: trader sign-in, all three required (the BFF forwards nothing with one missing). */
export const TraderLoginBody = z.strictObject({ adminId, traderId: z.string().trim().min(8).max(32), accessCode: z.string().trim().min(24).max(64) });
/** D44: a trader's account request: Admin ID, name, e-mail. Nothing else (no password, no Trader ID: those do not exist until approval). */
export const TraderRequestBody = z.strictObject({ adminId, displayName: name, email });
/** D45: an administrator's account request: name, e-mail and their own password (the backend enforces 12+ characters and the rest of the policy). */
export const AdminRequestBody = z.strictObject({ displayName: name, email, password });
export const VerifyBody = z.strictObject({ code: z.string().regex(/^[0-9]{6}$/) });
export const EmptyBody = z.strictObject({});
export const ForgotBody = z.strictObject({ email });
export const ResetBody = z.strictObject({ token: z.string().regex(/^twr_[A-Za-z0-9_-]{43}$/), password });

export const CapabilitiesRelay = z.object({ setupOpen: z.boolean(), emailDelivery: z.boolean(), emailOutbox: z.boolean().default(false) });
export const SetupRelay = z.object({ email: z.string().max(254), next: z.string().max(300) });
export const TraderRequestRelay = z.object({ status: z.literal("PENDING_APPROVAL"), next: z.string().max(400) });
export const AdminRequestStartRelay = z.object({ requestId: z.string().uuid(), emailHint: z.string().max(254), expiresAt: ts, next: z.string().max(300) });
const adminIdRe = /^ADM-[0-9A-Z]{4}-[0-9A-Z]{4}$/;
export const AdminRequestVerifiedRelay = z.object({ status: z.enum(["PENDING_APPROVAL", "ACTIVE"]), adminId: z.string().regex(adminIdRe).nullable(), next: z.string().max(400) });
export const ResendRelay = z.object({ expiresAt: ts });
export const ForgotRelay = z.object({ message: z.string().max(300) });
export const RevokeOthersRelay = z.object({ revoked: z.number().int().min(0) });
export type Capabilities = z.infer<typeof CapabilitiesRelay>; export type TraderRequestDone = z.infer<typeof TraderRequestRelay>; export type AdminRequestStart = z.infer<typeof AdminRequestStartRelay>; export type AdminRequestVerified = z.infer<typeof AdminRequestVerifiedRelay>;
/** The signed-in person's own public facts (GET /auth/me). Optional so an older backend without it still signs in. */
export const AccountProfile = z.object({ traderId: z.string().regex(/^TRD-[0-9A-Z]{4}-[0-9A-Z]{4}$/).nullable(), adminId: z.string().regex(adminIdRe).nullable().optional(), traderAdminId: z.string().regex(adminIdRe).nullable().optional(),
  emailVerified: z.boolean(), superAdmin: z.boolean(), signIn: z.enum(["EMAIL", "ACCESS_CODE"]).optional() });
export type AccountProfileT = z.infer<typeof AccountProfile>;
