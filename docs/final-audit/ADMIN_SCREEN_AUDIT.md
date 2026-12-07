# Admin screen audit (5 Dec 2026)

**Why:** the owner's feedback: "Admin has too many confusing screens and cards. Connections are not done properly. Keep a screen only if it is needed."

**Changed today:** signals scoring 75 or more now reach traders by themselves. The review queue is no longer a daily task.

**How this was done:** read from the code (`frontend/src/nav/registry.ts`, `src/shell/nav.ts`, `src/screens/index.ts` and every file in `src/screens/admin`), not in a browser.

**One test for every screen and card:** does an owner running a signal desk need it every day, now and then, or never?

**Rules:**

- Removing something only takes away its screen, its card and its menu entry.
- Every API route, every write and every safety control stays on the server.
- Every confirmation dialog stays, including "This may cost money".
- Idempotency keys, `expectedVersion` and the owner-only checks stay.

## The admin menu

**Before:** 10 places in two groups.
- Dashboard, Live system, Review, Traders, Rules, Connections.
- Under "Intelligence": Market, Research, AI agents, System.

**After:** 6 places, used daily.

| # | Menu item | Opens | What it answers |
|---|---|---|---|
| 1 | **Home** | `/admin/operations` | What needs me today? Key figures, how signals move, safety switches, people and approvals waiting. |
| 2 | **Signals sent** | `/opportunities` | What reached each trader, what was held back and why. You can also release a candidate below 75 by hand (optional). |
| 3 | **Traders** | `/admin/traders` | People, Access Codes, limits. "People & access" is a tab. |
| 4 | **Connections** | `/integrations` | Five cards: Kite, Telegram, AI provider, e-mail, news and RSS. Each card has one button that starts its connect flow. |
| 5 | **System health** | `/admin/observability` | Every background job and whether it works. One tab for each operations report. |
| 6 | **Settings** | `/account` | Your sign-in, your devices and the theme. Below that, a **Tools** list: Rules and policies, AI agents, Signal history, Market intelligence, Research lab, Audit log. |

**Deep tools still have their own pages.** You reach them from Settings → Tools or from Connections → "Deeper pages". Each page has its own heading and purpose line. The menu item they belong to stays highlighted.

## Every screen, section and card

Verdicts: **KEEP**, **MERGE INTO x**, **REMOVE** (the screen goes, the API stays) and **MOVE** (out of the menu, to a labelled secondary page).

### Home area (was Dashboard)

| Screen / card | Job for the owner | Verdict | Reason |
|---|---|---|---|
| `/admin/operations` status line | Is anything wrong? | KEEP | One sentence. It now shows problems first, no longer the review count. |
| Key figures band | The day's numbers | KEEP | "Waiting for review" is renamed "Held below 75 (optional)". |
| How signals are moving (6-step flow) | Is the pipeline flowing? | KEEP | Step 4 now reads "Score 75+". Step 5 links to Signals sent. |
| Needs you | Problems, worst first | KEEP | This is the reason the page exists. |
| Safety switches | Kill switch, trading, intake | KEEP | A safety control. It is read-only here. |
| Waiting for your review (newest 5) | Daily approvals | REMOVE | No longer a daily task. The held list lives on Signals sent. |
| People and approvals | Account requests, source approvals | KEEP | Requests that wait for the owner. The approvals link now opens Connections. |
| Platform reports table (10 rows) | Opens each ops report | REMOVE | It repeated the tab strip. The reports are tabs on System health. |
| "Open review" primary button | Opens the queue | REMOVE | No longer the main action. The page keeps "Refresh" only. |
| Dashboard tab strip (12 tabs) | Section navigation | MOVE to System health | Home has no tabs now. |
| `/admin/system`, `/admin/alerts`, `/alerts` | Old addresses | KEEP | They are aliases, so old links still work. |

### System health area (was Live system plus the ops sections)

| Screen | Job | Verdict | Reason |
|---|---|---|---|
| `/admin/observability` Live system | Is every job working? | KEEP, renamed **System health** | This is the health page. |
| `?s=alerts`, `services`, `workers`, `scheduler`, `providers`, `capture`, `spend`, `backups`, `audit` | Each operations report | KEEP as tabs on System health | Needed when something is red. Out of Home. |
| `?s=status` Platform status | A component table | MERGE INTO Background jobs | It repeated the jobs list. It has no tab now, but its address still opens. |

### Signals sent (was Review)

