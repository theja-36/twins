# Hostinger / Coolify deployment and operations runbook
Owner reports an existing Hostinger VPS with Docker/Coolify and related tooling. Current capacity, region, outbound static IP, backups and service health were not inspected in this session. Do not run deployment commands blindly or overwrite shared projects.

## Discovery before changes
Inventory OS/patches, CPU/RAM/disk, existing containers/ports/volumes, Docker networks, Coolify project layout, reverse proxy/TLS, public egress IP, server region/time sync, backup targets and current monthly charges. Verify SSH key agent access using the owner’s approved key; never print private keys or tokens.

## Proposed topology
- twins-api: TLS-routed ingress/query/control API.
- twins-worker: ingestion/analysis jobs with bounded concurrency.
- twins-scheduler: explicit exchange timezone/calendar.
- twins-postgres: private persistent store, separate least-privilege credentials.
- twins-redis: private queue transport; pinned image/edition and resource bounds.
- twins-market-feed: optional dedicated stream consumer once justified.
- twins-web: owner-only dashboard when built.
- twins-research: optional restricted worker, no broker writes.
Use separate staging/live credentials and durable volumes. Do not expose PG/Redis publicly. Keep research resource limits from starving monitoring/exits.

## Secrets and configuration
Inventory actual repo config names first. TELEGRAM_WEBHOOK_SECRET and TWINS_API_KEY are audit-reported names; broker, owner allowlist and new risk settings must be added with schema validation. LIVE_TRADING remains false until separate release approval. Proposed mode/entries flags cannot silently conflict with current failsafe logic; live implementation needs an explicit safety-gate design review, not deletion of fatal guards.

Secrets in protected deployment storage, never Git/logs/frontend. Encrypt broker tokens at rest with keys managed separately from DB backups; document rotation and recovery. Redact payloads containing credentials. Dedicated runtime roles; no broad production shell access for unreviewed agent skills.

## Deployment sequence
1. Obtain explicit deployment approval and record current image/config/backup.
2. Build immutable image from reviewed commit; run CI and scan dependencies.
3. Start staging private DB/Redis; readiness and network isolation checks.
4. Apply reviewed migrations using single migration owner.
5. Start API/worker/scheduler with live disabled and fixture/read-only credentials.
6. Set authorized webhook configuration and synthetic end-to-end smoke test.
7. Verify raw event, signal/version, evidence and validation persist with trace ID.
8. Restart worker; replay duplicate event; confirm no duplicates/leaks.
9. Restore backup to separate environment and verify records/integrity.
10. Start read-only shadow feed only after data access approval; record health/latency.

## Monitoring
Alert on queue age/depth, stuck jobs, DB pool saturation, provider failures, quote age, clock drift, broker auth expiry, UNKNOWN orders, unprotected fills, position mismatch, risk blocks, disk usage, backup failure and AI spend cap. Use trace IDs across source/signal/approval/order. Logs must not reveal broker secrets or unnecessary personal message content.

## Incident policy
Feed stale or broker auth expired: stop new entries, retain independent protection/exit monitoring and alert. Broker submission unknown: reconcile before retry. Position discrepancy: pause entries and owner review. DB outage: block new entry permissions and trigger written broker-side/manual protection fallback; protection must not depend solely on a dead local database. Redis loss: replay durable outbox safely.

## Backups and recovery
Proposed initial operational targets: RPO <= 15 minutes and RTO <= 2 hours, subject to infrastructure verification. Meeting this may require continuous WAL/PITR and tested restore, not just daily dumps. If unavailable, publish actual weaker targets and do not claim the proposal is achieved. Encrypt off-host backups; retain config/migrations, approval/audit records and model metadata within data rights. Test restores periodically.

## Rollback
Pause entries; preserve broker management/reconciliation; roll back compatible application image; do not blindly reverse destructive migrations. Reconcile broker state before resume. Never restore old local positions and assume they match live broker holdings. Single VPS remains a common-failure point; evaluate more isolation before expanding live exposure.
