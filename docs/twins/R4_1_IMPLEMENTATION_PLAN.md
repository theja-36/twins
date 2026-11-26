# R4.1 implementation plan

**Goal.** An authorised user connects, configures, tests, monitors, reconnects and disconnects every hub provider from the Integration Hub, with no terminal and no environment variable.

**Method.** Audit first (`R4_1_GAP_MATRIX.md`), then implement only the genuine gaps. Nothing that already worked was rebuilt.

## 1. What was built, and why

| # | Gap | Change | Why it is needed |
|---|---|---|---|
| 1 | A daily broker token needed a terminal | Provider sign-in from the hub for Kite and Upstox | Without it the hub cannot be the only way in: both tokens expire every day |
| 2 | Expiry was unknown until a test failed | Expiry recorded with its basis; the connection becomes EXPIRED when it passes | A dead token must not look authenticated |
| 3 | No credential metadata | Which fields are stored, last four characters where safe, stored time, expiry, last validation, last data receipt | A person must be able to tell what is stored without seeing it |
| 4 | Transitions had no reason or evidence reference | `reason` and `evidence` on every lifecycle event | Stated R4.1 rule |
| 5 | Upstox index keys could be tried unconfirmed | Refused before any external call until a key is marked confirmed | Stated R4.1 rule |
| 6 | Permissions, cost and limits were on a separate table | Shown in the connection panel, with setup steps and a VALIDATING state | One coherent place per provider |

## 2. Design decisions

**Provider sign-in (gap 1).**
- An adapter may implement `LoginCapable`: it builds the provider's official sign-in address and exchanges the one-time code for a token.
- The provider's app secret is stored first, as an ordinary encrypted credential. The exchange happens on the server; the browser never sees the app secret or the token.
- The sign-in address contains only public values (Kite's "public API key", Upstox's client id, the redirect address and a random state).
- The provider sends the person back to `/integrations` with a one-time code. The hub removes it from the address at once and posts it to the server. A paste field covers a redirect address registered elsewhere.
- The state is random, bound to the connection, valid for 10 minutes and usable once. Only its SHA-256 hash is stored, in the existing append-only event table: no new table.
- A successful exchange stores a new credential version. Authentication stays PENDING until a connection test proves it, exactly as for a pasted credential.
- Kite's API key moves from the secret fields to the configuration: Kite documents it as public and it must appear in the sign-in address. Connections stored the old way keep working.

**Expiry (gap 2).**
- Two bases only: PROVIDER_REPORTED (Dhan's `tokenValidity`) and DOCUMENTED_DAILY_CUTOFF (Kite 06:00 IST, Upstox 03:30 IST).
- The cutoff is the first one after the latest proof that the token worked (storage, sign-in or a passing test). This is the earliest plausible instant, so a token is never trusted for longer than it can be valid.
- When the time passes, the next read marks authentication EXPIRED and switches the connection off, with an event. A later passing test restores it.

**Metadata (gap 3).** Last four characters are kept only for fields a manifest marks as safe and only when the value has at least 24 characters. They live on the connection row (owner-only) and are cleared on revoke and disconnect.

**Migration 0065.** Five nullable or defaulted columns on `integration_instances`. No new table, role or policy; the 0050 guard function is unchanged. One existing grant is narrowed so that a NOLOGIN door role with a table-wide SELECT cannot read the new columns (`R4_1_DATABASE_SECURITY_REPORT.md`).

## 3. What was deliberately not built

- Notifications in the hub and engine consumption of hub data: owner decisions (gap matrix §6).
- Refresh tokens: not officially available to this kind of app.
- Provider-side token invalidation on disconnect (Kite `DELETE /session/token`): it would add a write path to a client that is read-only by construction. Disconnect revokes locally; the provider token dies at its daily cutoff.
- Confirming Upstox index keys: it needs a read of Upstox's instrument master, an external call that was not authorised.
- Paid capability tests: disabled, as before.

## 4. Order of work

1. Baseline snapshot.
2. Migration 0065 and store.
3. Contract, expiry rules, adapters.
4. Service, routes, route catalogue.
5. BFF schemas, hooks, hub screens.
6. Tests: unit, real PostgreSQL, browser.
7. Full regression.
8. Reports.

## 5. Safety rules held throughout

- No commit, push, merge or deployment; no staging or production contact.
- No provider API call and no paid call. Two public documentation pages were read (Kite user/session, Upstox authorize and get-token).
- No credential requested, printed or written to a fixture; test values are synthetic.
- Protected paths, role scripts, compose and environment files untouched.
- PAPER only; `liveTradingEnabled` stays false; no order path added.
