# Phase 10, steps 42–43: automatic release, automatic paper trading, lot sizing and Telegram signals (28 November 2026)

The owner asked, in Telugu, on 28 November 2026:

1. Kite is connected but shows "verification needed".
2. A signal scoring above 85 should reach traders automatically, without an administrator's review.
3. The lots to buy should be suggested automatically from the signal's risk and the trader's capital.
4. A trader should be able to set "execute automatically above score X" instead of approving each time.
5. A trader should be able to connect WhatsApp or Telegram to receive signals, approve or reject them, and get profit updates.

The owner then chose, in this session:

- **Kite feed:** "My admin Kite". The market-data feed moves to the owner's own administrator connection at the next deploy.
- **Automatic release:** "Yes, 85 and above go automatically".
- **Automatic execution:** "Yes, paper only, trader sets it".
- **Channel:** "Telegram first".

**Status:** repository only. Migrations **0100** and **0101** have been applied to throwaway test databases only. `:3180` is unchanged and still runs `32cb2dd` with 100 migrations. Nothing has been pushed. Nothing is deployed until the owner types the deploy yes.

| Commit | What |
|---|---|
| `2ae7ea8` | The pipeline tick, the auto-release rule at the review gate and the trader's paper auto-execution rule (backend, migration 0100). |
| `2a63da8` | Their routes and screens; the signal strength on a decision page. |
| `b7d5241` | A defect in 0100, found before any deploy: the auto-execution rule's policy used the legacy settable setting (`twins.user_id`) instead of the authenticated binding. Fixed in place (0100 was never applied outside test databases). |
| `12e3248` | The trader Telegram bot: linking, signals with Approve / Reject, paper results (migration 0101). |

## 1. Kite "verification needed": what it means

This is not a fault.

- The Integration Hub shows **Verified** only once data has actually been received with the current credential.
- The owner's connection tested successfully at 17:02 UTC on 28 November, but no data has been fetched with it yet. 28 November is a Saturday, and the market reopens on Monday 30 November.
- A Kite session also ends every day at 06:00 IST (00:30 UTC). So **on Monday, after signing in to Kite again in the Hub, press Refresh**: the first bars received turn the status to Verified.
- The deploy also moves the feed owner to the owner's administrator account (`feed-owner`), as chosen.

## 2. A real gap found and closed: signals were never processed without "Scan now"

Research, evaluation and decisions ran only inside an opportunity (scan) job. The scheduler's opportunity enqueue is off, and only "Scan now" queued one, so the two live Telegram candidates expired unprocessed.

The worker now runs a **pipeline tick** every 60 seconds while the paper pipeline is on. It runs research on waiting candidates, then evaluation, decisions, approval requests and automatic execution. It never calls an outside provider. One run at a time per process.

## 3. Automatic release at 85 and above (step 42)

**Where:** administrator, Opportunities → "Automatic release" (beside the review queue).

