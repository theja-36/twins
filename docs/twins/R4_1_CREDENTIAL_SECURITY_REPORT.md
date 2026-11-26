# R4.1 credential security report

**Scope:** how a credential travels from the Integration Hub to the provider, where it rests, and where it can never appear. R4.1 reused the existing vault and added provider sign-in and credential metadata on top of it.

**Result:** no credential, token, one-time code or sign-in state was found in any stored row, audit row, API response, page, address or browser store in the tests listed in §7. No real credential was used: every value in every test is synthetic.

## 1. The vault (reused, unchanged)

| Property | How it is met | File |
|---|---|---|
| Encryption at rest | Envelope encryption: a fresh 256-bit data key per credential, AES-256-GCM; the data key is wrapped with AES-256-GCM under a key-encryption key | `apps/api/src/integrations/secretCipher.ts` |
| Cryptography | Node's built-in `node:crypto` only (`createCipheriv`, `randomBytes`, `createHash`). Nothing hand-written | same |
| Binding | Both seals authenticate the user, connection, version and provider, so a ciphertext copied to another row or user does not open | `secretAad` |
| Key location | The key ring is outside PostgreSQL: `TWINS_SECRET_KEYS` and `TWINS_SECRET_ACTIVE_KEY` in the host-only environment | `loadKeyRing` |
| Key rotation | Versioned ring: add a key, change the active id; old envelopes open with the key id they carry | same |
| Fail closed | No key ring: nothing is stored and a sign-in cannot be completed. A malformed ring stops the server rather than losing secrets | service, `loadKeyRing` |
| Plaintext lifetime | Only inside one service call (to seal, to test, or to exchange a sign-in code). The fields are overwritten when the call ends | `service.ts` |

**Key-management requirements for a deployment** (unchanged from Stage 10.1):
- generate each key as 32 random bytes, base64; keep the ring in the deployment's secret store, never in an image, a compose file or the repository;
- back the ring up separately from the database: a database backup without the ring cannot be read, and a lost ring makes every stored credential unreadable;
- rotate by adding a key and switching the active id; remove an old key only after every credential sealed with it has been replaced.

## 2. What R4.1 added

### Provider sign-in (Kite, Upstox)

| Step | Where the sensitive value is |
|---|---|
| The person stores the provider app secret | Browser password field → same-origin BFF (CSRF token, strict body) → API → sealed. Never returned |
| Sign-in starts | The server returns the provider's own sign-in address. It holds only public values: Kite's "public API key" or Upstox's client id, the redirect address and a random state. No secret is opened |
| The person logs in | On the provider's page. TWINS never sees the password or TOTP |
| The provider redirects back with a one-time code | In the address, by the provider's design. The hub removes it from the address at once and posts it to the server. The page is then replaced by a clean load, so the document rendered from that address is discarded and leaves no history entry |
| The exchange | Server-side, one request, never retried. Kite: only a SHA-256 checksum of the app secret is sent. Upstox: the documented form over TLS to the fixed token path |
| The token | Read from the provider's answer and sealed as a new credential version. It never reaches the browser. Every other field of the answer (e-mail, name, user id, refresh, public and extended tokens) is discarded |

**The sign-in state.**
- 24 random bytes, prefixed with the connection id; valid 10 minutes; usable once.
- Only the first 48 hex characters of its SHA-256 are stored, in the append-only event table.
- Validation and consumption happen in one transaction under the connection's row lock: two simultaneous completions reach the provider once (tested).
- A wrong state is refused before any external call and does not spend the real sign-in.

### Credential metadata

| Item | What is kept | Why it is safe |
|---|---|---|
| Stored fields | The names of the secret fields in the active credential | Names are in the public manifest |
| Hint | The last four characters, only for a field the manifest marks and only when the value has at least 24 characters; otherwise nothing | Four of at least 24 characters of a random token. The relay schema cannot carry more than four |
| Expiry | A time and its basis: stated by the provider, or the provider's documented daily cutoff | Not derived from the credential |
| Last validated, last data received | Times | Not sensitive |

All of it is cleared when credentials are revoked or the connection is disconnected.

