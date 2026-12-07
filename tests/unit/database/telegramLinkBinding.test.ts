/**
 * Step 45 security review, finding 4 (migration 0105): withUser's third identity proof. Inside `runWithTelegramLink` the trader bot's transactions bind through twins_bind_telegram_link with the
 * (chat, Telegram user) pair, never through the system door, and the requested user must be the one the database bound. Pure: a fake transaction records the statements.
 */
import { describe, expect, it } from "vitest";
import { hasSessionCredential, runWithSessionCredential, runWithTelegramLink, withUser } from "../../../packages/database/src/withUser";

const U = "11111111-1111-4111-8111-111111111111", V = "22222222-2222-4222-8222-222222222222";
/** A fake db: every statement is recorded (drizzle sql objects serialised); the bind returns `uid`. */
function fakeDb(uid: string | null) {
  const seen: string[] = [];
  const db = { transaction: async (f: (tx: unknown) => Promise<unknown>) => f({ execute: async (q: unknown) => { seen.push(JSON.stringify(q)); return { rows: uid ? [{ uid }] : [] }; } }) } as never;
  return { db, seen };
}

describe("withUser inside runWithTelegramLink (0105)", () => {
  it("binds through the Telegram-link door with the pair as parameters, never the system door, and runs the callback for the bound trader", async () => {
    const { db, seen } = fakeDb(U);
    await expect(runWithTelegramLink({ chatId: 700000001, telegramUserId: 700000001 }, () => withUser(db, U, async () => "ok"))).resolves.toBe("ok");
    expect(seen).toHaveLength(1); expect(seen[0]).toContain("twins_bind_telegram_link"); expect(seen[0]).not.toContain("twins_bind_system_user"); expect(seen[0]).not.toContain("twins_bind_session");
    expect(seen[0]).toContain("700000001"); // passed as a parameter
  });
  it("refuses a requested user other than the one the database bound, and never runs the callback", async () => {
    const { db } = fakeDb(U); let ran = false;
    await expect(runWithTelegramLink({ chatId: 5, telegramUserId: 5 }, () => withUser(db, V, async () => { ran = true; }))).rejects.toThrow(/does not match/); expect(ran).toBe(false);
    const none = fakeDb(null);
    await expect(runWithTelegramLink({ chatId: 5, telegramUserId: 5 }, () => withUser(none.db, U, async () => { ran = true; }))).rejects.toThrow(/does not match/); expect(ran).toBe(false);
  });
  it("refuses a malformed pair before any database call", () => {
    for (const bad of [{ chatId: 0, telegramUserId: 1 }, { chatId: 1, telegramUserId: -1 }, { chatId: 1.5, telegramUserId: 1 }, { chatId: Number.MAX_SAFE_INTEGER + 1, telegramUserId: 1 }, { chatId: Number.NaN, telegramUserId: 1 }])
      expect(() => runWithTelegramLink(bad, () => 1), JSON.stringify(bad)).toThrow(TypeError);
  });
  it("is not a session credential, does not leak out of its scope, and a nested session credential takes precedence", async () => {
    await runWithTelegramLink({ chatId: 9, telegramUserId: 9 }, async () => {
      expect(hasSessionCredential()).toBe(false);
      const { db, seen } = fakeDb(U);
      await runWithSessionCredential("tws_" + "A".repeat(43), () => withUser(db, U, async () => 1));
      expect(seen[0]).toContain("twins_bind_session");
    });
    const { db, seen } = fakeDb(U);
    await withUser(db, U, async () => 1); expect(seen[0]).toContain("twins_bind_system_user"); // outside any scope: the system door, as before (refused to the API role by the database)
  });
});
