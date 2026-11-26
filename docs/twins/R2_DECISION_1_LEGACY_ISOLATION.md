# R2 closure — D-R2-1: isolating the legacy operator book

**Status: IMPLEMENTED.** Retirement is **not recommended yet**; §6 lists what must first be proven.

**Owner decision:** do not delete or retire the legacy pipeline yet. First isolate its operator and service-key routes behind a dedicated, narrowly scoped database role.

## 1. Architecture before

The API process used **one** database role (`twins_app`) for two kinds of route:
- trader and admin **session** routes;
- the routes authenticated by the **shared service key** (`TWINS_API_KEY`) or the **admin key** (`TWINS_ADMIN_API_KEY`).

So the role that served every trader request could also read and append to the legacy operator book (finding T-07). That book is class B in `R2_LEGACY_PIPELINE_REMEDIATION.md`:
- risk decisions sized against the single platform capital `TWINS_SIZING_AVAILABLE_CAPITAL`;
- approvals and approval cards;
- the legacy paper book;
- agent runs on legacy decisions, shadow observations, and the breaker and loss ledgers.

No trader route read it, and a static test kept it that way. But an injection in any session route would have reached it.

## 2. Architecture after

The API opens **three pools**, each as its own LOGIN role. All three are NOSUPERUSER / NOBYPASSRLS, NOINHERIT, and members of no role.

| Pool | Role / script | Used by |
|---|---|---|
| `DATABASE_URL` | `twins_app` / `app-role.sql` | every trader and admin **session** route |
| `TWINS_PLATFORM_DATABASE_URL` | `twins_platform` / `platform-role.sql` (new) | every **service-key** and **admin-key** route, the inline service-key routes, the admin session's legacy notification feed, and the start-up research probe |
| `TWINS_AUTH_DATABASE_URL` | `twins_auth` / `auth-role.sql` (new) | the AuthService store; see D-R2-4 |

The worker and scheduler keep `twins_system`. They run the legacy cycle, so `system-role.sql` now grants them the book explicitly, with exactly the privileges they had before. The approval bot keeps its own, unchanged role.

### Routes moved to the platform pool

From `apps/api/src/index.ts`:
- `registerRiskRoutes`: decisions, approvals, eligibility, the **card** and **approval** writes.
- `registerAgentsRoutes`, `registerNotificationsRoutes`, `registerSystemRoutes`, `registerLiveRoutes`, `registerPaperRoutes` (legacy book), `registerIntelligenceRoutes`.
- `registerAdminRoutes` (the paper switch).
- `GET /signals/:id/validation` and `GET /options-claims/:messageId`.
- `runResearchProbe`.
- The **admin session's** `/admin/notifications` (`collectNotifications`).
  - R2's boundary test had missed this one. It reads approvals and paper-trade events, so it is the operator's own feed, not a trader workflow.

Session routes keep `twins_app`. `/health/status` stays on the main pool too: it reads only the intake outbox and pings.

### Credential separation

The two credential classes are separate and do not cross.
- `checkBearerToken` compares the presented token, in constant time, with the service key.
- Session routes accept only `tws_…` session tokens, validated by the auth store.
- **Tested over real HTTP:** both traders' session tokens get 401 on all 26 platform routes, and the service key gets 401 on every session route.

## 3. Database role permissions

