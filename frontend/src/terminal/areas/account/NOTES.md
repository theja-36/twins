# Account & Risk area (TRADER) — `AccountArea({ user, path })`, `PATHS = ["/capital-risk", "/settings", "/account", "/alerts"]`

Tabs: **Capital & risk** (`/capital-risk`, classic `CapitalRiskScreen` + `CapitalRiskForms`, `StressSection`, `TradingModeCard`, `AutoExecutionCard`, `TelegramLinkCard`), **Settings** (`/settings`, classic `SettingsScreen`), **Account** (`/account`, classic `AccountPanel`), **Alerts** (`/alerts`, classic `AlertsScreen` + `AlertList`).
**Integrations** is a link beside the tab list to `/integrations` (another agent's area), shown when `canView` allows it — never a copy, and not a `role="tab"` (arrow keys over a tab list must not navigate away).
Tab from `path`; a change calls `router.replace(path)` keeping `?account=`; tabs filtered with `canView(user.role, findScreen(p))`. The integrator routes an ADMIN's `/settings` and `/account` elsewhere.

## Capability map

| Classic capability | Status | Notes |
|---|---|---|
| Open a paper account when there is none | EQUIVALENT | `useOpenPaperAccount`, body `{}` (Capital & risk and Settings). |
| Trading mode: Paper active, Live LOCKED "not authorised" with the server's reason, every gate MET / NOT MET, effective mode from the server, selection/execution consistency, "Confirm Paper Trading" | EQUIVALENT | `ControlCards.tsx` `TradingModeCard`. The Live radio is `disabled`; no LIVE request exists in code. The selection is labelled "Your selection" and the server's "Effective mode" is shown beside it, so a selection never appears to override platform authorisation. |
| Halt banner, risk metrics (status, capital, available, risk per trade, daily loss, open positions of limit) | EQUIVALENT | `Metric` with source; "not set" never zero. |
| Exposure and utilisation (allocated of capital, positions of limit, drawdown unavailable, unallocated, realised) | PARTIAL | Same server figures as text "X of Y"; the classic meter bars are not drawn. |
| Stress test (scenarios vs daily loss limit, breach, stressed positions, left out with reasons, event scenarios or missing inputs, method) | EQUIVALENT | `Stress.tsx`; test ids `stress-test`, `stress-events`, `stress-events-missing`, `stress-excluded`, `stress-method` kept. Writes nothing. |
| Risk policy in force, capital in force, profile history | EQUIVALENT | |
| Active controls and halts | EQUIVALENT | Shown with or without an account, as classic. |
| Change capital / risk policy (D5) | EQUIVALENT | `RiskForms.tsx` imports the classic `capitalProblem`, `policyProblem`, `policyBody`, `refusalSentence`, `FIELD` from `src/components/control/CapitalRiskForms.tsx`, so validation and bodies cannot drift. Same labels, ceilings list (`policy-ceilings`), refusal (`setting-refused`), confirmation (`setting-saved`). |
| Automatic paper trading (on needs the explicit acknowledgement; 1-100 / 1-20 whole numbers; 409 text) | EQUIVALENT | `AutoExecutionCard`, test ids kept. |
| Telegram link (one-time code, bot link, too-many / bot-off texts, unlink, WhatsApp unavailable) | EQUIVALENT | `TelegramLinkCard`, test ids kept. |
| Classic "Not available: Changing capital or limits — there is no write route" | FIXED (defect) | False: `POST /capital/profile` and `POST /risk/policy` exist (`useSaveCapital`, `useSaveRiskPolicy`) and are used on this tab. The panel now says what can be changed (capital, tighten limits) and what cannot (halts, kill switch, restrictions; loosening). |
| Settings: setup at a glance; account, paper capital, risk limits, broker connection (read-only counts), auto-execution, Telegram and trading-mode summaries, each with its next step; no forms | EQUIVALENT | Test ids `set-*`, `auto-exec-summary`, `tg-summary`, `trading-mode-summary` kept. The broker "Manage" link appears only if `/integrations` is viewable. |
| Account: identity (name, e-mail verified, Trader ID, administrator's Admin ID, role, status), profile error + Try again, Access Code note, Sign out, Sign out everywhere else | EQUIVALENT | `useAccountProfile`, `signOut`, `useSignOutOthers`. |
| Account: change password (a non-trader who signs in with a password) | PARTIAL | The classic `AccountPanel` is embedded inside a `Panel` for that case (its password form posts directly, without a hook). A TRADER always signs in with an Access Code and never sees it. |
| Alerts derived from decisions, controls, orders, positions; severity filter with counts, search, unread, Mark all as read (server marker, browser fallback), detail with link to the source, "Built from", "Not available" | EQUIVALENT | Same derivation and texts; same read-marker hooks; `readSeen`/`writeSeen` fallback. |
| Classic "There is no notification inbox in the backend for a user" | FIXED (defect) | False: the approval inbox exists (`/inbox`, migration 0086). The tab reads `useInbox(true)`, shows the open count and links to `/approvals` (only if viewable). It states that the DERIVED alerts are not stored server-side (true). |
| Classic layout ids (`#cr-*` anchors) | KEPT | Panels carry `id="cr-m"`, `cr-a`, `cr-t`, `cr-s`, `cr-p`, `cr-k`, `cr-w`, `cr-c`, `cr-e` so `/capital-risk#cr-a` still lands. |

## Hooks
capitalHooks (`useCapitalProfile`, `useRiskPolicy`, `useRiskControls`, `useRiskStress`, `useSaveCapital`, `useSaveRiskPolicy`, `useOpenPaperAccount`), controlHooks (`useSelectedAccount`, `usePortfolio`, `usePaperOrders`, `usePaperPositions`), tradingModeHooks, autoRulesHooks (`useAutoExecution`, `useSetAutoExecution`), telegramLinkHooks, integrationHooks (`useIntegrationInstances`, read only), alertHooks, inboxHooks (`useInbox`, read only), hooks (`useApprovals`, `useAccountProfile`, `useSignOutOthers`, `signOut`).

## Writes (exactly the classic requests)
| Write | Route | Body |
|---|---|---|
| Open paper account | `POST /api/session/accounts` | `{}` |
| Save capital | `POST /api/session/capital/profile` | `{ accountId, totalCapital, availableCapital, maxPositionNotionalPct \| null }` |
| Save risk policy | `POST /api/session/risk/policy` | classic `policyBody(accountId, form)` |
| Trading mode | `POST /api/session/trading-mode` | `{ mode: "PAPER", expectedVersion }` (LIVE never sent) |
| Auto-execution | `POST /api/session/auto-execution` | `{ enabled, minStrength, maxTradesPerDay, expectedVersion }` |
| Telegram code / unlink | `POST /api/session/telegram-link/code` · `/unlink` | `{}` |
| Alerts read marker | `POST /api/session/alerts/read-marker` | `{ seenThrough: <newest alert time, ISO> }` |
| Sign out everywhere else / Sign out | `POST /api/auth/sessions/revoke-others` · `/api/auth/logout` | `{}` / none |

## Tests
`AccountArea.test.tsx` (jsdom; fetch double with the captured `tradingMode`, `autoRules`, `telegramLink`, `paper` samples through the strict relay schemas): tabs from path + `replace` keeping `?account=`, Integrations is a link and not a tab, Settings has no forms, the two fixed defects, stress "nothing to stress", "not set" states, controls error + Try again, alerts empty; and the URL + body of open-account, capital (shape problem sends nothing), risk policy (first-policy ceilings, refusal sentences, body = classic `policyBody`, accepted by `PolicySetBody`), trading mode (Live disabled, `{ mode: "PAPER", expectedVersion: 0 }`), auto-execution (acknowledgement required), Telegram code, alerts read marker, sign out everywhere else.
