# TWINS Phase 5–9 plan: architecture, status, gaps, dependencies and order (27 November 2026)

*Owner directive "TWINS — Advanced Platform Roadmap & Phase 4 Completion Control", Part 7, deliverables 4–12. Deliverables 1–3 are [PHASE4_COMPLETION_REPORT.md](PHASE4_COMPLETION_REPORT.md) and [PHASE4_SCREEN_MATRIX.md](PHASE4_SCREEN_MATRIX.md).*

**This is planning only.**
- No Phase 5 or later work has started, and nothing is committed, deployed or migrated.
- Every status comes from [REQUIREMENTS_GAP_REGISTER.md](REQUIREMENTS_GAP_REGISTER.md), which names its evidence.
- The single status table stays [COMPLETION_MATRIX.md](COMPLETION_MATRIX.md), and it links here.

## 4. Preview and source-tree mapping (checked 27 Nov)

| What | Value |
|---|---|
| Permanent preview | http://localhost:3180 |
| Served by | `next-server` from `~/.twins-local/frontend/frontend` (a built copy), started by `tools/local-persistent/twins-local.sh` |
| Its build | `BUILD_INFO`: "built 2026-11-26T15:49:16Z from 3ce349f (working tree, uncommitted changes included)". The approved Phase 3 deploy. |
| Repository HEAD | `7784ba7` = `3ce349f` + the verify-db fix and the deploy record. **No frontend file differs** between the two commits, so :3180 equals HEAD's frontend. |
| Working tree (Phase 4 + 4.1) | HEAD plus 76 modified and 5 new frontend source files (`frontend/src/ui/reference.tsx`, `styles/v10.css`, `styles/theme.css`, `lib/theme.ts`, `lib/useTheme.ts`), with tests and docs. **No backend, API, worker or migration change.** Uncommitted. |
| :3190 | Temporary isolated preview (`frontend/scripts/preview.sh`): `next dev` on the live working tree with the stub API on :4090 and synthetic data only. Not the application. |
| API :4100, worker | run from the repository working tree, started 26 Nov 15:49 UTC; they read the source as it was then (no backend change since) |

**Consequence.** Bringing Phase 4 into :3180 is a web-only transfer: `build-frontend` then `restart-frontend`. Steps are in the Phase 4 report §A7, and the owner's yes is needed first.

## 5. Current architecture

```
                         ┌───────────────────────────── BROWSER (admin | trader), http://localhost:3180 ─────────────────────────────┐
                         │  Next.js web + BFF relay (strict allow-list, zod schemas, CSP nonce, sign-in/write throttles, theme cookie) │
                         └──────────────────────────────────────────────┬────────────────────────────────────────────────────────────┘
                                                                        │ session cookie → bound DB user (twins_bind_session)
 ┌────────────────────────────────────────────────── API :4100 (Fastify, apps/api) ──────────────────────────────────────────────────┐
 │ session routes · admin routes · quant · integrations hub · approvals/inbox · AI gateway (OpenRouter, $10 hard stop, routes OFF)     │
 └───────┬───────────────────────────────┬──────────────────────────────────┬─────────────────────────────────────────┬───────────────┘
         │                               │                                  │                                         │
 PostgreSQL 16 (twins_local, 90 migr.)   Redis (queues)                     Vault (macOS Keychain, key ring)          Provider clients
 forced RLS · SECURITY DEFINER doors      signal / market / opportunity /    9 credential versions, k20261116           Kite READ-ONLY (allow-list) ·
 append-only + hash-chained audit         web_crawl (crawl OFF)                                                         Upstox/Dhan built, no credential ·
         ▲                               ▲                                                                              OpenRouter (owner connected) ·
         │                               │                                                                              Apify (GET only)
 ┌───────┴───────────────── WORKER (services/worker, running) ─────────────────────────────┐     ┌──── TELEGRAM CAPTURE ────┐
 │ intake outbox → Telegram candidacy → research (13 agents) → risk → decision →           │◄────┤ TDLib container + egress │
 │ distribution → inbox dispatch (in-app) → paper loop (fills, monitor, exits) → learning  │     │ proxy (up 22 h), 3 ch.   │
 └──────────────────────────────────────────────────────────────────────────────────────────┘     └──────────────────────────┘
   SCHEDULER (services/scheduler): OFF by design (its daily job would call Yahoo Finance)
   OWNER FEED: Kite files written by hand (last 19 Nov) → scanner (NIFTY, BANKNIFTY) and research agents
   APPROVAL BOT (services/approval-bot): owner claim-review bot, HMAC buttons
   LIVE ORDER ADAPTER (packages/execution/src/live): exists, triple-locked (D24); nothing constructs it
```