| | `twins_app` (sessions) | `twins_platform` (service key) | `twins_system` (worker) |
|---|---|---|---|
| Class-B tables (18) and `risk_decisions_effective` | **none** | SELECT; INSERT on `risk_approval_cards` only | as before: SELECT, INSERT (append-only) or SELECT, INSERT, UPDATE; `risk_approvals` SELECT only; the bot's tables nothing |
| Class-A legacy intake (signals, claims, validations, stop-loss evidence, Telegram messages and sources, outbox) | unchanged | SELECT | unchanged |
| Historical archive (`historical_*`) | unchanged | SELECT | unchanged |
| Controls (system controls, paper switch, agent engine state, agent definitions, blackout calendar) | unchanged | SELECT | unchanged |
| `audit_events` | SELECT, INSERT | SELECT, INSERT | SELECT, INSERT |
| Any user-owned or row-level-secured table | owner-scoped as before | **none** | owner-scoped as before |
| `twins_record_risk_approval` | **revoked** | EXECUTE | not granted (no worker caller) |
| `twins_research_assessment`, `twins_agent_evidence_fp` | **revoked** | EXECUTE | EXECUTE |
| `twins_paper_set_switch` | **revoked** | EXECUTE | — |
| Identity binding (`twins_bind_session` / `twins_bind_system_user`) | session only | **neither** | system only |

### Why the platform role can't become an RLS bypass

- It is NOBYPASSRLS, NOINHERIT and a member of no role.
- It holds **no privilege on any row-level-secured table**.
- It can't bind or name a user.
- It writes only through its doors, plus card INSERTs and audit rows.

### The start-up check enforces this

Outside development, the API refuses to start (exit 82) if either dedicated pool is missing, or if any pool's role crosses its boundary. The check is `checkApiRoleBoundary` / `enforceApiRoleBoundaries` in `packages/audit-chain/src/roleBoundaries.ts`.

## 4. Audit of sensitive legacy operations

Each audit row is written in the **same transaction** as its operation (`apps/api/src/platformAudit.ts`), so an operation without its row cannot exist. The rows carry codes only: free text is replaced by `redacted`, and no key, token, card text or reason text is ever copied.

| Event | When | `actor_id` | `metadata` |
|---|---|---|---|
| `legacy.approval_card_requested` | a card was created, or the existing card returned | `platform:service_key` | `outcome` (created / existing), `decisionVersion` |
| `legacy.risk_approval_requested` | every approve or reject attempt: recorded, duplicate **or refused** | `platform:service_key` | `action`, `outcome`, `reason` (refusal code) |
| `legacy.paper_switch_requested` | every admin-key switch request | `platform:admin_key` | `requested`, `outcome` |

A card request refused for eligibility writes nothing, the card included, and is not audited. This is recorded as a limitation in §7.

## 5. Implementation

**Files:**

| Area | Files |
|---|---|
| Role scripts | `infrastructure/staging/platform-role.sql` (new); `app-role.sql` (class B excluded; doors revoked; `insert_only` emptied); `system-role.sql` (book re-granted to the system role) |
| API | `apps/api/src/index.ts` (the `rolePool` helper; `ApiOptions.platformDb` / `authDb`; route wiring; start-up checks); `riskApi.ts`, `adminApi.ts` (transactional audit); `platformAudit.ts` (new) |
| Boundary check | `packages/audit-chain/src/roleBoundaries.ts` (new; exported) |
| Deployment configuration (not deployed) | `docker-compose.staging.yml` (API gains both URLs), `staging.env.example`, `README.md` ("R2 closure"), `tools/local-demo.sh` (demo roles) |

**Tables:** no schema change; this decision needs no migration.

**Tests** (actual results in `R2_FINAL_CLOSURE_REPORT.md`):

| Test | What it proves |
|---|---|
| `tests/integration/database/r2LegacyIsolation.test.ts` (11) | Each role passes its own boundary check. The check is not vacuous: mismatched roles fail. A and B are refused all 18 book tables and the 3 legacy doors. The platform role reads the book, writes only cards and audit rows, and reaches no user-owned or RLS table. The system role keeps its privileges. Over real HTTP, A's and B's tokens get 401 on 26 platform routes, the service key gets 401 on 7 session routes, and no trader response carries a book field. Audit rows: exact shape, codes only, one per attempt, admin session ≠ admin key. The admin feed reads every source through the platform role. |
| `tests/integration/risk/riskApproval.test.ts` | The platform role creates cards and calls the door but cannot insert approvals or change a card; the runtime role reaches none of it. The service-key HTTP approval flow runs on the real platform role. |
| `switchAndFeeds`, `sourceIntelligence`, `stopLoss`, `optionsClaimsPersistence`, `operations` | **Changed to run their service-key routes on the real platform role.** They pass, so the grants cover every route they exercise. |
| `tests/unit/security/legacyBoundary.test.ts` | Every service-key module and the admin feed are wired to `platformDb`. |
| `tests/unit/api/openapiAndAdmin.test.ts` | Platform files may name exactly the tables `platform-role.sql` grants. |

