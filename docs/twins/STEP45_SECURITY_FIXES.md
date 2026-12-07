# Step 45 security fixes: findings 3, 4 and 9 (2 Dec 2026)

Fixes for three findings of `docs/twins/STEP45_SECURITY_REVIEW.md`. **In the repository only: not committed, not deployed, the new integration tests not yet run.** One migration: `packages/database/drizzle/0105_security_review_fixes.sql` (journal entry idx 106).

## Finding 4: the Telegram trader bot under the deployed roles (functional, highest priority)

**Problem.** The bot (`apps/api/src/traderBot.ts`) runs inside the API process outside any request. `withUser` therefore had no session token and called `twins_bind_system_user`, which the API role `twins_app` may not call (F5, migration 0049). Under the deployed roles the supervisor logged `trader_bot.not_started token_unreadable`, and every per-trader read or write would have failed. The integration tests passed only because they use the owner connection.

**Fix (no grant of the system door to the API role).**

- Migration 0105 adds three SECURITY DEFINER doors (`SET search_path = public, pg_temp`, `REVOKE ALL … FROM PUBLIC`; granted to the runtime role by `infrastructure/staging/app-role.sql`, guarded by `to_regprocedure`):
  - `twins_bind_telegram_link(chat bigint, telegram_user bigint) → uuid` binds the ONE trader whose ACTIVE link (0101) has that chat AND that Telegram user, for an active account of role TRADER. It takes no user id. An unlinked, revoked or mismatched pair, or an administrator's link, binds nobody (`insufficient_privilege`). A transaction already bound to someone else is refused. The same housekeeping as the 0049 doors. The identity row says `via = 'TELEGRAM_LINK'` (the `twins_txn_identity_via_check` constraint is replaced to allow it).
  - `twins_telegram_active_link_identities()` returns the outbound pass's list of active links (TRADER accounts only), with the Telegram user who linked each. Identifiers only.
  - `twins_trader_bot_credential()` returns the ACTIVE sealed envelope (ciphertext) and version of THE connection `twins_trader_bot_source()` (0102) names, and nothing else. The envelope is opened only in the API process, with AAD bound to owner, instance, version and provider.
- `packages/database/src/withUser.ts` has a third proof, `runWithTelegramLink({ chatId, telegramUserId }, fn)`, alongside the request session token. Inside it, `withUser` calls `twins_bind_telegram_link`, and the requested user must equal the one the database bound (otherwise it refuses, as before). A malformed pair throws before any database call. A session credential nested inside still takes precedence. Exported from `@twins/database`.
- `apps/api/src/traderBot.ts`:
  - A button press runs `redeemLink` and `execute` inside the update's own (chat, sender) pair.
  - `/stop` runs its revocation the same way.
  - The outbound pass runs each trader's reads and writes inside that link's own pair.
- `packages/database/src/stores/traderTelegramStore.ts`:
  - The `telegram_link.linked` audit row of a redemption is written bound through the new link.
  - `activeTelegramLinks` uses the new list door and returns `telegramUserId`.
  - New `traderBotCredential(db)`.
- `apps/api/src/index.ts`: the supervisor's `openToken` reads the token through `traderBotCredential` and checks the instance, owner and version against the source. It no longer uses `getActiveIntegrationEnvelope` with the system door.

## Finding 3: tenancy between administrators (D42)

**API (response shapes unchanged, so no frontend or stub changes).**

- `GET /admin/users` (`apps/api/src/adminReads.ts` `listUsersForAdmin(db, adminId, limit)`):
  - The platform owner (`twins_is_super_admin`) gets every account, as before.
  - Any other administrator gets their own account plus the traders whose `owner_admin_id` is them. `total` counts the same scope.
- `GET /admin/audit` (`apps/api/src/adminObservability.ts` `auditTrail(db, limit, adminId)`):
  - The platform owner gets the whole trail.
  - Any other administrator gets the events they acted in, plus the events acted in by, or about (`entity_type = 'user'`), their own traders.
- `apps/api/src/authApi.ts` passes the calling administrator's id to both readers. `isPlatformOwner` is shared from `adminReads.ts`.

