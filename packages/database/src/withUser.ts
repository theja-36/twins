import { AsyncLocalStorage } from "node:async_hooks";
import { sql } from "drizzle-orm";
import type { Db } from "./client";

/** Minimal shape of a drizzle transaction handle (kept structural so tests can use a fake). */
export interface UserTx { execute(query: unknown): Promise<unknown> }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * F5 (migration 0049): the acting user is not a setting the application names; it is bound by the DATABASE from a credential.
 *  - Inside an API request the caller's own raw session token travels in this request-scoped store (set by the API's onRequest hook). `withUser` hands it to `twins_bind_session`, which finds the live session and
 *    binds ITS user; the id the caller passes must equal that user or the call is refused. The API database role can bind nothing else.
 *  - Outside a request (the worker and scheduler cycles) there is no token: `withUser` calls `twins_bind_system_user`, executable only by the separate system role. Run under the API role it fails closed (42501).
 *  - The Telegram trader bot (step 45, migration 0105) runs in the API process outside any request. Its calls run inside `runWithTelegramLink({ chatId, telegramUserId }, fn)`: `withUser` then calls
 *    `twins_bind_telegram_link`, which binds ONLY the trader whose active link is that chat and that Telegram user (never a named user, never an administrator); the id the caller passes must equal it.
 *  - The API's two schedules (owner market feed, RSS collection; migration 0108) run in the API process outside any request. Their calls run inside `runWithSchedulePrincipal(purpose, fn)` on their OWN
 *    pool (twins_feed_schedule): `withUser` then calls `twins_bind_schedule_principal`, which binds ONLY a user the deployment put on the schedule allow-list for that purpose (an ACTIVE account).
 * The token lives only in this store for the request; it is never logged, persisted or sent anywhere but to the database over the existing connection.
 */
export type SchedulePurpose = "OWNER_FEED" | "NEWS_FEED";
type Credential = { readonly kind: "session"; readonly token: string } | { readonly kind: "telegram"; readonly chatId: number; readonly telegramUserId: number } | { readonly kind: "schedule"; readonly purpose: SchedulePurpose };
const credential = new AsyncLocalStorage<Credential>();
export const runWithSessionCredential = <T>(token: string, fn: () => T): T => credential.run({ kind: "session", token }, fn);
/** Step 45 (0105): the trader bot's proof for one update or one linked trader: the (chat, Telegram user) pair of an active trader-Telegram link. Integers only. */
export const runWithTelegramLink = <T>(link: { chatId: number; telegramUserId: number }, fn: () => T): T => {
  if (!Number.isSafeInteger(link.chatId) || link.chatId <= 0 || !Number.isSafeInteger(link.telegramUserId) || link.telegramUserId <= 0) throw new TypeError("runWithTelegramLink needs a positive chat id and Telegram user id");
  return credential.run({ kind: "telegram", chatId: link.chatId, telegramUserId: link.telegramUserId }, fn);
};
/** Migration 0108: the API schedules' proof for one tick: the purpose the deployment allow-listed the owner for. Only the feed-schedule role can use it (the door is granted to no other role). */
export const runWithSchedulePrincipal = <T>(purpose: SchedulePurpose, fn: () => T): T => {
  if (purpose !== "OWNER_FEED" && purpose !== "NEWS_FEED") throw new TypeError("runWithSchedulePrincipal needs OWNER_FEED or NEWS_FEED");
  return credential.run({ kind: "schedule", purpose }, fn);
};
/** Test and diagnostics only: whether a request credential is in scope (never exposes the token). */
export const hasSessionCredential = (): boolean => credential.getStore()?.kind === "session";

const boundUser = (result: unknown): string | null => {
  const rows = Array.isArray(result) ? result : (result as { rows?: unknown[] } | null | undefined)?.rows;
  const first = rows?.[0] as { uid?: unknown } | undefined;
  return typeof first?.uid === "string" ? first.uid : null;
};

/**
 * Runs `fn` inside one transaction bound to `userId` by the database (see above). The binding is transaction-scoped: it rolls back with the transaction and can never match a later one, so a pooled connection cannot
 * carry an identity from one request to the next. The id must be a UUID (checked here, and bound as a parameter).
 * Binding WRITES the identity row, so a transaction that must be READ ONLY cannot be opened read-only: open it with the isolation level you need, let `withUser` bind, then `set transaction read only` as the first statement of `fn`.
 */
export interface WithUserOptions {
  isolationLevel?: "read committed" | "repeatable read" | "serializable";
  /** Opt in to a bounded retry on SQLSTATE 40001. The WHOLE transaction is rolled back before a retry, so database effects cannot duplicate; `fn` is run again, so it must be a pure read with NO external side effect (no message, request, file or queue write). Off by default. */
  retryOnSerializationFailure?: boolean;
}
export async function withUser<T>(db: Pick<Db, "transaction">, userId: string, fn: (tx: UserTx) => Promise<T>, options: WithUserOptions = {}): Promise<T> {
  if (!UUID.test(userId)) throw new TypeError("withUser needs a user UUID");
  const proof = credential.getStore();
  const attemptOnce = (): Promise<T> => db.transaction(async (tx) => {
    const t = tx as unknown as UserTx;
    const bound = proof?.kind === "session"
      ? boundUser(await t.execute(sql`select public.twins_bind_session(${proof.token}) as uid`))
      : proof?.kind === "telegram"
        ? boundUser(await t.execute(sql`select public.twins_bind_telegram_link(${proof.chatId}::bigint, ${proof.telegramUserId}::bigint) as uid`))
        : proof?.kind === "schedule"
          ? boundUser(await t.execute(sql`select public.twins_bind_schedule_principal(${userId}::uuid, ${proof.purpose}) as uid`))
          : boundUser(await t.execute(sql`select public.twins_bind_system_user(${userId}::uuid) as uid`));
    if (!bound || bound.toLowerCase() !== userId.toLowerCase()) throw new Error("withUser: the database-bound identity does not match the requested user");
    return fn(t);
  }, options.isolationLevel ? { isolationLevel: options.isolationLevel } : undefined);
  // A REPEATABLE READ / SERIALIZABLE transaction can be told to retry (SQLSTATE 40001) when the bind door's housekeeping purge of finished identity rows meets a concurrent purge: that is the documented, retryable outcome.
  // Only callers that opt in retry (and only at those isolation levels: a READ COMMITTED transaction cannot raise it), only for that code, and at most SERIALIZATION_ATTEMPTS attempts in total. A retry starts a NEW transaction after the failed one rolled back completely.
  const retryable = options.retryOnSerializationFailure === true && (options.isolationLevel === "repeatable read" || options.isolationLevel === "serializable");
  for (let attempt = 1; ; attempt += 1) {
    try { return await attemptOnce(); } catch (e) { if (!(retryable && attempt < SERIALIZATION_ATTEMPTS && isSerializationFailure(e))) throw e; }
  }
}
const SERIALIZATION_ATTEMPTS = 4;
/** SQLSTATE 40001 (serialization_failure), found on the error or on its `cause` chain (drizzle wraps the driver error). */
export function isSerializationFailure(error: unknown): boolean {
  let x: unknown = error;
  for (let i = 0; i < 5 && x !== null && typeof x === "object"; i += 1) { if ((x as { code?: unknown }).code === "40001") return true; x = (x as { cause?: unknown }).cause; }
  return false;
}

/** Makes the CURRENT transaction read only (allowed at any point before the first write; call it right after `withUser` has bound the user). */
export const makeTransactionReadOnly = (tx: UserTx): Promise<unknown> => tx.execute(sql`set transaction read only`);
