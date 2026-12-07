# Step 45 — Instrument-master updates (requirement MD-03)

Status on 2 December 2026: **built in the repository, not deployed, not committed.** Migration `0104` is repository-only. Unit tests ran; the PostgreSQL test, the typecheck and the
browser check did **not** run in this step (see section 7).

Requirement MD-03 (`REQUIREMENTS_REVERIFICATION_GR16.md`): *"Instrument-master updates and historical-vs-current resolution: PARTIAL. Terms and fees resolve by effective date; there
is no automatic instrument-master update feed."* Related: owner blocker B3 (`FINAL_OWNER_ACTIONS.md`: official instrument terms have 0 rows, so nothing can be sized) and open
decision C3 (an expiry written without a year).

## 1. What existed before this step

| Thing | Where | What it is | Effective date means |
|---|---|---|---|
| **Sizing terms** | table `quant_sizing_terms` (migration 0070); `packages/database/src/stores/quantIntelStore.ts`; read by `packages/planning/src/databaseSpecs.ts` | One row per exchange, underlying and instrument type (lot size, tick size, freeze quantity). **This is what sizing reads.** `OFFICIAL` (names its circular) or `OPERATOR_FILE` (no reference: usable, sizing stays RESTRICTED) | The start date the administrator typed. The row with the latest start on or before the IST day decides; if that row has ended the answer is "none" |
| How a sizing row gets there | Platform datasets screen (`/admin/datasets`) → "Add sizing terms" → `POST /admin/quant/platform` with `kind: SIZING_TERMS` | Typed by an active administrator; append-only; 0 rows on the live system (blocker B3) | — |
| **Research instrument terms** | table `quant_instruments` (0067), kind `INSTRUMENTS` on the same route | Per-contract dated terms for backtests and dataset checks. Uploaded as a JSON document the administrator writes by hand | `effectiveFrom` / `effectiveTo` typed in the document |
| **Fee schedules** | table `quant_fee_schedules` (0067), kind `FEES` | Dated fee schedules per segment | Start instant typed in the document |
| **Provider snapshot file** | `scripts/options-import-kite.ts` → `packages/signals/src/options/kiteImport.ts` (`buildKiteSnapshot`); also `dhanImport.ts` | An offline command turns a Kite instruments dump (CSV) into ONE JSON file on disk. The worker uses it as its options contract master only when `TWINS_OPTIONS_PROVIDER_SNAPSHOT` names it | None. The file is replaced whole: no history, no record of what changed |
| **Feed instrument reference** | `owner-feed.instrument-reference.json`, written by `apps/api/src/integrations/ownerOptionFeed.ts` from the document `packages/kite/src/twinsExport.ts` builds | The Kite adapter's option-data read (`optionData`, decision D15) fetches `GET /instruments` and parses it with `packages/kite/src/instruments.ts` (`parseInstrumentsCsv`). The file keeps market, underlying, type, expiry, strike, lot size. **No token, no tick size, no history**; each refresh replaces it | None |

