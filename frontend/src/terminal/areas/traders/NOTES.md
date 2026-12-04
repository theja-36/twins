# Traders area (terminal) — notes

Export: `TradersArea({ user, path })`, `PATHS = ["/admin/traders", "/admin/users"]`.
Tabs (each filtered by `canView(user.role, findScreen(path))`): **Traders** (`/admin/traders`), **Users & access** (`/admin/users`). The tab comes from `path`; a tab change calls `router.replace(<tab path>)`.
Files: `TradersArea.tsx` (area + Traders tab), `TraderDrawer.tsx` (detail drawer), `Panels.tsx` (requests, create trader, groups, administrators, recent activity), `UsersTab.tsx`, `parts.tsx`, `model.ts` (pure helpers copied from the classic screen), `traders.css` (`tr-` classes under `.ds`, no inline styles).

Financial risk policy impact: NO CHANGE. No risk, execution, paper/live or auto-execution control is read or written here beyond what the classic screen did (trader permissions and personal ceilings, same body, same hook). No new endpoint, no direct `fetch`.

## Capability map

### Classic `src/components/admin/TraderManagementScreen.tsx`
| Capability | Status | Notes |
|---|---|---|
| Your Admin ID with copy | EQUIVALENT | "Sign-in values" panel, `data-testid="my-admin-id"`. |
| Metrics (total, active, pending, suspended, disabled, cannot sign in) | EQUIVALENT | `Metrics`/`Metric` with a source; "Not available" while not loaded. |
| Delivery notice (local outbox / e-mail off) | EQUIVALENT | Same wording, `delivery-outbox` / `delivery-none` test ids. |
| "Cannot sign in" (no working code) notice | EQUIVALENT | `no-code-notice`. |
| Pending / rejected trader requests | EQUIVALENT | "Account requests" panel with Pending / Rejected tabs. |
| Approve request (`{ kind }`) | EQUIVALENT | Disabled when e-mail is off; one-time Access Code shown once with copy + "Done, I have given it to them"; decided note wording unchanged. |
| Reject request with reason (`{ kind, reason }`) | EQUIVALENT | Inline form, "Confirm reject", reason ≥ 3 chars, same error texts. |
| Trader list: search, sign-in filter, paging (25 + "Show 25 more") | EQUIVALENT | Status filter is a select (Active / Suspended or disabled / Everyone) instead of two tabs; "Everyone" is new and only filters loaded rows. |
| Trader table columns (trader, status, sign-in, last sign-in, receives, limits, Manage) | EQUIVALENT | Status as `Badge` with text. Row click or "Manage <name>" opens the drawer. |
| Trader profile | EQUIVALENT | Now a `Drawer` titled "Trader profile: <name>"; body keeps `data-testid="trader-profile"`. |
| Issue / New Access Code with validity (`{}` or `{ validDays }`) | EQUIVALENT | Inline confirm, classic wording, "Confirm new code"; disabled while suspended. Code shown ONCE in drawer memory; Done or closing the drawer forgets it. Never logged, stored, or put in a URL. |
| Revoke Access Code (`{ reason }`) | EQUIVALENT | "Confirm revoke", reason required, classic text. |
| Disable account (`{ reason }`) | EQUIVALENT | "Confirm disable", reason required, classic text. |
| Suspend / Reactivate (`{ active }`) | EQUIVALENT | Inline "Confirm suspend" / "Confirm reactivate" with the classic consequences text. The classic toast became an in-drawer status line. |
| End sessions (`{}`) | EQUIVALENT | Shows "<n> ended". |
| Rename (`{ displayName }`) | EQUIVALENT | "Save name"; e-mail stays unchangeable (note kept). |
| Permissions and limits (trader) | EQUIVALENT | Same form model and body (`policyBodyOf`), same validation messages, "Saved as version N". |
| Onboarding steps | EQUIVALENT | Ordered list with text badges (Done / Next / Later) instead of `StepTrack`. |
| Sign-in history | EQUIVALENT | Last 10 `auth.trader_login` events. |
| Read-only paper portfolio (fetched on request; read is audited) | EQUIVALENT | Same lazy hook, activity invalidated after the read, "Paper trading only" badge. |
| Trader activity timeline | EQUIVALENT | Grouped by IST day (`ActivityList`), same event wording. |
| Create trader (details → permissions → review → result) | EQUIVALENT | A `Drawer` titled "Create trader" / "Trader created"; same validation, body `{ email, displayName, active, policy?, codeValidDays? }`; new Trader ID with copy; one-time code. |
| Groups: create (`{ name }`), add/remove member (`{ memberId, add }`), group policy | EQUIVALENT | Same hooks; member removal button labelled "Remove <name> from <group>". |
| Administrators (platform owner only): requests, list, end sessions, authorize (`{ email, displayName?, expiresInHours, sendEmail }`), revoke authorization (`{}`) | EQUIVALENT | Shown only when `profile.superAdmin`. |
| Recent activity (onboarding; Access Codes and account changes) | EQUIVALENT | Two columns. |
| Toasts after writes | PARTIAL | No toast in the terminal kit; each write shows its result inline (status line / notice). |
| Reassignment | PARTIAL | Read-only "Reassignments" section in the drawer (`useReassignments`, filtered to this trader). Making a reassignment needs a recommendation, so the action stays where it lives: Decisions › Distribution (`/admin/distribution`). |

