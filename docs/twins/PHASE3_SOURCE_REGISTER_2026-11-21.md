# Phase 3 source register: official Indian financial-news sources (21 November 2026)

Part A of the directive "TWINS — PHASE 3". Each source was read **as a person would, in a browser** (no TWINS request, no crawler user agent, nothing bypassed, no cookie banner accepted), 21 Nov 2026 13:30–13:40 UTC. Clauses are paraphrased, not legal advice; the SHA-256 is of the policy text as displayed (the page section named), so a later reader can tell whether it changed. An administrator approving a source still reads the page themself and records the text they read (migration 0081).

| Source | Official feed / API | robots.txt (browser read) | Terms, in short | Verdict |
|---|---|---|---|---|
| **PIB — Press Information Bureau** (Government of India, all ministries incl. Finance) | Press Releases RSS `https://pib.gov.in/RssMain.aspx?ModId=6&Lang=1&Regid=3` (20 items; **title and link only, no publication time**); each release page shows "Posted On: <D MON YYYY h:mmAM> by PIB <office>" in `#PrDateTime` (India Standard Time, not written on the page) | a browser gets the site's error page; **TWINS's crawler (its honest user agent) gets HTTP 403**, so TWINS fails closed (controlled run, 21 Nov 13:44–13:47 UTC) | **Copyright Policy** (shown in Hindi; SHA-256 `241a5343…e379`): material may be reproduced free of charge without prior approval, reproduced accurately, the source prominently acknowledged; third-party material excluded. **Terms of Use** (`68cd6c50…de6e`): a disclaimer (not a legal statement, verify before relying, no liability, Indian courts). **Hyperlinking Policy** (`1db5fa18…8989`): about outbound links only | **TERMS PERMIT, SITE REFUSES THE CRAWLER**: chosen first (most permissive terms), but its server refuses TWINS's robots.txt request (403), so nothing is collected. TWINS will not change its user agent or render the site to get around this. To use PIB, the owner would ask PIB to allow the crawler. The page time would need the declared +05:30 format (built) |
| **SEBI** (securities regulator) | `https://www.sebi.gov.in/sebirss.xml` (press releases, circulars, orders; `ttl` 60 min; empty on 21 Nov, a Saturday) | `User-agent: *` — only `/js`, `/css` (and the Hindi copies) disallowed | **Website Policy** (`a98c57bc…3f4f`): linking directly to its pages needs **no** permission (they ask to be told); framing not allowed; reproducing material is free of charge **after asking permission by e-mail**, reproduced accurately, source acknowledged | **PERMITTED WITH A CONDITION**: send SEBI the permission e-mail before storing headlines and excerpts (an owner action); candidate second source |
| **RBI** (central bank) | RSS: press releases `https://rbi.org.in/pressreleases_rss.xml`, notifications, speeches, tenders, publications — offered "to receive automatic site updates" | **refused** to a browser (HTTP 418 "Unauthorised Access"); TWINS fails closed on a refused robots.txt | **Disclaimer** (`d04a54ac…7598`): "caching and links to, and the framing of" the site are prohibited except as set out; linking to an internal page needs RBI's **prior permission**; RBI may block any address | **NOT PERMITTED without written permission** (caching and deep links), and robots.txt is refused: do not onboard |
| **NSE, BSE** (exchanges) | listed in the catalogue (`rss-nse`, `rss-bse`) | not read in this pass | not read in this pass | **NOT REVIEWED**: stays UNKNOWN (treated as not approved) |
| **Moneycontrol** | none official (RSS directory removed, 410) | refused (403, Akamai) | **prohibits** automated collection without written permission (`MONEYCONTROL_TERMS_REVIEW_2026-11-21.md`) | **PROHIBITED**: stays DISABLED until written permission |

**Reliability classes and update frequency (recorded for the exporter, Phase 3 §3).**

| Source | Reliability class | Typical update frequency | Collection frequency to request |
|---|---|---|---|
| PIB press releases | OFFICIAL (primary government source) | dozens of releases a day on working days, fewer at weekends | every 60 minutes (feed + only new release pages; each run at most 10 pages, 6 requests a minute) |
| SEBI feed | OFFICIAL (regulator) | a few items a working day | every 60 minutes, after the permission e-mail |
| RBI feeds | OFFICIAL (central bank) | several a working day | not collected (permission needed) |
| GDELT (existing exporter, not installed) | UNVERIFIED (aggregator, discovery only) | continuous | n/a |

**Rate limits.** None of the three publishes a numeric rate limit. TWINS's own limits apply: robots.txt honoured (fail closed on refusal), at most the rules' requests per minute (6 for PIB), one crawl per domain at a time (Phase 3), at most 10 article pages per run, conditional requests for pages already seen, and a doubling back-off after failures.

**Why PIB first.** Its copyright policy needs no prior approval (attribution only), its terms impose no robots restriction (but its server refuses TWINS's crawler: robots.txt answers HTTP 403, see the table and Part F; Phase 3.1 audit correction), and its press releases are the primary official record for Finance Ministry, statistics (GDP, CPI), and other policy announcements. Its feed has no timestamps, so the collection must read each new release page once; the publication time is taken from the page with an administrator-declared format and the fixed India Standard Time offset (+05:30), never guessed.

## Controlled real collection (Part F), 21 Nov 2026 13:44–13:47 UTC

Run once, in the THROWAWAY test database only, through TWINS's real code path (Integration Hub services, the worker's `processWebCrawlJob`, the production egress policy, robots.txt fail-closed), for PIB's press-release feed with a 5-article cap at 6 requests a minute:

| Step | Result |
|---|---|
| Connection test before the terms were approved | refused WITHOUT any request (`TERMS_NOT_APPROVED`, latency 0) |
| Terms approved by a second (test) administrator with the reviewed Copyright Policy text | recorded (evidence row, SHA-256) |
| Connection test after approval | `ROBOTS_REFUSED`, HTTP 403 on `https://pib.gov.in/robots.txt` (TWINS's user agent) |
| Rules proposal preview | stopped at robots.txt (`ROBOTS_DISALLOWED`), no baseline |
| Crawl (worker) | outcome `ROBOTS_DISALLOWED`, the source put on HOLD; 2 requests, 384 bytes, 0 pages fetched, 0 evidence |
| Second crawl | refused: the source is on hold until an administrator reviews it |
| Requests sent to PIB in total (both runs) | only robots.txt requests (about seven); no content page fetched |

**Result: no permitted source is collectable by TWINS today.** PIB refuses the crawler; SEBI permits it technically (robots allows; whether the feed carries publication times is NOT verified: it was empty on 21 Nov; Phase 3.1 audit correction) but its terms need an e-mailed permission before headlines are stored; RBI and Moneycontrol are not permitted. Every Phase 3 component was therefore validated end to end on the fixture site and synthetic ledger rows (integration tests), and the real-site run validated the refusals. Owner action: send SEBI the permission e-mail (or ask PIB to allow the crawler); then onboard that source through the Hub.
