# Migration 0071 rehearsal on a restored copy (19 November 2026)

Migration `0071_trader_management_distribution` (decisions D27 and D28) has **not** been applied to `localhost:3300`. This is the evidence for the owner's decision.

## Method

| Step | Detail |
|---|---|
| Backup | the launcher's own read-only `backup` (`pg_dump -Fc` inside the instance's container): `~/.twins-local/local/backups/twins-local-20261119T184811Z.dump`, 1 204 944 bytes |
| Restore | into a scratch database `twins_rehearsal` in the throwaway test container (`twins-pg-master`, not the instance's container), `pg_restore --no-owner --no-privileges --exit-on-error`: exit 0 |
| Apply | the repository's migrator (`npm run db:migrate`), as the launcher runs it: exit 0 |
| Clean up | the scratch database was dropped afterwards; the backup file stays in the instance's backup folder |

Grants and roles were not part of this copy (`--no-privileges`); the role scripts' grants for the new functions are proven on a database built from zero by the integration suite (runtime role, authentication role, tenancy sweep).

## Result

| Check | Before | After |
|---|---|---|
| Migrations applied | 71 | 72 |
| Users | 1 ADMIN, 1 TRADER, both active | unchanged |
| Super-admin seed | — | 1 row: the existing administrator (the earliest active ADMIN) |
| `trader_policies`, `distribution_events` | — | created, empty |
| New definer functions | — | 3 (`twins_is_super_admin`, `twins_set_trader_policy`, `twins_distribution_policies`) |
| Distribution view | — | lists the one trader, with no administrator policy yet |
| Accounts, sessions, connections | 1, 16, 3 | unchanged |

## What applying it changes for you (and what it does not)

- With the default `TWINS_DISTRIBUTION_DEFAULT=all`, your trader account keeps receiving everything, exactly as today; distribution starts recording one row per candidate for it.
- **The new code (D25) moves the intelligence tools to the administrator account**: Quant Lab, Scan now, contract choice, news sources, AI providers, experts and the Telegram/FRED panels answer 404 to your trader account. Your trader keeps Kite (a broker) and the two feed refresh buttons. To keep scanning and choosing contracts, sign in as your administrator account after running `twins-local.sh feed-coholders <your administrator user id>` (same person, same licence).
- Your trader account's existing Anthropic and Telegram connections keep working (incoming Telegram messages are unaffected); managing them moves to an administrator's own connections. Moving them is a separate, owner-approved step if you want it.
- Nothing is deleted or rewritten; the three user-management doors are re-defined with one added rule (only the super-admin manages administrators).

## Second rehearsal: 0071 and 0072 together (later the same night)

Same backup, same method (restored into a scratch database in the throwaway container, then the repository's migrator). Result: 73 migrations applied, exit 0; users unchanged (1 ADMIN, 1 TRADER, both active); one super-admin seeded; `trader_groups`, `trader_group_members` and `trader_invitations` created and empty; 8 new functions for groups and invitations; accounts (1), sessions (16) and connections (3) unchanged. The scratch database was dropped.

## Third rehearsal: 0071, 0072 and 0073 together (19 November, night)

Same backup (SHA-256 checked against its `.sha256` file: OK), same method: restored into a scratch database in the throwaway test container with `pg_restore --no-owner --no-privileges --exit-on-error` (exit 0), then the repository's migrator (exit 0). Result: 74 migrations applied (71 before); users unchanged (1 ADMIN, 1 TRADER, both active); one super-admin seeded; `quant_knowledge_models` and `quant_knowledge_publications` created, empty, FORCE row-level security on both; accounts (1), sessions (16) and integration connections (3) unchanged. The scratch database and the copied dump inside the container were removed. `localhost:3300` was not touched.

## Fourth rehearsal and application (20 November 2026, owner: "Yes, deploy")

Fresh backup `twins-local-20261120T063522Z.dump` (1 211 674 bytes, SHA-256 OK), taken because the instance had kept running since the 19 Nov backup. Same method as above: exit 0 for restore and migrator; 74 migrations; users unchanged; one super-admin (the administrator); the 8 new tables empty except that row, FORCE row-level security on all 8; every existing table byte-identical except `audit_events`, which gained the 25 schema-change audit rows the migration itself writes (the 510 earlier rows byte-identical). Scratch database removed.

Applied to `localhost:3300` with the launcher's `up` at 06:36:43 UTC. The before/after fingerprint of the instance showed exactly the rehearsal's differences, plus the restart's heartbeat rows and transient Redis keys. `verify-db`: all checks passed. Rollback point: the backup above.
