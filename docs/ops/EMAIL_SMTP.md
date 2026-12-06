# E-mail (SMTP): what is ready, and the only things the owner supplies

Status, 5 Dec 2026: e-mail delivery is built and tested. Only the owner's SMTP account details are missing. Nothing is sent until they are installed.

## What e-mail carries

| Message | Code | Note |
|---|---|---|
| Registration code, password reset, password changed, account notices | `apps/api/src/mail/notifier.ts` | Links are built only from `TWINS_PUBLIC_ORIGIN`. Secrets travel in the link fragment. |
| Trader Access Code e-mail | `traderCredentials` | Carries the Admin ID and the Trader ID. The Access Code itself is included only when `TWINS_MAIL_ACCESS_CODE_IN_EMAIL=on`. Turn that on only after SPF, DKIM and DMARC pass. Until then the admin hands the code over directly. |
| Operational alerts (WARNING and CRITICAL) | `packages/alerting/src/email.ts`, sent by the alert relay | Optional. Set `alert_email_to`. INFO alerts are never e-mailed. |

Delivery is reliable: retries with backoff, duplicate suppression, rate limits and a dead-letter list (`mail/delivery.ts`). The admin Observability page shows the status.

## Variables (the exact names)

On the VPS, each value is a secret file in `/opt/twins/secrets/`. The file name is given in brackets.

| Variable | Who | Value |
|---|---|---|
| `TWINS_SMTP_HOST` (`smtp_host`) | **owner** | The provider's submission host. |
| `TWINS_SMTP_USER` (`smtp_user`) | **owner** | The account user name. |
| `TWINS_SMTP_PASSWORD` (`smtp_password`) | **owner** | The account password or app password. |
| `TWINS_MAIL_FROM` (`mail_from`) | **owner** | The sender mailbox. It must be allowed by the account. |
| `TWINS_SMTP_PORT` (`smtp_port`) | optional | `587` (STARTTLS, the default) or `465` (implicit TLS). |
| `TWINS_SMTP_SECURITY` (`smtp_security`) | optional | `starttls` or `tls`. The default follows the port. |
| `TWINS_MAIL_FROM_NAME` (`mail_from_name`) | optional | Display name. Default `TWINS`. |
| `TWINS_MAIL_ACCESS_CODE_IN_EMAIL` (`mail_access_code_in_email`) | optional | `on` or `off`. Default `off` for SMTP. |
| `TWINS_ALERT_EMAIL_TO` (`alert_email_to`) | optional | The mailbox that receives alert e-mails. |
| `TWINS_MAIL_TRANSPORT` | automatic | `deploy.sh` sets `smtp` when `smtp_host` is non-empty, otherwise `outbox`. |
| `TWINS_PUBLIC_ORIGIN` | already set | The https origin of the site. |

`TWINS_APP_ENV=production` refuses the outbox: SMTP becomes required (`preflight.sh`).

## Steps on the day (deploy time)

1. Store the four owner values in the Mac Keychain, then run `install-secrets-from-mac.sh`. The names are listed in that script.
2. Check the settings without sending: `docker compose exec api node --import tsx scripts/ops/mail-test.ts --check`. It prints variable names, never values. Exit code 0 means the settings are complete and valid.
3. Send one test message: `docker compose exec api node --import tsx scripts/ops/mail-test.ts --send you@example.com`. If it fails, it prints only the SMTP step and reply code, for example `auth 535`.
4. Optional: write `alert_email_to`, redeploy, then run `alert-test --severity WARNING`.
5. Network: the API's egress, and the relay's `alert_egress` network if the alert e-mail is used, must allow outbound traffic to the SMTP host on port 587 or 465.

## Tests

- `tests/unit/mail/mailConfig.test.ts`:
  - only the four owner items are reported missing;
  - invalid settings are refused;
  - the test-send works over a fake transport;
  - a failure is reported as the SMTP step and code only;
  - the CLI exit codes are right;
  - an alert e-mail is delivered over a fake loopback SMTP server.
- `tests/unit/mail/mail.test.ts` and `tests/unit/mail/delivery.test.ts` (existing) cover the SMTP client, the templates and reliable delivery.
