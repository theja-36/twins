# AUDIT: Frontend and user workflows (FE-)

*Production-readiness audit, 2 Dec 2026. Read-only. Worktree `p5-step37`, HEAD `9282a53` (step 45). The live instance :3180 runs `3a7ebea` (step 44), so the step 45 frontend changes are NOT live. Domain weight 7%.*

**What I ran (today):**
- `npx tsc --noEmit -p .` in `frontend`: exit 0.
- `npx vitest run src/nav src/bff/allowlist.test.ts src/bff/security.test.ts src/middleware.test.ts src/bff/handlers.test.ts`: 7 files, 69/69 passed.
- 9 journey component test files (`EmergencyPolicyScreen`, `ManagementPolicyScreen`, `MessageLabelsScreen`, `ExecutionPanel`, `ManagePositionPanel`, `ApprovalInbox`, `CapitalRiskForms`, `AdminReviewQueue`, `PaperTradingScreen.stopEntry`): 49/49 passed.
- Root `tests/unit/api-contracts/catalogueParity.test.ts` and `rolesParity.test.ts`: 15/15 passed.
- Static scripts (not tests) over the registry, the catch-all page, `e2e/fixtures/routeAccess.json`, `e2e/responsive-a11y.spec.ts`, `packages/api-contracts/src/catalogue.ts` and `frontend/src/api/*.ts`.

**Not run (per brief):** next build, Playwright, any server. Every e2e result quoted below is a RECORDED run, not mine. The last recorded full browser run is **1 284 / 1 284** at the step 44 head, 28–29 Nov (`docs/twins/PHASE10_STEPS42_43_AUTOMATION_AND_TELEGRAM.md` §6). No browser run is recorded at step 45 (`docs/twins/STEP45_STOP_ENTRY.md` §8, `STEP45_INSTRUMENT_MASTER.md` §7).

## 1. Domain summary

### Route inventory

- `frontend/src/nav/registry.ts` declares **47 screens** (ids 1–48; id 4 is the opportunity detail route).
- The catch-all `frontend/src/app/(shell)/[[...slug]]/page.tsx` maps **all 47** to a real component. A script check found no registry path without a branch, so the `ScreenFoundation` fallback (the old "system-only" placeholder) is unreachable.
- There are **4 detail routes**: `/decisions/[id]`, `/opportunities/[id]`, `/research/[id]`, `/strategies/[id]`. That makes **51 product screens**.
- Also present:
  - `/design-system`: a gallery behind a config flag, `notFound()` when off;
  - public pages: `/login`, `/register`, `/setup`, `/invite`, `/forgot-password`, `/reset-password`, `/provider-return`;
  - `src/app/not-found.tsx`;
  - 12 `src/app/api/auth/*` handlers and the relay `src/app/api/session/[...path]`.

### Roles

- **TRADER:**
  - rail: Home, Signals, Trading, Portfolio, Performance, Learn, Settings;
  - reached from links, not the rail: Approval Center, Capital & Risk, Decision History, Alerts, Learning Insights, What if, Integration Hub (own broker only), Account;
  - detail pages: decision, opportunity and research (candidate-scoped, D33).
- **ADMIN:**
  - Platform overview (`/admin/system`, the landing page);
  - Intelligence: Opportunities, Research, Playbooks, Channels, Market, News approvals, AI, Historical / Signal Intelligence;
  - Quant & learning: Quant Lab, Data Centre, Validation ×2, Learning, Degradation, Options coverage, Platform datasets;
  - Traders: Trader Management, Distribution, Users & Access;
  - Integrations: Providers, Hub, Data Sources, Experts, Marketplace;
  - Monitoring: Alerts, Operations Centre, Workers & Queues, Audit, Message labels, Emergency policy, Management policy.
- **Gating:**
  - `canView` / `canViewDetail` in the registry;
  - `BlockedPanel` ("Not available to you / to administrators");
  - an ADMIN is redirected from `/` to `/admin/system`;
  - the shell layout verifies the session with the backend (`serverSession`), and a 401 goes to `/login?expired=1`.
