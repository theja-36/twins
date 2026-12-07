# GitHub reuse and licence decision register
Checked public documentation on 19 October 2026. Repository HEAD can change; pin a release/commit and review actual licence files, transitive dependencies, security and maintenance before adoption. Free software is not free market data or a production execution warranty.

## Verified trading resources
| Resource | URL | Observed licence | TWINS use | Decision |
|---|---|---|---|---|
| TA-Lib Python | https://github.com/TA-Lib/ta-lib-python | BSD-2-Clause on wrapper; review C library separately | research/indicator calculations, parity fixtures | preferred candidate; keep notices (S11) |
| VectorBT | https://github.com/polakowo/vectorbt | Apache 2.0 + Commons Clause; source-available/fair-code, not unrestricted Apache | optional personal offline research and parameter sweeps | restricted-use review; not default SaaS dependency (S10) |
| Backtrader | https://github.com/mementum/backtrader | GPL-3.0 | optional event-driven research reference, custom option/cost/feed models | review distribution/linking obligations; not drop-in execution (S12) |
| OpenAlgo | https://github.com/marketcalls/openalgo | AGPL-3.0 | architecture reference, broker lifecycle patterns, optional separately assessed evaluation | do not wholesale copy into closed-source platform (S13) |
| VectorBT Backtesting Skills | https://github.com/marketcalls/vectorbt-backtesting-skills | MIT stated in README | agent research workflow examples and walk-forward templates | reference only after review; dependency licences still apply (S14) |

VectorBT restrictions do not disappear because an MIT example imports it. Running a dependency in another container does not automatically remove licence obligations. AGPL/GPL consequences depend on use/modification/conveyance/network interaction; legal review is required before commercial integration. This is not legal advice.

## Reuse boundary
Reuse established indicators/framework primitives when licensed appropriately. TWINS must own/test signal versioning, instrument resolution policy, deterministic risk, approval envelope, account reservations, order reconciliation, audit provenance and model promotion. Broker adapters should follow official docs/SDKs for the pinned supported version; an SDK does not implement TWINS risk policy.

## Existing infrastructure dependencies
Fastify, Drizzle, BullMQ, database/cache images and UI libraries remain candidates already reported in the audit or proposed in this pack. Their exact installed versions, edition licences and advisories were not inspected here. Generate an SBOM and version-specific licence inventory; do not mark them all “MIT/free for any use” from memory. Pin Redis/database images explicitly rather than floating latest tags.

## Adoption checklist
- Record repo URL, commit SHA/release, artifact checksum and provenance.
- Review LICENSE/NOTICE and all optional/transitive modules.
- Run dependency/secret scans and inspect network/install scripts.
- Add wrapper interface and deterministic fixture tests.
- Verify numerical conventions, NaN/warmup, rounding and timestamps.
- Benchmark against workload; document update/rollback strategy.
- Add third-party notices and owner approval before restricted/copyleft integration.
- Never give unreviewed agent skills production SSH/broker credentials.

## Avoided shortcuts
Crypto bot forks do not solve Indian option expiry/lot/greeks rules. OHLC equity strategy templates do not supply calibrated option target probabilities. Repository fee/lot-size constants must not be used as current exchange truth. No library is approved for automatic order placement merely because it has many stars.
