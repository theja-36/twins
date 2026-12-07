# Admin sign-in and trader onboarding — incident record, 22 Nov 2026

Owner's report: "I cannot sign in as Admin, and I need to know how to obtain the Admin account details, Trader ID and Trader access/invitation code."
Instance: the persistent TWINS at http://localhost:3300 (not the :3180 design preview). Nothing in its database was changed. No password was reset, no credential issued, no account created or removed.

## 1. Why Admin sign-in fails (evidence)

| # | Cause | Evidence | State |
|---|---|---|---|
| A | **Nothing is running at :3300.** The Mac shut down at about 21:20 UTC on 22 Nov (Postgres logged `57P01` admin shutdown at 21:20:01; the host booted at 21:26:33). Docker Desktop did not start again on its own, and the launcher does not start the stack at login. | `twins-local.sh status`: API, frontend, Postgres and Redis NOT LISTENING; Docker socket missing; API log ends with Redis `ECONNREFUSED`; last request served 21:19:52 UTC. | Needs the owner's approved `up`. Docker Desktop is now running; the TWINS containers are stopped, as they were. No migration is pending (`pending-migrations`: 85 of 85). |
| B | **Opening the site at `127.0.0.1:3300` makes every sign-in fail as if the password were wrong.** The sign-in BFF accepts writes only from the pinned origin `http://localhost:3300`. From any other address it answers 403 and never asks the API. The form showed the same text for that 403 as for a wrong password. Next prints `http://127.0.0.1:3300` when it starts, so that address is easy to pick up. | Reproduced on a throwaway `verify` instance: the **same correct** admin credentials give 403 from a page at `127.0.0.1` and 200 at `localhost`, and the 403 attempt leaves no API log line and no audit row. On :3300 the login page was loaded at 09:13 UTC on 22 Nov with no session cookie sent, although the 06:11 session was still valid, and no sign-in reached the API afterwards. That fits a visit at the other host name (or another browser); it is not proof. | **Fixed in the repository, not yet on :3300** (section 4). |
| C | **The owner's administrator e-mail is stored as `pb…@gamil.com`** (a typo of gmail, known since 20 Nov). Typing `@gmail.com` is a wrong e-mail, and the refusal looks exactly like a wrong password. | `users` row of the platform owner `d7cb7484`. Every successful owner sign-in since 20 Nov 17:03 UTC used the stored spelling. There has been no failed sign-in since 20 Nov 21:11 UTC. | Owner's decision: keep it or correct it. Not changed. |

The sign-in code itself is correct: e-mail and password for administrators only (D47), with one neutral refusal and a lockout of 5 failures per 15 minutes. The last owner sign-in succeeded at 06:11:54 UTC on 22 Nov. There are no open sessions now (the 8-hour idle expiry has passed), so the owner signs in again after `up`.

## 2. Accounts on :3300 (read-only, 22 Nov 21:57 UTC; no secret read or printed)

| Account | Role | Status | E-mail (masked) | Notes |
|---|---|---|---|---|
| `d7cb7484` | ADMIN, **platform owner** | active | `pb…@gamil.com` | Has an Admin ID; e-mail not verified (not needed to sign in). |
| `ba0c06a5` | ADMIN | active | `13…@gmail.com` | Approved by the owner on 20 Nov at 17:10 UTC; has an Admin ID. |
| `02465d52` | TRADER | active | `ju…@proton.me` | Belongs to `d7cb7484` and has a Trader ID, but **no Access Code has ever been issued, so it cannot sign in** (a pre-0075 trader, D47). |

Totals: 2 administrators and 1 trader, all active; none locked, disabled or suspended. Account requests: one administrator request (`d…@gmail.com`) has been PENDING_APPROVAL since 20 Nov 15:46 UTC and waits for the owner. One `proton.me` administrator request is still PENDING_VERIFICATION, but its code expired on 20 Nov at 14:39 UTC, so nothing can come of it. Mail transport is the **local outbox**: nothing reaches a real inbox.

## 3. Trader workflow (verified end to end on a throwaway instance)