- It is **off until the administrator saves a version**. The form starts at 85; saving needs a reason (10–300 characters) and the confirmation tick.
- With the rule on, a signal is released to traders without a manual review only when all of these hold:
  - its **strength** (the candidate's confidence strength, 0–100, the same number every evaluation records) is at or above the minimum;
  - its research is SUPPORTIVE or NEUTRAL;
  - it was not halted.
- Otherwise it waits for the administrator, exactly as before. A person's review always wins: a rejected signal is never released.
- Each release is recorded once, with the strength, the minimum and the rule version, and listed under "Released automatically".
- Each change is a new version, written against the version the administrator saw (a stale save is refused, 409). The records are append-only and audited.

**The strength is not a probability of profit, and it is not calibrated on real outcomes yet.** Every screen says so.

## 4. Lot sizing: already built, waiting for each trader's limits

Every decision is already sized for each trader from that trader's own capital and risk policy. Risk per trade is a percentage of capital; with the stop distance and the lot size, it gives the permitted lots. The maximum loss at the stop, gross exposure and the funds already committed to open positions (SZ-02) are also checked.

The decision page shows "Permitted size": lots, quantity and maximum loss at the stop.

**Nothing new was built for this.** It works as soon as a trader has a risk policy. Today **0 risk policies** exist on `:3180`, so nothing can be sized yet. Each trader sets theirs on Capital & Risk.

## 5. Automatic paper trading (step 42)

**Where:** trader, Capital & Risk → "Automatic paper trading". Settings shows the summary only, because Settings keeps no forms.

- **Off by default.** The trader sets a minimum strength (the form starts at 85) and a maximum number of automatic trades per IST day (1–20). Turning it on needs the trader's explicit acknowledgement that a strong signal can still lose.
- With it on, each pending, qualified, still-valid, sized decision at or above the minimum, within the daily limit, is:
  1. approved through **the same approval service as a click**, with every revalidation: risk policy, daily loss limit, kill switch and emergency policy. The approval's reason names the rule (`AUTO_RULE v<n>: strength S >= M`);
  2. executed through **the same paper execution request**, with every check again.
- A refusal at either step is recorded, and nothing is forced.
- **PAPER only, enforced by the database** (a rule with mode LIVE is refused by a constraint).
- The rule is the trader's own: forced row-level security, versioned, append-only and audited.

## 6. Telegram signals (step 43)

**Where:** trader, Capital & Risk → "Telegram signals". Settings shows the summary.

1. **The owner creates a bot** with @BotFather. It should be a bot of its own, not the message-intake one.
2. **The owner stores its token** with `trader-bot setup`. A hidden prompt in the owner's own terminal puts it in the Keychain; it is never typed in chat, logged or written to a file.
3. **The owner switches the bot on** with `trader-bot on --reason "…"`, then `up`. The bot runs inside the API, which is the only process holding secrets. It polls Telegram, so no public webhook is needed.
4. **The trader links their own chat.** They press "Link Telegram: get a code" and receive a one-time code: 10 minutes, used once, with only its hash stored. They open the bot from the link shown and press Start.
   - Only a **private chat** with the trader's own Telegram account is accepted.
   - Group chats, and wrong, used or expired codes, bind nothing. After 5 wrong codes a chat is ignored for an hour.
   - Relinking revokes the old link. `/stop` in the chat, or "Unlink Telegram", revokes it.
5. **Signals.** Each open approval request created after the link is sent once, with **"Approve and paper-trade"** and **"Reject"** buttons. They carry one single-use approval-link token, the same mechanism as the in-app inbox.
6. **A button press** is accepted only from the linked chat and the Telegram user who linked it. It goes through **the same inbox redemption** (the card fingerprint, so a changed signal is refused; single use) and **the same approval service**. After an approval, the same paper execution request runs. Replays and other chats change nothing.
7. **Results.** Each paper position opened after the link is reported when it opens and when it closes, with the realised result after costs.

**WhatsApp stays blocked.** It needs a Meta Business account and a public HTTPS webhook, which this machine does not have.

## 6a. Step 44 (28 November, after the owner's screenshots): the bot is connected in the Integration Hub; broken layouts fixed

The owner found three problems:
- text squeezed to one letter or one word per line on several screens;
- "verification" that never finished when connecting Telegram in admin;
- no guidance on which Apify actor to choose.

The fixes:

| What | Before | Now |
|---|---|---|
| **Telegram signals bot** | The token was set from the terminal (`trader-bot setup` / `on`), and the trader's screen said only "Not available yet". | <ul><li>**Integration Hub → Notifications → "Telegram signals bot (to traders)"**: paste the @BotFather token, test, turn on. The API starts the bot within 30 seconds and stops it when the connection is turned off; a rotated token restarts it.</li><li>Only the platform owner can connect it, and one connection serves every trader. A trader never sees this card.</li><li>The connection test asks Telegram who the bot is and whether a webhook blocks polling. It shows **Verified** when both answer, because no public web address is needed.</li><li>Migration **0102** adds one identifier-only lookup door. The terminal commands were removed.</li></ul> |
| **The "telegram signals" connection that kept asking for verification** | It is the older message-intake bot type, which can receive only through a public HTTPS webhook, so it could never be verified here. | Its Hub card now says it is **not needed** (the capture client already reads the channels) and points to the signals bot. The owner may disconnect it. |
| **Trader, Telegram signals** | "Not available yet." | Says who must act (the administrator, in the Hub), that automatic paper trading works anyway, and that WhatsApp needs a Meta Business account and a public web address. |
| **Apify** | A search box with no guidance. | "Which actor should I choose?" **None is needed for trading.** For news only: Apify's own Website Content Crawler (`apify/website-content-crawler`) on approved news pages, with a small budget. A button searches for it; nothing runs or is approved. |
| **Squeezed text** | Five layouts assumed a wide window: <ul><li>"How a trade moves": fixed 6 columns;</li><li>checklists: a 24 px icon column even when there is no icon;</li><li>key-value lists: wrapper elements broke the grid;</li><li>"Account facts": 260 px reserved inside a 340 px side panel;</li><li>a two-column fact block.</li></ul> | Each lays out by the width it actually has. An automatic scan of all 49 screens (15 trader, 34 administrator) flagged 18 squeezed page-and-width cases at 1100, 1280 and 1440 px before the fix. After it, on the final build at 1000, 1100, 1280, 1440 and 1920 px: **0 on trader screens**, and on administrator screens only 3 places that wrap but stay readable (a date on Message labels, a long list on Research, an engine line on Quant). |
| **"How a trade moves", Approval** | "Only a human approves; nothing proceeds on its own." | "A person approves: by a click, or by their own automatic rule (paper only). Nothing proceeds without one." |

**A defect found by the full regression and fixed before commit (step 44):** the supervisor's check left a database error unhandled. In the running API an unhandled rejection is fatal, so a short database outage could have stopped the API. Every failure is now caught and logged by class, and the bot that is running keeps running. This is proved in `traderBotHub.test.ts`.

**Regression for step 44 (head `b4f2011`, then that fix):**
- root unit 5 633 / 5 633, with no unhandled error after the fix;
- integration on a fresh database (103 migrations): 2 055 passed, 0 failed, 57 skipped;
- crash recovery 21 / 21;
- frontend unit 896 / 896;
- browser suite **1 284 / 1 284** (full run).

## 7. Tests (synthetic data; no message left this machine)

| Suite | Result |
|---|---|
| `tests/integration/distribution/autoRelease.test.ts` | 3/3. No rule: the candidate waits. An enabled rule at its strength releases it once, and it is distributed. Below the minimum or with ADVERSE research it waits. A rejected candidate is never released. Versions are consecutive, stale writes are refused, rows are append-only, the audit row exists. |
| `tests/integration/trading/autoExecution.test.ts` | 3/3. No rule, a disabled rule or a strength below the minimum: nothing happens. At the minimum: approved through the approval service and executed on paper, exactly once. The daily cap holds. The kill switch refuses and nothing is forced. Row-level security; LIVE refused by the database. |
| `tests/integration/auth/autoRulesApi.test.ts` | 3/3. Both routes: who may call them, closed bodies, a stale write refused with 409. The decision page carries the recorded strength. Its output is the browser stub fixture. |
| `tests/integration/telegram/traderBot.test.ts` | 4/4. Linking; the guarded records and row-level security. A signal is sent once, and Approve from the linked chat approves and paper-trades through the same services. Other chats and replays change nothing. Results are reported once each. Reject records its reason. `/stop` unlinks. |
| `tests/integration/auth/telegramLinkApi.test.ts` | 1/1. The bot off refuses a code. The bot on issues a code, at most 5 open. The chat id is never returned. Unlinking acts on the trader's own link only. |
| `tests/unit/api/traderBotApi.test.ts` | 4/4. Fixed host and refused redirects; the token never reaches an error. |
| Structural sweeps (`r2TenancySweep`, `userBinding`) | Green after the 0100 fix. The three Telegram doors are reviewed as identifier-only. |
| Screens (component tests and the browser specs `autoRules.spec.ts`, `telegramLink.spec.ts`) | Green. They found one real defect, now fixed: a saved confirmation disappeared when the card refreshed to the new version. |

### Full regression (28 November 2026, 18:14–19:20 UTC, head `12e3248`, then the fixes below)

| Suite | Result |
|---|---|
| Root unit | First run 5 628 passed, **1 failed**: the secret scan flagged the synthetic Telegram-shaped token in the new bot-client test. That test now uses the token already allow-listed for bot tests (`5e7cc7e`; nothing added to the allow-list). Rerun: **5 629 / 5 629**. |
| Integration (a fresh throwaway database, 102 migrations) | **2 053 passed, 0 failed**, 57 skipped (the same environment-gated skips as before). |
| Crash recovery | **21 / 21**. |
| Frontend unit | **894 / 894**. |
| Browser (full suite, spare ports 3170/4070) | **1 283 passed, 1 failed.** `roles.spec.ts` lists exactly the saves Capital & Risk may show (D5); it now also names the trader's own automatic-trading save. The new specs also left the stub's rules switched on for later files; they now reset it around each test (`db51f2e`). The affected specs were rerun in the suite's order: **14 / 14**. The full browser suite was not rerun end to end after this test-only fix. |

## 8. What the owner decides or does

1. **The deploy:** 0100 and 0101 (100 → 102 migrations), the feed owner moved to the owner's administrator Kite, the API, worker and web. This needs the owner's typed yes, and a verified backup and restore rehearsal come first.
2. **After the deploy:**
   - turn automatic release on at 85 (Opportunities);
   - on Monday, sign in to Kite again in the Hub and press Refresh;
   - each trader sets their risk policy, and if they want it, their automatic paper trading.
3. **For Telegram:** create the bot, run `trader-bot setup` in your own terminal, then `trader-bot on --reason "…"` and `up`.
