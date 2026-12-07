import { ALL_PROVIDERS, type ProviderName } from "./runner";

/**
 * The provider-exporter command line (scripts/ops/provider-exporter.ts), parsed without side effects:
 *   run [provider ...]                       one pass over the named providers (default: all)
 *   loop [--every-min N] [provider ...]      repeat every N minutes (default 60, minimum 30) over the named providers (default: all)
 * An unknown command or provider, or an interval under 30 minutes, is a usage error (the CLI exits 2).
 */
export type ExporterArgs = { cmd: "run"; names: ProviderName[] } | { cmd: "loop"; everyMin: number; names: ProviderName[] } | { cmd: "usage"; error: string };
const known = (names: readonly string[]): names is ProviderName[] => names.every((n) => (ALL_PROVIDERS as readonly string[]).includes(n));
const unique = (names: ProviderName[]): ProviderName[] => [...new Set(names)];

export function parseExporterArgs(argv: readonly string[]): ExporterArgs {
  const [cmd = "run", ...rest] = argv;
  if (cmd === "run") {
    if (!known(rest)) return { cmd: "usage", error: "unknown provider" };
    return { cmd, names: rest.length ? unique(rest) : [...ALL_PROVIDERS] };
  }
  if (cmd === "loop") {
    const i = rest.indexOf("--every-min");
    const everyMin = i >= 0 ? Number(rest[i + 1]) : 60;
    if (!Number.isFinite(everyMin) || everyMin < 30) return { cmd: "usage", error: "--every-min must be at least 30 (the providers rate-limit hard)" };
    const names = rest.filter((_, k) => i < 0 || (k !== i && k !== i + 1));
    if (!known(names)) return { cmd: "usage", error: "unknown provider" };
    return { cmd, everyMin, names: names.length ? unique(names) : [...ALL_PROVIDERS] };
  }
  return { cmd: "usage", error: "unknown command" };
}
