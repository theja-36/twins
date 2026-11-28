#!/usr/bin/env bash
# TWINS local demo: the REAL API (as the least-privilege runtime role, F5 token binding active) + the REAL frontend, on a DISPOSABLE local PostgreSQL and Redis, with a small SYNTHETIC data set
# (fixture prices; nothing here is market data). Paper trading only; live trading is off. Never touches staging or production. Requires: docker, node, npm (run `npm ci` in the repo root and in frontend/ first).
#   bash tools/local-demo.sh          # (re)builds the demo database, seeds it, starts the API on :4000 and the frontend on :3100
#   bash tools/local-demo.sh stop     # stops the API and the frontend and removes the demo containers
# Optional: TWINS_DEMO_CLOCK=2026-11-16T05:30:00Z bash tools/local-demo.sh runs the DEMO API with its clock shifted to that instant (e.g. inside the NSE session, 09:15-15:30 IST on a weekday) so the real session rule passes; nothing is bypassed.
# Stage 10: the API reads provider status from $LOG/snapshots (a COPY of the synthetic last-price file, source DEMO-SYNTHETIC-FIXTURE) and $LOG/providers (real exporter output, if you ran it: `LIVE_TRADING=false TWINS_PROVIDERS_DIR=$PWD/.local-demo/providers npx tsx scripts/ops/provider-exporter.ts run news`).
# Stage 10: the demo enables the SIMULATED test provider and a throwaway key ring so the Integration Hub can be walked end to end; real deployments set neither (no test provider; a key ring provided by the operator).
# The demo API runs with PAPER execution enabled and a synthetic FIXTURE price snapshot (max age 3600 s so a manual browser walkthrough does not go stale); real deployments default to disabled / 60 s. No broker, no live trading.
# Sign in at http://127.0.0.1:3100 or http://localhost:3100 (all three users share the demo-only password below). TWINS_PUBLIC_ORIGIN is deliberately NOT set: in this dev cookie mode the BFF compares the request Origin with the Host the
# browser used, so either host name works and a cross-site origin is still refused; setting it pins ONE exact origin and makes the other host name fail sign-in with "request refused" (403).
#   asha@twins.local (trader A) | bharat@twins.local (trader B, independent data) | admin@twins.local (administrator)
set -euo pipefail
cd "$(dirname "$0")/.."
LOG=".local-demo"; PGC=twins-pg-demo; RDC=twins-redis-demo; PGP=55447; RDP=56447; API_PORT=4000; FE_PORT=3100
export TWINS_DEMO_PASSWORD="Demo-only-passw0rd-not-secret"   # demo only, synthetic users
stop() { pkill -f "apps/api/src/index.ts" 2>/dev/null || true; pkill -f "next dev -p $FE_PORT" 2>/dev/null || true; docker rm -f "$PGC" "$RDC" >/dev/null 2>&1 || true; }
if [ "${1:-}" = "stop" ]; then stop; echo "stopped"; exit 0; fi
mkdir -p "$LOG"; stop
docker run -d --name "$PGC" -e POSTGRES_USER=twins_ci -e POSTGRES_PASSWORD=ci_only_not_a_secret -e POSTGRES_DB=twins_ci -p "$PGP:5432" postgres:16-alpine >/dev/null
docker run -d --name "$RDC" -p "$RDP:6379" redis:7-alpine >/dev/null
until docker exec "$PGC" pg_isready -U twins_ci -d twins_ci >/dev/null 2>&1; do sleep 1; done; sleep 2
DEMO_KEK="$(openssl rand -base64 32)"   # Stage 10.1: a throwaway key-encryption key for the DISPOSABLE demo database only (never written to a file, never reused); the integration hub stores credentials encrypted under it
DEMO_PW="$(openssl rand -hex 16)"   # D-3 (27 Nov 2026): the demo database's role passwords, new for every run (the demo always rebuilds its containers); never a literal in the source
export TWINS_CI=1 LIVE_TRADING=false DATABASE_URL="postgresql://twins_ci:ci_only_not_a_secret@127.0.0.1:$PGP/twins_ci" REDIS_URL="redis://127.0.0.1:$RDP"
npm run db:migrate -w @twins/database >"$LOG/migrate.log" 2>&1
pg() { docker exec -i "$PGC" psql -U twins_ci -d twins_ci -v ON_ERROR_STOP=1 -q "$@"; }
for r in twins_app twins_system twins_auth twins_platform; do echo "create role $r login password '$DEMO_PW'" | pg -f - ; done          # demo-only passwords on a throwaway database
pg -v app_role=twins_app -f - < infrastructure/staging/app-role.sql >/dev/null
pg -v app_role=twins_system -f - < infrastructure/staging/app-role.sql >/dev/null
pg -v system_role=twins_system -f - < infrastructure/staging/system-role.sql >/dev/null
# R2 closure: the API's authentication pool (D-R2-4) and platform / service-key pool (D-R2-1) run as their own least-privilege roles, exactly as in staging
pg -v auth_role=twins_auth -f - < infrastructure/staging/auth-role.sql >/dev/null
pg -v platform_role=twins_platform -f - < infrastructure/staging/platform-role.sql >/dev/null
npx tsx tests/dev/seed-local-demo.ts >"$LOG/seed.log" 2>&1
mkdir -p "$LOG/snapshots" "$LOG/providers"; cp "$LOG/last-price.json" "$LOG/snapshots/last-price.json"
# two real safety-control changes through the owner CLI, so Alerts & Notifications has genuine system events to show (the controls end where they began)
npx tsx scripts/ops/safety-control.ts set --control INTAKE_ENABLED --value false --reason "local demo: intake paused to illustrate a safety-control event" --changed-by operator:local-demo >>"$LOG/seed.log" 2>&1
npx tsx scripts/ops/safety-control.ts set --control INTAKE_ENABLED --value true --reason "local demo: intake resumed after the illustration" --changed-by operator:local-demo >>"$LOG/seed.log" 2>&1
( NODE_ENV=development APP_ENV=development LIVE_TRADING=false TRADING_MODE=paper PORT=$API_PORT HOST=127.0.0.1 \
  TWINS_INTEGRATIONS_TEST_PROVIDER=true TWINS_SECRET_KEYS="{\"demo\":\"$DEMO_KEK\"}" TWINS_SECRET_ACTIVE_KEY=demo TWINS_AGENT_SNAPSHOT_DIR="$PWD/$LOG/snapshots" TWINS_PROVIDERS_DIR="$PWD/$LOG/providers" TWINS_EXECUTION_ENABLED=true TWINS_AGENT_LAST_PRICE_FILE="$PWD/$LOG/last-price.json" TWINS_EXEC_MAX_PRICE_AGE_SECONDS=3600 TWINS_SPECS_FILE="$PWD/$LOG/specs.json" DATABASE_URL="postgresql://twins_app:$DEMO_PW@127.0.0.1:$PGP/twins_ci" TWINS_AUTH_DATABASE_URL="postgresql://twins_auth:$DEMO_PW@127.0.0.1:$PGP/twins_ci" TWINS_PLATFORM_DATABASE_URL="postgresql://twins_platform:$DEMO_PW@127.0.0.1:$PGP/twins_ci" REDIS_URL="$REDIS_URL" TWINS_API_KEY=local-demo-service-key-not-a-secret TELEGRAM_WEBHOOK_SECRET=local-demo-webhook-not-a-secret \
  nohup npx tsx ${TWINS_DEMO_CLOCK:+--import ./tests/dev/demo-clock.mjs} apps/api/src/index.ts >"$LOG/api.log" 2>&1 & )
until curl -fs "http://127.0.0.1:$API_PORT/health" >/dev/null 2>&1; do sleep 1; done
( cd frontend && TWINS_API_BASE_URL="http://127.0.0.1:$API_PORT" TWINS_COOKIE_MODE=dev nohup npx next dev -p $FE_PORT -H 127.0.0.1 >"../$LOG/frontend.log" 2>&1 & )
until curl -fs "http://127.0.0.1:$FE_PORT/login" >/dev/null 2>&1; do sleep 1; done
echo "TWINS is running (paper trading only, synthetic fixture data)."
echo "  Frontend: http://127.0.0.1:$FE_PORT   API: http://127.0.0.1:$API_PORT/health   Logs: $LOG/"
echo "  Users: asha@twins.local | bharat@twins.local | admin@twins.local   Password: $TWINS_DEMO_PASSWORD"
echo "  Restart the frontend only: (cd frontend && TWINS_API_BASE_URL=http://127.0.0.1:$API_PORT TWINS_COOKIE_MODE=dev npx next dev -p $FE_PORT -H 127.0.0.1)"
echo "  Stop everything: bash tools/local-demo.sh stop"
