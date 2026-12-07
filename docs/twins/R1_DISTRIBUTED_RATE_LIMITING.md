# R1-C — Distributed rate limiting

Finding (audit SEC-04, P2): every API-side limit was an in-memory window inside one process (it reset on restart and did not add up across processes); the API had no general limiter.

## Design (`apps/api/src/rateLimit/{limiter,policies,hook}.ts`, wired in `apps/api/src/index.ts`)

* **One atomic Redis script** (`INCR` + `PEXPIRE` + `PTTL` in Lua): the increment is the decision, so concurrent requests on any number of processes cannot exceed a limit.
* **Dedicated Redis connection** that fails fast (no offline queue, 150 ms command timeout) plus a 150 ms bound in the limiter and a 2 s circuit breaker, so a slow or dead Redis never stalls a request and recovery is automatic.
* **Never silently off.** When Redis cannot answer, each policy either fails **closed** (HTTP 503) or enforces the **same limit locally** in the process. Degradation is logged (`api.rate_limit.degraded`, at most once per 10 s, code only).
* **Identity is resolved by the server.** The subject is the user id of the presented session (cached 30 s per token hash for keying only; handlers still authenticate every request), the normalised e-mail of a sign-in attempt, or the webhook reference in the path. Nothing in a body, query or header can name a user or move a request into another user's quota.
* **Keys hold no identity**: `twins:rl:v1:<policy>:<sha256(subject) prefix>`.
* **Responses**: `429` + `Retry-After` with `{error: "RATE_LIMITED", …}`; `503` with `{error: "DEPENDENCY_UNAVAILABLE", reasons: ["rate_limit_unavailable"]}`. The BFF relays an upstream 429 as its existing neutral "too many attempts" body for sign-in, reads and writes, and does not count it as a wrong password.
* The older per-feature in-memory windows (integration tests, AI runs, expert diagnoses, marketplace runs, webhook, BFF throttle) remain as a second layer.

## Policies

| Policy | Routes | Subject | Limit | Redis unavailable | Why |
|---|---|---|---|---|---|
| auth.login.account | `POST /auth/login` | hashed e-mail | 10 / min | local | bounds hashing work spent on one account; complements the database lockout (5 failures / 15 min) |
| auth.login.global | `POST /auth/login` | platform | 240 / min | local | protects the password hasher; sign-in must survive a Redis outage |
| auth.register.global | `POST /auth/register` | platform | 10 / min | closed | registration is closed by default; when open it costs a hash and a row |
| auth.password.change | `POST /auth/change-password` | user | 5 / 10 min | local | each attempt verifies the current password |
| webhook.telegram.connection | `POST /webhooks/telegram/c/:ref` | connection ref | 120 / min | local | Telegram redelivers on 429; never drop intake because Redis is down |
| webhook.telegram.legacy | `POST /webhooks/telegram` | platform | 600 / min | local | same |
| ai.run | `POST /ai/run` | user | 20 / min | closed | paid |
| ai.catalogue | `POST /ai/connections/:id/catalogue/refresh` | user | 6 / min | closed | external call |
| experts.diagnose / experts.context | `POST /experts/diagnose`, `GET /experts/context` | user | 10 / 30 per min | closed | paid; up to 10 tool reads per call |
| integrations.probe | instance create/configure/test/credentials/enable/… | user | 20 / min | closed | external provider calls and credential writes |
| collection.run | news collect/refresh/licence/actor, FRED collect, Telegram register/remove | user | 10 / min | closed | Apify is paid; all call providers |
| marketplace.write | `POST /marketplace/*` | user | 30 / min | closed | queues container work |
| admin.write | any non-GET under `/admin/` | admin user | 30 / min | closed | platform state |
| trade.action | approve / reject / cancel / paper order / exit / stop / order cancel | user | 60 / min | **local** | reducing risk must never be blocked by a Redis outage |
| user.write | any other authenticated non-GET | user | 120 / min | local | general |
| user.read | any other authenticated GET | user | 1200 / min | local | the UI polls a job every 1.5–2 s; far above interactive use |

Limits are fixed windows (up to 2× across a boundary) and are sized with that in mind.

## Deliberate boundaries

* **No per-IP limit in the API.** The API is reached only through the BFF / reverse proxy and does not trust forwarded headers (`trustProxy` stays off). Per-address limits belong to the BFF (`frontend/src/bff/throttle.ts`, still in-memory in the single frontend process) and the reverse proxy. Requests without a valid session are therefore not counted by the API; the handler refuses them with 401 as before.
* **Service-key routes** (internal ingest, legacy operator routes) keep their own caps; they are not user quotas.
* Without Redis (tests, tools that inject a queue) the same policies run in-process.

## Overhead (measured, loopback Redis)

Per request: 0.03 ms without a limiter, 0.02 ms with the local limiter, **0.24 ms (p95 0.41 ms) with the Redis limiter**; 500 concurrent requests complete in 16 ms versus 15 ms.

## Remaining limitations

The BFF's own per-IP throttle is still per process; a reverse-proxy limit is still required in deployment. Fixed-window counters allow a boundary burst. Limits are constants in `policies.ts`, not environment-configurable.