## 6. Remaining dependencies

The legacy pipeline is still **reachable and partly active**, so retirement is not recommended until each of these is proven unused on the real deployment:

| Dependency | Where | Active by default? | What retiring would need |
|---|---|---|---|
| Worker legacy cycle: Telegram intake → signals / claims → validation → **risk decision** → sizing / portfolio / breakers | `services/worker`, `packages/risk`, `packages/decision-intelligence` | **Yes**, whenever Telegram intake runs (sizing only when `TWINS_SIZING_AVAILABLE_CAPITAL` is set) | Stop the risk-decision stages. **Keep** class A: the new pipeline's TELEGRAM candidates (`opportunity_candidates.claim_id`) come from `options_claims`. |
| Operator approval: approval cards, the approval bot (Telegram) and the service-key approval route | `services/approval-bot`, `riskApi` | Bot **off** (`TWINS_BOT_ACTIVE=false`); the route exists whenever `TWINS_API_KEY` is set | Confirm no operator approves legacy decisions; the Approval Center (session) is the replacement |
| Legacy paper loop (floating-point arithmetic, TE-14) | `packages/paper`, worker | **Off** (`TWINS_PAPER_TRADING_ENABLED=false`) | Confirm it stays off; archive `paper_trades` / `paper_outcomes` |
| Agent engine on legacy decisions, shadow observations | `packages/agents` | Engine **off** unless `TWINS_AGENT_ENGINE_ENABLED`; shadow configurable | Confirm it is unused |
| Admin and operator feeds: notifications, `/live` feeds, `/admin/notifications` | `notificationsApi`, `liveApi` | Yes | Re-source them from the new pipeline's tables |
| **Legacy execution tables** `orders` / `fills` / `positions` | 0000, 0014 guard | No runtime writer (0029). Owner-run test fixtures do write `orders` citing a legacy risk decision. | These are account-owned yet designed to execute a legacy operator decision; any future execution service on them would mix the operator book into a user account. Retire them with the book. |

**Correction to R2:** R2 stated that `orders.risk_decision_id` is NULL on every row. In fact the owner-run legacy-schema fixtures write such rows. R2's check passed only because of test order; the sweep now asserts the true invariant, that no runtime role can write `orders`.

**Retirement checklist** (needs staging evidence, which this stage may not gather):
1. No `legacy.risk_approval_requested` or `legacy.approval_card_requested` audit rows for a full review period.
2. `TWINS_BOT_ACTIVE` and `TWINS_PAPER_TRADING_ENABLED` are off.
3. The admin feeds are re-sourced.
4. An ADR to stop the worker's risk-decision stages while keeping class A.

## 7. Compatibility and limitations

- **Deployment:** two new LOGIN roles and two connection strings for the API (README "R2 closure"). Without them the API **refuses to start outside development**. That is intended (fail closed), but staging must be configured before this branch is deployed.
- **Local development** (`APP_ENV=development`) and tests without the variables fall back to the main pool. The demo script now creates both roles.
- **Pools:** two extra pools of at most 4 connections each per API process. The total stays far below `max_connections`.
- **Not covered:** a refused card request is not audited (nothing is written). Reads of the book are not audited. The approval bot's own path is unchanged and audited by the hash-chained `risk_approvals` and `approval_bot_events`.
