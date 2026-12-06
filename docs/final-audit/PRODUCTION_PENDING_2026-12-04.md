# TWINS: what is still pending before final production (honest status, 4 Dec 2026)

**Short answer: TWINS is not production-ready today.** The platform is running on the VPS (https://twins.theja.tech), isolated from Hermes, with off-host backups and audit
chains that verify. But in production it does not do its core job yet: there is no market data, so there is no research, no decisions and no paper trades.
Live trading is locked and stays locked; everything below is about the paper-trading platform.

Financial risk policy impact of everything in this report: NO CHANGE.

## A. Done in the repository, NOT deployed yet (needs your "yes, deploy")

Branch `feat/final-audit-completion` (worktree `.claude/worktrees/p5-step46`), **not committed yet**:
1. Market-feed and news schedules failed every minute in production (database permission, 42501). Fixed: migration 0108 + a separate restricted database role. Proven with tests.
2. Failures now raise an alert to your Telegram alerts bot instead of staying silent.
3. Alerts that were never delivered (the critical integrity alert, the capture-gap alert) are delivered once.
4. Opportunity scanner: was hard-coded off; now a normal switch `OPPORTUNITY_SCANNER` (still off).
5. Telegram session files narrowed to owner-only on the server.
6. The new interface: first complete browser run, 10 real defects fixed, and the warm premium redesign (screenshots in `screens/`).

Test evidence (fresh test database): root unit 5,993/5,993; integration 2,135 passed, 0 failed; frontend unit 1,173/1,173 plus the redesign's 226/226;
browser full suite 1,391/1,402 on the first run, all terminal specs 26/26 after the fixes; secret scan clean.

Deploy needs: one new database password generated ON the VPS, a release build, `deploy.sh` (backup first, migration 0108, roles, restart). Rollback is to release 222955dd.

## B. Blocking production: only you can do or decide these

| # | Item | Why it blocks | What is needed |
|---|---|---|---|
| 1 | Kite sign-in (daily, expires 06:00 IST) | No market data at all; expired since 3 Dec 15:18 UTC | You sign in each trading morning (after A is deployed, the reminder reaches you at 08:45 IST) |
| 2 | Market-data licence scope (OD-02) | Only your own account receives data and decisions; other traders get nothing | Decide from the Kite / exchange licence terms: you only, named co-holders, or a redistribution licence |
| 3 | RSS news licences | No news has ever been collected | Approve each source's licence in the app |
| 4 | Restore proof (OD-05) | Backups exist, but it is not confirmed that the decryption key and vault keys are kept off the server, and no full restore drill was run on the VPS | Confirm where you keep the keys; approve a restore drill |
| 5 | Shared sign-in limit (OD-03) | Caddy passes no visitor IP, so anyone can block sign-in for everyone | One Caddy change and a short restart that also touches the other sites |
| 6 | SIGNAL Telegram channel | No live signal since 30 Nov | Check the channel itself (it may simply not be posting) |
| 7 | Deploy approval for A | The fixes above are not live | Your yes |

## C. Important but not blocking a careful start

- **E-mail (SMTP) not configured:** password reset and Access Code e-mails cannot leave the server; Access Codes are handed over by hand.
- **Shared VPS resources:** container memory limits add up to more than the RAM; on-server builds grew the disk by 33.6 GB in a day. Cleanup needs your approval (OD-08).
- **New interface:** not deployed and not the default. Needs your review of the screenshots / preview, then an opt-in deploy with the classic interface kept as default (OD-11).
- **Switched off by your decisions:** all AI routes (Telegram AI-terms gate), the opportunity scanner, 5 research agents without a data source.
- **Capture-gap alert (T-7):** its cause is not confirmed; it needs a read of production data (not done: no SSH key was loaded, and a failed attempt can trigger the CrowdSec ban).
- **Repository:** public `main` is 195 commits behind; today's work is not committed; no push is approved.

## D. Scores (from the final audit, before today's fixes)

Repository about 57/100, live about 48/100: "advanced development, not production-ready". Today's work removes the biggest technical blocker (A.1) but the score
cannot honestly rise above that until B.1 to B.5 are done and A is deployed and observed working for at least one trading day.

## E. Suggested order

1. Approve commit, then deploy of A. 2. Sign in to Kite the next trading morning and watch one day of data. 3. Decide licence scope (B.2) and approve RSS sources (B.3).
4. Confirm key escrow and run a restore drill (B.4). 5. Caddy client-IP change in a quiet window (B.5). 6. Review the new interface and deploy it opt-in. 7. SMTP and cleanup.
