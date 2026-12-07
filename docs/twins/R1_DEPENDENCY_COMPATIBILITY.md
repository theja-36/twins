# R1-A — Fastify modernisation and dependency compatibility

Finding (audit SEC-01 / ARCH-08, P0): the API ran `fastify@4.29.1`, end-of-life since 30 June 2025, with two HIGH advisories open in `npm audit --omit=dev` (fastify; `find-my-way@8.2.2`). Root CI ran no dependency audit.

## Compatibility matrix

| Package | Before | After | Notes |
|---|---|---|---|
| `fastify` (apps/api, the only direct dependency) | 4.29.1 | **5.12.7** (`^5.12.7`; lockfile pins 5.12.7) | newest 5.x release more than two weeks old at upgrade time (5.12.8 was 12 days old) |
| `find-my-way` (transitive) | 8.2.2 | 9.10.0 | HIGH advisory cleared |
| `light-my-request` (transitive, used by `app.inject` in tests) | 5.x | 6.8.1 | no test change needed |
| `pino` (transitive) | 9.x | 9.14.0 | logger passed as configuration (not an instance): compatible |
| `@fastify/*` plugins | none installed | none | TWINS uses no Fastify plugin (no cors, helmet, rate-limit, cookie, multipart); the `@fastify/*` folders in `node_modules` are Fastify's own internals |
| Node.js | engines `>=20`; CI 20 and 22 | unchanged | Fastify 5 requires Node 20+ |
| `bullmq` 6.3.11, `ioredis` 5.11, `drizzle-orm` 0.45, `pg` 8.12, `next` 15.5.29, `react` 19.3, `zod` 4.6 | unchanged | unchanged | not part of R1; no advisory at high or above |

`npm audit --omit=dev`: **0 vulnerabilities** after the upgrade (was 2 HIGH). The frontend workspace was already clean.

## Fastify 5 breaking changes checked against the code

| v5 change | TWINS usage | Result |
|---|---|---|
| `setErrorHandler` receives `unknown` | one handler in `apps/api/src/index.ts` | narrowed defensively; same status, code and body as before (the only source change required) |
| full JSON Schema required for route schemas | one route schema (`/webhooks/telegram`, already a full schema) | no change |
| `logger` accepts configuration only (`loggerInstance` for instances) | configuration objects / booleans only | no change |
| `.listen()` variadic signature removed | already `listen({ port, host })` | no change |
| `request.connection`, `reply.getResponseTime`, `request.routerPath`, `reply.sent` setters, `reply.redirect(code, url)`, `request.context` | not used | no change |
| semicolon query delimiter off by default | not relied on | stricter by default; no change |
| `trustProxy` | never set | still unset (asserted by a test); the API does not trust forwarded headers |
| body limit, custom JSON parser, request-id generation, `onRequest` webhook authentication | used | behaviour identical; covered by `tests/unit/security/hostileApi.test.ts` and the existing webhook suites |

No request or response contract changed: the catalogue parity, request-rule and OpenAPI suites pass unchanged, and the full Playwright suite passes against the same BFF.

## Advisory note

CVE-2026-25223 (a tab in `Content-Type` skipping schema validation) was reachable on one route: `/webhooks/telegram` is the only route that uses a Fastify body schema (it sits behind the webhook secret, checked before parsing). It is fixed upstream from 5.7.2 and is now covered by a regression test with six header variants.

## CI

`.github/workflows/ci.yml` gained `npm audit --omit=dev --audit-level=high` after the secret scan. Not executed on GitHub from this working tree (nothing was pushed); it exits 0 locally.

## Outside R1 (reported, not changed)

`npm audit` including development dependencies reports advisories in the test toolchain (`vitest` 2.x and its `esbuild`, `tinypool`, `@vitest/mocker`, `minimatch`). They are not shipped and not reachable at run time; fixing them is a Vitest major upgrade (R7 candidate).
