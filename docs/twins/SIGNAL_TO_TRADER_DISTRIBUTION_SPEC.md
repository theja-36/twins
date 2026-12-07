# Signal-to-trader distribution specification (26 November 2026)

*Deliverable 4, owner directive of 26 Nov 2026, section 6. This document says what is built (with its tests), what was added in this mission, and what is not built. "Signal" means any candidate: a Telegram claim that passed validation, or one from the independent engine.*

## 1. The chain, per trader

| Step | What happens | Where | Status |
|---|---|---|---|
| Eligibility | Only ACTIVE traders; the administrator's latest policy version (`signals_enabled`, allowed origins TELEGRAM / INDEPENDENT, allowed underlyings, paper permission) | `twins_distribution_policies()`, migration 0071/0074 | TESTED |
| Strategy permissions | The policy's allowed origins and underlyings; the strategy-validation gate on every decision (D1 annotate / enforce) | trader policy; `strategyGate` in the decision cycle | TESTED |
| Risk-profile restrictions | The administrator's ceilings (max risk %, daily loss, lots, capital ceiling). A trader's own policy can only be tighter (`checkPolicyChange`). | `trader_policies`, `packages/planning` | TESTED |
| Capital and exposure eligibility | Sizing with the trader's own capital profile, portfolio exposure, concurrency and correlation limits; refused when they do not fit | `evaluateCandidateForAccount` | TESTED |
| Personalised allocation | Each trader gets their own `user_decisions` row, sized for their account: lots, quantity, maximum loss at the stop | decision cycle | TESTED |
| Signal assignment | One `distribution_events` row per (candidate, trader): DISTRIBUTED or WITHHELD with its reason code and policy version (append-only) | migration 0071 | TESTED |
| **Delivery** | **new (0086)**: one inbox item per QUALIFIED decision with the exact card; one delivery row per channel (in-app DELIVERED; external SKIPPED_NOT_CONFIGURED) | `dispatchApprovalNotifications` | TESTED |
| **Delivery acknowledgement** | **new**: the trader acknowledges (forward only, timestamped once) | `POST /inbox/:id/acknowledged` | TESTED |
| **View status** | **new**: marked VIEWED when the inbox shows it (timestamped once) | `POST /inbox/:id/viewed` | TESTED |
| Approval / rejection status | Inbox item ACTIONED with outcome APPROVED / REJECTED; the decision's own `workflow_state` and `decision_approvals` row | inbox + approval service | TESTED |
| Expiry | The decision's `validUntil`. An open item past it reads EXPIRED, and the next list writes it. An expired item cannot be actioned (a trigger). | 0086 | TESTED |
| Cancellation | A withdrawn or superseded decision closes its inbox item as CANCELLED (`VERSION_CHANGED`) when the trader acts; the decision service ends the decision itself | inboxOps | TESTED |
| Reassignment rules | **built in Phase 2** (migration 0088, §5) | `twins_reassign_recommendation` | TESTED |
| Full audit trail | `distribution_events`, `user_decision_events`, `decision_approvals`, `trader_notifications` + deliveries, `audit_events` | — | TESTED |

## 2. "Every trader receives only their own eligible recommendations"

- Row-level security (forced) on `user_decisions`, `distribution_events`, the three inbox tables and the whole trading chain.
- The worker writes each trader's rows inside that trader's own bound transaction; the API binds the trader's session token.
- **Proven in this mission for the inbox** under the real API role (`app-role.sql`: NOSUPERUSER, NOBYPASSRLS) in `tests/integration/auth/traderInboxApi.test.ts`. A trader:
  - reads their own item, not another trader's;
  - cannot update another trader's item (0 rows);
  - cannot insert a delivery for another trader's item (refused by row-level security);
  - cannot delete anything (no grant);
  - cannot change a delivery (append-only).

  An unbound transaction sees nothing. Through the API, another trader gets 404 on the item, its marks and its actions, and an administrator gets 404 on `/inbox`.
- For the trading chain: the ten-trader test, 90 ordered pairs ([FINAL_TEN_TRADER_ISOLATION_REPORT.md](FINAL_TEN_TRADER_ISOLATION_REPORT.md)).

## 3. Reassignment (not built): the proposed rule

A recommendation is not a transferable object: its size, its stop distance in money and its risk checks are one trader's. "Reassigning" therefore means the second trader gets **their own** decision from the same candidate.

The decision cycle already does that for every eligible trader. What is missing is an administrator action that:
1. withholds a candidate from trader A (a new WITHHELD event, reason `reassigned`), which cancels A's open inbox item;
2. includes trader B, if B's policy allows the candidate.

That needs a policy-door change (a migration) and the owner's decision on who may reassign. It is listed as an open item in [REMAINING_EXTERNAL_DEPENDENCIES.md](REMAINING_EXTERNAL_DEPENDENCIES.md).

## 4. On the persistent instance

There is one trader. They have no Access Code yet, so they cannot sign in, and no candidate has qualified since 19 Nov. Nothing has been distributed to a real trader. The inbox is not deployed (migration 0086).


## 5. Reassignment (Phase 2, 26 Nov 2026, migration 0088): built

The rule from §3, implemented as one database door, `twins_reassign_recommendation(actor, candidate, from, to, reason)`.

1. **Refusals.** The door refuses NOT_FOUND unless the bound user is an ACTIVE administrator who manages **both** traders (their own traders, or the platform owner).
2. **Recorded refusals.** Each of these is a REFUSED history row with its code:
   - `CANDIDATE_NOT_ACTIVE`
   - `NOT_ASSIGNED_TO_SENDER`
   - `ALREADY_REASSIGNED`
   - `SENDER_ALREADY_APPROVED` (an approved decision is never moved)
   - `RECEIVER_HAS_NO_POLICY`
   - `RECEIVER_NOT_RECEIVING`
   - `RECEIVER_POLICY_ORIGIN`
   - `RECEIVER_POLICY_UNDERLYING`
   - `RECEIVER_ALREADY_HAS_IT`
   - `RECEIVER_WITHHELD_EARLIER`

   **The receiver's own policy is never bypassed.**
3. **Applied, in one transaction:**
   - the receiver gets a DISTRIBUTED event (reason `reassigned`);
   - the sender's PENDING decisions for the candidate become CANCELLED, with decision events naming the administrator;
   - the sender's open inbox items close as CANCELLED / REASSIGNED;
   - one APPLIED history row and one `distribution.reassigned` audit event are written.
4. **It never comes back.** The planning and decision cycles skip a (candidate, trader) pair that was reassigned away (`withdrawnFrom`), so the next cycle does not re-create the sender's decision. The receiver's own engine sizes it for the receiver's account at the next cycle; nothing is approved or ordered for them.
5. **History.** `distribution_reassignments` is append-only under forced row-level security. The sender and the receiver read their own rows; administrators read all.
