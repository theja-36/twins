# Telegram controls and dashboard UX
## Telegram card specification
```text
TWINS — SHADOW / NO ORDER
Disposition: WAIT
Contract: exact verified symbol or UNRESOLVED
Provider: source + original timestamp + first seen
Signal: entry / SL / T1 / T2 / validity
Quote: bid / ask / exchange timestamp / source / age
Evidence: trend, liquidity, regime, event flags
Probability: UNAVAILABLE — not yet validated
Risk: BLOCK / reason code
Missing: exact missing fields or feeds
Next: re-evaluate condition + deadline
[Approve bounded proposal] [Reject] [Wait]
```
If contract/risk/evidence is invalid, do not present a clickable execution approval. In shadow/paper, label button effects as simulation only. Show user approval separately from final execution permission. “APPROVE_CANDIDATE” means eligible to request approval, not order placed.

## Approval confirmation
Display exact account/mode/contract/quantity ceiling/entry range/SL/order type/valid-until before confirmation. Report final status separately: approved, blocked after recheck, submitted, partially filled, filled, unknown/reconciling, cancelled or rejected. Never say “bought” for HTTP success alone.

## Dashboard information architecture
1. Overview: mode banner, entries enabled/paused, data health, open risk, broker reconciliation freshness.
2. Signal inbox: provider, version, evidence status, disposition and latest reason.
3. Signal detail: original text/version diff, exact contract, evidence timeline, technical chart and missing fields.
4. Approval queue: envelope details, countdown and immutable decision history.
5. Orders/positions: broker IDs, actual fills, protection status, P&L including costs.
6. Provider scorecard: observable sample coverage, comparable outcomes, edits/delays and net performance.
7. Research: backtest vs holdout vs shadow/live metrics separately.
8. Operations/settings: sessions, feed health, policy history and entry controls.

## Proposed frontend stack
React + TypeScript + Vite, with accessible reusable components and a compact charting library selected after pinned-version licence/attribution review. These are proposed choices, not existing implemented UI. Do not copy OpenAlgo application code into the proprietary UI without AGPL review.

## UX acceptance
Persistent research/shadow/paper/live labeling; no color-only meaning; keyboard access; mobile-readable cards; UTC storage/IST market display clearly labeled; stale data prominently marked; blocked actions explain reason codes. Fixture demos must carry MOCK labels. Never display simulated profit as actual broker P&L.

## Access control
Personal owner login/session protection from the first dashboard build; TLS, secure cookies/CSRF as appropriate, owner-only operations and audit. Static API key is not a substitute for browser session design. No multi-user/public invite launch until per-account isolation and commercial compliance are separately designed.
