export * as schema from "./schema/index";
export {
  getDb,
  getPool,
  createDb,
  createBoundedDb,
  attachPoolErrorHandler,
  closeDb,
  type Db,
  type BoundedDbHandle,
  type PoolErrorDiagnostic,
  type PoolErrorStats,
  type PoolErrorSink,
} from "./client";
export { withUser, runWithSessionCredential, runWithTelegramLink, runWithSchedulePrincipal, hasSessionCredential, makeTransactionReadOnly, type SchedulePurpose, type UserTx, type WithUserOptions } from "./withUser";
export * from "./stores/index";
export * from "./opsHeartbeat";
export * from "./evidenceGuards";
export { MIGRATION_RETRY_CODES, migrateWithRetry } from "./migrateRetry";
export { checkMigrationPlan, checkMigrationResult, readApplied, readMigrationsFolder, migrationHead, type JournalEntry, type AppliedRow } from "./migrateGuard"; // Phase C (BE finding 5, readiness)
