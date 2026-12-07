# Paid requirements and procurement plan
As of 19 October 2026. Separate verified advertised amounts from planning envelopes and quote-required items. Recheck account checkout, taxes, exchange entitlements and cancellation terms before buying. No subscriptions are purchased by this pack.

## What is compulsory and when?
| Item | Stage | Is payment inherently compulsory? | Basis / action |
|---|---|---|---|
| existing Hostinger VPS | hosted staging/shadow | hosting capacity required, new purchase not automatically needed | existing plan reported by owner; capacity/renewal/location unverified |
| static outbound execution IP | self-hosted broker writes | technical requirement; extra fee may be zero if existing VPS supplies stable dedicated egress | verify actual source IP/whitelist, not just inbound domain (S04/S08) |
| broker trading account + relevant permissions | live | eligible account required; fees depend on broker | confirm KYC, F&O entitlement, API and current eligibility |
| live executable quotes | realistic shadow/live checks | reliable entitled data required; paid broker plan often selected | use one feed first, not three subscriptions |
| expired option history | target probability/backtest claims | adequate lawful history required, but purchase not universally compulsory | can collect forward data legally; history purchase conditional on coverage/rights |
| AI inference | optional AI narrative | not compulsory for deterministic MVP | hosted paid tokens optional; cap or disable |
| off-server backup storage | operational release | off-host recoverability required by this design; exact provider fee variable | choose rights/retention/security and verify restore |
| domain/TLS | public hosted endpoint | HTTPS required; a new paid domain not inherently required | existing domain/subdomain may suffice; cert option depends on setup |
| brokerage/statutory charges + capital | live trades | actual applicable charges/capital cannot be omitted | not the same as software subscription budget |
| commercial legal/data licensing review | commercial rollout | separate launch prerequisite; fee quote-specific | outside personal-use baseline |

## Verified broker price references
- Dhan trading APIs advertised without monthly trading-API subscription charges; data subscription is ₹499 plus applicable taxes per month / 30-day renewal according to Dhan support (S01/S02). Confirm coverage before buying.
- Zerodha: official support lists free Personal capability and Connect at ₹500 per app/month including real-time WebSockets and historical candles (S06). Its page also describes conditional developer credits; do not assume eligibility or trade more to earn a rebate. Tax treatment must be confirmed at checkout.
- Groww: official API docs exist (S05); current cost was not reliably established in this review. Mark quote/checkout required, not free.
- Historical expired option candles, depth history, Greeks and global/news licences are not guaranteed by either headline price.

## Planning envelopes — estimates, not vendor quotes
| Stage | Suggested spending control | Exclusions |
|---|---|---|
| audit stabilization with fixtures | avoid new data/AI subscriptions | existing VPS renewal and developer tooling still cost money |
| one-broker fresh-data shadow | one verified broker data plan + existing infrastructure + chosen backup cost | historical archive, optional AI, taxes as applicable |
| optional hosted AI trial | owner-set cap e.g. ₹500–₹2,000/month; default off until approved | not a token-price quotation or necessary spend |
| historical options procurement | quote required; do not invent a price | depends on dates, granularity, exchange, rights and expired coverage |
| live pilot | preceding operational costs + actual charges and explicitly limited capital | loss risk, incident handling, professional review |

Do not publish a fake all-in ₹999/₹2,000 promise: existing hosting renewal, archive quality and data rights can dominate. If choosing Zerodha, a starting formula is ₹500 data + actual incremental hosting/IP + off-site backup + optional AI + optional historical licence, with checkout/taxes verified. Do not add Dhan and Zerodha plan costs unless both are deliberately used.

## Buy in this order
1. Inventory current paid plans/renewals and VPS capacity; no new purchase.
2. Finish R0 tests with synthetic fixtures.
3. Verify exact broker data capability; buy one plan only if needed.
4. Record forward shadow data within retention rights.
5. Procure historical options only after sample dataset passes quality checks.
6. Enable optional AI with per-request/day/month token and rupee caps, caching and circuit breaker.
7. Consider broader global/news feeds only when measurable incremental value justifies cost.

## Purchase record template
Vendor / purpose / plan / currency / tax / amount / renewal / entitlement / redistribution/storage limits / cancellation / API limits / outage fallback / owner approval / verified date. “Pending” means a blocker, not permission to use scraped substitutes.
