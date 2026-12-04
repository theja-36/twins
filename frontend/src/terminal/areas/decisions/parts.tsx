"use client";
/** Local helpers of the Decisions area (presentation only). */
import { useEffect, useId, type ReactNode } from "react";

/** A query's `dataUpdatedAt` (ms) as an ISO time for `Freshness`; 0 means never loaded. */
export const at = (ms: number): string | null => (ms ? new Date(ms).toISOString() : null);

/**
 * A modal form dialog on the ds dialog classes (ConfirmDialog has no room for fields). `onClose` is called for Escape, the scrim and the Close button; the caller decides whether
 * closing is allowed (e.g. not while a write is pending), exactly as the classic dialog's onClose did.
 */
export function FormDialog({ title, onClose, actions, children }: { title: string; onClose: () => void; actions: ReactNode; children: ReactNode }) {
  const tid = useId();
  useEffect(() => { const h = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); }; window.addEventListener("keydown", h); return () => window.removeEventListener("keydown", h); }, [onClose]);
  return (
    <>
      <div className="ds-scrim" onClick={onClose} aria-hidden />
      <div className="ds-dialog dc-dialog" role="dialog" aria-modal="true" aria-labelledby={tid}>
        <div className="ds-dialog-body">
          <h2 className="ds-dialog-title" id={tid}>{title}</h2>
          {children}
          <div className="ds-toolbar ds-toolbar-end">{actions}<button type="button" className="ds-btn" onClick={onClose}>Close</button></div>
        </div>
      </div>
    </>
  );
}
