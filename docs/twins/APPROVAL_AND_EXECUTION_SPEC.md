# Approval and execution specification (26 November 2026)

*Deliverable 5 of the owner directive of 26 Nov 2026, section 9 ("Approval and notification engine") and section 10 ("Trade monitoring and exit"). **Built in the repository and tested on a throwaway database. Not deployed; it needs migration 0086, so deploying it needs the owner's yes and a verified backup.** Paper only: nothing here can place a broker order.*

## 1. The workflow

```
decision cycle (worker)                            QUALIFIED decision for ONE trader, sized with that trader's capital and limits
   │ approvalNotification(card)                    packages/decision/src/approval.ts (unchanged)
   ▼
dispatchApprovalNotifications                      packages/decision/src/dispatch.ts (new)
   │  IN_APP: recorded DELIVERED in the trader's own bound transaction
   │  each external channel: sent ONLY if its adapter is LIVE, else SKIPPED_NOT_CONFIGURED
   ▼
trader_notifications  (+ deliveries, + link hash)  migration 0086
   │
   ▼  the trader opens Signals → Approval inbox (signed in)
viewed → acknowledged (optional) → Approve… → Confirm approval   |   Reject… (reason required)
   │  POST /inbox/:id/approve { fingerprint }
   ▼
inboxOps.inboxAct                                  apps/api/src/inboxOps.ts (new)
   1 the item is the trader's own, open and unexpired
   2 the fingerprint equals the stored card's (the trader acted on what is stored)        → STALE_VIEW
   3 the card rebuilt NOW from the decision and candidate has the same fingerprint        → VERSION_CHANGED (item closed)
   4 approveDecision / rejectDecision: the SAME service as /decisions/:id/approve:
       fresh revalidation (eligibility, validity window, risk), then the database door
       twins_record_decision_approval (ownership, PAPER permission, outcome, window)       → APPROVAL_REFUSED + the service's code
   5 the item becomes ACTIONED (APPROVED / REJECTED)
   ▼
execution decision: the paper order is a SEPARATE, explicit request (POST /decisions/:id/execute), unchanged
```

## 2. Requirements and how each is met

| Requirement (directive §9) | How | Evidence |
|---|---|---|
| Secure approval links or authenticated bot identity | A link carries a random 256-bit token (`tl1_…`). Only its domain-separated SHA-256 is stored. Redeeming needs the trader's **own signed-in session** as well: the link alone approves nothing (401). | integration: "only the hash is stored…", unauthenticated redeem → 401 |
| Signal version binding | `cardFingerprint` over the decision id, candidate, title, mode, size, stop, targets and expiry. Checked twice: against the stored card, and against the card rebuilt from current data. | unit "version binding"; integration "withdrawn → VERSION_CHANGED" |
| Expiry | The item's expiry is the decision's own `validUntil`. A link expires at the earlier of that and 7 days (a database CHECK). Both are checked against the **database** clock. | unit `effectiveState`; DB CHECK; integration |
| Replay protection | One `UPDATE … WHERE consumed_at IS NULL AND expires_at > now()` consumes a link at most once. A guard trigger refuses any second change, even by the table owner. | integration "replay → ALREADY_USED"; "two concurrent redemptions approve once"; owner-level guard test |
| Idempotency | Approve/reject use the idempotency key `inbox:<item>` or `link:<hash prefix>`. The approval service returns the stored outcome for an exact retry. | integration: one `decision_approvals` row after repeats |
| Duplicate action prevention | An ACTIONED, EXPIRED or CANCELLED item refuses every action (`ALREADY_ACTIONED`). The life cycle is forward only, in code and in a trigger. | integration; DB guard test |
| Rejection reason | Required at the API (5–300 characters), at the relay (strict schema) and in the screen (button disabled until valid). | API 422; relay test; component test; browser test |
| Approval audit | `decision_approvals` (existing, append-only, door-written), `trader_notifications` with outcome and times, append-only `trader_notification_deliveries`, consumed link rows. | integration |
| Notification retry | `nextRetryAt`: 30 s, 60 s, 120 s… up to 15 minutes; at most 4 attempts; never after expiry or for a non-retryable error. A FAILED attempt stores its next retry time. | unit "retries back off" |
| Delivery status | One row per channel and attempt: DELIVERED (in-app), SENT, FAILED with an error code, SKIPPED_NOT_CONFIGURED. Shown on every inbox card. | integration; component; browser |
| In-app fallback | IN_APP is always first and always recorded, whatever the preferences. | unit `planDelivery` |
| "Do not claim WhatsApp or Telegram approval is live…" | `DEFAULT_EXTERNAL_ADAPTERS` are all NOT_CONFIGURED and refuse to send. The screen says "Telegram: not connected" and the footnote says nothing leaves TWINS. | unit; browser "Telegram: not connected" |

## 3. Provider adapters (future)

A provider adapter implements `ChannelAdapter { channel, readiness(), send(message) }`. It replaces a NOT_CONFIGURED one only after all of these:

1. A provider credential is stored through the Integration Hub vault. It never goes to the browser or a log.
2. The adapter's own authentication test passes.
3. **An end-to-end test** shows a real message on the provider leading to a link, redeemed by a signed-in trader. That is real provider evidence, recorded apart from the simulated tests.
4. The owner says yes.

The adapters to build are:
- **Telegram Bot:** the existing approval bot (`services/approval-bot`) signs its buttons with HMAC and is the owner's claim-review bot. A per-trader bot also needs each trader's chat id, verified by a one-time code.
- **WhatsApp Business:** the Cloud API, which needs Meta business verification ([WHATSAPP_INVESTIGATION_2026-11-19.md](WHATSAPP_INVESTIGATION_2026-11-19.md)).

