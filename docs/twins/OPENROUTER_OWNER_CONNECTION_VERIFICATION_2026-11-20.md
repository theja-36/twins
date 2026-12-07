# OpenRouter connection under the platform owner: verification report (20 November 2026)

**Result:** the platform owner's OpenRouter connection is the TWINS AI gateway, verified with real authenticated requests. Balanced routing is configured with every agent **switched off**. The $10 / $9 budget policy is in force, unchanged. **One open item:** the OpenRouter key's own credit limit is **$50 with no reset**, not the agreed $9 per month. Fix it at openrouter.ai before switching agents on.

All times UTC on `localhost:3300` (the persistent instance). Every fact below was read from the database, the API log or the AI gateway page. No API key was read, printed or logged at any point.

## 1. Requirements

| # | Requirement | Result | Evidence |
|---|---|---|---|
| 1 | Preserve RBAC and ownership | **Met** | No role, user or ownership record changed. ba0c06a5 is still a non-owner administrator (`twins_is_super_admin` = false); d7cb7484 is still the only platform owner. |
| 2 | Connect with the platform owner's account | **Met** | Owner signed in 21:11:22. Connection `449a5dac` created by d7cb7484 at 21:11:55: credential v1 stored sealed at 21:12:33, tested 21:12:35, enabled 21:12:38. |
| 3 | Real authenticated API request | **Met** | Two calls to OpenRouter's `GET /key` with the owner's key. First, Test connection at 21:12:35: accepted, 348 ms (`testrun d7ff4aae`). Second, Check key at 21:14:29 (`AI_KEY_CHECKED`): limit $50.00, no reset, remaining $50.00, used this month $0.00, not free tier. |
| 4 | Discover models and current prices | **Met** | Catalogue refreshed 21:12:49 (`AI_CATALOGUE_REFRESHED`): 457 models, complete, 0 delisted, 19 entries dropped as invalid ids. Prices come from the provider and are verified at 21:12 (section 3). |
| 5 | Gateway recognises the owner's connection | **Met** | The gateway door `twins_ai_gateway()` returns exactly one row: instance `449a5dac`, owner d7cb7484, ENABLED / AUTHENTICATED / CONNECTED, test ok, credential v1 sealed. ba0c06a5's connection `26cbc778` is not returned. `/admin/ai` shows "Connected". |
| 6 | Only the owner approves models, changes routing and AI budgets | **Met** | Database proof under the runtime role `twins_app`, every statement rolled back (section 4). The owner's real approvals and route changes are audited with actor d7cb7484. |
| 7 | The other administrator cannot change AI credentials or policies | **Met** | Bound as ba0c06a5, all four AI governance writes are refused. 0 rows of anyone else's credentials or OpenRouter connection can be read or changed. The connect guard refuses a non-owner OpenRouter connection (`openrouter_platform_owner_only`, integration test `aiGovernance.test.ts`). |
| 8 | No keys exposed, printed or logged | **Met** | 0 key-shaped strings and 0 bearer headers in the API, worker and frontend logs (current and previous). Also 0 in audit rows, integration events and the repository. Credential envelopes hold no plaintext key. |
| 9 | Keep ba0c06a5's connection until approved | **Met** | `26cbc778` is untouched: ENABLED / AUTHENTICATED, not disconnected. Removing it needs your explicit approval. |
| 10 | No unnecessary production changes | **Met** | Only the owner's connection steps, one key check, 3 model approvals and 11 route assignments (all switched off) were written. The budget policy was already correct, so it was not rewritten. |

## 2. Budget policy (unchanged, version 1)

| Setting | Value |
|---|---|
| Monthly total | $10.00 = **$9.00 inference ceiling** + $1.00 reserved for purchase fees and tax |
| Weekly / daily targets | $2.25 / $0.30 |
| Per-request ceiling | $0.02 default, $0.05 for complex tasks |
| Tokens per request | 6 000 in / 1 200 out |
| Requests at once | 3 |
| Expected OpenRouter key limit | $9.00 (**the actual key: $50.00, no reset**) |
| Data collection by providers | denied on every request |
| Spend so far | $0.00, 0 runs, 0 reservations |

