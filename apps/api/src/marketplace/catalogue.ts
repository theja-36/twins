import { buildReferenceArtifact } from "./referenceModule.js";
import { sha256, isPinnedVersion } from "./artifacts.js";

/**
 * MARKETPLACE CATALOGUE (Stage 10.8). Static, reviewed facts; nothing here is fetched at run time and nothing is installed or enabled by default.
 *
 * Permission model: a module can only ever be granted permissions from GRANTABLE_PERMISSIONS. Everything in NEVER_GRANTED is refused at catalogue validation, at admin approval and at install, whatever a
 * module's own metadata asks for. There is no permission that reaches credentials, broker sessions, orders, positions, risk limits, decision approval, execution, the database, the host filesystem, the
 * network or a shell: module input is passed by TWINS on stdin and output is read back and validated; the container has no network, no TWINS environment and no host mounts.
 *
 * Registry URLs are recorded only where the registry metadata gave the exact file URL; PyPI file URLs were not recorded (null) rather than guessed.
 * Third-party candidates carry the evidence gathered on 2026-11-14 from public registry METADATA only (no artifact was downloaded). Each one states honestly why it is not installable here.
 */
export const GRANTABLE_PERMISSIONS = ["COMPUTE_TECHNICAL_INDICATORS", "READ_MODULE_HEALTH"] as const;
export type GrantablePermission = (typeof GRANTABLE_PERMISSIONS)[number];
export const NEVER_GRANTED = ["CREDENTIALS", "BROKER_AUTH", "ORDER_PLACEMENT", "POSITIONS", "RISK_LIMITS", "DECISION_APPROVAL", "EXECUTION", "DATABASE", "FILESYSTEM", "NETWORK", "SHELL"] as const;
export const PERMISSION_TEXT: Record<GrantablePermission, string> = {
  COMPUTE_TECHNICAL_INDICATORS: "Compute indicators over a numeric series that TWINS passes in. No market data access of its own.",
  READ_MODULE_HEALTH: "Answer a health probe with its own name and version.",
};

/** The ONE runtime image this host can run modules on: already present locally, referenced by digest, never pulled. */
export const RUNTIME_IMAGES = {
  "alpine-sh": { ref: "alpine@sha256:28bd5fe8b56d1bd048e5babf5b10710ebe0bae67db86916198a6eec434943f8b", description: "Alpine Linux (busybox sh + awk), linux/arm64, pinned by digest", interpreter: ["/bin/sh"] },
} as const;
export type RuntimeId = keyof typeof RUNTIME_IMAGES;

export interface OperationSpec { id: string; title: string; description: string; input: { period: { min: number; max: number }; values: { min: number; max: number } } }
export const OPERATIONS: Record<string, OperationSpec> = {
  sma: { id: "sma", title: "Simple moving average", description: "Mean of the last N values at each point; '-' until N values exist.", input: { period: { min: 2, max: 200 }, values: { min: 1, max: 2000 } } },
  ema: { id: "ema", title: "Exponential moving average", description: "Exponentially weighted average with k = 2/(N+1), seeded with the first value.", input: { period: { min: 2, max: 200 }, values: { min: 1, max: 2000 } } },
};

export type Installability = "INSTALLABLE" | "BLOCKED" | "REJECTED" | "NOT_APPLICABLE";
export interface CatalogueVersion { version: string; artifact: { kind: "first-party-build"; sha256: string; bytes: number } | { kind: "registry"; url: string | null; sha256?: string; sha512Integrity?: string; bytes?: number }; operations: string[]; releasedAt: string | null }
export interface CatalogueModule {
  id: string; name: string; summary: string; category: "INDICATORS" | "CHARTING" | "BACKTESTING" | "ML_MODEL";
  publisher: string; firstParty: boolean; sourceUrl: string; registry: "first-party" | "npm" | "PyPI" | "Hugging Face";
  licence: { spdx: string | null; osiApproved: boolean | null; summary: string };
  maintenance: string; runtime: RuntimeId | null; runtimeNeeded: string;
  permissions: GrantablePermission[]; requestedPermissions: string[]; network: string[]; entrypoint: string;
  versions: CatalogueVersion[]; installability: Installability; reasons: string[]; evidence: string[]; dependencies: Array<{ name: string; version: string }>;
}

