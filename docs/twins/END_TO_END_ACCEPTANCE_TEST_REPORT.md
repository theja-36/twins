# End-to-end acceptance test report (26 November 2026)

> **Superseded for current numbers by [PHASE2_COMPLETION_REPORT.md](PHASE2_COMPLETION_REPORT.md) §4.** The later Phase 2 results: root unit 5 370; frontend 819; integration 1 940 / 0 / 57 on a fresh 90-migration database; full browser suite 753 / 753.

*Deliverable 9, owner directive of 26 Nov 2026. Every result below was run in this mission on branch `feat/master-build` (uncommitted tree). **Synthetic and simulated evidence is kept apart from real evidence**: no test in this report used a real provider, a real account or the persistent database.*

## 1. Where the tests ran

| Layer | Target | Data |
|---|---|---|
| Root unit | Node (vitest) | synthetic |
| Frontend unit | jsdom (vitest) | synthetic |
| Integration | a **throwaway** PostgreSQL 16 + Redis on tmpfs (`twins-fpa-pg` / `twins-fpa-redis`), freshly created and migrated to **87 migrations (0000–0086)** | synthetic fixtures (FIXTURE prices, test instrument specs) |
| Browser | the production build of the web app on spare port 3170 against the stub backend on 4070 (Chrome) | synthetic stub data, labelled FIXTURE |
| Persistent instance :3180 | **not tested and not changed in this mission** | — |

## 2. Final results (after the last change)

| Suite | Result |
|---|---|
| Typecheck, root (`tsc -b`) | clean |
| Typecheck, frontend | clean |
| Lint, frontend | 0 problems |
| Root unit | **5 361 passed**, 0 failed (368 files) |
| Frontend unit | **819 passed**, 0 failed (98 files) |
| Integration, fresh 87-migration database | **1 925 passed, 0 failed, 57 skipped** (169 files passed, 8 skipped) |
| Browser, full suite | **742 passed, 1 failed** on the run before the last fix. The failure was `traderJourney` "Signals: … nothing is ordered here", an earlier rule that Signals shows no Approve button, now superseded by the Approval inbox (§4). After the fix: `traderJourney` + `approvalInbox` **25 passed** |

The 57 skipped integration tests are the suite's standing skips; the same 57 were skipped in the earlier recorded runs (for example, 1 915 / 0 / 57 on 26 Nov).

## 3. New tests in this mission

| Test | Layer | Count | Proves |
|---|---|---|---|
| `tests/unit/decision/notify.test.ts` | unit | 7 | the fingerprint changes with anything decided on; tokens are 256-bit with only a hash stored; refusal order; NOT_CONFIGURED adapters never send; retry back-off and limits; forward-only life cycle |
| `tests/integration/auth/traderInboxApi.test.ts` | integration | 10 | see the list below this table |
| `tests/unit/shared/ivTermStructure.test.ts` | unit | 5 | contango, backwardation, flat, humped; nothing interpolated; mixed snapshots refused |
| `tests/unit/quant/r5Validation.test.ts` | unit | +1, 1 changed | the survivorship criterion |
| `frontend/src/bff/inbox.relay.test.ts` | unit (real relay) | 7 | strict bodies; leaked fields stripped; out-of-contract answers refused; refusals passed in the error shape |
| `frontend/src/components/signals/ApprovalInbox.test.tsx` | component | 5 | marked viewed once; confirmation before approve; reason before reject; server refusal shown; closed items offer no action |
| `frontend/e2e/approvalInbox.spec.ts` | browser | 5 | the card, the delivery badges and the "seen" status; confirm then approve; reject with a reason; phone layout; administrator 404; accessibility (axe) clean |

The integration test (`traderInboxApi.test.ts`) proves:
- dispatch records in-app DELIVERED and external SKIPPED_NOT_CONFIGURED, and is idempotent;
- isolation, both through the API and **under the real API role**;
- the forward-only life cycle;
- a stale view and a withdrawn recommendation are refused;
- approval happens exactly once;
- a link is single-use and hashed, including two concurrent redemptions;
- the database guards hold even for the table owner.

Changed pins (counts, not rules):
- migration counts 86 → 87;
- private routes 156 → 163;
- relayed reads +2 and the write allow-list +5;
- the `decisions:approve` route count 2 → 5, with its reason;
- the tenancy sweep's two reviewed administrator-read policies.

## 4. Defects found and fixed during this mission

| Found by | Defect | Fix |
|---|---|---|
| tenancy sweep (integration) | the first version of 0086 had single-column keys between owner tables and non-canonical policies | composite keys `(…, user_id)`; one canonical owner policy per table; the administrator read policy reviewed and listed; insert-shape rules moved into the trigger |
| inbox integration | link expiry was checked against the API's clock (the test runs in 2031) while the database stamps real time | expiry is now the database's answer, the same clock the single-use update uses |
| relay unit | refusals were not in the relay's error shape, so the browser would have shown a generic error | refusals are `{ error, state, message }` |
| boundary and lint tests | a browser file imported a type from the BFF; the countdown used `Math.*` | types moved to `src/api/inboxTypes.ts`; the countdown replaced by "valid until" |
| stop-loss guard test | quoted approval-state literals in new files | the shared `ACTION_APPROVE` / `ACTION_REJECT` constants |
| browser full run | `traderJourney` asserted "no Approve button on Signals" | narrowed to the signal cards (still none); the screen's only Approve is the inbox's, behind a confirmation |
| integration full run (first) | `marketFeedScope` timed out at 20 s while the browser suite ran alongside | passes alone and in the final full run (load, not a defect) |

## 5. Real-provider evidence

**None in this mission.** No Telegram, Kite, Apify, WhatsApp or e-mail provider was called. The link tests' "Telegram adapter" is a **test double**. That is SIMULATED evidence, and it is the reason the Telegram and WhatsApp channels remain NOT_CONFIGURED.

## 6. What end-to-end acceptance on the real instance still needs

1. Deploy 0086 on the owner's yes.
2. A trader with an Access Code.
3. Instrument terms and fee schedules.
4. A fresh Kite sign-in in market hours.

Then one real candidate can travel scan → decision → inbox → approval → paper fill → exit → outcome, and be checked on :3180 ([REMAINING_EXTERNAL_DEPENDENCIES.md](REMAINING_EXTERNAL_DEPENDENCIES.md)).
