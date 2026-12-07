import type { UserId } from "./ids";
import { PlatformError } from "./errors";

/**
 * Authorisation model (ADR-003). Pure functions, so the isolation rules are testable without a database; the same rules are repeated in row-level security.
 * ADMIN manages users and reads audit but has NO access to another user's private trading data.
 */
/** The roles a user is STORED with (users.role). */
export const ROLES = ["ADMIN", "TRADER"] as const;
export type Role = (typeof ROLES)[number];
/** The roles a principal can HOLD: a stored role, plus SUPER_ADMIN for an administrator who carries the platform-owner flag (D28, table platform_super_admins). Never stored in users.role. */
export const PRINCIPAL_ROLES = ["ADMIN", "TRADER", "SUPER_ADMIN"] as const;
export type PrincipalRole = (typeof PRINCIPAL_ROLES)[number];
export type Principal = { kind: "user"; userId: UserId; roles: readonly PrincipalRole[] } | { kind: "system"; service: string };

/**
 * D33: shared intelligence is the administrator's (D25) and reaches a trader only through distribution (D27). A non-administrator may read a SHARED route only on these candidate-scoped paths, and
 * only for a candidate distributed to them (or named by one of their own decisions); every other shared read answers them 404. Enforced on the server; the screens only follow it.
 */
export const CANDIDATE_SCOPED_SHARED_PATHS: readonly string[] = ["/opportunities/candidates/:id", "/research/candidates/:id/package", "/research/packages/:id"];
/** Permissions on shared platform intelligence. */
export const SHARED_PERMISSIONS = ["signals:read", "research:read", "market:read", "strategies:read", "opportunities:read", "channels:read"] as const;
/**
 * Permissions on private, user-owned data: only the owner ever holds these, on their own resources.
 * Reads and writes are separate permissions (capital, risk-policy, broker, orders). On decisions: `decisions:read` only reads; `decisions:watch` appends to the owner's private bookmark list and nothing else; `decisions:approve` is the only one that
 * can approve, reject or cancel. Holding one never implies another.
 */
export const PRIVATE_PERMISSIONS = ["capital:read", "capital:write", "risk-policy:read", "risk-policy:write", "broker:read", "broker:write", "orders:read", "orders:write", "positions:read", "decisions:approve", "trades:read", "analytics:read", "settings:write", "decisions:read", "decisions:watch", "risk:read", "integrations:read", "integrations:configure", "integrations:credentials", "quant:read", "quant:write"] as const;
export const ADMIN_PERMISSIONS = ["users:manage", "audit:read", "channels:manage", "system:read", "traders:manage", "distribution:manage"] as const;
/** Held only by a SUPER_ADMIN (an administrator with the platform-owner flag, D28): creating, promoting, demoting or suspending an administrator. */
export const SUPER_ADMIN_PERMISSIONS = ["admins:manage"] as const;
/**
 * D25 (19 November 2026, "Complete product transformation"): the intelligence tools belong to the administrator. These permissions stay OWNER-SCOPED (an administrator works on their own rows,
 * like any owner), but only ADMIN holds `quant:*`. A TRADER keeps `integrations:*` for their OWN broker connection only: the integrations API refuses a trader any other provider category.
 */
export const INTELLIGENCE_PERMISSIONS = ["quant:read", "quant:write", "integrations:read", "integrations:configure", "integrations:credentials"] as const;
export type Permission = (typeof SHARED_PERMISSIONS)[number] | (typeof PRIVATE_PERMISSIONS)[number] | (typeof ADMIN_PERMISSIONS)[number] | (typeof SUPER_ADMIN_PERMISSIONS)[number];

const PRIVATE = new Set<string>(PRIVATE_PERMISSIONS);
export const isPrivatePermission = (p: Permission): boolean => PRIVATE.has(p);
const QUANT = new Set<string>(["quant:read", "quant:write"]);
/** TRADER: shared + private, WITHOUT Quant Lab (D25). ADMIN: shared + admin + the intelligence tools on their own rows. SUPER_ADMIN is held together with ADMIN (a flag, D28) and adds administrator management. */
const ROLE_PERMS: Record<PrincipalRole, readonly Permission[]> = {
  TRADER: [...SHARED_PERMISSIONS, ...PRIVATE_PERMISSIONS.filter((p) => !QUANT.has(p))],
  ADMIN: [...SHARED_PERMISSIONS, ...ADMIN_PERMISSIONS, ...INTELLIGENCE_PERMISSIONS],
  SUPER_ADMIN: [...SHARED_PERMISSIONS, ...ADMIN_PERMISSIONS, ...INTELLIGENCE_PERMISSIONS, ...SUPER_ADMIN_PERMISSIONS],
};
/** Is this principal an administrator (ADMIN or SUPER_ADMIN)? */
export const isAdministrator = (p: Principal | null): boolean => p !== null && p.kind === "user" && p.roles.some((r) => r === "ADMIN" || r === "SUPER_ADMIN");
/** D25: platform intelligence (AI providers, news sources, signal-source panels, experts, marketplace, Quant Lab) is for administrators. Anyone else gets NOT_FOUND, like a private route (existence is not leaked). */
export function requireIntelligenceOperator(p: Principal | null): void { if (!isAdministrator(p)) throw new PlatformError("NOT_FOUND", "not found"); }
/** D25: the integration provider ids a TRADER may connect: their own broker account (and the simulated test provider). Everything else is the administrator's. */
export const TRADER_PROVIDER_IDS: ReadonlySet<string> = new Set(["kite", "dhan", "upstox", "mock-test"]);

/** Whether the principal holds the permission at all (ownership of a specific resource is checked separately). */
export function hasPermission(p: Principal, perm: Permission): boolean {
  if (p.kind === "system") return !isPrivatePermission(perm); // services never act as a user; they pass a userId explicitly
  return p.roles.some((r) => ROLE_PERMS[r].includes(perm));
}

/**
 * The one authorisation check for private resources: the principal must hold the permission AND be the owner. Anything else is NOT_FOUND (existence is not leaked).
 * Shared permissions need no owner.
 */
export function authorize(p: Principal | null, perm: Permission, resourceOwner?: UserId | null): void {
  if (p === null) throw new PlatformError("UNAUTHENTICATED", "authentication required");
  if (!hasPermission(p, perm)) throw new PlatformError(isPrivatePermission(perm) ? "NOT_FOUND" : "FORBIDDEN", isPrivatePermission(perm) ? "not found" : "not permitted");
  if (!isPrivatePermission(perm)) return;
  if (p.kind !== "user" || resourceOwner == null || p.userId !== resourceOwner) throw new PlatformError("NOT_FOUND", "not found");
}

/** Rows to scope a query to: a user sees only their own rows. Used by every repository function that returns private data. */
export function ownerScope(p: Principal | null): UserId {
  if (p === null) throw new PlatformError("UNAUTHENTICATED", "authentication required");
  if (p.kind !== "user") throw new PlatformError("FORBIDDEN", "a user principal is required for private data");
  return p.userId;
}
