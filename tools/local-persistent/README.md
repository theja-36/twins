# TWINS persistent local instance

A local TWINS that keeps its data between restarts. Paper trading only. It is separate from the disposable demo (`tools/local-demo.sh`): its own containers, volumes, ports and secrets. Nothing here is the demo's and nothing is copied from it.

Everything is run through one command:

```
bash tools/local-persistent/twins-local.sh <command>
```

## What runs, and where

| Part | Address (this machine only) | Kept in |
|---|---|---|
| Frontend | `http://localhost:3180` (was `:3300` until 23 Nov 2026) | build copy in `~/.twins-local/frontend` (the redesigned v5 frontend) |
| API | `127.0.0.1:4100` | |
| PostgreSQL 16 | `127.0.0.1:55470`, container `twins-pg-local` | Docker volume `twins_local_pgdata` |
| Redis 7 | `127.0.0.1:56470`, container `twins-redis-local` | Docker volume `twins_local_redisdata` (append-only file) |
| Worker | no port | |
| Logs, backups | | `~/.twins-local/local/` (owner-only permissions) |

The scheduler is never started. Its daily market-data job would make the worker fetch prices from an external provider.

Use `http://localhost:3180`, not `127.0.0.1`: sign-in is pinned to that one address (a page opened at `127.0.0.1:3180` is sent on to `localhost`).

## First run

1. `twins-local.sh up` creates the database, applies every migration, creates the four least-privilege database roles, generates the secrets into the Keychain and starts the services.
2. `twins-local.sh admin-init` creates the first administrator. Run it yourself in a terminal. It asks for your e-mail and a password, shows nothing while you type, and never accepts a password from an argument or a pipe. The database refuses a second "first administrator".
3. `twins-local.sh user-add` creates a trader (or another administrator). You sign in as an administrator at the prompt, then type the new account's details.

**In the browser instead (migration 0074, D37):** `twins-local.sh setup-code` prints a one-time setup code (30 minutes, 5 tries); open the sign-in page, choose "Set up TWINS" and enter it with your e-mail and a new password. You become the platform owner and the setup closes for good (`admin-init` is then refused too). Then invite people from **Trader Management**: each invitation shows a Trader ID (traders) and a one-time code once; the person registers at `/register`, chooses their own password and confirms their e-mail with a 6-digit code.

**E-mail (D36):** with no SMTP settings, the API writes every e-mail (verification codes, reset links, invitations) to `~/.twins-local/<instance>/outbox` and `twins-local.sh outbox [n]` shows the last ones. For real e-mail, store `smtp-host`, `smtp-port`, `mail-from` and, if your provider needs them, `smtp-user` and `smtp-password` in the Keychain (service `twins-<instance>`, with `security add-generic-password` typed by you) and restart. The connection is always TLS (465) or STARTTLS (587).

The Integration Hub and the research screens belong to a **trader** account. The administrator account has Users & Access, Platform Datasets, Data Sources, Integration Experts, the Audit Trail and the Operations Centre, but no Integration Hub. To connect your own brokers you need a trader account as well.

## Day to day

| Command | What it does |
|---|---|
| `up` | Start everything (safe to repeat; applies new migrations and re-applies the role scripts) |
| `down` | Stop the services and both containers. Data stays in the volumes |
| `status` | Containers, listening addresses, API health, migration count, account counts, vault keys |
| `restart-api` | Restart the API only |
| `restart-frontend` | Restart the web app only, from the build copy (run `build-frontend` first). The API, worker, database and Redis are not touched |
| `build-frontend` | Rebuild the frontend after a code change (stop any `next dev` server first: it shares the build directory) |
| `verify-db` | Check roles, row-level security and append-only controls over real connections. Changes nothing |
| `pending-migrations` | Which repository migrations the next `up` would apply, and whether the applied ones still match the repository files. Changes nothing |
| `feed-owner [<user id>\|off]` | Show, set or clear the one account whose own broker connection feeds the engines. Takes effect at the next `up` |

After a reboot, start Docker and run `up`. The containers restart on their own; the API, worker and frontend do not.

## Owner feed

One account's own broker connection may feed the engines, for that account alone (owner decisions D3 and D13 in `docs/twins/MASTER_ROADMAP_2026-11-18.md`). The account's user id is kept in `~/.twins-local/<instance>/feed-owner`; it is not a secret. With no id on file the services start exactly as before.

With a feed owner on file, `up` starts:

- **the API** with the gate (other accounts are refused market-derived screens) and the feed directory `~/.twins-local/<instance>/feed`;
- **the worker** with the gate, the index scanner (NSE: NIFTY, BANKNIFTY) and six re-reading snapshot sources pointed at the feed directory: price bars and last price (read by the scanner), and the instrument reference, quotes, option quotes and option chain (read only by the research agents and position management, both off here).

