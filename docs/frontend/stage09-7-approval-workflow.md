# Stage 09.7: secure approval workflow

Scope: the Approval Center and Decision Detail can now approve, reject and withdraw (cancel) a decision, paper trading only. No broker order, no live trading, no automatic execution. Nothing is committed, pushed or deployed.

## Backend reused (no second approval engine)
`approveDecision` / `rejectDecision` / `cancelDecision` (`packages/decision/src/approval.ts`), the database door `twins_record_decision_approval` (row lock, ownership, PAPER permission, validity window, one action per decision), `revalidateDecision` (risk, stop-loss, size, kill switch, PAPER permission re-checked at the moment of approval), the append-only `decision_approvals`, `decision_invalidations` and `user_decision_events`, and the existing routes `POST /decisions/:id/approve|reject|cancel`.

## Backend changes
- Exact replay (same key, same action) returns the stored outcome (200) instead of 409; a new key on an actioned decision stays 409 `ALREADY_ACTIONED`.
- Reject now requires a 5 to 300 character reason (approve: optional). Catalogue and contract tests updated.
- `getApproval` returns the idempotency key.

## Frontend / BFF
- `relayWrite` (`frontend/src/bff/handlers.ts`): POST only, exact allow-list of the three routes with UUID ids, same-origin and double-submit CSRF, session required, per-source throttle (30 per minute), STRICT body (an injected `userId` or unknown field is 422), upstream body rebuilt from parsed values, only the Bearer token is forwarded, responses parsed by strict schemas. A POST to a read-only route is 405; anything else 404.
- `approvalHooks.ts`: one idempotency key per attempt, reused on retry; error copy for every refusal code.
- `DecisionActions.tsx`: confirmation dialog, required reason for reject/cancel, busy state with an in-flight guard against double clicks, conflict / validation / failure banners. Buttons follow the last known state; the server decides every request.

## Paper execution
Not connected: no HTTP route requests a paper order (the operator does). Approval says "No paper order has been requested yet" and never creates an order, fill or position (asserted on PostgreSQL). Risk checks run in the approval and again before execution.

## Findings
- Withdrawing an approved decision keeps `workflow_state = APPROVED`; the withdrawal is the separate invalidation record. The UI hides every action once a decision is invalidated.
- A failed risk re-check retires a PENDING decision (state CANCELLED). Seen in the local demo: the real engine refused the demo decision (`risk_evaluation`, `size_within_current_limits`) because the demo fixtures are dated 2031; the UI showed the refusal and nothing was approved.

## Tests
See the delivery report. Files: `tests/integration/auth/approvalWorkflow.test.ts`, `tests/integration/auth/userRoutes.test.ts`, `frontend/src/bff/writes.relay.test.ts`, `frontend/src/bff/allowlist.test.ts`, `frontend/src/components/decisions/DecisionActions.test.tsx`, `frontend/e2e/approvals.spec.ts`.
