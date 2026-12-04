# ADMIN · Decisions area (terminal)

`DecisionsArea({ user, path })` in `DecisionsArea.tsx`; `PATHS = ["/strategies", "/admin/distribution", "/admin/emergency-policy", "/admin/management-policy"]`.
The tab comes from `path`; switching a tab calls `router.replace(<tab path>)`; every tab is filtered with `canView(user.role, findScreen(path))` from `src/nav/registry.ts`
(a TRADER sees no tab, a permission state, and nothing is requested). Files: `PlaybooksTab.tsx`, `DistributionTab.tsx`, `EmergencyPolicyTab.tsx`, `ManagementPolicyTab.tsx`,
`parts.tsx` (freshness time, a ds form dialog), `decisions.css` (`dc-` classes under `.ds`; no inline `style`), `Decisions.test.tsx`.

**Financial risk policy impact: NO CHANGE.** The area adds no endpoint, no hook and no write. Its three writes are the classic screens' three writes, sent through the same hooks
(`useReassign`, `useApproveEmergencyPolicy`, `useApproveManagementPolicy`) with the same client-side validation, the same body fields in the same order, the same optimistic-concurrency
field (`expectedVersion` = the version shown) and the same confirmation sentences; the tests prove the request path and raw body bytes are identical to the classic screen's for the
same choices. No risk policy, capital allocation, sizing, loss/drawdown/exposure limit, eligibility rule, entry/exit rule, risk-engine decision or execution behaviour is read
differently, defaulted differently or written differently. Playbooks stay read-only (no activation/retirement control). Nothing touches live trading; the page is labelled "Paper positions only".

## Capabilities

### Playbooks (classic `src/components/strategies/PlaybooksScreen.tsx`)
| Capability | Status | Notes |
|---|---|---|
| List via `usePlaybooks({ limit: 25, offset })`, page in `?page=`, Previous/Next (Next disabled under 25 rows) | EQUIVALENT | Same hook, same `pageOf` parsing, same `router.replace` targets (`/strategies`, `/strategies?page=N`). Test asserts `limit=25&offset=25` for page 2. |
| Kind filter with counts, search by name | EQUIVALENT | A labelled select instead of filter tabs (avoids dangling `aria-controls`). |
| Columns: name (link to `/strategies/{id}`), kind, versions, active, latest, created | EQUIVALENT | Sortable ds table. |
| Preview panel (overview, version lifecycle, performance note by role) | EQUIVALENT | Opens in a ds Drawer instead of a side review panel; same texts, same "Open playbook" link. The lifecycle is a plain ordered list instead of the classic StepTrack (all steps were "todo" there, so no state is lost). |
| Read-only note, honest empty state ("none is created or sample-filled here"), page>1 empty hint | EQUIVALENT | Page>1 empty adds a "First page" button. |
| Error with Try again, 403 | EQUIVALENT | ds `Async` (title "This could not be loaded" plus the server message, instead of "playbooks could not be loaded"). |
| Playbook detail page `/strategies/{id}` | NOT CARRIED (by design) | Not one of this area's paths; the classic `PlaybookDetail` keeps rendering inside the terminal frame. |

### Distribution (classic `src/components/admin/DistributionScreen.tsx`)
| Capability | Status | Notes |
|---|---|---|
| Record via `useAdminDistributions({ limit: 200, outcome? })`, traders via `useAdminTraders()` | EQUIVALENT | Same arguments; filter All/Sent/Withheld is a labelled select (test asserts `?limit=200&outcome=WITHHELD`). |
| Search by trader, figures Sent / Withheld / Traders reached | EQUIVALENT | ds `Metric`s with a source; counts are row counts of the loaded record, as in the classic screen. |
| Table with the classic reason wording (`DISTRIBUTION_REASON`), policy version, Research link, Details, Reassign… (sent rows only, same aria-labels) | EQUIVALENT | |
| Details review (what was decided, what it means, Open the research, Reassign…) | EQUIVALENT | ds Drawer. |
| Reassign dialog | EQUIVALENT (native) | See writes. Same explanatory text, same "Send it to" list excluding the sender, same "Why (5 to 300 characters)" textarea (maxLength 300), same disabled rule, "Working…" while pending, cannot be closed while pending, closes on success, server message shown in `data-testid="reassign-error"`. |
| Reassignment history (`useReassignments`), classic refusal wording, `data-testid="reassign-outcome"` | EQUIVALENT | |
| Empty ("Nothing distributed yet…"), error, 403 | EQUIVALENT | ds `Async`. |

