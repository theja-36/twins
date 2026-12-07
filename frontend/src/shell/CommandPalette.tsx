"use client";
/**
 * ⌘K command palette: jump to any page the role may open (every destination and the sections it absorbs, by name or description), or run a quick action (theme, sign out).
 * Keyboard: type to filter, ↑/↓ to move, Enter to open, Esc to close. Nothing here reads or writes data beyond navigation and the theme preference.
 */
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { CornerDownLeft, LogOut, Moon, Search } from "lucide-react";
import type { Role } from "@twins/api-contracts";
import { signOut } from "@/api/hooks";
import { applyTheme, currentTheme } from "@/lib/theme";
import { canView, findScreen } from "@/nav/registry";
import { menuFor } from "./nav";
import { ICON } from "./icons";

interface Item { id: string; label: string; hint: string; group: string; run: () => void; icon: typeof Search }

export function CommandPalette({ open, onClose, role }: { open: boolean; onClose: () => void; role: Role }) {
  const router = useRouter(), [q, setQ] = useState(""), [at, setAt] = useState(0), input = useRef<HTMLInputElement>(null), back = useRef<Element | null>(null);
  const items = useMemo<Item[]>(() => {
    const out: Item[] = [];
    for (const g of menuFor(role)) for (const d of g.items) {
      out.push({ id: d.id, label: d.label, hint: d.hint, group: "Go to", icon: ICON[d.icon], run: () => router.push(d.path) });
      for (const p of d.paths) { if (p === d.path) continue; const s = findScreen(p); if (s && canView(role, s)) out.push({ id: `${d.id}:${p}`, label: s.title, hint: `${d.label} · ${s.purpose.split(/(?<=[.:])\s/)[0] ?? ""}`, group: "Sections", icon: ICON[d.icon], run: () => router.push(p) }); }
    }
    out.push({ id: "theme", label: "Switch theme", hint: "Light or dark", group: "Actions", icon: Moon, run: () => applyTheme(currentTheme() === "dark" ? "light" : "dark") });
    out.push({ id: "signout", label: "Sign out", hint: "End this session", group: "Actions", icon: LogOut, run: () => void signOut() });
    return out;
  }, [role, router]);
  const t = q.trim().toLowerCase(), shown = t ? items.filter((i) => `${i.label} ${i.hint}`.toLowerCase().includes(t)) : items.filter((i) => i.group !== "Sections");
  useEffect(() => { if (open) { back.current = document.activeElement; setQ(""); setAt(0); setTimeout(() => input.current?.focus(), 0); } else (back.current as HTMLElement | null)?.focus?.(); }, [open]);
  useEffect(() => setAt(0), [q]);
  if (!open) return null;
  const go = (i: Item | undefined) => { if (!i) return; onClose(); i.run(); };
  let last = "";
  return (
    <>
      <div className="scrim" onClick={onClose} aria-hidden />
      <div className="palette" role="dialog" aria-modal="true" aria-label="Search or jump to">
        <div className="palette-input"><Search aria-hidden />
          <input ref={input} role="combobox" aria-expanded="true" aria-controls="palette-list" aria-activedescendant={shown[at]?.id ? `pal-${shown[at]?.id}` : undefined} aria-label="Search pages and actions" placeholder="Search pages and actions…" value={q} onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => { if (e.key === "ArrowDown") { e.preventDefault(); setAt((a) => (a + 1 < shown.length ? a + 1 : a)); } else if (e.key === "ArrowUp") { e.preventDefault(); setAt((a) => (a > 0 ? a - 1 : 0)); } else if (e.key === "Enter") { e.preventDefault(); go(shown[at]); } else if (e.key === "Escape") { e.preventDefault(); onClose(); } }} />
          <kbd aria-hidden>Esc</kbd>
        </div>
        <ul className="palette-list" id="palette-list" role="listbox" aria-label="Results">
          {shown.length === 0 && <li className="palette-empty" role="presentation">Nothing matches “{q}”.</li>}
          {shown.map((i, n) => { const head = i.group !== last; last = i.group; const I = i.icon; return (
            <li key={i.id} role="presentation">
              {head && <div className="palette-group" role="presentation">{i.group}</div>}
              <div id={`pal-${i.id}`} role="option" aria-selected={n === at} className="palette-item" onMouseEnter={() => setAt(n)} onClick={() => go(i)}>
                <I aria-hidden /><span className="palette-text"><b>{i.label}</b><span>{i.hint}</span></span>{n === at && <CornerDownLeft aria-hidden className="palette-enter" />}
              </div>
            </li>); })}
        </ul>
      </div>
    </>
  );
}
