# TWINS completion report (5 Dec 2026)

Everything is built and tested on this Mac. Nothing is committed or deployed. The owner's rule is "ask me before deploying".

## Left for you

1. **Kite sign-in** each trading morning, on the admin page `/integrations/kite/sign-in` (one button). An alert the evening before reminds you.
2. **Telegram:**
   - Check that the signal channel still posts. An alert fires after 6 quiet trading hours.
   - Sign in to Telegram once on the server, so TWINS can import 1–2 years of channel history.
3. **SMTP:** four values, `TWINS_SMTP_HOST`, `TWINS_SMTP_USER`, `TWINS_SMTP_PASSWORD` and `TWINS_MAIL_FROM` (see `docs/ops/EMAIL_SMTP.md`).
4. **RSS licences:** approve each source in the app. Collection then starts on its own.
5. **Option price history (optional):** scoring old option calls needs licensed premium bars. Without them, index and stock calls are still scored.
6. **Deploy yes.**

## What was built for the 5 Dec requests

### Admin: fewer, clearer screens
- Every admin screen was audited (`ADMIN_SCREEN_AUDIT.md`). Screens and cards that were not needed were removed or merged.
- The menu is now: Home, Signals sent, Traders, Connections, System health, Settings.
- **Connections:** one card per service (Kite, Telegram, OpenRouter, SMTP, RSS). Each card shows its status and has one clear button.

### Trader: simpler screens
- The menu is now: Dashboard, Signals, Positions, Results, Account.
- Brokers and Live orders sit under Account.

### Signals of 75 and over go to traders automatically
- A signal scoring 75 or more is sent to traders with no admin approval.
- Below 75, it is held. The admin can still use "Release anyway".
- "Signals sent" lists what was sent, what was held and why.

### Telegram history learning
1. **Import:** a channel's 1–2 year history is imported and its calls are decoded.
2. **Evaluate:** each call is checked against real price bars. Prices are never invented.
3. **Learn rules:** TWINS learns which kinds of calls worked. Rules are tested on later data before they are used.
4. **Find opportunities:** those rules find independent opportunities, which follow the same research, gate and distribution path.
5. **Track record:** the evaluated history now becomes the channel's track record (trust tier) on its own, so its live calls are scored with that evidence.
6. **Channel playbook (owner only):** the platform owner can switch on "Use this channel's measured playbook". It needs at least 30 measured calls and is checked on later calls.

### Agents tested end to end with dummy data
Full report: `E2E_AGENT_TEST_2026-12-05.md`. All 13 stages pass.

- **Research agents:**
  - With every data source supplied, all 13 agents run and complete.
  - With today's real sources only, 8 complete. The other 5 say "no source" with their reason; none passes silently.
- **Measured channel:** a call from a channel with a measured record scored **77.1** and went to traders automatically.
- **Channel with no history:** the same call scored **73** and was held.
- **Trader policy:** a trader whose policy allows only BANKNIFTY did not receive a NIFTY call.
- **Paper trades:** filled, hit their target or stop, and closed. P&L and learning updated.
- **Kill switch:** stops every step.
- **No outside calls:** no live order and no outside call was made.

6 Dec, after the owner's preview: pages are now up to 1,560 px wide, so wide screens no longer have empty sides. A quiet background was added: a faint dot grid that drifts slowly and two soft glows. It is pure CSS, uses the theme tokens, and stops when "reduce motion" is set. Lint, 413 frontend unit tests and 33 of 33 browser tests pass after the change.

Earlier today (still in place): the new Kite/Console-style interface, per-trader live trading on the trader's own broker (master switch off), and the platform gaps.

## Tests

| Suite | Result |
|---|---|
| TypeScript and ESLint (root and frontend) | 0 errors |
| Root unit tests | 456 files, 6,123 passed |
| Frontend unit tests | 62 files, 413 passed |
| Browser tests (accessibility, security headers, page access, workflows) | 33 of 33 |
| End-to-end agent test (fresh PostgreSQL 16) | 13 of 13 |
| Full integration suite (fresh PostgreSQL 16, all 116 migrations, 6 Dec) | 224 files, 2,176 passed, 0 failed (58 skipped by design) |

The first re-run on 6 Dec had one failure, in the end-to-end test's track-record stage. The cause was in the test itself: it picked a random option strike that could reach about 1.1 million. The message reader correctly refuses a 7-digit strike, so roughly 1 run in 9 failed. The test now stays at or below 988,400, and no product code changed. The re-run after the fix is fully green.

## Deploy steps (only after your yes)
1. Commit, then take a backup.
2. Apply migrations 0108 to 0115.
3. Re-run the role scripts.
4. Release the API, worker, scheduler and web.
5. Check Live system.

Live trading stays off until you approve the master switch separately.