| Screen / card | Job | Verdict | Reason |
|---|---|---|---|
| `/opportunities` review queue | Approve each signal | KEEP as an **optional manual release** ("Held below 75: release by hand") | Signals of 75+ go out automatically. The queue is kept for signals below the threshold. Approve and reject still ask for confirmation, and a review is still final. |
| The page's "what was sent and held back" | Did traders get what I expect? | MERGE `/admin/distribution` INTO `/opportunities` | This is now the page's first block: why signals were held back, and what reached each trader. Moving a signal to another trader stays here. |
| Key figures: "From Telegram", "From the scanner", "Your ideas" | Breakdown of the queue | REMOVE | Noise on a page that is no longer daily. |
| Candidates, Scan now, Your ideas, Auto-release tabs | Occasional tools | KEEP as tabs | Auto-release is the 75 rule itself. The other three are used now and then. |
| Recently reviewed | Your past decisions | KEEP | It is folded below the queue. |
| `/admin/distribution` | Old address | KEEP | It now opens Signals sent. It was taken out of the Rules tabs. |
| `/opportunities/[id]` CandidatePage | One candidate's evidence | KEEP | The back link now reads "Signals sent". |
| `/research` and `/research/[id]` | Research packages | MOVE to Settings → Research lab | Detail behind a candidate. Not daily. |

### Traders

| Screen | Job | Verdict | Reason |
|---|---|---|---|
| `/admin/traders` (requests, list, groups, trader page, Access Code) | Managing people | KEEP | This is daily work. |
| `/admin/users` People & access | Every account and the admin invitations | KEEP as a tab | Owner-only parts stay gated. |

### Connections

| Screen / card | Job | Verdict | Reason |
|---|---|---|---|
| `/integrations` key figures band | Counts of connections | REMOVE | Each card now carries its own status. |
| "Needs you", hub panel, "Every account's connections" | Managing every connection and its key | MOVE to `/integrations?view=all` ("All connections and keys") | The full hub is still there, one click away. It is not the first screen any more. |
| **New: five connection cards** | Connecting things | NEW | One card for each connection the owner makes. Each card has a status chip, one purpose line, its last activity and one primary button. See the cards table below. |
| `/integrations/kite/sign-in` | The daily Kite sign-in | KEEP | Every reminder links to it. The Kite card uses the same login-start flow. |
| `/admin/news-approvals` Approvals | Licences, paid actors, website rules | KEEP as a secondary page | Licences can also be approved on the News card. Actors and website rules need this page. |
| `/admin/data-sources` Data sources | Is data arriving? Collect or crawl now | KEEP as a secondary page, renamed "Incoming data" | Collect and crawl stay behind the "This may cost money" dialog. |
| `/providers` Data providers | Is each market-data source real, delayed or test data? | KEEP as a secondary page, renamed "Market-data feeds" | The data-honesty labels live here. |
| Section tab strip (Connections, Providers, Data sources, Approvals) | Navigation | REMOVE | Replaced by the "Deeper pages" list and a back link on each secondary page. |
| `/admin/experts` Integration Experts | Switch the AI diagnosis helpers on or off | REMOVE (screen and registry entry) | Developer-facing and rarely used. The switch and its API stay. |
| `/admin/marketplace` Marketplace review | Approve open-source module versions | REMOVE (screen and registry entry) | Developer-only, with no module in daily use. The approve and revoke API stays. |
| `/admin/datasets` Platform datasets | Shared reference data, read-only | MERGE INTO `/quant/data` | It repeated the data centre. |
| `/quant/options` Options coverage | Options data held, read-only | MERGE INTO `/quant/data` | The same kind of read-only research data. |
| `/quant/data` Data centre | Research data | KEEP as a secondary page, renamed "Research data" | It now holds the shared datasets and the options coverage too. |

### Settings (was System) and its Tools

| Screen | Job | Verdict | Reason |
|---|---|---|---|
| `/account` Your account | Sign-in, devices, theme | KEEP, renamed **Settings** | It now ends with the Tools list. |
| `/admin/audit` Audit log | Who changed what | KEEP as a tab and a tool | Read-only. The hash chain is unchanged. |
| `/strategies`, `/admin/emergency-policy`, `/admin/management-policy` | Playbooks and the two safety policies | MOVE to Settings → "Rules and policies" | Changed rarely. Policy writes keep `expectedVersion` and the owner-only check. |
| `/strategies/[id]` StrategyPage | One playbook | KEEP | Read-only. |
| `/admin/ai` AI agents (agents, models, budget, spend) | The AI budget and routes | MOVE to Settings → "AI agents" | The AI card on Connections links straight to its Budget tab. |
| `/market`, `/channels`, `/quant/signals`, `/quant/knowledge`, `/admin/message-labels` | Market intelligence and Telegram channel management | MOVE to Settings → "Market intelligence" | Not daily. The Telegram card links to "Manage channels". |
| `/research`, `/quant`, `/quant/validation`, `/quant/opportunities`, `/quant/learning`, `/quant/alerts` | Research lab | MOVE to Settings → "Research lab" | Research only, nothing here trades. |

