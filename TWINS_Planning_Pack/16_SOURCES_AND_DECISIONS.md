# Evidence, source register and open decisions
Checked: 19 October 2026. Public pages describe documentation/advertised capability, not proof of account entitlement or successful integration. URLs are preserved for implementation-time rechecking. Attached audit is a static third-party report, not a repository inspection conducted for this pack.

## Source register
| ID | Source | Supported point |
|---|---|---|
| A01 | Owner-uploaded tttta.pdf, 17 pages | reported stack, existing code, defects and no runtime test execution |
| U01 | Owner’s detailed TWINS idea in conversation | desired intake → evidence → risk → approval → execution → learning workflow |
| S01 | https://dhanhq.co/trading-apis | advertised free trading APIs; separate data pricing |
| S02 | https://dhan.co/support/platforms/dhanhq-api/how-does-the-dhanhq-data-api-subscription-work/ | ₹499 plus applicable taxes; 30-day renewal |
| S03 | https://kite.trade/docs/connect/v3/ | Kite APIs, streaming, backend-secret handling, auth prerequisites |
| S04 | https://dhanhq.co/docs/v2/orders/ | order operations, correlation lookup and static IP for writes |
| S05 | https://groww.in/trade-api/docs | official Groww API entry point; retrieved content insufficient to verify pricing |
| S06 | https://support.zerodha.com/category/trading-and-markets/general-kite/kite-api/articles/what-are-the-charges-for-kite-apis | free Personal vs ₹500/month/app Connect; conditional credit policy |
| S07 | https://www.sebi.gov.in/sebi_data/attachdocs/sep-2025/1759232056254.pdf | September 30, 2025 circular; all-broker applicability from April 1, 2026 |
| S08 | https://nsearchives.nseindia.com/web/sites/default/files/inline-files/FAQ_Retail%20Algo_03112025_NSE.pdf | tech-savvy client static IP/hosting, API order tagging and order-type restrictions; circulars prevail over FAQ |
| S10 | https://github.com/polakowo/vectorbt | Apache 2.0 + Commons Clause, use restrictions and optional dependency caveat |
| S11 | https://github.com/TA-Lib/ta-lib-python and https://ta-lib.org/ | indicator wrapper; BSD-2-Clause wrapper and BSD library context |
| S12 | https://github.com/mementum/backtrader | event-driven simulation features, GPL-3.0 |
| S13 | https://github.com/marketcalls/openalgo | trading platform patterns and AGPL-3.0; optional capabilities vary |
| S14 | https://github.com/marketcalls/vectorbt-backtesting-skills | agent research examples, MIT README statement; dependencies separate |

## Proposed ADR register
| ADR | Proposal | Status / reason |
|---|---|---|
| 001 | retain TypeScript control plane; optional Python research | proposed; preserves existing investment |
| 002 | personal-use, long single-leg options, one broker first | proposed; reduce safety/compliance scope |
| 003 | Zerodha first target; Dhan alternate | proposed; prior direction, pending capability/account verification |
| 004 | PostgreSQL durability + outbox/inbox, Redis transport | proposed; crash/retry correctness |
| 005 | separate analysis, risk, human approval and execution states | proposed; no overloaded APPROVE semantics |
| 006 | probabilities unavailable until adequate validation | proposed; avoids heuristic confidence misrepresentation |
| 007 | no whole-platform OpenAlgo fork | proposed; architecture/licence scope controlled |
| 008 | risk/approval/paper gates before writes, AI optional | proposed; safety dependencies over original feature order |

## Unresolved blockers
Current repo HEAD and test results; separate DOCX; source/channel access; first contract family and broker; account eligibility; exact feed/expired-option entitlement; historic data rights; UK-hosted/India broker latency and permitted hosting; approved risk budget; backup capability; current broker/NSE/BSE operational restrictions; commercial intent if scope changes.

## Evidence updates
On every implementation gate append verified date, commit/config version, source of evidence, actual command/test result, reviewer and changed assumptions. Do not upgrade a status based on model confidence, marketing screenshots or successful code generation alone.
