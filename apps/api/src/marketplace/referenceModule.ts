import { writeTar } from "./tar.js";

/**
 * FIRST-PARTY REFERENCE MODULE "twins-reference-sma" (Stage 10.8). Written in this repository (no third-party code), it exists to exercise the marketplace end to end on the pinned `alpine` runtime image that is
 * already present on this machine: a POSIX shell + awk program speaking the twins-module/1 line protocol. Versions 1.0.0 and 1.1.0 differ (1.1.0 adds EMA) so update and rollback are real.
 * The archive is built deterministically (uncompressed tar, fixed metadata), so its digest is stable and pinned in the catalogue; a build that does not reproduce the pinned digest is refused at install.
 */
const manifest = (version: string, ops: string[]) => JSON.stringify({ id: "twins-reference-sma", version, protocol: "twins-module/1", entrypoint: "run.sh", operations: ops, permissions: ["COMPUTE_TECHNICAL_INDICATORS", "READ_MODULE_HEALTH"], network: [], dependencies: [] }, null, 1) + "\n";
const script = (version: string, ema: boolean) => `#!/bin/sh
# twins-module/1 reference module ${version}. Reads a validated line protocol on stdin; writes one result line per input value.
set -eu
op="\${1:-}"
case "$op" in
  health) echo "OK twins-module/1 twins-reference-sma ${version}" ;;
  sma) awk 'NR==1 { p = $1 + 0; next } { v[NR-1] = $1 + 0; s += $1; n = NR-1; if (n > p) s -= v[n-p]; if (n >= p) printf "%.6f\\n", s/p; else print "-" }' ;;
${ema ? `  ema) awk 'NR==1 { p = $1 + 0; k = 2/(p+1); next } { n = NR-1; if (n == 1) e = $1 + 0; else e = ($1 - e) * k + e; if (n >= p) printf "%.6f\\n", e; else print "-" }' ;;\n` : ""}  *) echo "ERR unknown-operation" >&2; exit 2 ;;
esac
`;
export function buildReferenceArtifact(version: "1.0.0" | "1.1.0"): Buffer {
  const ema = version === "1.1.0";
  return writeTar([{ name: "module.json", data: manifest(version, ema ? ["sma", "ema"] : ["sma"]) }, { name: "run.sh", data: script(version, ema), mode: 0o755 }, { name: "LICENSE", data: "Copyright TWINS. First-party reference module for the TWINS marketplace; not third-party software.\n" }]);
}
