# Stage 10: provider registry, status and truthful data labels

Scope: ONE vertical slice on the existing integration machinery (Kite feed and snapshots, GDELT/FRED exporters, Dhan option-chain import, Telegram intake, snapshot validation, source health). No second pipeline, no fixture presented as live, PAPER only.

## What was added
- `apps/api/src/providerRegistry.ts`: one static declaration per source (domain, origin, official documentation link, credential variable NAMES, published rate limit, the `source` strings that mean "the real provider", supplied fields, limitations, and a verification level taken from the repository's own records). `labelFor` is the single place a label is decided: LIVE needs a registered real source AND a feed inside its freshness window; a stale real feed is DELAYED; fixture/test/unrecognised sources are FIXTURE; missing, expired, malformed or unsafe feeds are UNAVAILABLE. A provider is shown with its WORST feed label.
- `apps/api/src/providerStatus.ts` + `GET /data-providers` (session, `market:read`, shared, read-only): combines the registry with `listSnapshots` (existing freshness policy), `buildSourceHealth` (existing exporter files), credential PRESENCE and the newest Telegram message. It makes no network request and never returns a credential value.
- The paper execution price source label now comes from the price file's declared `source` (`priceLabelForSource`), not a hard-coded FIXTURE: LIVE only for a registered real price source.
- Frontend: Data Providers screen (`/providers`, UNDERSTAND), strict relay schema, summary counts, per-provider details (supplies / does not supply, evidence, credentials by name, feeds with declared source, source time and age).

## Verification levels (never higher than the evidence)
| Source | Evidence | Basis |
|---|---|---|
| Kite instrument master | REAL_DATA_VERIFIED | docs/twins/KITE_LIVE_CONNECTIVITY_RUN.md (2026-10-31): real dump, 110,311 rows. Not re-run. |
| Kite quotes / candles / ticks | REAL_RESPONSE_SEEN | same run; every value stale. Not re-run. |
| GDELT news | REAL_RESPONSE_SEEN | one article list 2026-11-05; in Stage 10 the host answered HTTP 429 and one connect timeout, no data. |
| GDELT sentiment, FRED, Dhan, Kite option chain, Telegram, owner CSVs | CODE_AND_TESTS_ONLY | no live response recorded |

No provider credential was present in this session, so no new authenticated connection was made.

## Not done
No new provider adapter. No change to the Kite feed or exporters. Provider status is not (yet) a hard gate on research or decisions beyond the gates that already exist (fresh-price requirement, STRICT snapshot validation, mandatory stop-loss); Stage 10 makes their state visible and labels prices truthfully.