**Database (0105, DROP POLICY / CREATE POLICY, same names).**

- `trader_notifications_admin_read` and `trader_notification_deliveries_admin_read` are now `twins_is_super_admin(bound) OR twins_manages_trader(bound, user_id)`, each wrapped in `coalesce(…, false)`.
- `distribution_reassignments_read` keeps the sending and receiving trader's own branch. Its administrator branch is now the platform owner, or the administrator who manages the sender or the receiver.
- `audit_events_read` keeps three branches as before: unbound (system processes) reads every row, the platform owner reads every row, and a bound person reads the rows they acted in. A bound ACTIVE administrator now also reads the rows by or about their own traders, the same rule as the API.
- `audit_events` is a governed object (0081). The migration re-records the reviewed baseline (`twins_security_rebaseline`) and resolves only the security alerts raised inside its own transaction, as 0087 did.

**Not changed, needs an owner decision.** `candidate_admin_reviews_read` (0091):

- A review is of a platform-wide candidate. The row has no trader, and one review per candidate is global.
- The approval queue must see every review to know which candidates are still waiting. With a per-administrator rule, a second administrator would see reviewed candidates as pending, and the door would refuse them as already reviewed.
- Any active administrator still reads every review.

**Other surfaces, not changed.**

- `/admin/operations/audit` (`opsApi.ts`) shows only platform operations events (`ops.alert.*`, budget reconciliation).
- `traderOps.ts` already filters by the administrator's own traders.

## Finding 9: audit attribution

`audit_events_insert` was `WITH CHECK (true)`. It is now:

- A transaction bound through a person's own credential (via `SESSION` or `TELEGRAM_LINK`) may append only rows whose `actor_id` is that person.
- Unchanged:
  - Unbound inserts: the worker, the scheduler, the authentication and platform roles, and the API's system rows.
  - `SYSTEM`-role bindings: the worker acting for a user, and the owner-run `outcome-correction` and `risk-control` CLIs.
  - Definer doors and triggers that run as the table owner (row-level security is not forced on `audit_events`).
- The chain trigger is unchanged. A refused insert rolls back with its statement, so the chain has no gap.
- Every application insert found in a session-bound transaction already names the bound user (traderTelegramStore, planningStore, autoRulesStore, opsStore, and the web-governance triggers via `twins_bound_user_id`).

## Tests

**Run (unit, `npx vitest run <file>`, one at a time), all passing:**

| File | Result |
|---|---|
| `tests/unit/database/telegramLinkBinding.test.ts` (NEW) | 4/4 |
| `tests/unit/database/masterBuildMigration.test.ts` | 25/25 |
| `tests/unit/api/traderBotApi.test.ts` | 4/4 |
| `tests/unit/safety/auditReadSurface.test.ts` | 2/2 |
| `tests/unit/api/authApi.test.ts` | 11/11 |
| `tests/unit/api-contracts/adminRestrictions.test.ts` | 5/5 |
| `tests/unit/api-contracts/catalogueParity.test.ts` | 10/10 |
| `tests/unit/security/hostileApi.test.ts` | 15/15 |

**Written or updated but NOT RUN (integration; the coordinator runs them):**

- `tests/integration/telegram/traderBotRuntimeRole.test.ts` (NEW) runs under a role built from the real `app-role.sql`. It proves:
  - The linked trader is bound.
  - An unlinked chat, a revoked link, another Telegram user and an administrator's link bind nobody.
  - `withUser` refuses any other requested user, and the door takes no user id.
  - The system door is still refused.
  - The bot's link, button, outbound and `/stop` paths work under this role.
  - The supervisor opens THE bot connection's token through the new door and starts the bot.
- `tests/integration/database/auditTenancy.test.ts`:
  - The administrator is now a platform owner.
  - New case for a plain administrator with one owned trader.
  - New finding-9 case: a forged actor is refused, while unbound and system-bound inserts are allowed, with no chain gap.
