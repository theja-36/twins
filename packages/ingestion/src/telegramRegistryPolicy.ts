import { activeTelegramChannelPurposes, type TelegramChannelPurpose } from "@twins/database";

/**
 * ADR-030: the Telegram intake gate with the channel registry (migration 0083). A chat is approved when the existing environment allowlist (TWINS_TELEGRAM_ALLOWED_CHAT_IDS) lists it OR it is
 * registered and ACTIVE in `telegram_channels`. Its PURPOSE decides where its messages go: SIGNAL (the existing parser, claims and candidates) or NEWS (the news evidence ledger, never the
 * signal parser). A chat only on the environment allowlist is a SIGNAL chat (what it always was).
 * The registry is read at most every `ttlMs` (default 15 s). A failed read approves nothing from the registry (fail closed) until a later read succeeds; the allowlist is unaffected.
 */
export interface IntakeGate {
  isChatApproved(chatId: string | number | null | undefined): boolean;
  readonly optionsOnly?: boolean;
}
export interface RegistryIntakePolicy extends IntakeGate {
  readonly optionsOnly: boolean;
  refresh(): Promise<void>;
  purposeOf(chatId: string | number | null | undefined): TelegramChannelPurpose | null;
  /** registry channels currently approved (a count only) */
  readonly registryCount: number;
}
const CANONICAL = /^-?[1-9][0-9]{0,15}$/;
const keyOf = (chatId: string | number | null | undefined): string | null => {
  if (typeof chatId === "number") return Number.isSafeInteger(chatId) ? String(chatId) : null;
  return typeof chatId === "string" && CANONICAL.test(chatId) ? chatId : null;
};
type X = Parameters<typeof activeTelegramChannelPurposes>[0];
export function createRegistryIntakePolicy(db: X, envPolicy: IntakeGate, o: { ttlMs?: number; timeoutMs?: number; now?: () => number; onError?: (e: unknown) => void } = {}): RegistryIntakePolicy {
  const ttl = o.ttlMs ?? 15_000, now = o.now ?? (() => Date.now());
  let active = new Map<string, TelegramChannelPurpose>(), loadedAt = Number.NEGATIVE_INFINITY, loading: Promise<void> | null = null;
  return {
    get optionsOnly() { return envPolicy.optionsOnly === true; },
    get registryCount() { return active.size; },
    async refresh() {
      if (now() - loadedAt < ttl) return;
      // bounded: a database that does not answer within `timeoutMs` counts as a failed read (fail closed), so an intake request can never hang on the registry
      const read = new Promise<Map<string, TelegramChannelPurpose>>((resolve, reject) => { const t = setTimeout(() => reject(new Error("registry read timed out")), o.timeoutMs ?? 2_000); activeTelegramChannelPurposes(db).then((m) => { clearTimeout(t); resolve(m); }, (e: unknown) => { clearTimeout(t); reject(e); }); });
      if (!loading) loading = read.then((m) => { active = m; loadedAt = now(); }, (e: unknown) => { active = new Map(); loadedAt = now(); o.onError?.(e); }).finally(() => { loading = null; });
      await loading;
    },
    isChatApproved(chatId) { const k = keyOf(chatId); return k !== null && (active.has(k) || envPolicy.isChatApproved(k)); },
    purposeOf(chatId) { const k = keyOf(chatId); if (k === null) return null; return active.get(k) ?? (envPolicy.isChatApproved(k) ? "SIGNAL" : null); },
  };
}
