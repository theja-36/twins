# System & Audit area (terminal) — notes

Export: `SystemArea({ user, path })`, `PATHS = ["/admin/audit", "/settings", "/account"]`.
Tabs (each filtered by `canView(user.role, findScreen(path))`): **Audit trail** (`/admin/audit`), **Settings** (`/settings`), **Account** (`/account`). The tab comes from `path`; a tab change calls `router.replace(<tab path>)`. A path whose tab the role may not open shows `PermissionState` (nothing is loaded).
Files: `SystemArea.tsx`, `AuditTab.tsx`, `AccountTab.tsx`, `system.css` (`sy-` classes under `.ds`, no inline styles).

Financial risk policy impact: NO CHANGE. Nothing here reads or writes risk, execution, paper/live or auto-execution state.

## Capability map

### Classic `src/components/admin/AdminAuditScreen.tsx`
| Capability | Status | Notes |
|---|---|---|
| Newest rows of the audit log, rows-to-show 25/50/100/200 (`useAdminAudit(limit)`) | EQUIVALENT | "Rows to show" select; default 50. |
| Columns time, event, entity (+ short id, full id on hover), actor (+ short id), chain #, hash prefix | EQUIVALENT | Row click opens a drawer with the same fields in full (no new data: ids were already in the row). |
| Chain verification status (verifier's last result: PASS / STALE / FAIL / NEVER_RUN / UNREADABLE / NOT_CONFIGURED) | EQUIVALENT | Same texts; `data-testid="audit-verification"` with `data-state`; a pass is never claimed unless reported. |
| Event family filter + search on loaded rows | EQUIVALENT | Family is a select listing every family in the loaded rows (classic showed the first six as tabs). |
| Key figures (events loaded, event types, newest event) | EQUIVALENT | `Metrics` with sources. |
| Events by type | EQUIVALENT | |
| "Not available" list; "no paging" note | EQUIVALENT | |
| Refresh + loaded-at | EQUIVALENT | Refresh + `Freshness`. |
| Day-grouped timeline of the newest 30 | PARTIAL | Not repeated: the same rows are in the sortable table (sort by time). |
| Export | NOT CARRIED | The classic screen has no export and no export route exists; the "Not available" list says so. |

### Classic `src/components/settings/SettingsScreen.tsx`
| Capability | Status | Notes |
|---|---|---|
| Whole screen (account, paper capital, risk limits, broker, automatic paper trading, Telegram, trading mode) | PARTIAL (interim) | Its registry permission is `capital:read`, a trader's PRIVATE permission: `canView("ADMIN", /settings)` is false, so an administrator is not offered the tab (same as the classic route, which refuses it). If a permitted role reaches this area on `/settings`, the classic `SettingsScreen` is embedded unchanged in a `Panel` (documented interim). The trader's own `/settings` is rebuilt by the trader Account & Risk area. |

### Classic `src/components/AccountPanel.tsx`
| Capability | Status | Notes |
|---|---|---|
| Identity: name, e-mail + verified badge, Trader ID, administrator's Admin ID, Admin ID, role (platform owner), status | EQUIVALENT | Test ids kept: `email-verified`, `account-trader-id`, `account-trader-admin-id`, `account-admin-id`, `account-role`. |
| Profile loading / error with retry | EQUIVALENT | `account-profile-error`, "Try again". |
| Change password (current, new ≥ 12, confirm; mismatch / same-as-current errors; server outcomes) | EQUIVALENT | Same form label "Change password", same field labels and messages, `pw-result`. Posts `{ currentPassword, newPassword }` to `/api/auth/change-password` through the shared same-origin client `apiFetch` exactly as the classic panel (there is no hook for it in `src/api/*Hooks.ts`; no new endpoint, no raw `fetch`). Fields cleared on success; nothing stored. |
| Access Code note for a code sign-in (no password form) | EQUIVALENT | `access-code-note`. |
| Sign out (logout, clear cache, `/login`) | EQUIVALENT | |
| Sign out everywhere else (`{}`) + result | EQUIVALENT | `signed-out-others`; an error line was added for a failed call. |
| Sessions list / 2FA | NOT CARRIED | Neither exists in the classic panel or the API. |

## Hooks
`@/api/adminHooks`: `useAdminAudit`. `@/api/hooks`: `useAccountProfile`, `useSignOutOthers`, `signOut`. `@/api/client`: `apiFetch` (password change only, identical to the classic call). Settings interim: the classic screen's own hooks.

## Writes
`POST /api/auth/change-password` `{ currentPassword, newPassword }` · `POST /api/auth/sessions/revoke-others` `{}` · `POST /api/auth/logout`.

## Tests
`System.test.tsx` (jsdom, fetch double, `QueryClientProvider`): paths and tab from path, tab change → `router.replace`; ADMIN not offered Settings (`/settings` → permission state); TRADER not offered Audit trail and sees the Access Code note; audit rows, FAIL verification, limit re-read (`?limit=100`), family filter and search; audit empty / error (server text + retry) / 403; change password body keys and wrong-password message, success clears the fields; sign out everywhere else `{}`; sign out → logout + `/login`; profile read failure + retry.
