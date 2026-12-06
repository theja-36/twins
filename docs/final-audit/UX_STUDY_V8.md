# TWINS UX study and v8 design (5 Dec 2026)

The owner rejected eight looks (v0 to v7). This study starts from what TWINS is for, not from colours. Every claim below was checked in the code (paths given) or in the screenshots of the current build (`docs/final-audit/screens-v6-clean/`).

## 1. Who uses TWINS, and for what

TWINS is a private paper-trading research desk for NSE options and cash. Signals come from Telegram channels the owner follows and from TWINS's own scanner. TWINS researches each one, checks risk, sizes it for each trader, and a person says yes or no. Nothing reaches a broker.

| Person | How often | The jobs they come to do |
|---|---|---|
| **Trader** | Several times a day, often on a phone | 1. Say yes or no to a signal before it expires. 2. See how open trades are doing. 3. Know how they are doing overall (P&L by day, month). 4. Set capital and risk once, rarely change it. |
| **Admin (owner)** | Daily, on a laptop | 1. Review signals before traders get them (the review queue). 2. Fix what stopped (Kite sign-in expired, Telegram capture down, a worker stopped). 3. Create traders and give them Access Codes. 4. Set the rules (strategies, auto-release, risk and emergency policies). 5. Rarely: deep tools (research lab, AI budget, audit, datasets). |

## 2. The core flow

Telegram message or scanner → **candidate** → research (13 agents) → admin **review** (or auto-release) → **signal** sent to traders, sized per trader → trader **approves or rejects** (or their own paper auto-rule does) → **paper order** → **position** → closed **outcome** → results and learning.

The trader cares about the last four steps. The admin cares about the middle steps and keeping the pipe running.

## 3. What is on screen today (measured)

- **52 registered screens** (`src/nav/registry.ts`) folded into 13 terminal areas, most with tabs. Sections per area: Dashboard 10, Data & connections 9, Research 7, Signals 5, Signals & review 5, Market intelligence 5, Account 5, then 4, 4, 4, 4, 2, 2.
- **The trader sees one thing three times.** A signal is in **Signals** (`/signals`), its pending decision is in **Decisions** (`/approvals`), and its approval request is in the **Inbox** (`/signals#approval-inbox`). It is one "yes or no" in three places with three names.
- **Pages are data dumps.** Every field the API returns is shown, with the API's own caveats as text. Examples on screen: "The API cannot filter by account, so 'Paper account' is narrowed in the browser"; "Contract metadata only. Every agent is a deterministic rule engine over injected data"; verdict codes such as `RISK REVIEWED`, `FIXTURE`, `UNKNOWN`; page subtitles up to 259 characters.
- **Length:** before the clean-up, Traders was 5,000 px, Research 4,300, Account 4,200. After folding, still 2,000 to 2,200.
- **Repeated safety text:** "Paper trading only" appeared on most pages and cards; it now sits once in the top bar.

## 4. Why v0 to v7 failed (honest)

1. **I changed the paint, not the structure.** Cream, emerald, black, comic and colourful versions all wrapped the same 52 screens with the same content. The owner's words were "confusing", "clutter", "big pages". Those are structure and content problems; no palette fixes them.
2. **The menu followed the backend, not the person.** Areas matched API modules (Intelligence, Integrations, Research, System), so a trader had Signals, Decisions and an Inbox for one task.
3. **No page had one job.** Each page showed everything at once, with no main action and nothing put aside for later.
4. **Engineer's language.** Status codes, route names and audit caveats were shown to people who want "waiting / approved / expired".
5. **Concept v7 showed things the data cannot back.** It had a strength bar on every signal card, but the signal list has no strength field (`TraderSignalView`, `src/bff/schemas.traders.ts:22`). Strength exists only on one decision's detail, and is uncalibrated. That would have been a fake number.

## 5. v8 rules (every page is checked against these)