## The connection cards

Every card has:
- a status chip;
- one line on what it is for;
- its last activity;
- one primary button.

A read that fails shows "Could not be read". It never shows zero and never shows "not connected".

| Card | Status from | Last activity | Primary button and its flow | Works against the e2e stub |
|---|---|---|---|---|
| **Kite (market data, read-only)** | `GET /integrations/kite/sign-in` | When the session ends (06:00 IST on a date), last market data | **Sign in on Zerodha**: `POST` to the login-start path the server names, then the browser goes to Zerodha's own page. "Set up Kite" opens All connections when there is no Kite connection, or more than one. | Yes. The test intercepts `kite.zerodha.com`. |
| **Telegram** | `GET /integrations/telegram/channels` (capture account state, channels, newest message) | Account last seen, channels followed, last message | **Add a channel**: a dialog with the channel and whether it posts signals or news, then `POST /integrations/telegram/channels` (`useTelegramAdd`). "Manage channels" opens `/channels`. The Telegram account itself signs in on the server; the card says so. | Yes |
| **AI provider (OpenRouter)** | `GET /admin/ai/overview` | Budget used this month, last key check | **Connect OpenRouter** (or "Finish the connection"): create the instance, store the key (write-only, with an idempotency key), then test it. "Turn on" comes in a second dialog with "This may cost money". Owner only; anyone else is told so. | Yes: create, key, test, turn on, then "Connected". |
| **E-mail (SMTP)** | `GET /api/auth/capabilities` (`emailDelivery`, `emailOutbox`) | Delivery mode | No button: there is no test-send route. The card lists the four values to set: `TWINS_SMTP_HOST`, `TWINS_SMTP_USER`, `TWINS_SMTP_PASSWORD`, `TWINS_MAIL_FROM`. | Yes, it renders. The stub reports the local outbox. |
| **News and RSS sources** | `GET /admin/news-approvals`, `GET /news/sources` | Sources collecting, last collected, approvals waiting | **Approve** or **Reject** each waiting request inline. This is the same dialog and route as the Approvals page; a website-terms approval still needs the terms text. | It renders. The stub has no pending approval for the admin, so the inline approval has no browser test. |

## Removed or renamed: what tests and fixtures changed

- **`e2e/fixtures/routeAccess.json`:** removed `/admin/experts`, `/admin/marketplace`, `/admin/datasets` and `/quant/options`.
- **`src/nav/registry.test.ts`:** the screen-id list and the Research workspace titles changed to match.
- **`e2e/workflows.spec.ts`:**
  - Menu labels: "Live system" is now "System health", and "Review" is now "Signals sent".
  - Headings follow: "System health" and "Signals sent".
  - New tests: the six-item menu and Settings → Tools; the Connections cards with the Telegram add and OpenRouter connect flows; the Kite card's button going to Zerodha.
- **Test ids kept:** `review-card`, `review-done`, `kpi-review`, `flow-*`, `sys-*`, `hub-*`, `kite-sign-in` and `kite-session-ends`.
- **New test ids:** `conn-kite`, `conn-telegram`, `conn-ai`, `conn-email`, `conn-news`, `conn-kite-ends` and `settings-tools`.

## Added later on 5 Dec 2026

- **Signals sent** opens with the automatic-release rule as one line ("Automatic release ON: score ≥ 75 (platform default)"), then **Sent automatically** (each release with its score label, time and rule) and **Held back** (each candidate with the server's reason, for example "held back (score 74 < 75)", and **Release anyway**, the existing final APPROVED review behind its confirmation). Test ids: `auto-release-banner`, `sent-auto`, `kpi-sent-auto`, `held-back`, `held-reason`.
- **Auto-release** reads the rule in force (`effective`: the owner's version, or the platform default ON at 75). The field reads "Minimum strength (75 or more is sent automatically)"; a strength, never a probability. Saving stays owner-only with `expectedVersion`.
- **Signal history** (`/admin/signal-history`, registry id 52, hidden from the menu, listed under Settings → Tools and linked from the Telegram card): imports with the Telegram sign-in banner, Start import (1 or 2 years) and Cancel; Evaluate and performance by dimension; market-data needs, Fetch (feed owner) and file upload; learned rule sets with Learn, Activate (platform owner, with a note) and Retire.

