# Research agents on the real feed files: offline replay (19 November 2026)

The production research agents were run on **copies** of the six files your own presses wrote on `localhost:3300` (price bars 12:11 IST, option data 15:02 IST). No provider was called, the instance and its database were not touched, and nothing was stored: packages were built in memory and discarded.

**What is real and what is not.** The data every agent read is real (your Kite data, the same files the worker reads). The **candidates are hypothetical**: no real candidate exists yet, so each one below was built from a real contract and a real price in those files. The clock was set to 15:02:30 IST, 16 seconds after the option read. This is therefore evidence that the agents read real data correctly. It is not a researched real candidate (WS-12 stays open for that).

Copies checked against the recorded hashes: instrument reference `15a65cf23edd`, quotes `2ccde0992a66`, option quotes `11086cb4fa6f`, option chain `cce30424be5d` (all equal to the hashes on the connection's history).

## 1. Sources the agents had

| Configured (6) | Missing (9) |
|---|---|
| price bars, last price, instrument list, quotes, option quotes, option chain | holiday calendar, economic calendar, macro, news, sentiment, index constituents, market data for constituents, historical pattern, historical outcome |

This is the same set the worker on the instance reports.

## 2. Nine candidates, per agent

| Candidate | Instrument verification | Liquidity | Options risk | Assessment |
|---|---|---|---|---|
| A. NIFTY index, buy, no contract (as the scanner makes them) | CAUTION `INDEX_UNDERLYING_NO_CONTRACT` | SUPPORTIVE, assessed on the nearest future (23 November), which has a real bid and ask | NEUTRAL (not an option) | INCOMPLETE |
| B. BANKNIFTY index, sell, no contract | CAUTION, same | SUPPORTIVE, nearest future | NEUTRAL | INCOMPLETE |
| C. NIFTY 25450 CE, 23 November (at the money) | SUPPORTIVE: found in Kite's list, 4 days to expiry | SUPPORTIVE: spread 0.24% | CAUTION: `IV_MISSING`, `GREEKS_INCOMPLETE` | INCOMPLETE |
| D. BANKNIFTY 62900 PE, 23 November (at the money) | SUPPORTIVE | SUPPORTIVE: spread 0.20% | CAUTION: same two | INCOMPLETE |
| E. NIFTY 26200 CE (top of the quoted window) | SUPPORTIVE | SUPPORTIVE: spread 1.06% | CAUTION: same two, plus `STRIKE_NOT_IN_CHAIN` | INCOMPLETE |
| F. NIFTY 27900 CE (listed, but outside the strikes the press read) | SUPPORTIVE | did not run: `QUOTE_NOT_AVAILABLE` | did not run: `OPTION_QUOTE_NOT_AVAILABLE` | INCOMPLETE |
| G. NIFTY 28200 CE (a strike the exchange does not list) | **BLOCKING** `STRIKE_NOT_LISTED` | did not run | did not run | BLOCKED |
| H. NIFTY 25450 CE for 24 November (the holiday; no such expiry) | **BLOCKING** `EXPIRY_NOT_LISTED` | did not run | did not run | BLOCKED |
| I. NIFTY 25450 CE with no expiry stated | **BLOCKING** `EXPIRY_MISSING` | did not run: `CONTRACT_INCOMPLETE` | did not run | BLOCKED |

Every verdict above is true of the data. In every case the assessment is INCOMPLETE or BLOCKED and the package halts: six required agents have no source (historical pattern, index constituents, macro, market calendar, news) or wait for the others (challenger). Nothing was qualified. (Candidates C to I also list the signal check as missing: they were built here without a stored signal, which a real Telegram candidate has.)

The three owner-decided rules (D17) behave on real data as they did on fixtures: an index named without a contract is a caution, not a false "not listed"; its liquidity is read from the nearest real future; the signal check is not required for a scanner candidate.

## 3. All 248 quoted contracts

Each of the 248 real option contracts was researched as a buy at its own last premium.

| Agent | Result |
|---|---|
| Instrument verification | 248 of 248 found in Kite's list |
| Liquidity | 235 supportive, 8 caution, 5 adverse |
| Options risk | 243 caution, 5 blocking |

- **Every one of the 248** carries `IV_MISSING` and `GREEKS_INCOMPLETE`. Kite sends neither and nothing is derived until a rate is set (decision D9). So no option candidate can be better than "caution" on options risk today.
- **The 5 blocking and 5 adverse** are thinly traded contracts whose last trade was far from the current bid and ask, so a candidate "at the last premium" is already through its own stop (`PREMIUM_THROUGH_STOP`, `ENTRY_FAR_FROM_QUOTE`, `NO_TRADED_VOLUME`). Correct behaviour, and partly an effect of how these test candidates were built.
- **160 of 248** carry `STRIKE_NOT_IN_CHAIN`. The press reads quotes 15 strikes each side of the money but builds the chain 5 strikes each side (an operator setting whose default was never approved). Decision D21 below.

**Spreads on the real quotes** (all 248 two-sided), in basis points of the mid: lowest 16, quarter 29.5, median 38.9, three quarters 65.4, nine tenths 109.4, highest 818.

- **95 of 248 (38%) are wider than 50 basis points**, the sizing guard's limit for every instrument. Once a quote source is wired to sizing, more than a third of near-the-money index options would be refused on spread alone. This is the evidence decision D11 was waiting for.
- 1 of 248 is wider than 5%, the market gate's separate limit for options.

## 4. How ageing data is treated

The same at-the-money candidate, with the clock moved forward and the files unchanged:

| Clock | Liquidity | Options risk |
|---|---|---|
| 16 seconds after the read | SUPPORTIVE | CAUTION (no volatility, no greeks) |
| 20 minutes after | CAUTION `QUOTE_STALE` | CAUTION, plus `OPTION_QUOTE_STALE`, `CHAIN_STALE` |
| 40 minutes after | did not run: `QUOTE_TOO_OLD` | did not run: `OPTION_QUOTE_TOO_OLD` |

The price bars were 171 minutes old at the option read (the two buttons were pressed three hours apart). The two chart agents still completed, each with `OHLC_SNAPSHOT_STALE` and `LAST_PRICE_STALE` cautions. For a real candidate, press **Refresh my market feed** and **Refresh option data** together, then **Scan now**.

## 5. Two defects found, both fixed in the repository (not on the instance)

1. **The package contradicted its own options agent.** The option section of the package said "option quote missing, underlying price missing" for a contract whose quote the options agent in the same package had just read. Nothing handed that section the times. Fixed: it now takes the quote's time from the options agent's own evidence in the same run, and the underlying's time only when the price came from that quote. Re-run on the real files: C, D and E now say quote and underlying price OK; F to I still say missing, correctly. Lot size, tick size and greeks still say missing: no contract master exists. `packages/agents/src/research/optionsRiskMapping.ts`, `run.ts`; 6 new tests.
2. **The research screen showed bare codes for agents that did not run.** Six of thirteen rows on every real package. Each code now has one plain sentence beside it (for example "No macro data source is connected on this server, so this check has no evidence"). The code stays visible; an unknown code gets no invented sentence. `frontend/src/lib/agentErrorCodes.ts`, `ResearchWorkspace.tsx`; 7 new tests.

## 6. Not covered

- **A real candidate.** The scanner has not produced one; these candidates are hypothetical.
- **The worker's own run.** The replay calls the same functions with the same settings, in a separate process. The worker on the instance has not researched anything.
- **A quiet session or market close.** One snapshot, taken at 15:02 on a normal trading day.
- **A second source.** No figure was compared with another provider.

The replay script and its output are at `/private/tmp/claude-501/-Users-sara-twins/1bcd93ca-7c5c-4e77-9620-1508b9b69551/scratchpad/replay/` (a temporary folder; this report does not depend on it).