- `tests/integration/api-contracts/adminReads.test.ts`: the platform owner sees all, and a plain administrator sees only their own account and trader.
- `tests/integration/api-contracts/adminObservability.test.ts`: the audit trail is scoped per administrator, and the platform owner sees all.
- Unchanged, but now running through the new door on the owner connection: `tests/integration/telegram/traderBot.test.ts` and `traderBotHub.test.ts`.
- Test support `tests/integration/support/tradingPipeline.ts` `session()`: the test role `twins_rls_test` is also granted `twins_is_super_admin(uuid)` and `twins_manages_trader(uuid, uuid)`. The new admin read policies call them, and a policy's functions need EXECUTE by the reading role. `app-role.sql` already grants both to the runtime role.

**Count pins and reviewed lists that move (NOT edited here):**

- Journal-length and migration-count pins (103 becomes 106 with 0103, 0104 and 0105 in the journal; 0104 is not present at the time of writing):
  - `tests/unit/ingestion/intakeOutbox.test.ts`
  - `tests/unit/rehearsal/targetConfig.test.ts`
  - `tests/integration/database/migrationUpgrade0057/0058/0059/0063/0064.test.ts`
  - Run to confirm: `intakeOutbox.test.ts` fails 1 of 12 and `targetConfig.test.ts` fails 3 of its tests on these pins. Both already failed with 0103 and 0104 in the journal.
  - Correction (Phase C, 2 Dec 2026): `intakeOutbox.test.ts` passes 12 of 12 on this branch (re-run 2 Dec 2026); the pin had already been moved. The `targetConfig.test.ts` note is not re-checked here.
- `tests/integration/database/r2TenancySweep.test.ts`, test "11/12" (the `REVIEWED` list of definer doors): two new entries are needed. Suggested text:
  - `"twins_telegram_active_link_identities()": "identifier-only cross-user listing for the trader bot (trader, link, chat, Telegram user, linked time; TRADER accounts only); every send then binds the trader through that link (0105)"`
  - `"twins_trader_bot_credential()": "the ACTIVE sealed envelope (ciphertext) of THE connection twins_trader_bot_source names, and nothing else; opened only in the API process (0105)"`
  - `twins_bind_telegram_link` reads `twins_bound_user_id` and passes the filter.
  - The policy descriptions of `trader_notifications_admin_read`, `trader_notification_deliveries_admin_read`, `distribution_reassignments_read` and `audit_events_read` in the same file are now out of date. The names are unchanged, so the sweep still matches them.

**verify-db.** `scripts/ops/local-persistent/verify-db.ts` gains one refusal check: `twins_app` cannot bind anyone through an unlinked Telegram chat. It now has one more line than its previous 59.

## Not verified

- No integration test, type check (`tsc`), build or e2e was run. The migration has not been applied to any database.
- That the full Approve → paper-execution path (`redeemLink` → approval service → `requestPaperExecution`) binds only the linked trader under `twins_app`. The new test reaches the shared ops through a stub. The full path is covered only by `traderBot.test.ts` on the owner connection, where row-level security does not apply. If any step inside it calls `withUser` for a DIFFERENT user, or appends an audit row naming another actor in a link-bound transaction, it will now be refused under the runtime role.
- That every frontend administrator screen reads correctly for a plain administrator. The shapes are unchanged, so no component or stub fixtures were changed.
- Performance of the new `audit_events_read` and admin-read policies on a large trail. Per-row function calls apply only to a bound administrator who is not the platform owner.
- The live database's grants. `app-role.sql` must run after the migration, as `up` does.

## Owner decisions

1. **`candidate_admin_reviews`.** Should a plain administrator still read every review? Kept as is, because the global gate needs it.
2. **Admins excluded from the bot.** `twins_bind_telegram_link` binds only accounts of role TRADER. An administrator who linked a chat (if the route ever allowed it) gets no bot actions.
3. **The bot reads the sealed token without a session.** `twins_trader_bot_credential` hands the ciphertext of the one bot connection to the API role with no bound user, which the bot needs. The vault keys stay only in the API process.
4. **What "about my traders" means in the audit trail.** It is events by the trader, plus events whose entity is the trader's user row. Events about a trader's other records written by a system actor are not shown to a plain administrator.