- **The display gate is display only.** The backend authorises every call: `CANDIDATE_SCOPED_SHARED_PATHS` in `packages/types/src/platform/auth.ts`, and private routes answer 404.

### Data path

- Every data screen reads through `frontend/src/api/*Hooks.ts`, then `/api/session/...` (the BFF relay, `frontend/src/bff/handlers.ts`), then the allow-list (`frontend/src/bff/allowlist.ts`).
- The allow-list is generated from `BROWSER_ROUTES` in `packages/api-contracts/src/catalogue.ts`. `catalogueParity.test.ts` proves the catalogue equals the live Fastify route table of `apps/api` (passed today).
- My script sweep of the hook files found no path outside the catalogue. The only misses were regex artefacts: query-string and template action segments.
- Writes are limited to `WRITE_ROUTE_IDS`: **123 POST routes**, each with a strict body schema (`WRITE_BODY_SCHEMAS`, keyed by type so that tsc enforces one per route), plus CSRF and origin checks.
- **No screen is a placeholder or stub.** Every screen calls a real catalogued API route. The one exception is `/learn`, static education content by design.

### Real vs fixture

- **Proven against the stub (UI behaviour only):** every screen and journey is exercised by the browser specs against `frontend/e2e/stubBackend.mjs`, a 1 712-line stub.
- **The stub is partly real-shaped.** Many specs serve fixtures captured from real route output by integration tests:
  - `e2e/fixtures/*.sample.json`, written by e.g. `tests/integration/quant/r5Intelligence.test.ts` and `tests/unit/api/userApi.test.ts`;
  - frontend unit tests parse the same files (e.g. `components/admin/EmergencyPolicyScreen.test.tsx`).
- **Against the REAL backend and PostgreSQL**, only two journeys have browser runs, both recorded on 25 Nov on a throwaway instance (`docs/twins/COMPLETION_MATRIX.md` line 223):
  - onboarding: `frontend/e2e-real/onboarding.real.spec.ts` 4/4;
  - trader management: `frontend/e2e-real/trader-management.real.spec.ts` 6/6.
- **Live (:3180):**
  - The owner has signed in as an administrator and used the Integration Hub: Kite, OpenRouter, the feed buttons and one scan.
  - The live data is near-empty (0 decisions, 0 paper orders, 0 positions, 0 risk policies), so on live every trader journey screen has only ever shown its empty state.
  - No screen has been checked signed in by a real account other than the owner's admin (Phase 4 acceptance audit, user action U-1).

### Phase claims re-checked

- **Phase 3:** "10 REDESIGNED, 5 PARTIAL, 32 SYSTEM-ONLY". This is superseded.
- **Phase 4.1** (`docs/twins/PHASE4_SCREEN_MATRIX.md`): "47 of 47 REDESIGNED". That was **43 routes + 4 details**, and it held for that set.
- **Four screens added since then** are not in the Phase 4 matrix or the Signals-reference layer (`@/ui/reference`):
  - What if (`/what-if`, step 30);
  - Message labels (step 32);
  - Emergency policy (step 37);
  - Management policy (step 38).
- **The same four are missing from the responsive and axe sweep.** They use the Phase 3 `@/ui/trading` layer.
- **The Phase 3-built screens are unchanged in Phase 4 by design**, apart from the shared styles: Trading, Portfolio, Capital & Risk, Approval Center, Decision History and detail, Opportunities, Performance, Research workspace.
- **Phase 4 acceptance defects:**
  - **D-5** (trader could open playbook detail) is FIXED: `strategies/[id]/page.tsx` now uses `canView`.
  - **D-6** (favicon 404) is FIXED: `src/app/favicon.ico`.
  - **D-1** (false FAILED on the Operations Centre) was fixed in the repository and shipped (`PHASE5_STABILISATION_REPORT.md` step 1). I did not re-verify it live.

## 2. Gap table

How statuses are applied for a UI domain:
- **VERIFIED** is used for:
  - UI-only behaviour with no backend dependency (routing, gating display, relay rules, a11y and layout) that a passing test exercises;
  - journeys run against the real backend (e2e-real) or used live.
