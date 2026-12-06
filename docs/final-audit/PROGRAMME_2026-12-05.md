# TWINS completion programme (5 Dec 2026)

Owner's instruction (5 Dec 2026): finish everything except the four items only the owner can do. Work in parallel, without asking. The one exception: ask once before the final deploy.

**The four owner items, left pending:**
1. Kite sign-in each trading morning.
2. Check that the Telegram signal channel is still posting.
3. SMTP account details.
4. Approve each RSS source's licence.

## Owner decisions taken today

| Topic | Decision |
|---|---|
| Deploy | Everything is built and verified first. Then the owner is asked once, and only then is it deployed. |
| Market data | The **admin** connects Kite **read-only**, for market data only. Only the admin panel sees this connection. |
| Live trading | Each **trader connects their own broker account**: Kite, Dhan, Groww, Upstox and others. Each trader chooses **paper or live**. TWINS does not restrict the choice. |
| Interface | A full redesign from scratch, in the style of Zerodha Kite (trader) and Console (admin and reports). Original TWINS work: no Zerodha name, logo, artwork or copied assets. |

## Tracks (run in parallel; each owns its files)

| Track | Owns | Delivers |
|---|---|---|
| T1 Interface: shell and trader | `frontend/src/design`, `frontend/src/shell`, `frontend/src/screens/trader`, `frontend/src/screens/auth`, `frontend/src/screens/shared` | A Kite-style design system and app frame (market watch, compact tables, top bar). Every trader screen rebuilt. |
| T2 Interface: admin | `frontend/src/screens/admin`, `frontend/src/screens/detail` | Console-style admin and report screens, rebuilt on T1's primitives. |
| T3 Live trading | `packages/execution/src/live`, the new `packages/brokers`, migrations **0109–0119**, the API module `apps/api/src/brokerApi.ts`, relay schemas and hooks for brokers, the new trader screens `Brokers.tsx` and `LiveOrders.tsx` | Per-trader broker connections (Kite, Upstox, Dhan, Groww, Angel One). The trader's paper/live switch. The live order flow with confirmation, reconciliation, a kill switch and live loss limits. A server master switch, off by default. |
| T4 Platform | `scripts/`, `infrastructure/`, `docs/`, migrations **0120+**, non-execution packages and services | Remaining open gaps not blocked by the owner. A restore drill kit, the Caddy change and the server clean-up prepared as reviewed plans. SMTP and RSS made ready to switch on. A monitoring check for every background job. |

## Rules for every track

- **Safety:**
  - Paper is the default.
  - Live needs, all at once: the trader's explicit switch, a connected and verified broker, and the server master switch.
  - Market orders are off by default.
  - Cancelling is never blocked.
  - Every order is logged in the audit trail.
- **What agents may not do:**
  - No commit, push or deploy.
  - No SSH: only the main session reaches the VPS.
  - No real broker call and no paid provider call in tests.
- **Code rules:**
  - No `Math.*` in the frontend.
  - No inline styles: the content security policy is strict.
  - No non-null assertions.
- **Test resources** (this Mac has little disk free):
  - Throwaway test databases run on separate ports per track: T3 uses 25432/26379, T4 uses 35432/36379.
  - Containers are removed after use.
  - Frontend build and browser tests are run by the main session only.

## Done means

- tsc, eslint and unit tests pass.
- Integration tests pass for every new route and migration.
- Browser tests pass, accessibility included.
- Then one report.
- The only items left pending: the four owner items, plus the owner's deploy yes.