Enforcement order inside the database: monthly hard stop, then weekly, daily, the agent's allowance, the request ceiling, then requests in flight. The $9 monthly hard stop applies whatever the key limit at OpenRouter is. The key limit is the second, provider-side backstop.

## 3. Balanced routing (configured, every agent switched off)

The three models approved by the platform owner (21:15:42, 21:16:33, 21:16:53) are the only approved models. Prices are per million tokens, from OpenRouter, verified 21:12:

| Role | Model | Input | Output | Context | Worst case per request* |
|---|---|---|---|---|---|
| Primary (DeepSeek Flash) | `deepseek/deepseek-v4-flash-0731` | $0.0443 | $0.3000 | 1 048 576 | $0.00025 |
| Fallback (Qwen Flash) | `qwen/qwen3.7-flash` | $0.0300 | $0.1300 | 1 000 000 | $0.00014 |
| Escalation (DeepSeek Pro) | `deepseek/deepseek-v4-pro` | $0.9000 | $1.5000 | 1 048 576 | $0.0033 |

\* for the Telegram extraction route's limits; every assigned model stays well under the $0.02 / $0.05 request ceilings.

The other candidates were scored lower on worst-case cost, as follows. Batch, free and specialised variants (vision, audio, coder, embeddings, guards) are excluded from recommendations.
- **DeepSeek Flash:** v4.1-flash-1017, v4-flash 0423, v4.1-flash.
- **Qwen Flash:** 3.5-flash, 3.8-flash, 3.6-flash.
- **DeepSeek Pro:** v4-pro-0813.
- **Gemini Flash Lite:** not approved, per the directive ("only if approved").

Routes applied at 21:17:24 (`AI_ROUTING_RECOMMENDATION_APPLIED`, enable false, 11 applied, 0 refused):

| Agent | Primary | If it fails | If quality is low | Monthly allowance |
|---|---|---|---|---|
| Telegram extraction | DeepSeek V4 Flash 0731 | Qwen3.7 Flash | DeepSeek V4 Pro | $1.50 |
| Signal classification | DeepSeek V4 Flash 0731 | Qwen3.7 Flash | DeepSeek V4 Pro | $0.75 |
| News classification | DeepSeek V4 Flash 0731 | Qwen3.7 Flash | DeepSeek V4 Pro | $0.75 |
| News summary and entities | DeepSeek V4 Flash 0731 | Qwen3.7 Flash | DeepSeek V4 Pro | $0.25 |
| Sentiment analysis | DeepSeek V4 Flash 0731 | none | none | $0.50 |
| Research synthesis (complex) | DeepSeek V4 Flash 0731 | DeepSeek V4 Pro | DeepSeek V4 Pro | $2.00 |
| Independent challenger (complex) | Qwen3.7 Flash | DeepSeek V4 Pro | DeepSeek V4 Pro | $1.00 |
| Options research explanation (complex) | DeepSeek V4 Flash 0731 | DeepSeek V4 Pro | DeepSeek V4 Pro | $0.75 |
| Learning explanations | DeepSeek V4 Flash 0731 | Qwen3.7 Flash | DeepSeek V4 Pro | $0.75 |
| Admin assistant | DeepSeek V4 Flash 0731 | DeepSeek V4 Pro | DeepSeek V4 Pro | $1.00 |
| Integration expert (complex) | DeepSeek V4 Flash 0731 | DeepSeek V4 Pro | none | $0.50 |

The four older categories (decision, event, market commentary, strategy) stay unassigned and off, at $0.25 each. Allowances are per-agent ceilings within the $9 monthly hard stop, not reservations.

Before the models were approved, the owner's account pressed "Apply recommended" 5 times (21:13:27–21:13:38). Each was refused for all 11 routes (no approved model), so nothing changed.

## 4. Permission proof (rolled back, nothing persisted)

Each identity was bound with `twins_bind_system_user`, then `SET LOCAL ROLE twins_app`, then `ROLLBACK`.