- **IMPLEMENTED_NOT_VERIFIED** is used where the backend matters but the screen has only ever run against the stub. Backend rules are proven separately, on real PostgreSQL, by the integration tests named.

| Gap ID | Feature/requirement | Current implementation (file paths) | Expected behaviour | Evidence (test file / doc / live fact) | Severity | Status | Category | Remaining blocker |
|---|---|---|---|---|---|---|---|---|
| FE-01 | Route inventory: every registry screen renders a real component | `frontend/src/nav/registry.ts` (47), `frontend/src/app/(shell)/[[...slug]]/page.tsx`, 4 `[id]` pages | no placeholder or system-only screen; unknown path is a 404 | my script: 47/47 mapped, fallback unreachable; `src/nav/registry.test.ts` passed today | LOW | VERIFIED | A | none |
| FE-02 | Role display gate matches the owner's access table (trader never sees admin; admin never sees private trading) | `registry.ts` `canView` / `canViewDetail`, `components/ScreenFoundation.tsx` `BlockedPanel` | refused screens say so; no data request is made | `src/nav/registryAccess.test.ts`, `insights-access.test.ts` (passed today); `e2e/routeAccess.spec.ts` 51 routes × 2 roles × 2 themes (in the 1 284 run); `rolesParity.test.ts` passed today | LOW | VERIFIED | A | none |
| FE-03 | D-5: a trader cannot open playbook detail | `src/app/(shell)/strategies/[id]/page.tsx` (`canView`) | matches API D33 | code read; `routeAccess.json` `/strategies/[id]` TRADER=false | LOW | VERIFIED | A | none |
| FE-04 | D-6: app icon, so no console 404 | `src/app/favicon.ico` | no console error on first page | file present; `routeAccess.spec.ts` asserts no console error | LOW | VERIFIED | A | none |
| FE-05 | BFF relay allow-list = catalogue = live API route table | `frontend/src/bff/allowlist.ts`, `packages/api-contracts/src/catalogue.ts` | no generic proxy; unknown path, query or cursor refused before the backend | `catalogueParity.test.ts` 10/10 and `allowlist.test.ts` (passed today); my hook-path sweep found no non-catalogue path | LOW | VERIFIED | A | none |
| FE-06 | Write relay: 123 POST routes, strict bodies, CSRF and origin | `allowlist.ts` `WRITE_ROUTE_IDS`, `bff/schemas.approval.ts` `WRITE_BODY_SCHEMAS`, `bff/security.ts` | foreign origin, missing CSRF, unknown field or injected user id refused | `bff/security.test.ts`, `writes.relay.test.ts`; e2e `approvals.spec.ts`, `roles.spec.ts`, `trade-management.spec.ts` | LOW | VERIFIED | A | none |
| FE-07 | Session check in the shell; middleware cookie gate; backend unreachable shown in words | `src/app/(shell)/layout.tsx`, `src/middleware.ts`, `bff/handlers.ts` `serverSession` | 401 to sign-in; 5xx to an UNAVAILABLE panel | `src/middleware.test.ts`, `bff/handlers.test.ts` (passed today); `e2e/auth.spec.ts` (12) | LOW | VERIFIED | A | none |
| FE-08 | CSP with nonce, security headers | `bff/csp.ts` | strict CSP on every page | `bff/csp.test.ts`; `e2e/security.spec.ts` (4) | LOW | VERIFIED | A | none |
| FE-09 | Loading / empty / error / stale / denied / unavailable states | `src/ui/state.tsx` (`DataRegion`, `Skeleton`, `PlannedPanel`), used by every data screen | each state in words, with a working Try again | `responsive-a11y.spec.ts` state gallery (8 states); `control.spec.ts` "empty and error (with a working Try again)"; live shows empty states (0 rows) | LOW | VERIFIED | A | none |
| FE-10 | No React error boundary | none: no `app/error.tsx`, `app/(shell)/error.tsx` or `global-error.tsx`, and no ErrorBoundary component (searched) | a render exception in one panel shows a contained "something went wrong" with retry, inside the shell | grep of `frontend/src` | MEDIUM | NOT_IMPLEMENTED | A | none |
| FE-11 | Responsive and axe sweep (6 viewports, light and dark, WCAG 2.2 AA incl. contrast) | `e2e/responsive-a11y.spec.ts` | every screen | Phase 4.1: 420+420 passed; sweep covers 47 of 51 screens. **Missing:** `/what-if`, `/admin/message-labels`, `/admin/emergency-policy`, `/admin/management-policy`. Their own specs (`whatIf`, `messageLabels`, `emergencyPolicy`, `managementPolicy.spec.ts`) run no axe; `routeAccess.spec.ts` checks only sideways scroll at 1280 px | MEDIUM | PARTIALLY_IMPLEMENTED | A | add 4 paths to PAGES |
| FE-12 | Step 45 UI: stop-entry dialog (`ExecutionPanel.tsx`), orders table trigger (`PaperTradingScreen.tsx`), `ContractMasterPanel.tsx` on Platform datasets, `FeedQualityPanel.tsx` stored reconciliation | listed files | browser-proven like the rest | unit only: `ExecutionPanel.test.tsx` (13), `PaperTradingScreen.stopEntry.test.tsx` (1), `ContractMasterPanel.test.tsx` (8), `FeedQualityPanel.stored.test.tsx` (3). No e2e spec places a stop entry (STEP45_STOP_ENTRY §8.5); no axe on the new fields; not deployed | MEDIUM | IMPLEMENTED_NOT_VERIFIED | A (spec); D (deploy) | full browser run + deploy approval |
| FE-13 | Full browser regression at HEAD | `frontend/e2e/*.spec.ts` (47 specs) | green at HEAD | last full run 1 284/1 284 at step 44 (28–29 Nov); none at `9282a53` | MEDIUM | IMPLEMENTED_NOT_VERIFIED | A | coordinator e2e run |
| FE-14 | Design-system consistency (Phase 4 Signals reference, dual theme) | `src/styles/desk.css`, `theme.css`, `v7`–`v10.css`, `src/ui/reference.tsx`, `src/ui/trading.tsx` | one system on every screen | Phase 4.1 matrix 47/47 (43 routes + 4 details). The 4 newer screens use `@/ui/trading` only (no `RSection` / `RefToolbar`); 2 components use inline `style` (`OptionChainPanel.tsx:20` bar width, `OptionsCoverageScreen.tsx:94`) against rule 2 of `docs/frontend/TWINS_DESIGN_SYSTEM.md` | LOW | PARTIALLY_IMPLEMENTED | A | none |
| FE-15 | Design documentation current | `docs/frontend/design-system.md` (lines 44, 104, 111: "light only; dark theme removed 22 Nov"; a later section at line 264 adds the dual theme); `src/styles/v10.css` header "Light theme only"; `bff/allowlist.ts` header "WRITES_ENABLED = false … GET reads only" | docs say what the code does | read | LOW | PARTIALLY_IMPLEMENTED | A | none |
| FE-16 | Registry metadata accurate | `registry.ts` `gap` and `arrivesIn`: rendered only by the unreachable `ScreenFoundation`; Market `gap` says regime has no route (stale: `registerMarketRegimeRoute` exists) | dead fields removed or rendered truthfully | read | LOW | PARTIALLY_IMPLEMENTED | A | none |
| FE-17 | Screens checked signed in on live :3180 by real accounts | — | admin and trader walk each screen in light and dark | Phase 4 acceptance audit: "Signed in on the live instance: NOT TESTED for all 47 (USER ACTION REQUIRED)", U-1; owner admin has used the Hub and Platform | MEDIUM | BLOCKED_USER_DECISION | B | owner signs in; trader needs an Access Code |
| FE-18 | J-A1 Admin sign-in | `src/app/login/LoginForm.tsx`, `api/auth/login/route.ts` | password sign-in, throttled | `auth.spec.ts` (stub); `onboarding.real.spec.ts` 4/4 (real stack, 25 Nov); live: owner signed in (25 Nov memory, 20 Nov incident docs) | LOW | VERIFIED | — | none |
| FE-19 | J-A2 Approve a trader's account request | `components/admin/TraderManagementScreen.tsx`, `api/auth/account-requests/*` | approve or reject; Trader ID and Access Code e-mailed | `traderJourney.spec.ts` D44 (stub); `onboarding.real.spec.ts` test 3 (real, 25 Nov) | LOW | VERIFIED | — | live SMTP (FE-21) |
| FE-20 | J-A3 Issue, replace or revoke Access Code; suspend; limits | `TraderManagementScreen.tsx` (589 lines) | code shown never or once, e-mailed, hash stored; revoke ends sessions | `trader-management.real.spec.ts` 6/6 (real, 25 Nov); `traderJourney.spec.ts` D47/D51/D52 (stub); live: owner has NOT issued the trader's code (FINAL_OWNER_ACTIONS B1) | LOW | VERIFIED | B (live use) | owner issues code |
| FE-21 | Access Code delivery to the trader | `TraderManagementScreen.tsx` `deliveryText` and `DeliveryBanner`: local outbox stated, never "sent" | the trader receives it by e-mail | live delivery is the local outbox file (FINAL_OWNER_ACTIONS D1) | MEDIUM | BLOCKED_EXTERNAL | C | SMTP account and verified domain |
| FE-22 | J-A4 Risk policy and capital (the trader's own, first or tighten; the admin's group policy and personal limits) | `control/CapitalRiskScreen.tsx`, `control/CapitalRiskForms.tsx`, `TraderManagementScreen.tsx` groups | first policy within platform limits; later changes only tighten; loosening has no screen (operator) | `CapitalRiskForms.test.tsx` (passed today, incl. first policy); `roles.spec.ts` D5 tighten and refuse-looser (stub); `traderJourney.spec.ts` D29 group policy (stub); `trader-management.real.spec.ts` test 5 limits (real); live: 0 risk policies | HIGH (live blocker) | IMPLEMENTED_NOT_VERIFIED | B | owner or trader enters policy (B4) |
| FE-23 | J-A5 Review candidates (admin approval before distribution) | `components/desk/AdminReviewQueue.tsx`, `OpportunitiesScreen.tsx`, `AdminIdeaForm.tsx` | approve for distribution, or reject with a reason; a review is final | `adminReview.spec.ts` 4 incl. axe (stub); `AdminReviewQueue.test.tsx` (passed today); backend `tests/integration/distribution/adminApprovalGate.test.ts` (real PG, separate) | MEDIUM | IMPLEMENTED_NOT_VERIFIED | A | real-stack UI run (FE-33) |
| FE-24 | J-A6 Release: auto-release rule and distribution view | `desk/AutoReleaseRule.tsx`, `admin/DistributionScreen.tsx` | rule versioned; who got what, and why withheld | `autoRules.spec.ts` (stub, no axe); `traderJourney.spec.ts` "Distribution shows…" (stub); live: 0 distribution events, rule not turned on | MEDIUM | IMPLEMENTED_NOT_VERIFIED | B | owner turns rule on (step 42 doc §8) |
| FE-25 | J-A7 Watch operations | `ops/OperationsCentreScreen.tsx`, `admin/AdminObservabilityScreen.tsx`, `AdminAlertsScreen.tsx`, `AdminAuditScreen.tsx`, `AdminDataSourcesScreen.tsx` | true health; alerts visible | `operations.spec.ts` (stub), `ops.test.tsx`; D-1 fixed (PHASE5_STABILISATION_REPORT); live: admin screens open (Phase 4 audit) | LOW | IMPLEMENTED_NOT_VERIFIED | A | live re-check after next deploy |
| FE-26 | J-T1 Trader sign-in with Trader ID + Access Code | `login/LoginForm.tsx`, `api/auth/trader-login/route.ts` | three values; expired or revoked refused like a wrong code | `onboarding.real.spec.ts` test 3 and `trader-management.real.spec.ts` test 2 (real, 25 Nov); `auth.spec.ts` (stub); live: no trader has signed in (no code issued) | MEDIUM | VERIFIED | B (live) | FE-20 |
| FE-27 | J-T2 See signals | `signals/SignalsScreen.tsx`, `signals/ApprovalInbox.tsx`, `desk/OverviewScreen.tsx` | distributed signals sized for the trader; empty state when none | `traderJourney.spec.ts`, `approvalInbox.spec.ts`, `phase3.spec.ts` (stub); no component test for SignalsScreen; live: 0 decisions | MEDIUM | IMPLEMENTED_NOT_VERIFIED | A | real-stack run (FE-33); live data |
| FE-28 | J-T3 Approve, reject or withdraw a decision | `decisions/DecisionActions.tsx`, `ApprovalCenterScreen.tsx`, `DecisionDetail.tsx` | confirm dialog; risk re-check conflict shown; idempotent | `approvals.spec.ts` (18, stub); `DecisionActions.test.tsx`; backend approval integration tests (real PG) | MEDIUM | IMPLEMENTED_NOT_VERIFIED | A | FE-33 |
| FE-29 | J-T4 Paper order from an approved decision (market, limit, stop entry) | `decisions/ExecutionPanel.tsx` | preview, confirm, simulated fill or "not filled" when no fresh price | `approvals.spec.ts` execution group (stub); `phase2.spec.ts` LIMIT (stub); stop entry unit only; live: never a paper order | HIGH | IMPLEMENTED_NOT_VERIFIED | A | FE-33; live needs feed and terms (B2/B3) |
| FE-30 | J-T5 Position: exit part or all, tighten stop, cancel entry | `control/PaperTradingScreen.tsx`, `control/ManagePositionPanel.tsx` | realised and unrealised separate; refused without a fresh price | `trade-management.spec.ts` (7 incl. axe, stub); `ManagePositionPanel.test.tsx` (passed today) | MEDIUM | IMPLEMENTED_NOT_VERIFIED | A | FE-33 |
| FE-31 | J-T6 Results: Portfolio, Performance, Insights, What if | `control/PortfolioScreen.tsx`, `performance/*`, `insights/*` | real figures; FIXTURE and HYPOTHETICAL labelled | `control.spec.ts`, `insights.spec.ts`, `whatIf.spec.ts` (stub); fixtures from real output (`analytics.sample.json`, `counterfactuals.sample.json`) | LOW | IMPLEMENTED_NOT_VERIFIED | A | live data |
| FE-32 | Trader Telegram link and own auto-execution rule | `control/TelegramLinkCard.tsx`, `control/AutoExecutionCard.tsx` | one-time code; paper-only rule | `telegramLink.spec.ts`, `autoRules.spec.ts` (stub, no axe); unit tests | LOW | IMPLEMENTED_NOT_VERIFIED | A | none |
| FE-33 | Cross-role journey end to end in the UI against the real backend (admin review, release, trader signal, approve, paper order, exit) | `frontend/e2e-real/` has only `onboarding.real.spec.ts` and `trader-management.real.spec.ts` | one real-stack browser journey from candidate to closed paper position | none exists; each step is proven only in isolation on the stub, and the backend chain only in integration tests (e.g. `paperCycle`) | HIGH | NOT_IMPLEMENTED | A | synthetic fresh price on the throwaway instance (fixture provider) |
| FE-34 | Stub fidelity | `frontend/e2e/stubBackend.mjs` (1 712 lines, 27 fixture reads) | every stubbed response is in the shape the real API returns | partly: fixtures captured by integration tests (`tests/integration/quant/r5*.test.ts`, `tests/unit/api/userApi.test.ts`) and parsed by frontend unit tests; no check that every hand-written stub response parses with the relay schemas | MEDIUM | PARTIALLY_IMPLEMENTED | A | none |
| FE-35 | Admin intelligence screens (Opportunities, Research, Market, Channels, Quant ×8, Datasets, Hub, Providers, AI, News, Experts, Marketplace) | listed components | real reads, governed writes | per-screen specs (`research`, `r5*`, `phase3`, `aiGovernance`, `sources`, `webIntel`, `marketplace`, `experts`, `providers`, `hubExperience`, …), stub; live: owner used the Hub (Kite, OpenRouter), scan now, Market chain | LOW | IMPLEMENTED_NOT_VERIFIED | A | live data |
| FE-36 | Admin policy screens (Emergency, Management, Message labels) | `admin/EmergencyPolicyScreen.tsx`, `ManagementPolicyScreen.tsx`, `MessageLabelsScreen.tsx` | owner approves versioned policies; blind labelling | own specs 2 each (stub, captured fixtures); unit tests (passed today); live: no emergency or management policy approved (memory and DEPLOY_P37) | MEDIUM | IMPLEMENTED_NOT_VERIFIED | B | owner policy choice |
| FE-37 | Mobile navigation and touch targets | `components/Shell.tsx`, `registry.ts` `mobileNavFor` | bottom bar; ≥44 px targets; one-column sign-in | `responsive-a11y.spec.ts` (touch targets, menu sets), `traderJourney.spec.ts` phone bar, `onboarding.spec.ts` phone | LOW | VERIFIED | A | none |
| FE-38 | Public onboarding pages accessible (light and dark) | `src/app/{login,register,setup,forgot-password,reset-password,invite}` | axe clean | `onboarding.spec.ts` (axe ×2 themes); Phase 4 audit: live public pages axe 16/16 | LOW | VERIFIED | A | none |
| FE-39 | Frontend typecheck | `frontend/tsconfig.json` | 0 errors | `npx tsc --noEmit -p .` exit 0 (today) | LOW | VERIFIED | A | none |
| FE-40 | Learn (static education) | `learn/LearnScreen.tsx` | lessons, deep links | `phase2.spec.ts` | LOW | VERIFIED | A | none |