**The link tests in this mission use a test double for the Telegram adapter. That is SIMULATED evidence, not a provider test.**

## 4. Routes

| Route | Permission | What it does |
|---|---|---|
| `GET /inbox?open=&limit=` | decisions:read | Lists the trader's own items. Open items past their expiry are marked EXPIRED first. |
| `GET /inbox/:id` | decisions:read | One of the trader's own items; 404 for anyone else's. |
| `POST /inbox/:id/viewed`, `/acknowledged` | decisions:watch | A forward-only bookmark. A repeat is UNCHANGED. It approves nothing. |
| `POST /inbox/:id/approve` `{ fingerprint, reason? }` | decisions:approve | §1 steps 1–5. |
| `POST /inbox/:id/reject` `{ fingerprint, reason }` | decisions:approve | The same, with a reason. |
| `POST /inbox/links/redeem` `{ token, action, reason? }` | decisions:approve | Single-use link; also needs the session. |

Administrators get 404: these are trader routes (D25). Refusals use the relay's error shape `{ error, state, message }` and say plainly that nothing was approved.

## 5. Execution and trade monitoring (§10): what exists, unchanged

| Stage | Where | Status |
|---|---|---|
| Entry request | `requestPaperExecution`: idempotent, re-checks the approval and risk, then a market order | TESTED |
| Fill | only on a price under 60 s old; slippage 5 bp each way by default; partial fills in whole lots (`fillFraction`); a limit price, when set, is respected | TESTED |
| Stop-loss, targets, trailing stop, break-even after target 1, partial booking (0.5 / 0.25 / 0.25), final exit, time and expiry exits | `packages/execution/src/monitor.ts`, `packages/paper` | TESTED |
| Reconciliation | the database fill check (`paper_position_fill_check`), healing of committed fills | TESTED |
| Failed execution recovery | durable execution requests, retried by the worker; concurrent fills never apply twice | TESTED |
| Alert delivery | in-app notifications feed; **no external destination** (G-13) | PARTIAL |
| Live execution | the Kite order adapter exists behind a gate that stays off; the Kite client's allow-list refuses every order path; `liveTradingEnabled:false` | DISABLED_BY_SAFETY |

## 6. Not built (superseded by §7)

- **Reassignment of a request to another trader.** A recommendation is sized per trader, so reassigning one would need the other trader's own decision. Today the decision cycle creates that independently; there is no administrator "move" action.
- **A retry worker for FAILED external sends.** There is no live channel, so nothing can fail yet. The schedule is computed and stored.
- **Per-trader channel preferences.** The dispatcher accepts them (`preferredChannels`), but the worker passes none, so only IN_APP is recorded.


## 7. Phase 2 (26 Nov 2026): what was added

| Gap from §6 | Now | Evidence |
|---|---|---|
| Retry worker for FAILED external sends | `retryInboxDeliveries` (worker, every decision cycle) reads due attempts through `twins_due_inbox_retries` (identifiers only) and retries each in the trader's own bound transaction, with a **new single-use link** per retry. Back-off is 30 s, 60 s, 120 s … up to 15 min, with at most 4 attempts. **Dead-letter**: a closed or expired item (`NOTIFICATION_CLOSED`), a channel that is not live (`CHANNEL_NOT_CONFIGURED`), a non-retryable error (its own code) or the limit (`RETRY_LIMIT_REACHED`) is recorded `DEAD_LETTERED` and never retried. The reason is shown on the inbox card | `tests/integration/distribution/phase2Workflow.test.ts` (3 retry tests; the adapters are test doubles, SIMULATED) |
| Reassignment | `twins_reassign_recommendation` + `POST /admin/distribution/reassign`, with history at `GET /admin/distribution/reassignments` and a Reassign action on Distribution. See [SIGNAL_TO_TRADER_DISTRIBUTION_SPEC.md](SIGNAL_TO_TRADER_DISTRIBUTION_SPEC.md) §5 | 2 integration tests |
| Limit entry | `POST /decisions/:id/execute { idempotencyKey, limitPrice? }`. The limit must lie between the stop and the planned entry (`limitWithinPlan`), so the loss at the stop can never exceed what was approved. The order rests until a fresh price reaches it, never fills worse than the limit (the database refuses), and expires with the order's time-to-live or the decision's validity window, whichever is first. The owner can cancel it. The request stays idempotent | 3 integration tests; the dialog offers Market or Limit |
| Stop entry (step 45, repository only, migration 0103 not applied) | `POST /decisions/:id/execute { idempotencyKey, stopPrice, limitPrice? }`. A `STOP` entry fills only once a fresh observed price is at or through the trigger, at the observed price plus slippage, never at the trigger; with a limit (`STOP_LIMIT`) it fills only at the limit or better. The trigger obeys the limit entry's band (`stopEntryWithinPlan`), a trigger the price has already reached is refused, and the database re-enforces the trigger on every fill. Same request, approval, idempotency, expiry and cancel paths as a limit entry. See [STEP45_STOP_ENTRY.md](STEP45_STOP_ENTRY.md) | unit tests (72) and component tests; the migration test is written and **not run**; no end-to-end test |

Still true: **no external message is sent**. The Telegram Bot and WhatsApp Business adapters remain NOT_CONFIGURED until a provider credential, an end-to-end provider test and the owner's approval exist.