| Write | Other administrator (ba0c06a5) | Platform owner (d7cb7484) |
|---|---|---|
| Change the AI budget policy | Refused: "only the platform owner changes the AI budget policy" | Accepted (1 row, rolled back) |
| Approve a model | Refused: "only the platform owner approves or disables a model" | Accepted (1 row, rolled back) |
| Record a model price | Refused: "an administrator-entered price changes only by the platform owner" | Accepted (1 row, rolled back) |
| Change task routing | Refused: "only the platform owner changes task routing" | Accepted (1 row, rolled back) |
| Change another user's provider credentials | 0 rows reachable | 0 rows reachable |
| Change another user's OpenRouter connection | 0 rows reachable | 0 rows reachable |
| Read another user's credential rows | 0 | 0 |

The policy version, the approvals, the prices and the routes were identical before and after the proof.

## 5. What changed in the database during this verification

| When | Actor | Change |
|---|---|---|
| 21:11:22 | d7cb7484 | sign-in (one failed attempt at 21:11:11) |
| 21:11:55 – 21:12:38 | d7cb7484 | OpenRouter connection created, credential stored sealed, tested, enabled |
| 21:12:49 | d7cb7484 | model catalogue refreshed (457 models, prices) |
| 21:13:27 – 21:13:38 | d7cb7484 | 5 refused "Apply recommended" attempts (audit rows only) |
| 21:14:29 | d7cb7484 | key check (`ai_gateway_state` key facts, `AI_KEY_CHECKED`) |
| 21:15:42 – 21:16:53 | d7cb7484 | 3 models approved |
| 21:17:24 | d7cb7484 | 11 routes assigned, all switched off |

The key check, the approvals and the routing were done through the owner's session in the app's browser pane, at the owner's request. No migration, commit, push or restart happened after the 21:04 API restart (that restart was approved).

## 6. Open items (owner decisions)

1. **Set the key's credit limit to $9 with a monthly reset** at openrouter.ai → Keys (currently $50, no reset). Then press **Check key** on `/admin/ai`. The page reads "set $9.00 monthly at openrouter.ai" until it matches.
   - *21:19 update:* the owner reported the limit as set, but two key checks (21:20:06 and 21:20:57) still read **$50, no reset**, so the edited key is not the one TWINS uses.
   - Both TWINS connections were added by pasting a key (no "Sign in with OpenRouter" exchange in the API log). The owner's connection uses the key pasted at 21:12:33.
   - Fix: set the key that still shows a $50 limit to $9 monthly. Alternatively, rotate the owner's connection with **Sign in with OpenRouter** (it creates a key with a $9 limit pre-filled; then set the monthly reset) and revoke the pasted key.
   - *21:24 update:* after the owner edited the $50 key, a check at 21:21:59 still read $50. The check at 21:24:36 read **$9.00 limit, $9.00 remaining, $0 used, not free tier**, so OpenRouter took about two minutes to apply the change.
   - The reset is still **none**: the $9 is a lifetime cap on the key, not a monthly one. That is stricter than agreed. It never allows more than $9, but once used up the key stops until the limit is raised by hand.
   - For "$9 per month", set "reset limit" to **Monthly** on that key at openrouter.ai, then press Check key.
   - *21:28 update:* the owner reported setting the reset to monthly. Checks at 21:26:18 and 21:28:33 (more than three minutes later) still read **$9 limit, reset none**.
   - OpenRouter's documentation (GET /key) gives `limit_reset` as a lowercase string such as `"monthly"`, with `null` meaning "never resets". TWINS accepts any lowercase value, so OpenRouter is returning `null` for this key.
   - Either the reset was saved on another key or not saved, or OpenRouter records it only in its newer per-key `budgets` list (`reset_interval`), which TWINS does not read yet.
   - The $9 cap itself is confirmed. This affects only whether it refills each month.
2. **Switch the agents on** (Routing → Apply recommended with "Switch the agents on" ticked, or per route). This starts real spend within the $9 policy. Recommended only after item 1.
3. **Remove ba0c06a5's OpenRouter connection** (`26cbc778`, created 17:14). It is no longer used by the gateway and is only kept on your instruction. Its key also lives in your OpenRouter account and can be revoked there.
