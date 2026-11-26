# R4 news, Apify and FRED (R4-H)

## 1. News / RSS

**Status: IMPLEMENTED · real fetch NOT VERIFIED** (fetching any real feed is an external call; none was authorised in R4).

| Item | Existing implementation (inspected) |
|---|---|
| Source catalogue | `apps/api/src/news/sourceCatalogue.ts`: each source has its own allowed hosts; a feed URL outside them is refused |
| Licensing and approval | An administrator must approve each connection's licence before it can be enabled (`licence_approval_required`); unknown licence = UNKNOWN |
| Fetching | Controlled egress; HTTPS only; redirects refused; size and time bounded |
| Publisher timestamps | Items without a valid publication time are not dated by TWINS (`parsePublished`) |
| Duplicates | Existing news pipeline dedupe |
| Entities / instruments / events | News-impact and channel-news agents; AI summaries labelled AI-DERIVED |
| Google News | Catalogued as an AGGREGATOR with "No approved access method is verified. Its RSS output is not treated as a licensed API." It is never presented as a direct publisher feed |
| Robots and terms | No scraping of sources that prohibit it; no bypass of robots, authentication or licensing (feed-only collection) |

No code change in R4, except that the shared HTTP helper now caps the body while streaming.

## 2. Apify

**Status: IMPLEMENTED · CREDENTIAL_BLOCKED · actor runs PAID_CALL_BLOCKED.**

| Item | State |
|---|---|
| Authentication | Bearer token (the documented, preferred method); `GET /v2/users/me` is the connection test and **starts no run** |
| `/users/me` privacy | The page shows the response includes e-mail, profile, plan and a **proxy password**. TWINS reads only `username` in memory, returns nothing from it and stores nothing (`apify.ts` `me()`) |
| Actor metadata and approval | `GET /acts/{id}`; only administrator-approved actors with a frozen input (Stage 10.4) |
| Run creation | `POST /acts/{id}/runs` with `timeout`, `memory`, `maxItems`, `maxTotalChargeUsd`, `waitForFinish=0`: **never retried** (a retry could create a second paid run) |
| Run status / dataset | Bounded reads with pagination headers |
| Actual cost | Provider-reported `usageTotalUsd` only; otherwise ESTIMATED |
| Timeouts / 429 | Reads retry on 429/5xx with Retry-After; **R4: first back-off 500 ms**, Apify's documented starting delay (was 250 ms) |
| Uncertain runs | R3 reconciliation: never re-sent; released only with evidence the run never started; settled on the provider-reported cost; otherwise kept reserved |

A real connection test (`apify.me`) is free and starts nothing. Any run needs separate explicit approval.

## 3. FRED

**Status: IMPLEMENTED · CREDENTIAL_BLOCKED.**

| Item | State (checked against the series/observations page, 2026-11-15) |
|---|---|
| Authentication | 32-character lowercase alphanumeric key, query parameter; validated locally before any request |
| Series search / metadata / observations | Bounded reads (`limit` ≤ 1000 here; the API allows 100 000) |
| Missing values | **The page does not state the notation.** TWINS treats ANY non-numeric value as MISSING (`value: null`), never filled or interpolated |
| Revisions | `output_type` 4 (initial release only) is supported; `realtime_start`/`realtime_end` are kept as the vintage window and **never presented as a release date** |
| Observation dates | Freshness is judged on the observation (reference) date with a per-frequency tolerance; a future-dated observation is not trusted |
| Release dates | Not returned by this endpoint: **never claimed** |
| Rate limits | 429 → one retry honouring Retry-After (capped at 5 s) |

R4 change: the 8 MB response cap is enforced while streaming.