1. **One job per page.** The page title says the job. At most one main button.
2. **List, then its own page.** A list shows short cards or rows. Clicking one opens its own page (with an address you can share and a Back link). Nothing long is unfolded inline.
3. **Short pages.** A page fits in about two screens at 1440×900. Anything else is one click away on its own page.
4. **Plain words.** Waiting, Approved, Rejected, Expired, Open, Closed, Profit, Loss. Codes and caveats go to a single "About this data" link per page.
5. **Colour means something.** Green is profit or approve, red is loss or reject, amber is waiting, blue is the one action colour. Everything else stays neutral, so colour is never noise.
6. **Real data only.** If the API does not give a number, the page does not show one. No made-up strength or totals in the browser; money totals come from the server.
7. **Same safety.** Approve and reject go through the existing confirmation and server checks. Paper only. Permissions still come from the registry (`canView`), so no role sees more than today.

## 6. v8 information architecture

### Trader: four places, plus Account in the avatar menu

| Menu | The job | What is on the page | Opens its own page |
|---|---|---|---|
| **Today** | "What needs me now?" | One sentence; the signals waiting for a yes/no (cards with Approve and Reject); open trades in short; this month's P&L calendar (small) | each signal, each trade, the full calendar |
| **Signals** | "Decide and look back" | Filter chips (Waiting, Approved, Rejected, Expired, All); a grid of signal cards | **Signal page**: levels, sizing, what the research found, strength (labelled uncalibrated), timeline, Approve/Reject |
| **Trades** | "How are my trades?" | Open trades as rows with live result; closed trades below (10, "Show all") | **Trade page**: fills, stop/targets, history |
| **Results** | "How am I doing?" | Month P&L calendar (big), month total, win days, best/worst day; a list of closed results | the month's days; *What if* and *Learn* as links, not tabs |
| Account (avatar menu) | set once | Capital and risk (one page); Telegram link; sign-in and theme | — |

