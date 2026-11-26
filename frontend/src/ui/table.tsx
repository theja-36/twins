"use client";
import { useState, type ReactNode } from "react";

export interface Column<T> {
  key: string; header: string; align?: "left" | "right"; hideOnMobile?: boolean; /** Wide tables only: free text that may wrap at word boundaries (everything else stays on one line). */ wrap?: boolean; render: (row: T) => ReactNode;
  /**
   * Makes the column sortable by the reader: the value each row is ordered by. It orders the rows already loaded (display only: nothing is recomputed, nothing is requested again);
   * a decimal string is ordered by its numeric value, text alphabetically, null last.
   */
  sortValue?: (row: T) => string | number | null;
}
type Dir = "ascending" | "descending";
const DECIMAL = /^-?\d+(\.\d+)?$/;
const cmp = (a: string | number | null, b: string | number | null): number => {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  const sa = String(a), sb = String(b);
  return DECIMAL.test(sa) && DECIMAL.test(sb) ? Number(sa) - Number(sb) : sa.localeCompare(sb, "en", { numeric: true, sensitivity: "base" });
};
/**
 * A data table inside a focusable, labelled scroll region (so keyboard users can scroll it). The caption is for screen readers. The header row stays in view while the region scrolls.
 * `wide` is for tables with many columns: the table keeps its natural width, scrolls sideways inside its own region, shows EVERY column at every screen width, and never breaks a word, symbol or number.
 * Columns with `sortValue` get a header button that orders the loaded rows (aria-sort says the current order); the first press sorts ascending, the second descending, the third restores the server's order.
 */
export function DataTable<T>({ columns, rows, caption, rowKey, selectedKey, wide = false }: { columns: Column<T>[]; rows: readonly T[]; caption: string; rowKey: (r: T) => string; selectedKey?: string; wide?: boolean }) {
  const [sort, setSort] = useState<{ key: string; dir: Dir } | null>(null);
  const col = sort ? columns.find((c) => c.key === sort.key && c.sortValue) : undefined;
  const shown = col?.sortValue ? [...rows].sort((a, b) => { const by = col.sortValue as (r: T) => string | number | null, r = cmp(by(a), by(b)); return sort?.dir === "descending" ? -r : r; }) : rows;
  const press = (k: string) => setSort((cur) => (!cur || cur.key !== k ? { key: k, dir: "ascending" } : cur.dir === "ascending" ? { key: k, dir: "descending" } : null));
  return (
    <div className="tblwrap" role="region" tabIndex={0} aria-label={`${caption} (scrollable)`}>
      <table className={wide ? "tbl-wide" : undefined}>
        <caption className="sr">{caption}</caption>
        <thead><tr>{columns.map((c) => {
          const dir = sort?.key === c.key ? sort.dir : undefined, cls = `${c.align === "right" ? "r" : ""} ${c.hideOnMobile ? "hide-m" : ""}`.trim();
          return <th key={c.key} scope="col" className={cls || undefined} aria-sort={c.sortValue ? dir ?? "none" : undefined}>{c.sortValue ? <button type="button" className={`th-sort ${dir ?? ""}`.trim()} onClick={() => press(c.key)}>{c.header}<span className="th-dir" aria-hidden="true" /></button> : c.header}</th>;
        })}</tr></thead>
        <tbody>{shown.map((r) => <tr key={rowKey(r)} className={selectedKey === rowKey(r) ? "sel" : ""} aria-selected={selectedKey === undefined ? undefined : selectedKey === rowKey(r)}>{columns.map((c) => <td key={c.key} className={`${c.align === "right" ? "r" : ""} ${c.hideOnMobile ? "hide-m" : ""} ${wide && c.wrap ? "wrap" : ""}`.trim()}>{c.render(r)}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}
