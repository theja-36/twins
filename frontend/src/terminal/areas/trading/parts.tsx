"use client";
/**
 * Trading area helpers (local to this folder). Presentation only: every value is the decimal string the server sent, formatted by @/lib/format; nothing is summed or derived.
 */
import { useEffect, useId, useRef, type ReactNode } from "react";
import { exactTitle, formatMoney, formatPrice, formatQty, signOf } from "@/lib/format";
import { label } from "@/components/desk/parts";
import { Badge, Button, EmptyState, ErrorState, Loading, type Tone } from "@/ds/components";

/** A price: two decimals, the exact source string on hover whenever it differs. */
export function Price({ v }: { v: string | number | null | undefined }) { const t = formatPrice(v); return <span className="ds-num" title={exactTitle(v, t)}>{t}</span>; }
export function Qty({ v }: { v: string | number | null | undefined }) { const t = formatQty(v); return <span className="ds-num" title={exactTitle(v, t)}>{t}</span>; }
/** A result in money: the sign is text (+ / −) as well as colour. */
export function Pnl({ v }: { v: string | null | undefined }) {
  if (v === null || v === undefined) return <span className="ds-muted">—</span>;
  const s = signOf(v), t = formatMoney(v);
  return <span className={`ds-num ${s === "gain" ? "ds-up" : s === "loss" ? "ds-down" : ""}`} title={exactTitle(v, t)} aria-label={`${s === "gain" ? "profit" : s === "loss" ? "loss" : "no result"} ${t}`}>{s === "gain" ? "+" : ""}{t}</span>;
}
export const Side = ({ side }: { side: string }) => <Badge tone={side === "BUY" ? "ok" : "bad"}>{side === "BUY" ? "Buy" : "Sell"}</Badge>;
const ORDER_TONE: Record<string, Tone> = { FILLED: "ok", ACCEPTED: "info", SUBMITTED: "info", PARTIALLY_FILLED: "warn", PROPOSED: "off", REJECTED: "bad", CANCELLED: "off", EXPIRED: "off" };
export const OrderStatus = ({ s }: { s: string }) => <Badge tone={ORDER_TONE[s] ?? "off"}>{label(s)}</Badge>;
export const PositionStatus = ({ s }: { s: string }) => <Badge tone={s === "OPEN" ? "info" : "off"}>{label(s)}</Badge>;
/** Provenance of a price or fill. FIXTURE means synthetic data and says so; LIVE is never shown as verified. */
export function Provenance({ kind }: { kind: string }) {
  if (kind === "FIXTURE") return <Badge tone="warn">FIXTURE</Badge>;
  if (kind === "PAPER") return <Badge tone="info">PAPER</Badge>;
  if (kind === "LIVE") return <Badge>LIVE · NOT VERIFIED</Badge>;
  return <Badge>{label(kind)}</Badge>;
}

interface Q<T> { isLoading: boolean; error: unknown; data: T | undefined; refetch?: () => unknown }
/**
 * The states of one private region. A private route answers 404 (never 403) to someone it is not for, so 403 and 404 both read "not available to you" and nothing is shown.
 * An error while older data is cached keeps the data and says it could not be refreshed.
 */
export function Region<T>({ q, what, empty, isEmpty, deniedNote, children }: { q: Q<T>; what: string; empty?: ReactNode; isEmpty?: (d: T) => boolean; deniedNote?: string; children: (d: T) => ReactNode }) {
  if (q.isLoading && q.data === undefined) return <Loading label={`Loading ${what}`} />;
  if (q.error && q.data === undefined) {
    const e = q.error as { status?: number; message?: string; code?: string };
    if (e.status === 401 || e.status === 403 || e.status === 404) return <div className="ds-state" data-tone="warn"><span className="ds-state-title">Not available to you</span><span>{deniedNote ?? `The ${what} are private to their owner.`} Nothing was loaded.</span></div>;
    return <ErrorState title={`The ${what} could not be loaded`} detail={e.code ? `Reference ${e.code}. ${e.message ?? ""}` : (e.message ?? "The service did not answer.")} onRetry={q.refetch ? () => void q.refetch?.() : undefined} />;
  }
  if (q.data === undefined) return <Loading label={`Loading ${what}`} />;
  if (isEmpty?.(q.data)) return <>{empty ?? <EmptyState title={`No ${what} yet`} />}</>;
  return <>{q.error ? <p className="ds-small ds-muted" role="status">The {what} could not be refreshed; the last loaded rows are shown.</p> : null}{children(q.data)}</>;
}

/**
 * A modal dialog for a consequential action that needs input before it can be confirmed (ConfirmDialog has no field). role="dialog" named by its title; Escape and the scrim close it
 * unless the request is in flight; the action buttons are supplied by the caller so their disabled rules stay exactly the classic ones.
 */
export function ActionDialog({ open, title, onClose, busy, actions, children }: { open: boolean; title: string; onClose: () => void; busy?: boolean; actions: ReactNode; children: ReactNode }) {
  const id = useId(), ref = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!open) return; ref.current?.focus(); const h = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) onClose(); }; window.addEventListener("keydown", h); return () => window.removeEventListener("keydown", h); }, [open, busy, onClose]);
  if (!open) return null;
  return (
    <>
      <div className="ds-scrim" onClick={() => { if (!busy) onClose(); }} aria-hidden />
      <div className="ds-dialog" role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1} ref={ref}>
        <div className="ds-dialog-body">
          <h2 className="ds-dialog-title" id={id}>{title}</h2>
          {children}
          <div className="ds-toolbar ds-toolbar-end"><Button onClick={onClose} disabled={busy}>Close</Button>{actions}</div>
        </div>
      </div>
    </>
  );
}