const ref = (v: "1.0.0" | "1.1.0") => { const b = buildReferenceArtifact(v); return { kind: "first-party-build" as const, sha256: sha256(b), bytes: b.length }; };
/** Pinned digests of the first-party reference module. A build that does not reproduce these exactly is refused (catalogue validation and install). */
export const REFERENCE_DIGESTS = { "1.0.0": "a3893589d0004010a7c22bf1a68f7c95bbac5443706676a0a335b6f070de6f64", "1.1.0": "182290c2dc18b9951e5a42307e0ba64e88d55288a39ff58e90c1f08386f605be" } as const;

export const MARKETPLACE: readonly CatalogueModule[] = [
  {
    id: "twins-reference-sma", name: "TWINS reference indicators", summary: "First-party reference module: moving averages over a series TWINS supplies. Exists to exercise the isolated runtime end to end.", category: "INDICATORS",
    publisher: "TWINS (this repository)", firstParty: true, sourceUrl: "apps/api/src/marketplace/referenceModule.ts", registry: "first-party",
    licence: { spdx: null, osiApproved: null, summary: "First-party code in this repository; not third-party software." }, maintenance: "Maintained with TWINS.",
    runtime: "alpine-sh", runtimeNeeded: "busybox sh + awk (pinned alpine image, present locally)",
    permissions: ["COMPUTE_TECHNICAL_INDICATORS", "READ_MODULE_HEALTH"], requestedPermissions: ["COMPUTE_TECHNICAL_INDICATORS", "READ_MODULE_HEALTH"], network: [], entrypoint: "run.sh",
    versions: [{ version: "1.0.0", artifact: ref("1.0.0"), operations: ["sma"], releasedAt: null }, { version: "1.1.0", artifact: ref("1.1.0"), operations: ["sma", "ema"], releasedAt: null }],
    installability: "INSTALLABLE", reasons: [], evidence: ["Deterministic tar built in-process; sha256 pinned in the catalogue.", "No dependencies; no install scripts; no native code."], dependencies: [],
  },
  {
    id: "lightweight-charts", name: "Lightweight Charts", summary: "TradingView's HTML5 canvas charting library.", category: "CHARTING",
    publisher: "TradingView", firstParty: false, sourceUrl: "https://github.com/tradingview/lightweight-charts", registry: "npm",
    licence: { spdx: "Apache-2.0", osiApproved: true, summary: "Apache-2.0 (requires attribution notice)." }, maintenance: "Active (5.x line).",
    runtime: null, runtimeNeeded: "A web browser (DOM + canvas). Not a server-side module.",
    permissions: [], requestedPermissions: [], network: [], entrypoint: "",
    versions: [{ version: "5.3.0", artifact: { kind: "registry", url: "https://registry.npmjs.org/lightweight-charts/-/lightweight-charts-5.3.0.tgz", sha512Integrity: "w16fu2/FteUkIJdgc9G2tOCKs1fwFSqnqF8+kMgHGv0uGIfcfpEJhziSaQbML1yrkbeg4nQXV3msjmhBzhLNhw==" }, operations: [], releasedAt: null }],
    installability: "NOT_APPLICABLE", reasons: ["Browser library: it renders in the user's browser and has nothing to run in an isolated server runtime.", "Adopting it is a frontend dependency review (bundle, CSP, attribution), not a marketplace install."],
    evidence: ["npm 5.3.0 metadata: licence Apache-2.0, one dependency fancy-canvas 2.1.0, no install scripts.", "Tarball shasum f4a90dca971cf0727f9bbaceb1e5090cb3b5b4c9 (metadata only; not downloaded)."], dependencies: [{ name: "fancy-canvas", version: "2.1.0" }],
  },
  {
    id: "ta-lib-python", name: "TA-Lib (Python wrapper)", summary: "Python bindings to the TA-Lib C library (150+ indicators).", category: "INDICATORS",
    publisher: "TA-Lib project", firstParty: false, sourceUrl: "https://github.com/TA-Lib/ta-lib-python", registry: "PyPI",
    licence: { spdx: "BSD-2-Clause", osiApproved: true, summary: "Repository LICENSE is BSD 2-Clause; the PyPI licence field is empty." }, maintenance: "Active (0.8.3 uploaded 2026-10-28).",
    runtime: null, runtimeNeeded: "CPython >= 3.9 with numpy, plus a native C extension.",
    permissions: ["COMPUTE_TECHNICAL_INDICATORS", "READ_MODULE_HEALTH"], requestedPermissions: ["COMPUTE_TECHNICAL_INDICATORS"], network: [], entrypoint: "",
    versions: [{ version: "0.8.3", artifact: { kind: "registry", url: null, sha256: "8c848d87f82f1ac6668aba480463484a80f3a365bed5a55243ebab49508dc09f", bytes: 1747930 }, operations: [], releasedAt: "2026-10-28" }],
    installability: "BLOCKED", reasons: ["No Python runtime image is present on this host, and pulling one needs explicit operator approval (download).", "Needs a native extension: the archive inspector refuses native binaries until a reviewed native-build policy exists.", "Depends on numpy (unpinned in the package metadata): a fully pinned dependency lock with digests is required first."],
    evidence: ["PyPI 0.8.3: requires numpy, Python >= 3.9; sdist sha256 8c848d87…09f (1,747,930 bytes); 63 wheels including musllinux aarch64 (metadata only)."], dependencies: [],
  },
  {
    id: "backtrader", name: "Backtrader", summary: "Python backtesting framework.", category: "BACKTESTING",
    publisher: "backtrader project", firstParty: false, sourceUrl: "https://github.com/mementum/backtrader", registry: "PyPI",
    licence: { spdx: "GPL-3.0-or-later", osiApproved: true, summary: "GPLv3+: copyleft; distribution terms need legal review before TWINS ships or links it." }, maintenance: "No release since 2023-04-19.",
    runtime: null, runtimeNeeded: "CPython 3 (pure Python wheel).",
    permissions: [], requestedPermissions: ["COMPUTE_TECHNICAL_INDICATORS"], network: [], entrypoint: "",
    versions: [{ version: "1.9.78.123", artifact: { kind: "registry", url: null, sha256: "9a07a516b0de9155539a35c56e9404d8711dd7020b3d37b30495e83e1b9d5dfd", bytes: 419517 }, operations: [], releasedAt: "2023-04-19" }],
    installability: "BLOCKED", reasons: ["Licence GPLv3+ requires a legal decision first.", "Unmaintained since 2023.", "No Python runtime image on this host."],
    evidence: ["PyPI 1.9.78.123: single wheel sha256 9a07a516…dfd, 419,517 bytes (metadata only)."], dependencies: [],
  },
  {
    id: "vectorbt", name: "vectorbt", summary: "Vectorised backtesting library.", category: "BACKTESTING",
    publisher: "polakowo", firstParty: false, sourceUrl: "https://github.com/polakowo/vectorbt", registry: "PyPI",
    licence: { spdx: null, osiApproved: false, summary: "Apache 2.0 with the Commons Clause: the right to sell products or services deriving their value substantially from the software is withheld. Not OSI open source." }, maintenance: "Active (1.2.1).",
    runtime: null, runtimeNeeded: "CPython with numpy/pandas/numba (heavy native stack).",
    permissions: [], requestedPermissions: ["COMPUTE_TECHNICAL_INDICATORS"], network: [], entrypoint: "",
    versions: [{ version: "1.2.1", artifact: { kind: "registry", url: null, sha256: "352ee4d9f0777508c681110f7df3a748f4229d9a18dae31ed0621ace57b12fe6" }, operations: [], releasedAt: null }],
    installability: "REJECTED", reasons: ["Licence is not open source (Commons Clause restriction).", "Heavy native dependency stack (numba/LLVM) cannot pass the native-binary policy."],
    evidence: ["LICENSE.md: Apache 2.0 + Commons Clause; PyPI licence field empty; wheel sha256 352ee4d9…fe6 (metadata only)."], dependencies: [],
  },
  {
    id: "finbert", name: "FinBERT (ProsusAI)", summary: "BERT model fine-tuned for financial sentiment.", category: "ML_MODEL",
    publisher: "ProsusAI", firstParty: false, sourceUrl: "https://huggingface.co/ProsusAI/finbert", registry: "Hugging Face",
    licence: { spdx: "CC-BY-NC-SA-4.0", osiApproved: false, summary: "Creative Commons Non-Commercial ShareAlike: not usable commercially." }, maintenance: "Model snapshot 0bc2ac10.",
    runtime: null, runtimeNeeded: "PyTorch + transformers (hundreds of MB of native code and weights).",
    permissions: [], requestedPermissions: ["COMPUTE_TECHNICAL_INDICATORS"], network: [], entrypoint: "",
    versions: [], installability: "REJECTED", reasons: ["Non-commercial licence.", "Weights include a pickle-based pytorch_model.bin (code execution on load); a model runtime policy does not exist.", "No ML runtime image on this host."],
    evidence: ["Hugging Face model sha 0bc2ac10dda6929bcb1f77ccc43c7ec5c424f031, licence cc-by-nc-sa-4.0 (metadata only)."], dependencies: [],
  },
];

