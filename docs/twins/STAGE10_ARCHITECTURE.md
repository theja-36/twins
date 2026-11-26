# Stage 10.0: Unified Integration Ecosystem, architecture and sequence

Evidence base: the working tree on 2026-11-14 (133 changed paths preserved). Nothing here replaces Stages 00-09.

## 1. What already exists (inventory, from the code)
| Area | Existing | Where |
|---|---|---|
| Provider registry and truthful labels | 10 declarations, `labelFor`, price-source label, `/data-providers` (session, read-only), Data Providers screen | `apps/api/src/providerRegistry.ts`, `providerStatus.ts`, `frontend/src/components/providers` |
| Kite adapter | client (retry, rate limit, plan gate, loopback base URL for tests), instruments, REST quotes, WebSocket ticker, feed loop, strict snapshot publisher, token store, runtime recorder, offline `kite-status` | `packages/kite` |
| Exporters | GDELT news and tone, FRED macro and calendar, holidays and constituents CSV, host allow-listed fetcher with spacing, Retry-After, size caps, redirect refusal | `packages/providers` |
| Option chain import | Dhan mapper (owner-run script) | `packages/providers/src/dhanOptionChain.ts`, `scripts/options-import-dhan.ts` |
| Telegram | webhook intake, approved-chat policy, durable outbox, source intelligence | `apps/api/src/intakeService.ts`, `telegramIntelApi.ts` |
| Evidence / audit | append-only hash-chained `audit_events` (immutability triggers, DDL watch), generic entity/before/after/metadata | migration 0010, `packages/audit-chain` |
| Identity and RLS | session auth, CSRF, origin check, F5 transaction identity (`twins_bound_user_id()`), owner policies on every private table | migration 0049, `packages/database/src/withUser.ts` |
| Secrets today | environment / host files only. `broker_connections.credential_ref` is a `secretref:` pointer with a CHECK that refuses raw keys. **No encrypted secret store exists.** | `schema/broker.ts` |
| AI usage ledger | per-call provider/model/tokens/cost, user or platform rows | `aiUsageStore.ts`, `schema/aiUsage.ts` |
| Queues | `bullmq` is an API dependency; there is no separate worker app in this repository (`apps/` holds `api` and `web`) | `apps/api/package.json` |
| Frontend | 22 screens in a registry-driven shell; BFF with exact route allow-list, strict relay schemas, CSRF double-submit, write allow-list | `frontend/src/nav`, `frontend/src/bff` |
| Permissions | mirrored in `packages/types/src/platform/auth.ts` and `packages/api-contracts/src/roles.ts`; ADMIN holds no private permission (404 not 403) | both |

## 2. Gaps (what the brief asks for that does not exist)
Common adapter contract and lifecycle model; integration instances and configuration; **encrypted credential storage and rotation**; connection-test framework; hub screens and wizard; source manager and Apify; open-source marketplace with isolated install; expert agent framework; usage/budget/routing governance. Real provider connectivity needs credentials absent on this machine (Kite, Dhan, Upstox, FRED, Apify, AI providers); the marketplace's isolated install needs a container runtime and egress control that this repository does not provide locally.

## 3. Decisions (and the conflicts they resolve)
1. **Reuse, do not duplicate.** Audit goes through `audit_events` (already chained); usage reuses the AI ledger pattern; provider facts reuse the registry; the Kite adapter is wrapped, never rewritten.
2. **Scope.** The control plane starts with USER-scoped instances (owner RLS via the bound identity). PLATFORM-scoped integrations (the Kite feed, exporters) are deployment-level and stay read-only status in the hub: an ADMIN holds no private permission, and a frontend form must not pretend it can replace a daily browser login or host-level secrets. TENANT scope does not exist in this schema and is not invented.
3. **Secrets.** Envelope encryption (AES-256-GCM, a fresh data key per secret, wrapped by a key-encryption key held OUTSIDE PostgreSQL), additional authenticated data binding each ciphertext to user, instance and version, append-only versions, revocation, redaction. A `SecretStore` interface keeps a path to a vault/KMS. Ciphertext in the database is useless without the key ring; **without a configured key ring the store refuses to write** (fail closed), never falling back to plaintext.
4. **Adapter honesty.** An adapter is `FULL` (credentials, test and lifecycle fully supported from the hub, mock- or provider-tested) or `STATUS_ONLY` (shown with real status, no connect button). No button without a backend workflow.
5. **Lifecycle** is six independent dimensions (configuration, authentication, connectivity, ingestion, data quality, administrative state); the summary is derived. Provenance labels stay separate.
6. **Agents** are advisory profiles over typed read-only tools; privileged actions stay in deterministic services. **Marketplace** modules are never loaded into the API or worker process.

## 4. Threat model (control plane)
Secret exfiltration (list/detail/diagnostic APIs, logs, errors, screenshots, browser storage): responses never carry secrets or ciphertext; redaction on every error path; write-only credential endpoint. Row swap in the database: AAD binding. Cross-user access: RLS by bound identity plus owner-scoped store calls; foreign ids answer 404. CSRF/session riding: existing double-submit and origin checks on every write. Replay and duplicates: idempotency keys on mutations. SSRF through provider endpoints: adapters use fixed hosts; any user-supplied URL passes `assertSafeUrl` (https only, no private/loopback/link-local/metadata addresses). Abuse: per-user rate limits on tests and credential writes. Privilege escalation: finer permissions (`integrations:read|configure|credentials`), ADMIN holds none.

## 5. Dependency-ordered sequence and what this run delivers
| Stage | Depends on | Run status |
|---|---|---|
| 10.0 architecture | repository | this document |
| 10.1 control plane and secret store | 10.0 | built and tested in this run |
| 10.2 hub frontend | 10.1 | built and browser-verified in this run (catalogue, instances, wizard, credentials, test, lifecycle, history) |
| 10.3 market data adapters | 10.1, credentials | Kite readiness is surfaced; real connectivity credential-blocked; Dhan/Upstox not started |
| 10.4 news sources and Apify | 10.1 | not started |
| 10.5 Telegram and economic data | 10.1 | not started |
| 10.6 AI providers | 10.1 | not started |
| 10.7 expert agents | 10.1-10.6 | not started |
| 10.8 marketplace | 10.1, isolation infrastructure | not started; infrastructure not available locally |
| 10.9 usage, budgets, routing | 10.1-10.6 | not started |
| 10.10 full verification | all | not started |
