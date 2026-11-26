# Moneycontrol: connection test and terms review (21 November 2026)

Phase 2, Part E (owner directive "TWINS — PHASE 2"). A controlled, one-off investigation of `https://www.moneycontrol.com` for the existing website connection `money control` (`140c60a9…`, start page `https://www.moneycontrol.com`, allowlist `www.moneycontrol.com`). Nothing was bypassed: no other user agent, no proxy, no retry, no CAPTCHA or login step, no rendering of the site as a crawl. No terms request, approval, preview, rules or crawl was made, and the connection is still off.

**Verdict: automated collection is EXPRESSLY PROHIBITED without Moneycontrol's prior written permission, and the site's bot protection refuses TWINS's crawler. STOP: do not approve. Part F (live preview) was not run.**

## 1. Connection test (TWINS's own production code, run once at 10:04:38 UTC)

Run with the production egress policy (`strictEgress(["www.moneycontrol.com"])`: https on 443 only, pinned DNS, no private addresses), TWINS's `RobotsGate` and the web adapter's connection test, in a standalone script that touched no database. TWINS's user agent: `TWINS-WebIntel/1.0 (self-hosted research crawler; respects robots.txt)`.

| Check | Result |
|---|---|
| DNS | `www.moneycontrol.com` → 2.16.210.62 (IPv4; an Akamai address); public, accepted by the egress policy |
| TLS | handshake TLS 1.3; certificate valid and trusted (DigiCert Global G3 TLS ECC SHA384 2020 CA1; subject `nw18.com`, subject alternative names cover the host); valid 7 Oct 2026 – 23 Apr 2027 |
| robots.txt | `GET https://www.moneycontrol.com/robots.txt` → **HTTP 403** from `AkamaiGHost`, no redirect, 388-byte HTML error page (SHA-256 `91ee66dc…7ffa42`) |
| Robots decision | `DISALLOW_ALL`, reason `ROBOTS_HTTP_403`: TWINS fails closed when robots.txt cannot be read, so the start page is never requested |
| Start page | not requested (stopped at robots.txt) |
| Redirects | none |
| Outbound policy | allowed (allowlisted host, https:443, public address) |
| **Connection test** | `ok: false`, `errorCode: PERMISSION_DENIED`, evidence `webCheck: ROBOTS_REFUSED`, `webHttpStatus: 403` (55 ms) |

This explains the 11 failed tests of 08:16–08:23 UTC (recorded before Phase 1 named the check): the site's edge refuses TWINS's honest crawler user agent. TWINS will not change its user agent or render the site in a browser to get around this.

## 2. Official terms (read in a browser, as a person would, 21 Nov 2026 ~10:10 UTC)

Official documents, linked from the homepage footer:

| Document | URL | Status |
|---|---|---|
| Terms & Conditions (Terms of Use) | https://www.moneycontrol.com/cdata/termsofuse.php | read |
| Privacy Policy | https://www.moneycontrol.com/cdata/privacypolicy.php | linked; not needed for this question (it concerns personal data) |
| Disclaimer | https://www.moneycontrol.com/cdata/disclaim.php | linked |
| RSS feeds directory | https://www.moneycontrol.com/india/newsarticle/rssfeeds/rssfeeds.php | **HTTP 410 "removed"**: no official feed is offered there |

(`/terms-use/`, tried first, is not the terms page: it led to a login page and then an Akamai error.)

**Version / date:** the page shows no version number and no "last updated" date. Clause 5 says changes take effect when posted.

**Evidence hashes (SHA-256 of what was read):** terms text section (21 280 characters, from "TERMS OF USE" to clause 22) `504726c2e47dcf65ff659c80d56ce60b85454efcc6647577caa0bdc1d13f9031`; the whole page's HTML at that moment (880 383 bytes; includes changing advertising, so it will not reproduce) `679f7bce783918824524fb3327440aaf413e10c7de2f2698277c755994d20b40`.

**Relevant clauses (paraphrased; numbering as on the page):**

| Clause | What it says |
|---|---|
| 4.3 | Without written authorisation from NW18 (Network18), users may not copy, reproduce, republish, post, transmit or distribute any material or content of the site. |
| 4.4 (ii) | Users may not use the site's information or content in a searchable or machine-readable form, including as a database, for any purpose (AI training is named), unless authorised in writing beforehand. |
| 4.4 (iii) | Users may not use automated systems (bots, scrapers, spiders, crawlers, miners or similar) to access, monitor, download, copy or extract any part of the site or its content without Moneycontrol's prior express written permission. |
| 4.4 (iv) | No distributing, publicly displaying, publishing or storing the site or its material through any other person or entity without prior written authorisation. |
| 4.5 | Any other use requires prior written consent and may require a fee. |
| 4.6 | A user who breaches 4.4 is liable (the clause sets out consequences). |
| 9 | Access is a limited, non-transferable licence conditioned on these terms. |
| Footer (every page) | Reproduction of news articles, photos, videos or other content, in whole or in part, without express written permission is prohibited. |

## 3. Assessment

| Question | Answer |
|---|---|
| Is automated collection of headlines, links and short excerpts permitted? | **No: expressly prohibited** without prior express written permission (4.4 (iii)); storing it as a database is prohibited too (4.4 (ii)), and reproducing it (even in part) needs written permission (4.3, footer). |
| Attribution | not a route to permission: the terms require written permission, not attribution |
| Feed or licensed API preferable? | No official feed is currently offered (the RSS directory returns 410). The only permitted route is a written licence from Network18 Media & Investments Limited (`grievanceofficer@nw18.com` is the published contact for grievances; licensing contacts are not on the terms page). |
| Technical access | refused anyway: robots.txt answers 403 to TWINS's crawler |
| **Recommendation** | **Do not approve this website's terms.** Either obtain written permission / a licence from Network18 (and record it as the terms evidence), or disconnect the `money control` connection and use sources whose terms allow automated collection (for example official exchange and regulator publications, or a licensed news API). |

This is an analysis of the published terms by TWINS's engineering assistant, not legal advice. The decision is the platform owner's.