**Counts per status (40 rows):**

| Status | Rows | IDs |
|---|---|---|
| VERIFIED | 17 | FE-01–09, 18–20, 26, 37–40 |
| IMPLEMENTED_NOT_VERIFIED | 14 | FE-12, 13, 22–25, 27–32, 35, 36 |
| PARTIALLY_IMPLEMENTED | 5 | FE-11, 14, 15, 16, 34 |
| NOT_IMPLEMENTED | 2 | FE-10, 33 |
| BLOCKED_EXTERNAL | 1 | FE-21 |
| BLOCKED_USER_DECISION | 1 | FE-17 |

## 3. Domain score: **72 / 100** (confidence: Medium)

**Why it scores this high.** The application layer is complete and disciplined:
- 51 screens, none of them a placeholder;
- a single registry with a role gate that is tested;
- a relay that can only reach catalogued routes, with the catalogue proven equal to the API route table;
- strict write schemas with CSRF and origin checks;
- explicit states on every screen;
- WCAG 2.2 AA sweeps in both themes on 47 of 51 screens;
- a large recorded browser suite (1 284/1 284 at step 44);
- a clean typecheck today.

**Why it is not higher:**
- **The core trading journeys run only against the stub.** Signals, approve, paper order, exit and the admin's review and release have never been run in a browser against the real backend, and never on live, where there are 0 decisions, 0 orders and 0 risk policies. The real-stack browser evidence covers onboarding and trader management only, and dates from 25 Nov.
- **Step 45's UI is unit-tested only and not browser-run.**
- **Four screens are outside the a11y and responsive sweep.**
- **There is no error boundary.**
- **No screen has been walked signed in as a trader on :3180.**