Signals, Decisions and Inbox become **one** place: the signal card *is* the decision. `/approvals` and `/decisions` keep working but open Signals (and a decision's page opens the signal page).

### Admin: five places, plus Tools

| Menu | The job | What is on the page |
|---|---|---|
| **Today** | "What needs me?" | Three short lists, worst first: *Review* (signals waiting for review, with Approve/Reject before distribution), *Fix* (anything stopped: Kite sign-in, capture, workers, backups, with the one button that fixes it), *People* (account requests) |
| **Review** | Approve signals before traders get them | The review queue as cards; each opens its **candidate page** (research, evidence, levels). Scan now and Auto-release are buttons/pages, not tabs. |
| **Traders** | Manage people | Trader list (search, 10 rows); each opens a **trader page** (codes, limits, activity). Admin list on its own page. |
| **Rules** | What TWINS is allowed to do | Cards: Strategies, Auto-release, Distribution, Risk defaults, Emergency policy, Management policy. Each opens its own page. |
| **Health** | Is the pipe running? | Cards per component (Market data, Telegram, Workers, Scheduler, Backups, AI spend), each green/amber/red, each opening its page |
| **Tools** (menu foot) | rare, expert | A card hub: Research lab, Market intelligence, AI agents, Data & connections, Audit, Datasets, Message labels |

## 7. The new pieces the owner asked for

- **Signal cards.** Instrument, BUY/SELL chip, entry/stop/targets, source, time left or status, coloured top edge (green buy, red sell, grey done). The Approve and Reject buttons appear on waiting cards only. No strength on the card (no data); strength shows on the signal page, labelled.
- **P&L calendar.** Each day of the month is a square. Profit days are green in four shades, loss days red in four shades, by size against the month's largest day; empty days are grey. It is drawn from a **server** daily total: a new read-only route that sums each IST day's net P&L of the trader's own closed paper outcomes with exact decimals (`packages/shared/src/marketdata/decimal.ts`). The browser only colours what the server sends.
- **Colour.** The v6 milk-and-ink base stays (the owner said it was "50% good"). One action blue is added, plus the trading greens and reds and an amber for waiting. Tints are used only on icons and status chips.

## 8. What v8 removes or moves

- The 12-step "How a trade moves" explainer goes to Learn.
- Technical caveats move to one "About this data" page per area.
- Tabs inside tabs go away: an area has at most one row of filter chips; everything else is its own page.
- Duplicate counts (the same number in a tile, a tab badge and a panel title) appear once.

## 9. Risks and how they are handled

| Risk | Handling |
|---|---|
| Approve/Reject on cards changes how decisions are made | Same mutation, confirmation dialog and idempotency key as the decision page today (`DecideActions.tsx`); no new write path |
| Merging Signals, Decisions and Inbox loses a feature | Every old route still resolves; the Inbox (delivery state, Telegram) becomes a section of the signal page and Account |
| A new API route | Read-only, owner-scoped, `analytics:read`, server-side exact sums; contract, relay schema and tests added |
| Admin loses a deep screen | Every former screen stays reachable from Tools; the registry permission check is unchanged |
| Tests pinned to old names | Updated deliberately, never deleted; the browser sweeps (axe in light and dark, phone/tablet/desktop) must pass |

## 10. Build order and acceptance

1. Server daily P&L route, then the relay and its tests.
2. Trader: Today, Signals (cards and signal page), Trades, Results (calendar), Account menu.
3. Admin: Today, Review (cards and candidate page), Traders, Rules hub, Health hub, Tools hub.
4. Acceptance: every page fits about two screens; one main button per page; no code words on the main surface; all unit tests; browser sweeps in both themes; screenshots of every page for the owner.

## 11. Independent review (5 Dec 2026) and what changed

A separate reviewer checked this study against the code. Every finding below was verified in the code before it was accepted.

| # | Finding (verified) | Change to the design |
|---|---|---|
| 1 | The inbox approves with a **card fingerprint** (`apps/api/src/inboxOps.ts:51-53`) and refuses a stale card; the decision page uses a different write (`DecideActions.tsx`) that has no fingerprint and does not close the inbox item | A waiting card that has an inbox item approves through the **inbox write** (`useInboxAct`), exactly as the inbox does today. A pending decision with no inbox item opens its decision page (`DecideActions`). There is no new write path. |
| 2 | Only the inbox item carries the size (`permittedSize`: lots, max loss at stop, exposure, `src/bff/schemas.inbox.ts:12`) | Waiting cards are built from the inbox and show **lots and max loss** on the card and in the confirmation |
| 3 | Signal ≠ decision one-to-one: "Being evaluated" signals have no decision; non-QUALIFIED decisions are reject-only; approved ones can be cancelled | Filters: Waiting, Being evaluated, Approved, Rejected, Expired, All. Reject-only where the server allows only that. Cancel stays on the decision page. A "Decision history" link stays. |
| 4 | Approving does not place a paper order; that is a separate step (`detail/DecisionDetail.tsx:107`) | An approved card says "Place paper order" and opens the decision page where that step is |
| 5 | A day total could mix test and real money, partial and final, and silently skip missing values | The server route (built and tested, below) keeps **real and test money apart**, counts partial, missing and corrected outcomes per day, accepts an account, and computes the month summary itself |
| 6 | Colour-only calendar; one outlier day washes out the rest | Shade by rank within the month (quartiles) with a legend; each day has a +/− sign and a spoken name ("3 Jan: profit ₹1,240, 2 trades"); test-data days are drawn hatched, not coloured |
| 7 | Telegram capture, workers and backups have no fix button in the app; the kill switch is owner-tool only | The admin "Fix" list links to where to act, or says "needs the operator" |
| 8 | The review queue answers 404 for an admin who is not the feed admin; news/Apify approvals and the safety state were missing | Review is hidden (not "0") for such an admin; Today also lists source approvals, the kill switch and open alerts |
| 9 | Hiding codes must not hide warnings | "Contains test data" and stale-data warnings stay on the main page; "could not load" is never shown as 0 or "nothing waiting" |
| 10 | Strength exists only on a decision, with a real calibration status | Strength appears on the decision page with its real status, never on a list card |
| 11 | The inbox write refreshes `["decisions"]`, but the history is cached as `["decision-history"]` | The v8 refresh also invalidates `decision-history`, so Today, Signals and History agree |

Added from the review: a first-run checklist on trader Today (paper account, capital, risk policy, Telegram link); phone rules (one-column card actions, 44 px buttons); and explicit error, stale and expired states.

**Server route built:** `GET /analytics/daily-pnl?from&to[&accountId]` (`apps/api/src/userApi.ts`, `packages/database/src/stores/outcomeStore.ts` `dailyNetPnl`, relay `frontend/src/bff/schemas.dailyPnl.ts`). Proved on real PostgreSQL by `tests/integration/auth/dailyPnlApi.test.ts`:
- exact sums from the latest outcome version;
- a correction replaces the old version;
- test and real money are kept separate;
- each trader sees only their own data, and the account filter works;
- admins and bad dates are refused.