The product chain inside the worker and its stage-by-stage status are in [TWINS_MASTER_ARCHITECTURE.md](TWINS_MASTER_ARCHITECTURE.md) §1, which still holds. The live state today:
- 0 decisions, 0 paper trades, 0 distributions.
- 72 real Telegram messages.
- 1 real scan.

## 6. Module-by-module status (Part 5's twelve checks)

**Legend:**
- ✓ built and tested.
- ◐ partial (named in the register).
- ✗ missing.
- — not applicable.
- **R** = real data has passed through on :3180.

Column E2E is end-to-end acceptance on the instance. It is ✗ for every module that sits on the trade path, because no real item has reached a closed paper trade.

| # | Module | FE | API | DB | Worker / scheduler | Providers | Auth | Tenant | Errors / recovery | Audit | Tests (u / i / b) | Monitoring | E2E | Overall |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Signal intelligence (Telegram) | ✓ | ✓ | ✓ R | ✓ R | ✓ R (TDLib) | ✓ | ✓ | ✓ outbox | ✓ | ✓ / ✓ / ✓ | ◐ (no external alert) | ◐ (claims refused for true reasons) | IMPLEMENTED_UNVERIFIED |
| 2 | Signal understanding / classification | ✓ | ✓ | ✓ R | ✓ R | — | ✓ | ✓ | ✓ | ✓ | ✓ / ✓ / ✓ | ✓ | ✗ | IMPLEMENTED_UNVERIFIED |
| 3 | Evidence ledger and patterns | ✓ | ✓ | ✓ R (0082) | ✓ | — | ✓ | ✓ | ✓ | ✓ chain | ✓ / ✓ / ✓ | ✓ | ◐ | ledger VERIFIED; patterns UNVERIFIED |
| 4 | Research agents | ✓ | ✓ | ✓ R | ✓ R | ◐ (5 agents lack sources, D18) | ✓ | ✓ | ✓ coded UNAVAILABLE | ✓ | ✓ / ✓ / ✓ | ✓ | ✗ | PARTIALLY_IMPLEMENTED |
| 5 | Market intelligence and regime | ✓ | ✓ | ✓ | ◐ (feed by hand) | ◐ (Kite files only) | ✓ | — | ✓ | ✓ | ✓ / ✓ / ✓ | ◐ | ✗ | IMPLEMENTED_UNVERIFIED (data BLOCKED_EXTERNAL) |
| 6 | Channel strategy learning | ✓ | ✓ | ✓ | ✓ | — | ✓ | ✓ | ✓ | ✓ | ✓ / ✓ / ✓ | ✓ | ✗ (0 replays) | IMPLEMENTED_UNVERIFIED |
| 7 | Strategy intelligence and backtesting | ✓ | ✓ | ✓ | ✓ | ◐ (no licensed history) | ✓ | ✓ | ✓ | ✓ | ✓ / ✓ / ✓ | ✓ | ✗ | IMPLEMENTED_UNVERIFIED (data BLOCKED_EXTERNAL) |
| 8 | Capital and sizing | ✓ | ✓ | ✓ (0 sizing rows live) | ✓ | — | ✓ | ✓ | ✓ refuses | ✓ | ✓ / ✓ / ✓ | ✓ | ✗ | INTEGRATION_PENDING (owner documents) |
| 9 | Confidence scoring | ◐ | ✓ | ✓ | ✓ | — | ✓ | ✓ | ✓ | ✓ | ✓ / ✓ / ◐ | — | ✗ | IMPLEMENTED_UNVERIFIED |
| 10 | Risk and capital protection | ✓ | ✓ | ✓ R (hash-chained) | ✓ | — | ✓ | ✓ | ✓ | ✓ | ✓ / ✓ / ✓ | ✓ kill switch | ✗ | IMPLEMENTED_UNVERIFIED; stress and volatility inputs ◐ |
| 11 | Pre-trade what-if | ✓ | ✓ | ✓ | ✓ | — | ✓ | ✓ | ✓ | ✓ | ✓ / ✓ / ✓ | — | ✗ | IMPLEMENTED_UNVERIFIED |
| 12 | Decision engine | ✓ | ✓ | ✓ | ✓ | — | ✓ | ✓ | ✓ | ✓ | ✓ / ✓ / ✓ | ✓ | ✗ | IMPLEMENTED_UNVERIFIED; admin gate ✗ (LC-02) |
| 13 | Human approval and execution (paper) | ✓ | ✓ | ✓ | ✓ | ◐ (Telegram/WhatsApp NOT_CONFIGURED) | ✓ | ✓ | ✓ retry, dead-letter | ✓ | ✓ / ✓ / ✓ | ✓ | ✗ | IMPLEMENTED_UNVERIFIED; live mode DISABLED |
| 14 | Trade management and monitoring | ✓ | ✓ | ✓ | ✓ | — | ✓ | ✓ | ✓ | ✓ | ✓ / ✓ / ✓ | ✓ | ✗ | IMPLEMENTED_UNVERIFIED; gap-through ◐ |
| 15 | Outcome learning and performance | ✓ | ✓ | ✓ | ✓ (1 445+ empty cycles) | — | ✓ | ✓ | ✓ | ✓ | ✓ / ✓ / ✓ | ✓ | ✗ | IMPLEMENTED_UNVERIFIED |
| 16 | Independent opportunity engine | ✓ | ✓ | ✓ R (1 scan) | ◐ (no schedule; scheduler OFF) | ◐ | ✓ | — | ✓ | ✓ | ✓ / ✓ / ✓ | ✓ | ✗ | IMPLEMENTED_UNVERIFIED up to "no setup" |
| — | Multi-trader isolation | ✓ | ✓ | ✓ forced RLS | ✓ | — | ✓ | ✓ ten-trader test | ✓ | ✓ | ✓ / ✓ / ✓ | — | ◐ (needs two real traders) | VERIFIED_COMPLETE (mechanism) |
| — | Security, reliability, operations | ✓ | ✓ | ✓ | ✓ | — | ✓ | ✓ | ✓ | ✓ | ✓ / ✓ / ✓ | ◐ (G-13) | ◐ | PARTIALLY_IMPLEMENTED (off-host backup, external alerts) |

