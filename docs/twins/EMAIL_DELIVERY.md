# E-mail delivery (SMTP) — setup, reliability and domain checklist

*Owner directive of 25 Nov 2026, "Remaining tasks", Section 5. Code: `apps/api/src/mail/` (one mail system: the D36 transport, now wrapped by a delivery layer). Nothing here has sent a real e-mail: every test runs against a local mock SMTP server or an in-memory transport.*

## 1. What TWINS sends

| Workflow | Category (band colour) | Trigger | Carries a secret? |
|---|---|---|---|
| Administrator e-mail confirmation code | Security (amber) | administrator request | 6-digit code, 10 minutes, once |
| Password reset | Password reset (violet) | "Forgot password?" (administrators only) | reset link; the token sits in the URL **fragment** (never sent to a server), 30 minutes, once |
| Password changed | Security (amber) | after a change or reset | no |
| Administrator account active / invitation | Account (blue) | owner approval or pre-authorization | Admin ID only |
| Trader created / approved / new Access Code | Account (blue); a reissue is Security | Trader Management | Admin ID + Trader ID; the **Access Code only where allowed (section 3)** |
| Account suspended / reactivated (new) | Security / Account | an administrator changes the active state | no |
| Request declined / duplicate request | Account (blue) | request decisions | no |
| System notice (new) | System (slate) | available to the server for important platform notices (e.g. delivery failing) | never |

Every message has a plain-text part and a responsive HTML part (`templates.ts`): white card on #F8FAFC, the TWINS mark, one category band, facts in a table, at most one button with the full URL printed under it, and the footer "No live trading is available". No remote image, font, script or tracking pixel; every value is HTML-escaped; only http(s) links can be drawn.

## 2. Reliability (`delivery.ts`)