### Classic `src/components/admin/AdminUsersScreen.tsx`
| Capability | Status | Notes |
|---|---|---|
| Account list (email, name, role, status, created), caption "Platform users" | EQUIVALENT | Sortable `DataTable`. |
| Filters (all / administrators / traders / inactive) + search | EQUIVALENT | `Tabs` with counts + `SearchInput`. |
| Key figures (accounts, admins, traders, deactivated) | EQUIVALENT | `Metrics`. |
| Truncation note ("showing the oldest N of M") | EQUIVALENT | |
| Role permission matrix | EQUIVALENT | Same data from `@twins/api-contracts`. |
| "Not available in the browser" list | EQUIVALENT | |
| Refresh + loaded-at | EQUIVALENT | Refresh button + `Freshness`. |

Confirmations: none of the classic flows used a modal; each two-step inline confirmation is kept with its classic wording (an inline confirm also avoids stacking a modal on the drawer, where Escape would close both).

## Hooks
`@/api/hooks`: `useAdminTraders`, `useAccountRequests`, `useAccountProfile`, `useDecideRequest`, `useCreateTrader`, `useReissueAccessCode`, `useRevokeAccessCode`, `useDisableTrader`, `useSetTraderActive`, `useRevokeSessions`, `useRenameTrader`, `useSetTraderPolicy`, `useTraderActivity`, `useTraderPortfolio`, `useRecentTraderActivity`, `useTraderGroups`, `useCreateGroup`, `useGroupMember`, `useGroupPolicy`, `useAdministrators`, `useInviteAdministrator`, `useRevokeInvitation`. `@/api/adminHooks`: `useAdminUsers`. `@/api/reassignHooks`: `useReassignments` (read only).

## Writes (all `POST /api/session…`, bodies unchanged)
approve `{kind}` · reject `{kind, reason}` · create trader `{email, displayName, active, policy?, codeValidDays?}` · access code `{}`/`{validDays}` · revoke `{reason}` · disable `{reason}` · active `{active}` · profile `{displayName}` · sessions revoke `{}` · trader policy / group policy (TraderPolicyBody) · group create `{name}` · group member `{memberId, add}` · invite administrator `{email, displayName?, expiresInHours, sendEmail}` · revoke invitation `{}`.

## Tests
`Traders.test.tsx` (jsdom, fetch double, `QueryClientProvider`): paths and tab from path, tab change → `router.replace`; empty, error (server text + retry) and 403; request-body assertions for approve, reject, access code (`{validDays: 7}` and `{}`), revoke, disable, suspend, rename, end sessions, trader policy, create trader, group create, authorize administrator — each body also parsed by the BFF strict schema (`TRADER_WRITE_BODIES`); the one-time code disappears from the DOM on Done and when the drawer closes.

## Integrator notes
- e2e selectors that relied on the classic layout: `traderJourney.spec.ts` uses `page.getByTestId("trader-profile")` + `toContainText("Trader profile: …")` — the drawer title holds that text and the body has an sr-only heading with it, so `toContainText` on the test id still matches. `prof.locator(".badge")` (classic class) would need `.ds-badge`. `onboarding.spec.ts` looks for a heading "Trader Management" (now "Traders") and region "Administrators" (now a `Panel` titled "Administrators").