**Read across the table.** The internal machinery is built and tested almost everywhere. What stops "complete" is:
- data that only the owner or a provider can supply (fresh quotes, sizing terms, fee schedules, licensed history);
- two owner actions (a trader Access Code, an alert destination);
- a short list of internal gaps (§7).

## 7. Advanced capability gap analysis (Part 4)

All twenty are assessed in [REQUIREMENTS_GAP_REGISTER.md](REQUIREMENTS_GAP_REGISTER.md) §6. **Genuinely missing in code:**

| # | Capability | Why it matters | Priority |
|---|---|---|---|
| 8 | Strategy correlation and crowding | two strategies taking the same risk look like diversification | P3 |
| 9 | Provider failover and reconciliation (DI-16) | today one provider failing stops everything (it fails closed, so it is safe, but unavailable) | P2 |
| 7 | Portfolio scenario analysis (library exists, BACKEND_ONLY) | a trader cannot see a stress result | P2 |
| 17 | Retention schedule (privacy) | nothing is purged on a schedule | P2 |
| 20 | Scheduled end-to-end canary | a broken stage is noticed only when a real item hits it | P1 |
| 13 / 14 | External alerting; off-host backup | the build is done; the external part is not | P1 (BLOCKED_EXTERNAL) |

**Already present, though often assumed missing:**
- idempotency;
- lineage and evidence ledger;
- strategy registry with versions and rollback;
- explainable decision and risk records;
- tenant isolation;
- configuration versioning;
- the admin operations centre;
- trader dashboards;
- performance monitoring with drift and degradation.

All of these are built and tested. What they lack is real data, not code.

## 8. Phase 5–9 dependency map

