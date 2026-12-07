# TWINS master architecture (26 November 2026)

*Deliverable 1, owner directive "TWINS — Full Advanced Trading Intelligence Platform Completion Mission" (26 Nov 2026). This is the map of the end-to-end system as it exists in the repository (branch `feat/master-build`), with each stage's code, data and status. The status per module is in [MODULE_COMPLETION_TRACKER.md](MODULE_COMPLETION_TRACKER.md). Earlier architecture records: [STAGE10_ARCHITECTURE.md](STAGE10_ARCHITECTURE.md), [ADMIN_TRADER_INTEGRATION_ARCHITECTURE.md](ADMIN_TRADER_INTEGRATION_ARCHITECTURE.md), [docs/product/ARCHITECTURE_DECISIONS.md](../product/ARCHITECTURE_DECISIONS.md).*

## 1. The product chain and where each link lives

```
 ADMIN INTELLIGENCE CENTRE (administrator only, D25)
   Telegram channels (0083) · news sources (0084) · Apify discovery (GET only) · Kite platform policy · source monitoring · Audit Trail
        │                                   │
        ▼                                   ▼
 SIGNAL INTELLIGENCE                 INDEPENDENT OPPORTUNITY ENGINE
 capture (TDLib, adapters/telegram)  market feed (Kite, read-only owner feed)
 → normalise → parse v4              → universe → data-quality gate → regime
 → instrument/contract resolve       → setup detectors → rank → reward:risk screen
 → evidence (immutable, 0082)        → candidate + lifecycle events
 → duplicate check → candidacy               │
        └──────────────┬─────────────────────┘
                       ▼
 RESEARCH ENGINE: 13 deterministic agents (technical, price action, options risk, liquidity, market context with regime, news, macro, calendar,
                  constituents, historical pattern, risk, challenger, ...) + chain analytics (PCR, max pain, OI walls, ATM IV, skew, expected move,
                  IV term structure) → research package (versioned, evidence-referenced)
                       ▼
 RISK AND CAPITAL (deterministic): stop-loss rule → sizing with Indian charges → per-trade risk, daily loss, drawdown, concentration, options exposure,
                  liquidity, circuit breakers, kill switch → risk decision (hash-chained)
                       ▼
 TRADER DISTRIBUTION: eligibility (policy versions, origins, underlyings, ceilings) → per-trader sizing → user decision (QUALIFIED / NO_TRADE ...)
                  → distribution_events (DISTRIBUTED / WITHHELD)
                       ▼
 APPROVAL AND NOTIFICATION (0086): approval card → trader inbox (IN_APP; external channels NOT_CONFIGURED) → viewed → acknowledged
                  → approve/reject with the card fingerprint → same approval service: revalidation + database door → decision APPROVED
                       ▼
 PAPER EXECUTION: explicit request → fresh price (< 60 s) → slippage → partial fills → charges → position
                       ▼
 TRADE MONITORING AND EXIT: stop, ladder targets, trailing, break-even, partial booking, time/expiry exits, reconciliation
                       ▼
 OUTCOMES → ATTRIBUTION → LEARNING: drift, calibration, proposals → human review → versioned release (never automatic)
                       ▲
 BACKTESTING AND VALIDATION: holdout, walk-forward (purge, embargo), costs, ambiguity, regime segments, significance, survivorship → strategy gate
```

## 2. Processes and data

| Process | Runs | Role in the chain |
|---|---|---|
| API (Fastify, `apps/api`) | :4100 | session routes for traders and administrators; RLS-bound per request |
| Web (Next.js + BFF relay, `frontend`) | :3180 | the only browser surface; strict allow-list and schemas; no backend reachable from the browser |
| Worker (`services/worker`) | always | intake outbox, Telegram candidacy, research, decisions, **inbox dispatch (new)**, paper loop, learning |
| Telegram capture (`adapters/telegram`, TDLib) | container + egress proxy | reads authorised channels only |
| Scheduler (`services/scheduler`) | **off by design** | its daily job would call Yahoo Finance |
| Approval bot (`services/approval-bot`) | owner's claim-review bot | HMAC-signed buttons; not the per-trader channel |
| PostgreSQL 16 | 87 migrations in the repository (86 live) | forced row-level security; SECURITY DEFINER doors; append-only audit tables; hash-chained audit |
| Redis | queues | `signal_queue`, `market_queue`, `opportunity_queue`, `web_crawl_queue` (crawl off) |

## 3. Invariants

1. **Paper only.** `liveTradingEnabled:false`. The Kite client allows GET plus the session exchange only. No paper path constructs a broker adapter.
2. **Deterministic risk.** No agent, AI output, approval message or learning result can loosen a risk limit or pass a failed check. Approval re-validates.
3. **Tenant isolation in the database.** The user is bound from the credential (`twins_bind_session`), never from a request field.
4. **Version-bound actions.** An approval names the fingerprint of the card it approves; a changed recommendation is refused.
5. **Nothing fabricated.** No candidate, fill, outcome or connection state exists without its real source; fixtures are labelled FIXTURE end to end; a not-configured channel is never shown as sent.
6. **People decide.** Paid runs, deploys, persistent-database changes, strategy promotion and learning releases each need a person's explicit yes.

## 4. Roles and workspaces

| | Administrator | Trader |
|---|---|---|
| Rail | Intelligence, sources, Integration Hub (all tools), quant, Trader Management, Distribution, Operations, Audit | Home, Signals (+ Approval inbox), Trading, Portfolio, Performance, Settings |
| Broker | platform feed (own Kite connection), Kite platform policy | "My Zerodha account" (own app, read-only) |
| Sources | owns every platform source | none (D25: 404 on source and intelligence routes) |
| Approvals | none of a trader's (no inbox; cannot act on a trader's decision) | their own only |

## 5. Where the evidence is

| Question | Document |
|---|---|
| Is each module done? | [MODULE_COMPLETION_TRACKER.md](MODULE_COMPLETION_TRACKER.md) |
| What exactly happens from opportunity to trade? | [INDEPENDENT_OPPORTUNITY_ENGINE_SPEC.md](INDEPENDENT_OPPORTUNITY_ENGINE_SPEC.md), [SIGNAL_TO_TRADER_DISTRIBUTION_SPEC.md](SIGNAL_TO_TRADER_DISTRIBUTION_SPEC.md), [APPROVAL_AND_EXECUTION_SPEC.md](APPROVAL_AND_EXECUTION_SPEC.md) |
| How realistic is paper trading? | [PAPER_TRADING_COMPLETION_REPORT.md](PAPER_TRADING_COMPLETION_REPORT.md) |
| Does TWINS learn safely? | [LEARNING_ENGINE_COMPLETION_REPORT.md](LEARNING_ENGINE_COMPLETION_REPORT.md) |
| Are traders isolated? | [MULTI_TRADER_SECURITY_REPORT.md](MULTI_TRADER_SECURITY_REPORT.md) |
| What was tested, and on what data? | [END_TO_END_ACCEPTANCE_TEST_REPORT.md](END_TO_END_ACCEPTANCE_TEST_REPORT.md) |
| What does only the owner or a provider unblock? | [REMAINING_EXTERNAL_DEPENDENCIES.md](REMAINING_EXTERNAL_DEPENDENCIES.md) |
| What is live on :3180 right now? | [FINAL_LIVE_STATE_REPORT.md](FINAL_LIVE_STATE_REPORT.md) |