## 3. Where a credential could appear, and why it does not

| Place | Guarantee | Proof |
|---|---|---|
| Database | Only the envelope. The metadata holds at most four characters per field | real-PostgreSQL dump of every integration table |
| Audit rows | Sign-in rows hold the provider id only | same test |
| Lifecycle events | Codes, states, a state hash, references | same test |
| API responses | Relay schemas strip undeclared fields; no schema has a credential field | relay tests with planted fields |
| Sign-in address | Public values only; must be on the provider's own sign-in page or the relay refuses it (502) | relay test with six hostile addresses |
| Browser storage | Never used for credentials (lint rule forbids it) | browser test reads both stores |
| Page | Password fields, cleared after sending; the clean reload removes the one-time code from the document | browser test reads the final page |
| Addresses | Only the provider's own redirect carries the one-time code, and only to the hub page, never to an API route | browser test over every request |
| Logs and metrics | Adapters log nothing; the service logs nothing about credentials; R3 metrics use route templates | code review |
| Errors | Fixed codes. Provider messages are never echoed | adapter tests |

## 4. Access control

| Actor | Access |
|---|---|
| Owner | Full lifecycle of their own connections; can never read a credential back |
| Another user | 404 on every route; the database returns no row (FORCE row-level security on the bound session) |
| Administrator | Holds none of the three integration permissions: 404 on every route, including the two sign-in routes |
| Runtime database role | Reads the envelope only inside the owner's bound transaction |
| Auth and platform roles | No privilege on the integration tables |

Sign-in start and complete need `integrations:credentials`, the same permission as storing a credential.

## 5. Outbound destinations

- Every provider host is fixed in its adapter. No address comes from input.
- The only address a user supplies is Upstox's redirect address. It is never fetched: it is passed to Upstox as a parameter, must be `https` (or a local development address) and may carry no credentials or query.
- Redirects are refused (`redirect: "error"`); responses are size-capped while reading (64 KB for the Upstox token answer).
- Sign-in is rate limited per user before anything else happens, and each exchange runs under a 10-second timeout.

## 6. Decisions recorded

1. **Kite's API key is configuration, not a secret.** Zerodha documents it as "The public API key" and it must appear in the sign-in address. A connection stored before R4.1 keeps it inside its envelope and still works.
2. **A sign-in does not mark the connection authenticated.** It stays PENDING until a connection test passes, as for a pasted credential.
3. **Disconnect does not call the provider.** Credentials are revoked locally. Kite's `DELETE /session/token` was not added: the Kite client is read-only by an allow-list and stays so. The provider token ends at its daily cutoff.
4. **Expiry events are not written to the global audit chain.** They are system observations, recorded in the owner's event history with actor `system:expiry`.

## 7. Tests behind this report

| Test | Kind |
|---|---|
| `tests/integration/integrations/r41CredentialLifecycle.test.ts` (16) | real PostgreSQL, real runtime role, real session binding |
| `tests/integration/auth/integrationControlPlane.test.ts` (15) | real PostgreSQL (pre-existing) |
| `tests/unit/integrations/r41Onboarding.test.ts` (16), `secretCipher.test.ts` (7) | offline |
| `frontend/src/bff/r41.relay.test.ts` (5), `integrations.relay.test.ts` | real relay handler |
| `frontend/e2e/r41Onboarding.spec.ts` (15), `integrations.spec.ts` | real browser, production build |

## 8. Residual risks

1. **A one-time code is briefly in the address and the first document.** This is how the provider delivers it. It is single use, valid for minutes, removed from the address at once and gone after the clean reload. A provider that supported a POST callback would avoid it; neither does.
2. **The last four characters of long tokens are stored unencrypted** (owner-only rows). Remove `hint: "LAST4"` from a manifest field to stop it for that field.
3. **Expiry by documented cutoff is a rule, not a provider statement.** It can mark a still-valid token EXPIRED (Kite's wording is ambiguous for tokens issued between midnight and 06:00). A passing test restores it. It can never extend trust.
4. **No real provider has exercised the sign-in.** The exchanges are tested against fakes shaped to the documentation read on 2026-11-15.
