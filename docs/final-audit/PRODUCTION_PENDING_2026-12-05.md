# TWINS: what is still pending before final production (5 Dec 2026)

**Short answer: TWINS is still not production-ready.** Nothing below was deployed or committed. The production facts in section B were last checked on 4 Dec. They were **not re-checked today**: this session has no server (SSH) access, and a failed attempt can trigger the CrowdSec ban. Live trading is locked and stays locked. Financial risk policy impact of everything here: NO CHANGE.

## A. Done in the repository, not deployed (needs your "yes, deploy")

Branch `feat/final-audit-completion` (worktree `.claude/worktrees/p5-step46`), **not committed**.

**From 4 Dec (unchanged):**
- Market-feed and news schedules fixed (migration 0108 plus a restricted database role).
- Failures now raise alerts, and undelivered alerts are re-armed.
- The scanner switch.
- Telegram file permissions.

**New today, the v8 interface** (design and its independent review: `docs/final-audit/UX_STUDY_V8.md`):
1. **Trader panel: Today · Signals · My trades · Results · Account.**
   - The three places for one yes/no (Signals, Decisions, Inbox) are now one.
   - Waiting signals are cards showing the lots and the most you can lose.
   - Approve and Reject use the existing inbox path, unchanged: confirmation, fingerprint check, reason required for reject.
2. **P&L calendar:** green and red in four shades, test-data days hatched, with + and − signs and spoken labels. It uses a new **read-only server route**, `GET /analytics/daily-pnl`, which:
   - sums exactly in the database;
   - keeps real and test money apart;
   - takes only the latest corrected version of each outcome;
   - shows each trader only their own data.
   It is proven on a real PostgreSQL database.
3. **Admin Dashboard:** "Waiting for your review", "Needs attention" (each line says where to act, or that it needs the operator), "People and approvals", then the platform's ten sections as colour-coded cards. Each card opens its own page.
4. **Clean-up across every page:** long lists show 10 rows, reference panels fold, figures never clip, and repeated chips are gone.

**Test evidence today:**
- Frontend unit: 1,175 / 1,175.
- Relay (BFF): 317 / 317.
- New integration test: `tests/integration/auth/dailyPnlApi.test.ts`, 2 / 2.
- Browser specs: all pass; see section F.

**Deploying needs:**
- A release build.
- `deploy.sh`: backup first, migration 0108, roles, restart.
- No new migration for v8: the daily P&L route reads existing tables.
- Rollback: release 222955dd.

## B. Blocking production: only you can do or decide these (as of 4 Dec, not re-checked)

| # | Item | Why it blocks | What is needed |
|---|---|---|---|
| 1 | Kite sign-in (daily, expires 06:00 IST) | No market data, so no research, decisions or paper trades. Expired since 3 Dec 15:18 UTC | You sign in each trading morning |
| 2 | Market-data licence scope | Without a decision, only your own account may receive data and decisions | Decide from the Kite / exchange terms: you only, named co-holders, or a redistribution licence |
| 3 | RSS news licences | No news has ever been collected | Approve each source's licence in the app |
| 4 | Restore proof | Not confirmed that the decryption and vault keys are kept off the server; no full restore drill on the VPS | Tell me where the keys are kept; approve a restore drill |
| 5 | Shared sign-in limit | Caddy passes no visitor IP, so anyone can block sign-in for everyone | One Caddy change and a short restart that also touches the other sites |
| 6 | SIGNAL Telegram channel | No live signal since 30 Nov | Check whether the channel is still posting |
| 7 | Commit and deploy approval | None of section A is live | Your yes to commit, then your yes to deploy |

## C. Important, not blocking a careful start

- **E-mail (SMTP) not configured:** Access Codes and password resets are handed over by hand.
- **VPS resources:** container memory limits add up to more than the RAM, and builds grew the disk quickly. Cleanup needs your approval.
- **This Mac's disk is nearly full** (about 3.6 GB free). Builds and tests here start failing below about 2 GB.
- **The new interface (v8):** not deployed and not the default. It needs your review in the preview, then an opt-in deploy with the classic interface kept.
- **Off by your decisions:** AI routes (Telegram AI-terms gate), the opportunity scanner, and 5 research agents without a data source.
- **Capture-gap alert (T-7):** cause not confirmed. It needs a read of production data.
- **Repository:** public `main` is far behind, today's work is not committed, and no push is approved.

## D. Honest score

From the final audit: repository about 57/100, live about 48/100. The interface work improves usability, not the production blockers. The score cannot honestly rise much until:
- B.1 to B.5 are done;
- section A is deployed;
- one full trading day runs with real data.

## E. Suggested order

1. Review v8 in the preview, then approve the commit.
2. Approve the deploy of section A, with the new interface opt-in.
3. Sign in to Kite the next trading morning and watch one day of data.
4. Decide the licence scope and approve the RSS sources.
5. Confirm key storage and run a restore drill.
6. Make the Caddy visitor-IP change in a quiet window.
7. Set up SMTP and the VPS cleanup.

## F. Browser checks for v8

Run on the production build, in Chrome, against the stub backend:
- **Accessibility sweeps (every terminal route):** no sideways scroll and no axe WCAG 2.2 AA violation, for ADMIN and TRADER at 1440×900, 768×1024 and 375×812, plus a dark-theme sweep for both roles. All pass.
- **Other specs:** trader workflows, the per-route permission sweep, the theme switch, sign-in and onboarding. All pass.

Defects found and fixed on the way:
- the count bubble on a selected tab had too little contrast;
- the signal cards' spoken name didn't match their text;
- the Signals page scrolled 6 px sideways on phones;
- the calendar asked the server twice and briefly showed an empty month while the account loaded.
