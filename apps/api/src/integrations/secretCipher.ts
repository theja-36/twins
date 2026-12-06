/**
 * The envelope cipher moved to packages/brokers/src/secretCipher.ts (5 Dec 2026, per-trader live trading) so the worker can open a trader's broker session for reconciliation
 * with the SAME key ring and format. Behaviour, format and AAD are unchanged; this module re-exports it so every existing import keeps working.
 */
export { EnvelopeCipher, SECRET_ENV, SecretStoreError, loadKeyRing, redact, secretAad, type KeyRing, type SecretErrorCode } from "@twins/brokers";
