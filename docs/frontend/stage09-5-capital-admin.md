# Stage 09.5: Capital & Risk, Approval Center (read-only), administrator workspace

State of each item, kept separate: **implemented** / **locally tested** / hosted CI verified / staging verified. Everything below is implemented and locally tested; **none of it is committed, hosted-CI verified or staged yet.**

| Screen | Route | Backend routes (all GET, session token only) | State |
|---|---|---|---|
| Capital & Risk | `/capital-risk` | `/accounts`, `/capital/profile`, `/risk/policy`, `/risk/controls`, `/portfolio` | real data; read-only; unavailable items listed (live drawdown, circuit-breaker state, risk-event history, writes) |
| Approval Center | `/approvals` | `/decisions?state=PENDING` | read-only queue; approve/reject/cancel are **not** enabled in the browser (browser writes are a separate, security-sensitive step: request validation, CSRF and idempotency handling, tests) |
| Platform overview | `/admin/system` | new `GET /admin/system` (ADMIN session; replaces the shared service key for this view) | real status; worker/scheduler health, queue depth, audit trail and data-source health listed as unavailable |
| Users & Access | `/admin/users` | new `GET /admin/users` (ADMIN session) | real user list (no password hash or session data); writes not enabled |

Security properties (tests): the relay forwards the session token only, strips undeclared fields (`createdBy`, `passwordHash`, `hostPath` never reach the browser), refuses malformed money (decimal strings only), and relays **only** these two administrator GETs (the three administrator writes stay unrelayed). A TRADER gets 403 and no data from the administrator routes; no session gets 401.

Screenshots (real API, real database, synthetic fixture data): `docs/frontend/stage09-5/`. Run it yourself with `bash tools/local-demo.sh`.