### Emergency policy (classic `src/components/admin/EmergencyPolicyScreen.tsx`)
| Capability | Status | Notes |
|---|---|---|
| Read via `useEmergencyPolicy()`; POLICY_MISSING warning (exact text, `emergency-missing`) | EQUIVALENT | |
| In force now: kill switch ON/off/could not be read, each mode's action or "nothing is changed (no policy)", current version line | EQUIVALENT | Same test ids. |
| Success line "Version N is in force. The monitor applies it on its next run." (survives the re-read) | EQUIVALENT | |
| Approve form | EQUIVALENT (native) | See writes. Same radio groups/labels, action meaning under each choice, reason field, confirmation sentence, button label ("Approve version N"), 409 and error wording. Form re-created per version (`key`). |
| Version history table, "How this works" notes, mode meanings | EQUIVALENT | History shows an explicit empty state when there is no version (classic showed an empty table). |

### Management policy (classic `src/components/admin/ManagementPolicyScreen.tsx`)
| Capability | Status | Notes |
|---|---|---|
| Read via `useManagementPolicy()`; FIXED_RULES_ONLY note (exact text, `mgmt-none`); rules new positions bind (`mgmt-rules` summary) | EQUIVALENT | Same `summary()` wording. |
| Success line "Version N is approved. Positions opened from now on are bound to it; open positions keep theirs." | EQUIVALENT | |
| Approve form | EQUIVALENT (native) | See writes. Same three choice groups, LOCK_R share field (shown only for LOCK_R, default "0.5" or the current value) with the same regex and error text, minutes field (1–1440 or blank) with the same error text, reason, confirmation sentence, button label, 409/error wording. |
| Version history, "How this works", the review's checks | EQUIVALENT | |

No capability is PARTIAL; no classic component is embedded.

## Writes and how equivalence was proven

`Decisions.test.tsx` drives the CLASSIC screen and the terminal tab through the same choices against one fetch double (the strict body schema parses every POST) and asserts
`{ path, raw }` of the recorded request is identical (`raw` is the exact string handed to `fetch`, i.e. byte-identical JSON including key order), then also checks it against
the classic unit test's literal expectation.

| Write | Hook / route | Body (field order) | Guards kept | Test |
|---|---|---|---|---|
| Reassign a sent recommendation | `useReassign` → POST `/api/session/admin/distribution/reassign` | `{ candidateId, fromTraderId, toTraderId, reason }` (reason trimmed) | receiver ≠ sender, reason 5–300 after trim, disabled while pending, no close while pending | "REASSIGN: the request body is byte-identical…", plus refused (409) message test |
| Approve an emergency policy version | `useApproveEmergencyPolicy` → POST `/api/session/admin/emergency-policy` | `{ actions: { KILL_SWITCH, DAILY_LOSS_HALT, DRAWDOWN_HALT }, note, expectedVersion }` | action for every mode, note ≥ 10 after trim (maxLength 300), confirmation tick, version shown (409 message) | "APPROVE: … byte-identical…", 409 test asserts `expectedVersion` = shown version |
| Approve a management policy version | `useApproveManagementPolicy` → POST `/api/session/admin/management-policy` | `{ rules: { onReviewPass, lockR, onReviewFail, onInvalidation, minMinutesLeft }, note, expectedVersion }` | every choice, LOCK_R share regex `^(0\.\d{1,2}\|1(\.0{1,2})?)$` and > 0, minutes 1–1440 or blank, note ≥ 10, tick, version shown | two byte-identical tests (LOCK_R + minutes; BREAKEVEN with `lockR: null`, `minMinutesLeft: null`), 409 test |

Verification: `npx tsc --noEmit -p .` (no errors in this folder), `npx eslint src/terminal/areas/decisions` (clean), `npx vitest run src/terminal/areas/decisions` (20 passed).
Not done here (integrator): registration in `src/terminal/screens.tsx`, e2e/axe runs in the terminal interface. The classic e2e specs locate controls by labels, roles and test ids that this
area keeps, but they target the classic interface.
