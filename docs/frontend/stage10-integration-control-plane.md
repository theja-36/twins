# Stage 10.1 and 10.2: Integration Control Plane and Integration Hub

Companion to `docs/twins/STAGE10_ARCHITECTURE.md`. PAPER only; nothing here places orders, touches risk limits or enables live trading.

## What exists
**Backend** (`apps/api/src/integrations/`, `apps/api/src/integrationsApi.ts`, migration `0050_integration_control_plane`):
- `contract.ts`: manifest, typed configuration fields (secret vs non-secret), optional capability interfaces, fixed error codes, strict config and secret validation (reasons never echo a value).
- `lifecycle.ts`: six independent stored dimensions (configuration, authentication, connectivity, ingestion, data quality, administrative); the twelve-state summary and the provenance (LIVE / DELAYED / SIMULATED / UNAVAILABLE) are derived, never stored. LIVE needs real data actually received with OK quality from a real, enabled provider.
- `secretCipher.ts`: envelope encryption (AES-256-GCM, fresh data key per secret, wrapped by a key-encryption key from a key ring outside PostgreSQL), AAD binding user, instance, version and provider, versioned keys, fail-closed without a ring, redaction.
- `safeUrl.ts`: SSRF guard (https/443 only, no credentials in URL, no local names, no private, loopback, link-local, metadata, CGNAT or mapped addresses, resolution check for every address).
- `catalogue.ts`: registry-derived providers are STATUS_ONLY (external steps, no form); only adapters implementing the contract are connectable (today the SIMULATED test provider, offered only when `TWINS_INTEGRATIONS_TEST_PROVIDER=true`).
- `service.ts`: validation, sealing, lifecycle, per-user rate limits, a timeout on provider tests, and a chained `audit_events` row written BEFORE every sensitive change (if the audit write fails, nothing changes). Lifecycle changes go through one row-locked update, so concurrent calls serialise and repeats are no-ops.
- Tables: `integration_instances`, `integration_credentials` (append-only versions, only the status may change, never deleted), `integration_events` and `integration_test_runs` (append-only). RLS enabled AND forced, owner-scoped by the transaction-bound identity.
- Permissions: `integrations:read`, `integrations:configure`, `integrations:credentials` (private; an ADMIN holds none, so an administrator gets 404).

**Routes** (session, owner-scoped): `GET /integrations/catalogue|instances|instances/:id|instances/:id/history`; `POST /integrations/instances`, `.../:id/config|credentials|credentials/revoke|test|enable|disable|disconnect|reconnect`. Credentials are write-only: no response, event, audit row or error carries a secret or ciphertext.

**Frontend** (`/integrations`, OPERATE): catalogue (Connect vs "How to connect" with the external steps and the licensing note), connection wizard, "My connections", management panel (six dimensions, summary, provenance, configuration form, write-only password-field credential form that clears on send, test, enable, disable, revoke, confirmed disconnect, reconnect, history). Strict BFF schemas strip any unknown response field; request bodies are rebuilt from parsed values.

## Enabling credential storage
Set, in the host-only environment of the API: `TWINS_SECRET_KEYS` = JSON `{"<id>":"<base64 of 32 random bytes>"}` and `TWINS_SECRET_ACTIVE_KEY` = one of the ids. Without them the hub still works for configuration and says credentials cannot be stored. To rotate: add a new key, change the active id; old envelopes still open under the key id they carry.

## Not done (stages 10.3 to 10.10)
Real provider adapters (Kite is surfaced through status only), Dhan/Upstox, news sources and Apify, Telegram and economic-data onboarding, AI provider management, expert agents, the open-source marketplace and its isolated installation, usage and cost ledger, budgets and provider routing. No real provider credential exists on this machine.
