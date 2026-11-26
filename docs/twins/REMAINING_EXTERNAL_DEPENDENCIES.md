# Remaining external dependencies (26 November 2026)

*Deliverable 10, owner directive of 26 Nov 2026. These are the things code cannot do, in the order that unblocks the most. Each names who acts and what it unblocks. Nothing here was attempted on the owner's behalf: no sign-in, no provider call, no paid run, no message sent.*

## 1. Owner actions that unblock the real end-to-end chain

| # | Action | Who | Unblocks |
|---|---|---|---|
| 1 | **Approve deploying migrations 0086–0089 with Phase 1 and Phase 2** (backup → restore-check → `up`, which also re-applies the app, auth and platform role scripts; API, worker and web restart) | owner (yes in chat) | approval inbox, audit-trail isolation (G-19), reassignment, retry/dead-letter, limit entry, term structure, Learn, the v8 design |
| 2 | **Issue the trader's Access Code** (Trader Management → Manage → Issue Access Code) | administrator | the trader can sign in at all |
| 3 | **Enter instrument terms and fee schedules** from the official documents (Platform datasets; `POSITION_SIZING.md` §10) | administrator | sizing, and therefore any QUALIFIED decision |
| 4 | **Sign in to Kite in market hours**, press both refresh buttons, then Scan now (the token ends 06:00 IST daily) | feed owner | fresh prices: scans, fills, monitoring |
| 5 | **A Kite instruments dump** through the new importer (`npm run options:import-kite`) | feed owner | contract master: Telegram option claims can be verified |
| 6 | Decide D19 (challenger), D23 (fills follow presses), D11 (spread limit), D9 (risk-free rate for Greeks), C4 (regime in the scanner) | owner | research completeness; options analytics |

## 2. Provider credentials and approvals

| Provider | Needed for | State |
|---|---|---|
| Telegram Bot (per-trader approvals) | external approval delivery | **not built as a live adapter**: needs a bot token, each trader's verified chat id, and an end-to-end test (`APPROVAL_AND_EXECUTION_SPEC.md` §3) |
| WhatsApp Business Cloud API | external approval delivery | needs Meta business verification, a phone number and approved templates (`WHATSAPP_INVESTIGATION_2026-11-19.md`) |
| SMTP relay | alerts (G-13), e-mailed notices | not configured |
| Apify | optional news collection | 1 connection, **0 runs**; each Actor needs a terms review and the owner's paid-run approval |
| FRED | macro series | needs a free key (G-4) |
| Official NSE holiday list, index constituents | calendar, breadth, sector analysis | no licensed source on file (G-4) |
| Licensed historical bars | strategy validation (G-7) | none on file; Kite historical needs the Connect plan |
| Upstox (second market-data provider) | failover (G-6) | adapter built, no credential |
| Zerodha | whether one Kite app may serve several clients | ask Zerodha; until then each trader uses their own app |

## 3. Decisions that need a migration (each needs the owner's yes and a verified backup)

*Phase 2 update: G-19, reassignment and the dataset membership basis are now built (migrations 0087–0089, not deployed). G-24 remains.*

| Item | Why |
|---|---|
| G-19: row-level security on `audit_events` | a trader under the API role can read the whole audit table |
| G-24: administrator aggregate connection health | counts across traders without reading any trader's row |
| Trader reassignment action | an administrator "move this to trader B" (`SIGNAL_TO_TRADER_DISTRIBUTION_SPEC.md` §3) |
| Dataset membership basis | makes the survivorship criterion mandatory for multi-instrument runs |

## 4. Housekeeping carried from earlier sessions

- Correct the owner e-mail stored as `…@gamil.com`.
- Approve or reject the pending gmail administrator request.
- Reset the OpenRouter key's monthly limit.
- Choose an off-host backup destination (G-17).

## 5. Will never be done by TWINS on its own

Live trading, broker orders, paid Actor runs, crawling without permission, and changes to risk limits by an agent or by learning.


## 6. Phase 2 additions (26 Nov 2026)

- **D9, the risk-free rate.** It now also blocks the implied-volatility term structure: the Kite chain and quotes carry no IV, so the panel says "no implied volatility" for every expiry.
- **Who may reassign.** Built as: an active administrator who manages both traders, and only when the receiver's own policy allows the recommendation. Change it only if you want a different rule.
- **Licensed history with point-in-time index membership.** A multi-instrument strategy can pass validation only on a dataset declared `POINT_IN_TIME`.