- **Status tracking:** every message gets an id and a status: `SENDING`, `SENT`, `RETRYING`, `DEAD_LETTER`, `RATE_LIMITED`, `DUPLICATE`, with attempts and the last error (SMTP step + code only).
- **Retry:** only transient failures (connection, timeout, TLS handshake, any 4xx). Bounded exponential backoff with ±20 % jitter: 5 s, 15 s, 45 s, 135 s (5 attempts, about 3.5 minutes); never above 5 minutes per wait.
- **Permanent failures go straight to the dead-letter list:** 5xx replies (550 unknown recipient, 535 refused credentials, 554 refused message), STARTTLS/AUTH not offered, invalid message.
- **Idempotency:** the same message (or the same explicit key, e.g. one Access Code e-mail) within 15 minutes is one delivery; a double click never sends a second copy.
- **Rate limits:** 30 messages a minute for the server, 6 per recipient per 10 minutes (on top of the auth service's own limits on reset requests).
- **Secrets:** a body is held in memory only while its delivery is pending and dropped when it is sent or dead-lettered; never written to disk, a log, an event or the status. A restart forgets pending retries: the person asks again (a new code or link), which is the safe outcome for one-time secrets.
- **Monitoring:** `GET /admin/observability` now includes `mail`: transport, whether Access Codes go by e-mail, counters, queue depth, retry schedule, the latest 20 deliveries and dead letters — **without recipient, subject or body**. Logs: `api.mail.sent`, `api.mail.retry_scheduled`, `api.mail.dead_letter`, `api.mail.rate_limited`, `api.mail.duplicate_suppressed` (id, category, attempt, SMTP step/code only).
- **Bounces:** a refusal during the SMTP conversation (5xx at RCPT or DATA) is handled as above. **Asynchronous bounces** (a provider's webhook after acceptance) are **not implemented**: they need the chosen provider's webhook and signing secret; add them once a provider is chosen.
- **Callers:** Trader Management reports `sent`, `queued` (retrying) or failed honestly, and says whether the Access Code itself was in the e-mail.

## 3. Access Codes and e-mail

The administrator always sees a new Access Code once, on screen, with a copy button (D52). Whether the trader's e-mail **also** carries the code:

| Transport | Default | Change it with |
|---|---|---|
| `outbox` (local instance: a private file on this computer) | yes (unchanged) | — |
| `smtp` | **no**: the e-mail carries Admin ID and Trader ID and says the administrator gives the code directly | Keychain item `mail-access-code-in-email` = `on`, **only after** section 5 is verified |

An Access Code is a password; it never crosses an unverified channel by default. The code is stored only as a hash, expires where configured, can be replaced or revoked (D52), and never appears in a log, an event or the delivery status.

## 4. Configuration

The launcher reads every setting from the macOS Keychain (service `twins-local`) inside the API's own process environment. Nothing is in a file, a command line or Git. Mapping of the directive's names:

| Directive name | TWINS setting (environment) | Keychain item |
|---|---|---|
| SMTP_HOST | `TWINS_SMTP_HOST` | `smtp-host` |
| SMTP_PORT | `TWINS_SMTP_PORT` (465 implicit TLS, 587 STARTTLS) | `smtp-port` |
| SMTP_USER | `TWINS_SMTP_USER` | `smtp-user` |
| SMTP_PASSWORD | `TWINS_SMTP_PASSWORD` | `smtp-password` |
| SMTP_FROM_EMAIL | `TWINS_MAIL_FROM` | `mail-from` |
| SMTP_FROM_NAME | `TWINS_MAIL_FROM_NAME` (default `TWINS`) | `mail-from-name` (optional) |
| SMTP_SECURE | `TWINS_SMTP_SECURITY` = `tls` or `starttls` (default from the port; plaintext is refused) | `smtp-security` (optional) |
| — | `TWINS_MAIL_ACCESS_CODE_IN_EMAIL` = `on` / `off` | `mail-access-code-in-email` (optional) |

The SMTP client verifies the server certificate, requires TLS 1.2+, encrypts before any credential or content is sent, and only authenticates with AUTH PLAIN over TLS. A broken configuration stops the API from starting (never a silent fallback to the outbox).

**Setup (owner, in Terminal; each `-w` with no value prompts, so the secret never appears on screen or in history).** Example for Resend SMTP (any SMTP provider works the same way):

```bash
security add-generic-password -U -s twins-local -a smtp-host -w smtp.resend.com
security add-generic-password -U -s twins-local -a smtp-port -w 465
security add-generic-password -U -s twins-local -a smtp-user -w resend
security add-generic-password -U -s twins-local -a smtp-password -w
security add-generic-password -U -s twins-local -a mail-from -w no-reply@YOUR-VERIFIED-DOMAIN
```

Then apply it (an approved `up` restarts the API with the new settings) and send yourself a test through **Forgot password?** on your own administrator address. To go back to the local outbox, delete `smtp-host` (`security delete-generic-password -s twins-local -a smtp-host`) and restart.

## 5. Domain authentication checklist (before any real e-mail)

Do not claim any of these until the provider's dashboard and a DNS lookup confirm it.

| Record | What to add (at your DNS host) | Check |
|---|---|---|
| Verified sender domain | Add the domain in the provider and complete its verification | provider dashboard shows "verified" |
| SPF | the provider's `include:` in ONE `v=spf1 … ~all` TXT record on the sending (or return-path) domain | `dig +short TXT <domain>` |
| DKIM | the provider's DKIM key(s) as TXT/CNAME at `<selector>._domainkey.<domain>` | `dig +short TXT <selector>._domainkey.<domain>` |
| DMARC | start with `v=DMARC1; p=none; rua=mailto:<your report address>`; move to `quarantine` then `reject` once reports are clean | `dig +short TXT _dmarc.<domain>` |
| Return-path / bounce | the provider's custom MAIL FROM / return-path CNAME (e.g. `send.<domain>`), so SPF aligns | provider dashboard |
| Test | send to a Gmail address and open "Show original": SPF, DKIM and DMARC must all say PASS | — |

## 6. Tests (all local)

`tests/unit/mail/mail.test.ts` (9) and `tests/unit/mail/delivery.test.ts` (13): message building and header-injection refusal; configuration validation; the outbox file mode; STARTTLS and implicit TLS against a local TLS server with a throwaway certificate; a successful send over a mock SMTP server (text + HTML parts); 550 invalid recipient → dead letter, no retry; refused connection → queued, retried with backoff, dead-lettered; 451 → retried then delivered; 535 authentication failure → dead letter at once; an unwritable outbox → retried then dead-lettered with no body kept; duplicate suppression (including the Access Code e-mail); per-recipient and server rate limits; template escaping, categories and link rules; the Access Code policy; suspension and reactivation notices from the auth service.