```
 OWNER ACTIONS (external)                               INTERNAL WORK (each phase needs the owner's authorisation)
 ─────────────────────────                              ──────────────────────────────────────────────────────────
 O1 yes to transfer Phase 4 ──────────────► P5 Stabilise & deploy (web-only transfer, live verification)
 O2 trader Access Code ───────────────────►   │  live role and isolation checks (P5-05/06)
 O3 alert destination (SMTP/relay) ───────►   │  external alerts (G-13) ─────────────┐
 O4 off-host backup destination ──────────►   │  off-host restore drill (G-17)        │
                                              ▼                                       │
 O5 market data: Kite plan / daily sign-in ─► P6 Data engine: scheduled snapshots (GR-12), freshness policy (GR-15),
 O6 official sizing terms + fee schedules ──►    HV / OI buildup / IV rank / Greeks (GR-02), reconciliation (GR-01, needs O7)
 O7 2nd provider credential (Upstox) ───────►    calendar + macro (needs O8)                    │
 O8 NSE holiday list, FRED key, constituents►                                                     ▼
 O9 decisions D9, D18, D19, regime field ───► P7 Opportunity engine: fresh-data scans in market hours, correlated
                                                 candidates (GR-03), manual ideas (GR-04, needs O10), more detectors
 O10 confirm manual ideas + admin gate ─────►                                                     │
                                                                                                   ▼
                                              P8 Lifecycle: admin approval gate (GR-05, needs O10), stress wired (GR-06),
                                                 gap-through (GR-08), volatility inputs (GR-17), FIRST REAL CLOSED PAPER
                                                 TRADE (needs O2, O5, O6) ─────► canary (GR-11)
 O11 licensed historical bars ──────────────►                                                     │
 O12 Telegram bot / WhatsApp credentials ───►    external notifications (BLOCKED_EXTERNAL until O12) ▼
                                              P9 Learning & backtesting: real attribution from closed trades, code version per
                                                 run (GR-10), validated strategies on licensed data (needs O11)
```

**Critical path.** O1 → P5 → (O2 + O5 + O6) → the first real closed paper trade in P8 → P9 attribution. No amount of code work shortens it, because each link is an owner or provider action.

## 9. Prioritised backlog (planning only; nothing starts without authorisation)

