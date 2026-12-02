/**
 * Data visualisation primitives (design system v3). Each mark is drawn by the stylesheet from a value the backend returned, handed over as a CSS custom property:
 * nothing is summed, scaled or rounded here, and every mark carries the same value as text (its label is read by assistive technology; the drawing itself is decorative).
 */
import type { CSSProperties, ReactNode } from "react";

type Tone = "gain" | "loss" | "flat" | "a" | "b" | "c" | "d";
const vars = (o: Record<string, number>): CSSProperties => o as unknown as CSSProperties;
/** CSS custom properties for a mark the stylesheet draws from a value (design rule 2: no inline layout style; the width is computed in CSS from the variable). */
export const cssVars = vars;

/** Parts of a whole. Each segment is sized by its own count; the counts are never added together. */
export function SplitBar({ label, parts }: { label: string; parts: ReadonlyArray<{ name: string; count: number; tone: Tone }> }) {
  const shown = parts.filter((p) => p.count > 0);
  return (
    <figure className="m-0" aria-label={`${label}: ${parts.map((p) => `${p.name} ${p.count}`).join(", ")}`}>
      <div className="viz-split" aria-hidden="true">{shown.map((p) => <i key={p.name} className={p.tone} style={vars({ "--n": p.count })} data-tip={`${p.name}: ${p.count}`} />)}</div>
      <figcaption className="viz-legend">{parts.map((p) => <span key={p.name}><i className={p.tone} aria-hidden="true" />{p.name} <b className="num">{p.count}</b></span>)}</figcaption>
    </figure>
  );
}
/** One value on a 0 to 1 scale (a rate the backend supplies as a fraction). A value outside the scale is drawn at the end it exceeds; the text beside it is exact. */
export function FractionBar({ value, tone = "accent", label }: { value: number; tone?: "accent" | "neutral" | "gain" | "loss"; label: string }) {
  return <div className={`viz-bar ${tone === "accent" ? "" : tone}`.trim()} role="img" aria-label={label} data-tip={label} tabIndex={0}><i style={vars({ "--v": value })} /></div>;
}
/** A point inside its interval: the value and both bounds exactly as supplied. Drawn only when all three exist. */
export function RangeMark({ value, lower, upper, label }: { value: number; lower: number; upper: number; label: string }) {
  return <div className="viz-range" role="img" aria-label={label} data-tip={label} tabIndex={0} style={vars({ "--v": value, "--lo": lower, "--hi": upper })}><i /><i /><b /></div>;
}
export function Legend({ children }: { children: ReactNode }) { return <div className="viz-legend">{children}</div>; }
