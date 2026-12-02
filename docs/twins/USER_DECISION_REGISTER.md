# TWINS user decision register

*Only decisions that genuinely need the owner: financial or risk policy, permissions, spending, deployment, data licences. Engineering defaults already chosen are the CONSERVATIVE (fail-closed) option and are listed so the owner can see and reverse them. Sources: docs/twins/audit/*.md, docs/twins/PHASEC_*.md, STEP45_*.md. 2 Dec 2026.*

## 1. Urgent (affect safety or exposure today)

| # | Decision | Options | Recommendation | Consequence |
|---|---|---|---|---|
| U1 | **GitHub repository `theja-36/twins` is PUBLIC** | make private / keep public | **Make it private** (Settings, General, Danger zone, Change visibility) unless publishing is intended | Public: the whole platform design, role names, migration and guard logic are readable by anyone. No secrets are committed (secret scan clean), so this is exposure, not a leak |
| U2 | **Paper auto-execution rule is enabled for one trader on :3180** (v6: strength 85 or more, at most 5 a day) while the live code still has the unbounded MARKET entry (TR-08) and midpoint sizing (TR-09) | switch it off until the Phase C fixes are deployed / leave it | **Switch it off** (Auto-execution screen, as that trader) until the deploy | Today nothing can fire (0 risk policies, no fresh data, 0 sizing terms); the risk starts the day those exist |
| U3 | **Deploy step 45 + Phase C to :3180** (migrations 0103-0106, code fixes) | approve `up` after backup and a restore rehearsal / wait | **Approve** after the full regression and the rehearsal pass | Until deployed, live keeps the admin-to-admin read leak, platform-policy writes by any admin, the unbounded MARKET entry, the kill switch that lets entries fill, and no disk guard |

## 2. Risk and trading policy (defaults set conservatively; change only if you disagree)

| # | Decision | Default now in code | Alternatives | Note |
|---|---|---|---|---|
| R1 | Kill switch / trader halts hold ALL resting entries (MARKET, LIMIT, STOP, STOP_LIMIT, partial remainders); exits never held | **hold all** (Phase C TR-13) | old behaviour: only stop entries held | a kill switch that lets entries fill is not a kill switch |
| R2 | STOP entry without a limit has no gap ceiling (loss can exceed the approved figure, e.g. 610.10 vs 410.00) | allowed, card warns | STOP_LIMIT only; or an implicit limit at the plan's worst entry | **Recommend: implicit limit at the worst planned entry** |
| R3 | MARKET entry tolerance for a single-level "BUY above 120" plan | **none**: fills only at or below 120 (PC-TR-1) | a tolerance in ticks or % | with "none", breakout plans written as one level will not fill by MARKET above the level |
| R4 | Auto-executed decision refused for price: retry? | **no** (PC-TR-2) | retry until the order window ends | |
| R5 | Auto-release at strength 85 skips admin review although the strength is NOT calibrated (AI-21) | allowed for paper | require review always until calibrated | **Recommend: keep paper-only; hard gate before anything beyond paper** |
| R6 | Daily loss limit counts realised loss only (RK-06) | realised only | include unrealised (mark-to-market) | policy |
| R7 | Regime inputs (RK-12): every cycle passes `regime: null` (flat x0.5) | null | supply macro source and risk-free rate (D9, D18) | needs data |
| R8 | Option fill price model uses bid/ask mid (TR-25) | mid | fill at the far side (ask for a buy) | **Recommend far side** (conservative); changes P&L |
| R9 | Quality tiers that change risk budgets (SZ-01) | none | define tiers and multipliers | policy |
| R10 | First risk policy, capital and sizing terms (B3, B4) | 0 rows: nothing can be sized | owner enters official lot/tick/fee terms and a risk policy | **required before any paper trade** |

## 3. Data, sources and intelligence

| # | Decision | Default | Options / recommendation |
|---|---|---|---|
| D1 | Provider reconciliation tolerance | 50 bps with a 1-tick floor, 5 s quote alignment | keep for quotes; set per-instrument for options |
| D2 | Daily-bar freshness rule (MD-29) | proposed `daily-bar-freshness-v0-proposed` (last completed session only), not wired | adopt / choose |
| D3 | NSE holidays and special sessions (MD-27) | none configured: weekends/holidays read UNKNOWN, `ops.data.feed_stale` fires each weekend after deploy | **supply the NSE holiday + special-session list and declare 2026/2027 complete** |
| D4 | Store Kite owner-feed bars in the database (MD-06) | off | licence question: allowed only if your Kite terms permit storage |
| D5 | Market source preference order (MD-09) | kite-owner-feed > upstox > yahoo-finance | keep / change |
| D6 | Continuous market refresh / ticker (D23) | off | switch on with an interval once Kite is signed in daily |
| D7 | Second provider (Upstox) | off; needs Upstox app key/secret and daily sign-in | provide credentials if you want reconciliation on live data |
| D8 | Scheduled RSS collection (NW-02) | off | switch on for named admins' enabled feeds |
| D9 | Article versioning (NW-14) | never overwrite, no new version | keep / version changed articles as linked evidence |
| D10 | Re-type 72 live untyped news events under the v2 India keywords | no | yes (read-only report first) |
| D11 | AI model routes (15, all off), crawling, ledger export, follow-ups, counterfactuals | all off | switch on individually under the $10 hard stop |
| D12 | TG-10 parser accuracy pilot: draw and blind-label 97 messages | not drawn | **do it**: parser accuracy is unmeasured |
| D13 | Corporate actions scope (GR-14) | not built | only needed for equity/index-constituent work |
| D14 | Retention periods (GR-13) and backup retention (`TWINS_BACKUP_KEEP_DAYS`) | keep everything | set values |

## 4. Access and administration

| # | Decision | Default |
|---|---|---|
| A1 | Plain administrators read all candidate reviews (0091 not scoped) | allowed (the review queue is global) |
| A2 | Contract-master APPLY | platform owner only (dry run open to admins) |
| A3 | Blackout-calendar writes | platform owner or the system role only |
| A4 | Telegram trader bot on staging/hosted: needs the new `twins_trader_bot` role and URL | off until provisioned |
| A5 | Issue the trader's Access Code (B1); approve/reject the pending gmail admin request; correct the owner e-mail stored as `...@gamil.com`; remove admin `ba0c06a5`'s old OpenRouter connection | pending since November |

## 5. Infrastructure and spending (see PRODUCTION_DEPLOYMENT_PLAN.md)

| # | Decision | Recommendation |
|---|---|---|
| I1 | Production host | dedicated VPS, 4 vCPU / 8 GB / 160 GB, India region (DigitalOcean Bangalore about $48-62/month) |
| I2 | External alert destination (O3) | the existing relay to a Telegram chat ($0) plus a dead-man check (healthchecks.io free) |
| I3 | Off-host backup destination (O4) | Cloudflare R2 with a NEW production key (about $0 at this size) |
| I4 | Second copy of the vault key ring | export to an encrypted offline store you control |
| I5 | Install process supervision on the Mac (launchd) and the daily backup / audit-verify timers | yes, as an interim until the VPS |
| I6 | Push to GitHub so hosted CI runs (after U1) | yes, after making the repository private |
| I7 | SEBI / data-residency applicability for a private paper-only tool | legal question; choosing an India region avoids it |
| I8 | Download the module-runner image so the 34 Docker runner tests can run (D20 per-uid process limit) | yes, on the VPS or CI |

## 6. Further owner decisions found by the central gap register (COMPLETE_GAP_REGISTER.md section 6.3)

| # | Decision | Default now |
|---|---|---|
| X1 | Account lockout policy (SE-22): hard lock after 5 failures vs delay / known-device exemption | hard lock per account |
| X2 | D-R2-4 login boundary: `users` table column grants without password_hash (SE-30) | as built |
| X3 | Independent third-party security review (SE-38 / XC-09) | not commissioned; required before live-trading consideration |
| X4 | Retire legacy surfaces (AR-10), incl. the legacy risk_decisions path that alone holds the weekly loss limit and chained breakers (RK-07) | kept |
| X5 | Contract-master source for the worker: stored tables (0104) vs snapshot file (MD-20); Kite instruments refresh button (MD-21) | snapshot file; no refresh button |
| X6 | C3 year-less expiry resolved against the contract master (MD-22) | off |
| X7 | Option-snapshot cycle switch (MD-32) | off |
| X8 | SMTP provider for Access Codes and resets (FE-21 / D1) | local outbox only |
| X9 | Telegram history backfill depth and rate (D-038 / TG-02) | bounded pilot window |
| X10 | Weekly loss limit on the current execution path; action while a position is unmonitored; RISK_BREACH action | not set |
| X11 | O10: review-gate default (`required`) confirmation | required |
| X12 | Kill switch semantics (R1) and MARKET entry bound (TR-08): new conservative defaults on deploy | hold all entries; no chase |
