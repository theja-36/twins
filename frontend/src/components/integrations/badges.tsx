import { label } from "@/components/desk/parts";
import { SIMPLE_TEXT, STATUS_TEXT, simpleStatus, type HubStatus } from "./hubModel";

/** The server's own lifecycle summary and data provenance of a connection, and the statuses a person reads in the hub. Text only: nothing is derived here. */
export const SUMMARY_TEXT: Record<string, string> = {
  NOT_CONFIGURED: "Configuration is incomplete.", CONFIGURED: "Configured; no credential tested yet.", AUTHENTICATION_PENDING: "A credential is stored but not yet proven. Run a connection test.", AUTHENTICATED: "Authenticated; connectivity not measured.",
  CONNECTED: "Connected; no data is being received.", RECEIVING_DATA: "Authenticated, connected and receiving data.", DELAYED: "Data is arriving late.", DEGRADED: "Connected, but data quality is degraded.", FAILED: "The last test failed.", EXPIRED: "The credential expired or was revoked.",
  DISCONNECTED: "Disconnected: credentials revoked, history kept.", DISABLED: "Works, but switched off.", VALIDATING: "A connection test is running. Nothing is assumed until the provider answers.",
};
export const PROVENANCE_TEXT: Record<string, string> = { LIVE: "Data is being received from a real provider.", DELAYED: "Real data, arriving late.", SIMULATED: "Simulated test data: never real.", UNAVAILABLE: "No usable data is being received." };
export function SummaryBadge({ value }: { value: string }) {
  const cls = value === "RECEIVING_DATA" ? "b-ok" : value === "FAILED" || value === "EXPIRED" || value === "DEGRADED" ? "b-warn" : value === "DISCONNECTED" || value === "NOT_CONFIGURED" ? "b-na" : "b-neutral";
  return <span className={`badge ${cls}`} title={SUMMARY_TEXT[value] ?? value}>{label(value)}</span>;
}
export function ProvenanceBadge2({ value }: { value: string }) { return <span className={`badge ${value === "LIVE" ? "b-ok" : value === "DELAYED" ? "b-warn" : value === "SIMULATED" ? "b-fix" : "b-na"}`} title={PROVENANCE_TEXT[value]}>{value}</span>; }
/** The precise status (one of ten). Shown only where a person has asked for details. */
export function HubStatusBadge({ status }: { status: HubStatus }) { const t = STATUS_TEXT[status]; return <span className={`badge ${t.cls}`} data-hub-status={status} title={t.meaning}>{t.label}</span>; }
/** The simple status (one of six) that cards and the wizard show first. It groups the precise status and never upgrades it. */
export function SimpleStatusBadge({ status }: { status: HubStatus }) { const s = simpleStatus(status), t = SIMPLE_TEXT[s]; return <span className={`badge ${t.cls}`} data-simple-status={s}>{t.label}</span>; }