**Missing requirements:**
- a real-stack cross-role journey (FE-33);
- a full browser run at HEAD (FE-13);
- an a11y sweep of the 4 newer screens (FE-11);
- an error boundary (FE-10);
- the live signed-in walk (FE-17);
- SMTP delivery of Access Codes (FE-21).

## 4. Category A work list (ordered by value)

1. **FE-33, size L. A real-stack browser journey `frontend/e2e-real/tradingJourney.real.spec.ts`.** On the throwaway verification instance (`TWINS_LOCAL_INSTANCE=verify`):
   - setup;
   - the admin creates a trader and issues a code;
   - the trader sets a first risk policy and capital;
   - a synthetic candidate (seeded via an ADMIN_IDEA with a fixture price source) goes through admin review and is released;
   - the trader sees the signal, approves and requests a paper order (fresh fixture price);
   - the trader exits part, then all.

   It needs a fixture or synthetic price provider on that instance only (no credential). It follows the existing recipe in `docs/twins/AUTH_ONBOARDING_2026-11-20.md` §6.
2. **FE-12, size M.** A browser spec for the step 45 stop entry: `e2e/stopEntry.spec.ts` using the stub's existing stop-entry answer, with axe on the dialog at 390 px and 1280 px, in light and dark. Add `ContractMasterPanel` to the `/admin/datasets` sweep state.
3. **FE-11, size S.** Add `/what-if` (TRADER) and `/admin/message-labels`, `/admin/emergency-policy` and `/admin/management-policy` (ADMIN) to `PAGES` in `e2e/responsive-a11y.spec.ts`. Add axe to `autoRules.spec.ts` and `telegramLink.spec.ts`.
4. **FE-10, size S.** Add `src/app/(shell)/error.tsx` (contained error with reset, inside the shell) and `src/app/global-error.tsx`. Add a unit test that a throwing panel shows it.
5. **FE-34, size M.** Add a unit test that loads every JSON response the stub can return (fixtures plus inline objects, by exporting the stub's table) and parses each with the matching relay schema in `src/bff/schemas*.ts`. This catches stub drift.
6. **FE-13, size S (run).** Run the full browser suite at `9282a53` (the coordinator's run).
7. **FE-14, size S–M.** Move the four post-Phase-4 screens to the reference components (`RSection` numbered blocks, `RefToolbar` tabs). Replace the 2 inline `style` usages with CSS custom properties or the meter classes.
8. **FE-15 and FE-16, size S.** Correct the stale sections of `docs/frontend/design-system.md`, the `v10.css` header and the `allowlist.ts` header comment. Remove or render truthfully the registry `gap` and `arrivesIn` fields (correct Market's stale regime gap).

## 5. Owner decisions

| Decision | Options | Recommendation | Consequences |
|---|---|---|---|
| Live signed-in walk (FE-17, U-1) | (a) owner walks admin screens, issues the trader's code, trader walks trader screens; (b) leave unverified | (a), after the next approved deploy | Without it, no live screen beyond the admin Hub and Platform is proven with real accounts |
| Issue the trader's Access Code (FE-20, B1) | issue now / later | now | Unblocks every trader journey on live and the Kite feed refresh |
| Risk policy and capital for the trader (FE-22, B4) | owner sets a group policy / trader sets own / none | group policy via Trader Management, the trader then tightens | Sizing and approval refuse with no policy; 0 today |
| SMTP (FE-21, D1) | configure provider / keep the local outbox | configure before any trader other than the owner's own | With the outbox, codes reach traders only by the operator copying them from a file |
| Auto-release rule (FE-24) | on at 85 / off | off until one manual review, release and approve cycle has been seen live | When on, candidates are distributed without a per-candidate admin click |
| Deploy step 45 UI (FE-12) | deploy with the backend / hold | hold until FE-12's spec and the full browser run pass | Live keeps step 44 UI (no stop-entry form) |

## 6. Hard-gate findings

- **No security hole found in the frontend domain:**
  - the relay is allow-list only, with no generic proxy;
  - writes are limited to 123 typed routes with strict bodies, CSRF and origin checks;
  - no token or secret reaches the browser (`approvals.spec.ts` "never receives a token");
  - there is no live-trading control in the UI (no mode field in the execution body; paper only).
- **Gate risk: unverified operational path (HIGH).** The money-path journey has never been executed end to end through the real UI and real backend, and never on live (0 paper orders ever). The steps are: signal, approve, paper order, manage, exit. A production gate that requires the trader workflow to be proven fails today (FE-33, FE-29).
- **Gate risk: step 45 not browser-verified.** The stop-entry order form changes the order path UI and has no browser or a11y run (FE-12).
- **Resilience:** there is no error boundary (FE-10). A render exception blanks the page instead of containing it. This is not a data-integrity risk, but it would fail a "graceful failure" UI gate.
