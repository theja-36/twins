# R4 Telegram connectivity (R4-G)

**Status: IMPLEMENTED · CREDENTIAL_BLOCKED.** No real `getMe` and no real webhook delivery is recorded for R4. Verifying delivery needs the owner's explicit authorisation and a controlled, approved test chat. No message was sent.

## 1. Architecture (unchanged; no second pipeline)

Telegram update → HTTPS webhook (`POST /webhooks/telegram/c/:ref`, 1 MB body limit):
1. Constant-time secret check of `X-Telegram-Bot-Api-Secret-Token`.
2. Approved-chat check (the connection's `chat_ids`).
3. `telegram_webhook_updates` (one row per verified update id per connection, written only by a definer function) dedupes by `update_id`.
4. Durable intake outbox (`telegram_intake_outbox`), acknowledged only after it is durable.
5. Worker (outbox reconciler) → existing Telegram ingestion → immutable evidence ledger (UNTRUSTED evidence) → signals.

Edited messages become revisions (`revisionId`), not new messages. Redelivery of the same `update_id` is a no-op.

## 2. Checked against the Bot API page (2026-11-15)

| Item | Documented | TWINS |
|---|---|---|
| `getMe` | Returns the bot user | Hub test: proves the token ONLY (`receivingData: null`) |
| Webhook transport | HTTPS on 443/80/88/8443 | `setWebhook` refuses a non-https URL locally |
| `secret_token` | 1–256 of `[A-Za-z0-9_-]`, echoed in `X-Telegram-Bot-Api-Secret-Token` | Same pattern enforced; write-only secret; constant-time comparison |
| Retries | Telegram retries a non-2xx delivery "a reasonable amount of attempts" | The webhook acknowledges only after the update is durable, so a retry is a dedupe hit, not a loss |
| Storage of undelivered updates | At most 24 h | Capture-gap alert rule (existing) |
| `update_id` | Increasing; random after a week of silence | Dedupe key only, never an ordering assumption |
| Edited messages | `edited_message`, `edited_channel_post` | Revisions (`telegramRevisions.ts`) |
| getUpdates with a webhook | Does not work | Not used |

R4 changed only the response reader: the 1 MB cap is now enforced while streaming.

## 3. Real verification (Gate B), when authorised

| Step | Check | What it proves | Cost |
|---|---|---|---|
| 1 | `telegram.getMe` | the bot token is valid | free |
| 2 | `telegram.webhookInfo` | whether a webhook is set, the pending count and the last error time (the URL is not printed) | free |
| 3 | A message from the owner in an APPROVED test chat to a webhook on an HTTPS endpoint the owner controls | delivery, secret verification, dedupe and outbox, end to end | free; requires a deployed HTTPS endpoint, so **not possible locally without exposing a port**, and out of R4's scope (no staging contact) |

**Credential checklist.**
1. A bot from @BotFather.
2. The owner's test chat id.
3. Export `TWINS_VERIFY_TELEGRAM_BOT_TOKEN`.
4. Run steps 1–2 with `--authorise-read-only`.
5. Step 3 needs a separate authorisation and a deployment change: documented, not done.