So the Kite instruments dump was already parsed in **two** places (the live feed's `parseInstrumentsCsv`, and the offline `buildKiteSnapshot`), and neither kept history or said what
changed between two dumps. That was the gap.

The Kite adapter does **not** expose a standalone instruments read: `optionData` fetches the dump inside a larger read and returns only derived documents. Under rule (a) of this step
no new network call was added, so there is **no "refresh from Kite" button**. The update works from a file.

## 2. What was built

A **stored contract master**, kept **beside** the sizing terms and never read by sizing.

| Piece | File |
|---|---|
| Rules as pure functions: diff, apply plan, resolution by day, report against sizing terms, year-less resolver (off) | `packages/signals/src/options/instrumentMaster.ts` |
| The import document (`twins-contract-master-import-v1`) | `packages/signals/src/options/instrumentMasterImport.ts` |
| Dry run and apply against the database | `packages/signals/src/options/instrumentMasterService.ts` |
| Storage (append-only, no update, no delete) | `packages/database/src/stores/contractMasterStore.ts` |
| Tables `options_contract_master_imports`, `options_contract_master` | `packages/database/drizzle/0104_options_contract_master.sql` |
| Two new `kind` values on the **existing** administrator route, and `contractMaster` in its GET | `apps/api/src/quantApi.ts` |
| Relay schemas, hook, panel on the **existing** Platform datasets screen | `frontend/src/bff/schemas.quantIntel.ts`, `frontend/src/api/quantIntelHooks.ts`, `frontend/src/components/admin/ContractMasterPanel.tsx`, `AdminPlatformDataScreen.tsx` |
| Offline dry run between two snapshot files | `scripts/options-import-kite.ts --compare-with` |

No new route, no new screen, no new navigation entry, no new network call, no background job.

### The leftover file

The previous agent's `instrumentMaster.ts` (266 lines, untested, unwired) was **kept**: its rules matched this step's rules. Changes: a misleading helper name (`termsEqual` returned
the *differences*) was renamed; the comparison with sizing terms now handles option terms entered for the same underlying name on more than one exchange (`SIZING_TERM_AMBIGUOUS`
instead of silently taking the first); a bounded "diff as shown" view was added (a first file adds thousands of rows); it now has tests, storage, a route and a screen.

## 3. The diff and apply rule

A file is compared with **each contract's newest stored row** of the same provider. A contract is provider + exchange + underlying + expiry + strike + CE/PE.

| Result | Meaning | What apply writes |
|---|---|---|
| ADDED | the master does not hold the contract | one row, starting on the file's data date |
| CHANGED | held, and segment / lot size / tick size / provider token / trading symbol differs | one **new** row from the data date, naming the row it supersedes and the changed fields. The old row stays |
| UNCHANGED | held with identical terms | nothing |
| MISSING, unexpired | held, not expired on the data date, absent from the file | nothing. Named in the diff. **Never deleted** |
| MISSING, expired | held, expired before the data date | nothing. Counted |

**Data date** = the IST calendar day the file describes, stated by the administrator. It becomes the start date of every row the import writes. It means *"TWINS first saw these
terms in a provider's file for this day"*. It is **not** the exchange's legal effective date.

**Resolution (historical versus current).** For a contract and an IST day, the row with the latest start on or before that day decides. Before the first row the answer is
"not yet known": a later row is never read backwards.

**Two steps.** The dry run writes nothing and returns counts, the changed fields, samples, any blocker and a checksum of the whole decision (`diffSha256`). Apply must send that
checksum back. Under a per-provider lock it recomputes the diff from the locked state; a different checksum (`DIFF_MISMATCH`) or any blocker (`DIFF_BLOCKED`) stores nothing.
The same file a second time answers `EXISTS`.

**What is never applied (blockers):** a data date on or before the provider's last applied file; a future date; a date after the day the file was retrieved; a file listing a contract
that had expired before its stated date; a file repeating a contract; a file marked synthetic; a file with no supported contract. The database refuses the first three on its own
as well (trigger `twins_contract_master_import_guard`), and refuses any update, delete or truncate for every role.

**Provenance on every import:** provider, authority (`PROVIDER_LISTED`, the only value the column accepts), source format and importer version, SHA-256 of the file, data date,
retrieval time, who imported it (the signed-in administrator's id, enforced by row-level security), import time (the database's clock), the confirmed diff's checksum and its counts.
Each contract row carries its import's id.

### Example (the fixture the tests use; every value is made up)

Master after a file for 1 December: NIFTY 29-Dec 24500 CE and PE at lot 75, a NIFTY weekly, a BANKNIFTY contract at 35, a SENSEX contract at 20.
A file for 3 December lists the two NIFTY December contracts at lot **65**, adds a January contract, and no longer lists SENSEX.

```
added 1, changed 2, unchanged 2, missing but unexpired 1, missing and expired 0
CHANGED NFO NIFTY 2026-12-29 24500 CE: lotSize 75 -> 65   (earlier row from 2026-12-01)
CHANGED NFO NIFTY 2026-12-29 24500 PE: lotSize 75 -> 65
MISSING but unexpired: BFO SENSEX 2026-12-24 82000 CE     (kept)
```

Apply appends 3 rows (1 added, 2 changed). Afterwards the NIFTY December CE has two rows:

| Start | Lot | Kind | Supersedes |
|---|---|---|---|
| 2026-12-01 | 75 | ADDED | — |
| 2026-12-03 | 65 | CHANGED (`lotSize`) | the 1 December row |

Asked for 2 December the master answers 75; for 3 December and later, 65; for 30 November, "not yet known".

## 4. Provider data is not official data

The existing sizing table means *"terms an administrator entered, verified only when they name the circular"*. A provider's file is neither. So:

- The contract master is a **separate pair of tables**. `quant_sizing_terms` is not written, extended or read differently. **Sizing never reads the contract master.**
  A lot size seen in a provider's file sizes nothing.
- The screen shows, per underlying, what the provider lists **beside** the option sizing term in force: `AGREES`, `DIFFERS`, `NO_SIZING_TERM` or `SIZING_TERM_AMBIGUOUS`.
  This is a report. A difference changes nothing and blocks nothing.
- The tick size is kept as the provider's own text. Its unit is not stated in the file, so it is never converted or compared.

**Blocker B3 is therefore not closed by this step.** The owner still has to enter the sizing terms (lot size, tick size, freeze quantity) with their official reference, as
`POSITION_SIZING.md` section 10 describes. What this step adds is a way to see what the broker lists next to what was entered, and to know when the broker's list changes.

## 5. How the administrator uses it

1. Download the instruments file from the provider yourself (for Kite: the instruments dump, a `.csv`). TWINS downloads nothing.
2. Platform datasets → **Update the contract master**. Choose the provider, the file, the day it describes and when you downloaded it.
3. **Compare with the stored master (dry run)**. Read the counts and the changed contracts.
4. **Apply**. Nothing is stored before this press.

A file above about 11 MB does not fit the upload limit of the existing route. Run `npm run options:import-kite -- --csv <file>` on it and choose the snapshot `.json` it writes;
the checksum recorded is then the one that command computed from the file.

Offline, without a database: `npm run options:import-kite -- --csv <new file> --compare-with <older snapshot.json> [--data-date YYYY-MM-DD]` prints the same diff between two files.

One file per provider per day, and it should be the provider's whole list. A one-exchange file shows the other exchange's contracts as "missing"; they are kept.

## 6. Open decision C3 (expiry written without a year)

Not decided here. `resolveYearlessExpiry` exists as a pure function behind `TWINS_OPTIONS_YEARLESS_EXPIRY_FROM_MASTER`, which is **off** unless set to exactly `true` (any other
value throws). With it off every question is answered `disabled`. It is **not called** by the parser, the worker or any route: turning the setting on today changes nothing until
the owner decides C3 and the call is wired. When on, it resolves only when exactly one listed, unexpired contract has that underlying, strike, CE/PE, day and month, and the master
was confirmed by a file at most 7 days before; otherwise `ambiguous`, `not_found` or `master_stale`.

Likewise `createStoredContractMaster` (the stored master in the shape claim verification already accepts) exists and is tested but is **not wired** into the worker. The worker's
master is still chosen only by `TWINS_OPTIONS_MANUAL_REFERENCE` / `TWINS_OPTIONS_PROVIDER_SNAPSHOT`.

## 7. Tests, and what is not verified

Ran in this step (2 December, one process at a time):

| Command | Result |
|---|---|
| `npx vitest run tests/unit/signals/options/instrumentMaster.test.ts` | 18 passed |
| `npx vitest run tests/unit/signals/options/instrumentMasterMigration.test.ts` | 5 passed |
| `npx vitest run tests/unit/signals/options/kiteImport.test.ts` | 6 passed (5 existing, 1 new) |
| `cd frontend && npx vitest run src/components/admin/ContractMasterPanel.test.tsx` | 8 passed |
| `cd frontend && npx vitest run src/bff/schemas.quantIntel.test.ts src/components/admin/SizingTermsForms.test.tsx` | 18 passed (existing, unchanged) |
| `cd frontend && npx vitest run src/components/quant/quantIntel.test.tsx` | 22 passed (existing, unchanged) |
| `cd frontend && npx vitest run src/bff/allowlist.test.ts` | 7 passed (existing, unchanged) |
| `tsc --noEmit` on `instrumentMaster.ts` and `instrumentMasterImport.ts` only | clean |

**Not run, so not verified:**

- `tests/integration/signals/contractMaster.test.ts` (new): migration 0104 on real PostgreSQL under real roles. **The SQL of 0104 has never been executed.** Until this test passes,
  the tables, the trigger function, the sealing trigger, the composite key and the row-level-security policies are unproven.
- The repository typecheck (`tsc -b`) and the frontend build. The store, the service, the API change and the frontend files were only syntax-checked.
- The whole unit suite, the integration suite, e2e. Nothing was looked at in a browser.
- No real Kite or Dhan file was used. Every row in every test is a hand-made fixture in the dump's column layout. Kite's real dump has not been reconciled against the importer
  (size, row count, whether any contract repeats, how long a first import of every listed contract takes).
- Not deployed. The live system has neither the tables nor the code.

## 8. Pinned tests this step moves (not edited here)

- `tests/integration/database/migrationUpgrade0057.test.ts`, `…0058`, `…0059`, `…0063`, `…0064`: the migration head count (they say 103; this step adds one entry, tag `0104_options_contract_master`, index 105).
- `tests/integration/database/r2TenancySweep.test.ts`, `POLICY_EXCEPTIONS`: four reviewed entries are needed —
  `options_contract_master_imports.options_contract_master_imports_read`, `options_contract_master_imports.options_contract_master_imports_insert_admin`,
  `options_contract_master.options_contract_master_read`, `options_contract_master.options_contract_master_insert_admin`
  (read: any bound user; insert: an active administrator, the import only under their own id).
- The journal entry for 0104 was appended directly after 0103 (`when` 1797430631288, leaving 1797427031288 free); another step has since appended 0105 after it. **If a 0104 entry is added it must be inserted before the 0104 entry**, not appended at the end.

Not moved: route catalogue, request rules, BFF allow-list, navigation registry, Shell (no route and no screen was added).

## 9. What stays the owner's

1. **B3**: enter the official sizing terms and fee schedule. Unchanged by this step.
2. **Approve migration 0104** and a deploy (`up`), after the PostgreSQL test and a rehearsal on a restored copy.
3. **Supply a real instruments file** and decide who imports it and how often. There is no automatic feed by design; a stale master is shown by its age in days, nothing alerts on it.
4. **C3**: whether a year-less expiry may be resolved against the contract master. Off.
5. Whether the worker should read its contract master from these tables instead of a snapshot file on disk. Not wired.
6. Whether a "refresh from Kite" press is wanted. It would be a new provider read under the existing connection and policy, and needs approval as such.