The workflow is complete in the existing architecture (D42–D47, migration 0075). Nothing had to be built.
- **Admin ID:** Trader Management (`/admin/traders`) → "Your Admin ID". It is also on the Account page.
- **Trader ID:** created when an administrator approves a trader's request. Shown in the Active traders table.
- **Access Code:** 120 random bits, created only when a request is approved, or when the administrator presses "Issue Access Code" or "New Access Code". It is stored only as a SHA-256 hash (`users.access_code_hash`, which no runtime role can read). It is never in an API response and never in an audit row, and is sent only by e-mail (here: the local outbox). It is a **standing sign-in secret, not a one-time code**: it does not expire and works until the administrator issues a new one. A new code ends the trader's sessions and the old code stops working at once. Five wrong attempts lock that Trader ID for 15 minutes.
- Verify-instance run on 22 Nov (21 of 21 checks passed): admin sign-in; Admin ID shown; trader request with the Admin ID → PENDING_APPROVAL (cannot sign in); approval → Trader ID in the response, no code in the response; the outbox e-mail carries Admin ID, Trader ID and Access Code; the hash is not the code; trader sign-in with the three values works, and works again; a wrong code gives 401; a trader e-mail on the admin form gives 401; "New Access Code" ends the trader's session, the old code then gives 401 and the new code 200.

## 4. Fix (repository only, not committed, not on :3300)

- `frontend/src/lib/canonicalOrigin.ts` (+ unit test) and `frontend/src/middleware.ts`: a page request (GET/HEAD, never `/api`) that arrives at `127.0.0.1` or `[::1]` on the same port as a `localhost`-pinned origin is sent (307) to the same path on `http://localhost:<port>`. Only loopback names, only the same port, and only when the pinned origin is `localhost`. The target is always the configured origin, so this cannot become an open redirect. Next rewrites every loopback host in a middleware redirect to `localhost`, so an origin pinned to `127.0.0.1` (the e2e harness) is deliberately left alone, which avoids a redirect loop.
- `frontend/src/app/login/LoginForm.tsx` and `page.tsx`: a 403 from the sign-in BFF (it returns 403 only for the address check) now says "Sign-in is not accepted at this address, so nothing was checked. Open http://localhost:3300/login and sign in there." It no longer blames the e-mail or password. Every other refusal still shows the same neutral text.
- Tests: unit 775/775 (frontend); Playwright, on spare ports with a separate build folder: `auth` + `onboarding` + `traderJourney` 36/36, `security` + `roles` 15/15. That includes a new test with the right credentials sent from the wrong address. Live on the verify instance: `127.0.0.1:3302/login?as=admin` → one redirect → `localhost:3302/login?as=admin`; the admin signs in, and a deep link to `/admin/traders` keeps the session.
- To put it on :3300: `build-frontend` then `up` (owner approval). **`build-frontend` also ships everything else in the working tree's frontend, including the v5 "Clarity" redesign.** Without it, `up` brings back the current build, and sign-in works as long as the address is exactly `http://localhost:3300`.

## 5. Owner steps

1. Approve the restart of :3300 (`bash tools/local-persistent/twins-local.sh up`; no migration is pending).
2. Open exactly **http://localhost:3300/login?as=admin** (not 127.0.0.1). Choose **Administrator** and type the e-mail with its stored spelling (`…@gamil.com`) and your password.
   If the password is forgotten: "Forgot password?" → enter the same `…@gamil.com` address → run `bash tools/local-persistent/twins-local.sh outbox 1` → open the reset link (one use, 30 minutes) → choose the new password yourself.
3. **Admin ID:** left menu → Trader Management → "Your Admin ID" (Copy).
4. **Trader ID:** the same page → Active traders → under the trader's name (`TRD-XXXX-XXXX`).
5. **Access Code:** on that trader's row press **Issue Access Code** → **Confirm new code**. The code is never shown in the browser. Read it in Terminal with `bash tools/local-persistent/twins-local.sh outbox 1` (subject "Your new TWINS Access Code"). That e-mail holds the Admin ID, the Trader ID and the Access Code. Keep it private.
6. Sign out, open http://localhost:3300/login → **Trader** → enter the Admin ID, Trader ID and Access Code.
7. New traders: give them your Admin ID → they choose Create account → Trader (name + e-mail) → their request appears under Pending requests → **Approve** → their Trader ID and Access Code go to the outbox (step 5's command) until SMTP is configured, and you pass them on.

Open owner decisions: correct the `gamil.com` address or keep it; the waiting `d…@gmail.com` administrator request; when to ship the fix with `build-frontend` (which also ships v5).
