import { hashSessionToken, newSessionToken, type AuthStore } from "@twins/auth";
import type { UserId } from "@twins/types";

/**
 * D47: a signed-in TRADER for tests of OTHER routes. A trader has no password (e-mail and password sign-in is for administrators only), so a test cannot mint one with register() + login().
 * This creates the account an approved request creates (no usable password: '!access-code-only') and a session exactly like the one traderLogin issues (the same token format and hash).
 * The trader sign-in itself (Admin ID + Trader ID + Access Code) is proven in tests/unit/auth/onboarding.test.ts and against PostgreSQL in tests/integration/auth/onboarding.test.ts.
 */
export async function traderSession(store: AuthStore, email: string, o: { displayName?: string | null; seconds?: number } = {}): Promise<{ id: string; token: string }> {
  const u = await store.createUser({ email: email.trim().toLowerCase(), passwordHash: "!access-code-only", displayName: o.displayName ?? null, role: "TRADER", actorId: null });
  if (!u) throw new Error(`traderSession: ${email} already exists`);
  const token = newSessionToken(), now = new Date();
  await store.createSession({ userId: u.id as UserId, tokenHash: hashSessionToken(token), createdAt: now, expiresAt: new Date(now.getTime() + (o.seconds ?? 3600) * 1000) });
  return { id: u.id as string, token };
}
