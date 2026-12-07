// Final audit (Dec 2026, DB-07): drizzle-kit generate / push / studio are refused. The drizzle schema models only 49 of 221 tables and its snapshots stop at
// migration 0049; every migration since is hand-written SQL. `push` against a real database would propose dropping the ~170 unmodelled tables and `generate`
// would write a wrong migration. New migrations are written by hand in packages/database/drizzle/NNNN_*.sql and recorded in meta/_journal.json.
console.error(`refused: drizzle-kit ${process.argv[2] ?? ""} is disabled for this repository (the drizzle schema does not model the database; see packages/database/scripts/refuse-drizzle-kit.mjs)`);
process.exit(2);
