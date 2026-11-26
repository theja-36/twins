"use client";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Button } from "./primitives";

/**
 * Modal dialog on the native <dialog> element: the browser traps focus, closes on Escape, makes the page behind inert and restores focus to the opener.
 * `onClose` fires for Escape and the close button alike.
 */
export function Dialog({ open, onClose, title, children, actions }: { open: boolean; onClose: () => void; title: string; children: ReactNode; actions?: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null), tid = useId();
  useEffect(() => { const d = ref.current; if (!d) return; if (open && !d.open) d.showModal(); if (!open && d.open) d.close(); }, [open]);
  return (
    <dialog ref={ref} className="panel dlg" aria-labelledby={tid} onClose={onClose} onCancel={onClose}>
      <h2 id={tid} className="mb-2.5">{title}</h2>
      <div className="small tx2">{children}</div>
      <div className="dlg-actions">{actions}<Button onClick={onClose}>Close</Button></div>
    </dialog>
  );
}
/**
 * A side sheet on the native <dialog> element (the phone navigation menu): same focus trap, Escape and focus return as Dialog. Its content is rendered only while it is open
 * (and for the length of the closing transition), so nothing in it is duplicated in the page while it is closed.
 */
export function Drawer({ open, onClose, label, children }: { open: boolean; onClose: () => void; label: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null), [shown, setShown] = useState(open);
  useEffect(() => {
    const d = ref.current; if (!d) return;
    if (open) { setShown(true); if (!d.open) d.showModal(); return; }
    if (d.open) d.close();
    const t = setTimeout(() => setShown(false), 360); return () => clearTimeout(t);
  }, [open]);
  return <dialog ref={ref} className="drawer" aria-label={label} onClose={onClose} onCancel={onClose} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>{(open || shown) && children}</dialog>;
}