export const moduleById = (id: unknown): CatalogueModule | null => (typeof id === "string" ? MARKETPLACE.find((m) => m.id === id) ?? null : null);
export const versionOf = (m: CatalogueModule, v: unknown): CatalogueVersion | null => (typeof v === "string" ? m.versions.find((x) => x.version === v) ?? null : null);
export const digestOf = (v: CatalogueVersion): string | null => (v.artifact.kind === "first-party-build" ? v.artifact.sha256 : v.artifact.sha256 ?? null);

/** Validates one catalogue entry against the policy. Returns the list of violations (empty = valid). Used at start-up (tests) and again at approval and install time. */
export function validateCatalogueModule(m: CatalogueModule): string[] {
  const out: string[] = [];
  if (!/^[a-z][a-z0-9-]{1,60}$/.test(m.id)) out.push("id");
  for (const p of m.requestedPermissions) { if ((NEVER_GRANTED as readonly string[]).includes(p)) out.push(`never-granted permission requested: ${p}`); else if (!(GRANTABLE_PERMISSIONS as readonly string[]).includes(p)) out.push(`unknown permission: ${p}`); }
  for (const p of m.permissions) if (!(GRANTABLE_PERMISSIONS as readonly string[]).includes(p)) out.push(`ungrantable permission: ${p}`);
  if (m.network.length) out.push("network egress is not supported by the runtime");
  for (const v of m.versions) { if (!isPinnedVersion(v.version)) out.push(`unpinned version ${v.version}`); for (const op of v.operations) if (!OPERATIONS[op]) out.push(`unknown operation ${op}`); }
  for (const d of m.dependencies) if (!isPinnedVersion(d.version)) out.push(`unpinned dependency ${d.name}`);
  if (m.installability === "INSTALLABLE") {
    if (!m.runtime || !RUNTIME_IMAGES[m.runtime]) out.push("installable module without a runtime");
    if (!m.entrypoint) out.push("installable module without an entrypoint");
    for (const v of m.versions) { const d = digestOf(v); if (!d || !/^[0-9a-f]{64}$/.test(d)) out.push(`version ${v.version} has no pinned sha256`); }
    if (m.firstParty) for (const v of m.versions) if (REFERENCE_DIGESTS[v.version as keyof typeof REFERENCE_DIGESTS] !== digestOf(v)) out.push(`reference build ${v.version} does not reproduce its pinned digest`);
    if (m.reasons.length) out.push("installable module must not carry blocking reasons");
  } else if (!m.reasons.length) out.push("a non-installable module must say why");
  return out;
}