| ID | Item | Phase | Kind | Priority | Blocked by |
|---|---|---|---|---|---|
| B-01 | Transfer Phase 4 to :3180, then the live checklist per role and screen (P5-01, P5-05, P5-06) | 5 | ops | P0 | O1, O2 |
| B-02 | External alert path and a "capture silent" alert (G-13, DI-09) | 5 | build + config | P1 | O3 |
| B-03 | Off-host backup and a restore drill (G-17) | 5 | ops | P1 | O4 |
| B-04 | Scheduled quote and chain snapshots in market hours, without Yahoo (GR-12) | 6 | build | P1 | O5; scheduler approval |
| B-05 | Per-source freshness policy and alerts (GR-15) | 6 | build | P2 | owner thresholds |
| B-06 | Options calculators with documented methods: HV, OI buildup/unwinding, IV rank (with a minimum history), Greeks (named model and risk-free rate), exposure (GR-02) | 6 | build | P2 | D9 |
| B-07 | Provider reconciliation and failover (GR-01) | 6 | build | P2 | O7 |
| B-08 | Correlated-candidate detection (GR-03) | 7 | build | P2 | — |
| B-09 | Admin manual ideas through the same gates (GR-04) | 7 | build | P2 | O10 |
| B-10 | Admin approval gate before distribution (GR-05) | 8 | build + migration | P1 | O10 (design decision), migration approval |
| B-11 | Wire portfolio stress to a route and a screen (GR-06) | 8 | build | P2 | — |
| B-12 | Gap-through on paper stop exits (GR-08) | 8 | build | P2 | — |
| B-13 | Volatility and drawdown inputs for reduce-only sizing (GR-17); one drawdown governor (GR-07) | 8 | build | P2 | — |
| B-14 | Scheduled synthetic end-to-end canary on an isolated instance (GR-11) | 8 | build | P1 | — |
| B-15 | First real closed paper trade, observed stage by stage (LC-01) | 8 | ops | P0 | O2, O5, O6 |
| B-16 | Record the code commit per backtest and replay run (GR-10) | 9 | build | P2 | — |
| B-17 | Retention schedule and purge job, never touching audit or evidence (GR-13) | 9 | build | P2 | owner policy |
| B-18 | Telegram bot and WhatsApp delivery with receipts (NT-02/03) | 8 | integration | P2–P3 | O12 |
| B-00 | Re-verify the 130 legacy requirement IDs one by one (GR-16) | all | audit | P2 | — |
| B-19 | Stop-entry orders (PX-02); corporate actions (DI-08); crowding (Part 4 #8) | 8/6 | build | P3 | scope decision |

## 10. Risks, external dependencies and approvals

| Kind | Item | Who | Note |
|---|---|---|---|
| Approval | commit, push, deploy, any migration, scheduler start, paid Apify run, external message, live trading | owner | standing rules, unchanged |
| Approval | the admin approval gate (GR-05) and manual ideas (GR-04) change the product's decision flow | owner | design decision before any code |
| External | fresh market data (Kite Connect plan or daily sign-in; or Upstox) | owner + provider | critical path |
| External | official sizing terms and fee schedules | owner | critical path; TWINS refuses to size without them |
| External | licensed historical bars; index constituents; NSE holiday list; FRED key | owner + provider | backtesting, breadth, calendar, macro |
| External | alert destination; off-host backup destination | owner | operations safety |
| External | Telegram bot token; WhatsApp Business and template approval | owner + Meta | notifications |
| Risk | a single provider (fails closed, so unavailable rather than wrong) | — | B-07 |
| Risk | two drawdown definitions in code (planning pre-flight vs an unused governor) | — | B-13 |
| Risk | volatility and drawdown size reduction is wired but has no inputs (the factors are OFF) | — | B-13: sizes are not reduced in volatile markets today |
| Risk | stop exits assume no gap (only the simulator models gap-through) | — | B-12: paper P&L can be optimistic |
| Risk | the frontend design is frozen after Phase 4 except for genuine functional or accessibility defects | owner rule | recorded |
| Safety | live order adapter exists, triple-locked (D24); Kite client read-only by allow-list | — | verified in this audit |

## 11. Acceptance criteria per phase

| Phase | Accepted when |
|---|---|
| **5** | :3180 serves a named commit. A verified backup exists and its restore was rehearsed. The owner has checked each role on the live checklist. Isolation has been verified with two real traders. The health of API, worker and capture is shown and an external alert has been received. The paper-only safeguards have been re-proven. A deploy record with rollback exists. |
| **6** | During market hours, quotes and chain snapshots are fresher than the policy, stored with source and time. Each derived metric (PCR, skew, HV, OI buildup, IV rank when enough history exists, Greeks) shows its method, window, source and availability. A stale or silent source raises an alert. Two providers are compared, or the single-provider risk is recorded as accepted. |
| **7** | Scheduled scans on fresh data produce candidates with no Telegram input. Each candidate carries its contract check, analyses, levels, explained score, supporting and contradicting evidence, links to correlated candidates and lifecycle events. Manual ideas, if approved, pass the same gates. Telegram, independent and manual origins never mix. |
| **8** | One real candidate goes through the whole chain to a closed paper trade on :3180. That means admin gate if approved, trader approval, fill with costs, monitoring, partial booking where planned, exit, reconciled P&L and attribution, every stage in the audit chain. The canary repeats the same chain on synthetic data daily. External notifications are either delivered with receipts or shown as NOT_CONFIGURED. |
| **9** | Attribution, entry/exit quality and cost-adjusted performance computed from real closed trades. A backtest is reproducible from dataset, configuration and code commit (same checksum). Walk-forward and out-of-sample run on licensed data. Learning proposals are released only by a person, monitored and roll-backable. |

## 12. Recommended order

1. **Now:** owner review of Phase 4 on the evidence, then O1 (transfer) and O2 (a trader Access Code). These unlock all live verification.
2. **Phase 5** (B-01, B-02, B-03): small and safe, and it makes outages visible.
3. **Owner data** (O5, O6) in parallel with Phase 5. This is the critical path to a real trade.
4. **Phase 8 internal safety items before more features:** B-12 gap-through, B-13 volatility/drawdown inputs, B-14 canary. These correct paper realism and risk.
5. **First real closed paper trade** (B-15), observed stage by stage.
6. **Phase 6 analytics** (B-04 to B-07), then **Phase 7** (B-08, B-09), then **Phase 9** (B-16, B-17), as their external inputs arrive.
7. **Decisions before code:** O10 (admin gate, manual ideas) and D9 (risk-free rate for Greeks).

Phase 5 does not start until the owner authorises it.
