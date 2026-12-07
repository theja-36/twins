# Product scope and success criteria
## Product definition
TWINS is a personal-use trading intelligence and discipline platform: it records external claims, verifies contracts and evidence, explains uncertainty, applies deterministic risk policy and requests bounded human permission. It is not a Telegram copy-trading bot.

## End-to-end journey
Authorized Telegram source → immutable raw intake → versioned parse → exact broker contract → timestamped market snapshot → deterministic features → optional AI explanation/counter-thesis → analysis disposition → risk evaluation → Telegram approval → fresh risk/price recheck → shadow or authorized live gateway → fills/positions reconciliation → provider outcome analytics.

## Mode separation
- Research: historical/fixture data; no broker submissions.
- Shadow: fresh live evidence and hypothetical decisions; no broker submissions.
- Paper: explicit simulated orders and fill assumptions; no claims of actual execution.
- Live: separate operational authorization, broker/compliance confirmation, all safety gates and manual approvals.
Store mode on every run, approval, order intent and outcome. Never mix performance across modes.

## Scope by release
| Release | Included | Explicit exclusions |
|---|---|---|
| R0 stable core | audit fixes, reliable persistence, service tests, reproducible deployment | live order path |
| R1 intelligence shadow | option parser, instrument master, official feed, Telegram report, provider outcomes | numerical probabilities without validation |
| R2 risk and paper | independent limits, bounded approval, order lifecycle simulation, dashboard | naked option selling, multi-leg execution |
| R3 evidence upgrade | historical option replay, costs, out-of-sample calibration, optional AI | automatic model promotion |
| R4 restricted live | one broker/account, smallest permitted risk-compliant quantity, supervised operation | commercial platform or unattended scale-up |

## User stories
1. As owner, I can inspect the exact original signal, edits, capture time and parser version.
2. I can see why a signal is WAIT, REJECT or NO_TRADE without asking an LLM.
3. I can approve a specific contract, price range, quantity ceiling and expiry, not an unrestricted instruction.
4. I can see broker-confirmed positions and fills separately from local intent.
5. I can stop new entries without accidentally disabling protective management.
6. I can compare all observable provider signals, including missed and rejected ones, rather than only winners.

## Success measures
Measure parse accuracy by field, ambiguous-contract rejection rate, event-to-report latency, data-age distributions, duplicate suppression, risk violations prevented, reconciliation discrepancies and availability. Strategy performance is a separate research question, not an engineering acceptance shortcut.

## Open product decisions
Confirm channel access method; exact first broker/account; account eligibility and F&O permissions; VPS location; historical data rights; owner risk budget. Until signed off, defaults remain shadow-only and no live risk configuration is active.