A broker's browser sign-in (Kite, Upstox) returns to **`http://127.0.0.1:8765/callback`** (`8766` on a verification instance). Save exactly that as the redirect URL in the broker's developer console. The API runs the listener for it (loopback only), started and stopped with the API; `status` shows whether it is listening. It completes nothing by itself: it sends the browser on to the hub, which is signed in and completes the sign-in with the server. The hub refuses to open the broker's sign-in page while the listener is not answering, and says why (for example, another program holding the port).

Nothing is fetched by starting. The two price files are written only when the feed owner presses **Refresh my market feed** on their Kite connection in the hub. The four option-data files are written only when the feed owner presses **Refresh option data** on the same connection: a separate button (owner decision D15) that reads Kite's instrument list, the two index quotes and one batch of near-the-money NIFTY and BANKNIFTY option quotes (three read-only requests). Neither button runs the other. `status` shows when each file was last written. A running worker reads a refreshed file without a restart.

**Research agents (owner decision D14).** They are off unless the database's own audited control says otherwise. `agents on --reason "<why>"` changes that control through `scripts/ops/agent-engine-control.ts` (the change, its reason and who made it are recorded by the database); `agents off --reason "<why>"` reverses it; `agents status` reads it. The launcher starts the API and the worker with the agents on exactly when the control is on and a feed owner is on file, so a change takes effect at the next `up`. With the agents on:

- every scan candidate, and every Telegram signal, is researched by the twelve required agents before anything else happens to it;
- the risk flow stops before sizing, and approval is refused, when the assessment is blocked, adverse or **incomplete**;
- an agent with no data source reports "unavailable", and one unavailable required agent makes the whole assessment incomplete. On this instance the calendar, macro, news, index-constituent and historical-pattern agents have no source yet, so every assessment is incomplete until they do. That is the fail-closed design, not a fault;
- the agents read the local snapshot files only. None of them contacts a provider.

Still off whatever is on file: candidate evaluation, decisions, paper execution, position management and the scheduler.

A scan runs only when the feed owner presses **Scan now** on the Opportunities screen (one per minute; refused while the worker is not running; a request that waited more than ten minutes is skipped, never run late). Scans requested this way are recorded with a slot starting `manual-`.

## Secrets

All secrets are generated on this machine and kept only in the macOS login Keychain, under the service name `twins-local`: five database passwords, the Redis password, two service keys and the credential-vault key ring. None is written to the repository, a file, a Docker image, a log or a process argument. Docker holds only a discarded initial database password and a SHA-256 of the Redis password.

Any program running as you can read these items through `/usr/bin/security` without a prompt. That is what lets `up` run unattended, and it means the protection is your macOS login.

## The credential vault key

Provider credentials you enter in the Integration Hub are encrypted with the vault key before they reach the database. **A database backup is unreadable without that key, and the key is not in the backup.**

- `status` lists the key ids and a short fingerprint of each. A fingerprint identifies a key and reveals nothing about it.
- Keep a second copy of the key somewhere safe. In Keychain Access, search for `twins-local`, open each `vault-key.…` item and copy its password into your password manager, together with the item's name.
- `rotate-key` adds a new key and makes it active. Earlier keys stay in the ring, so existing credentials still open; only new ones use the new key. Never delete an old `vault-key.…` item while a credential sealed under it exists (`status` shows the count per key).

## Backup and restore

- `backup` writes a compressed dump to `~/.twins-local/local/backups/`, with a checksum and a note of which vault keys it needs. It is on the same disk as the database: copy it elsewhere, along with the key.
- `restore-check <file.dump>` restores a dump into a scratch database (`twins_local_restore_check`), compares its row counts with the live database and opens every stored credential with the Keychain key ring. It never writes to the live database. `restore-drop` removes the scratch database.

To recover onto a new machine or an empty volume: put the Keychain items back (same service and item names), run `up` once to create the container and roles, stop the services, restore the dump over the empty database with `pg_restore`, and run `up` again. Do this deliberately and by hand; there is no one-command overwrite of the live database on purpose.

## Limits to know

- The frontend is plain `http` on loopback, so its session cookie is not marked `Secure`. Keep it on this machine; do not publish these ports or put the instance behind a tunnel.
- `APP_ENV` is `staging`. That setting is what makes the API and worker refuse to start if a database role is more powerful than it should be. It does not mean this is the staging server.
- Paper execution is off (`TWINS_EXECUTION_ENABLED` is not set), live trading is off, and the simulated test provider is absent.
- The demo script stops its own API with a process-name match. This instance's processes are started under a slightly different path so that match does not hit them.
