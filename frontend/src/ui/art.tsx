/**
 * Drawn pieces of the v5 artwork (decorative, aria-hidden, in the art tokens of the stylesheet): the TWINS mark, the wave in the corner of key-figure cards, the faint wave at the
 * foot of the sidebar and the drawn fallback pictures for states. The illustrations themselves are the Higgsfield line-art library (artLibrary.tsx, public/art). No drawing carries data.
 */
import { useId } from "react";

/** The TWINS mark (v7): the two slanted bars, in white, on a rounded square in the brand gradient (blue to indigo). */
export function Logo({ size = 28 }: { size?: number }) {
  const g = useId().replace(/:/g, "");
  return (
    <svg className="logo" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <defs><linearGradient id={`lg${g}`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#2563eb" /><stop offset="1" stopColor="#4f46e5" /></linearGradient></defs>
      <rect x="1" y="1" width="30" height="30" rx="9" fill={`url(#lg${g})`} />
      <path d="M8.4 24 12.6 8h3.5l-4.2 16z" fill="#fff" />
      <path d="M15.4 24 19.6 8h3.5l-4.2 16z" fill="#fff" opacity=".72" />
    </svg>
  );
}

/** A wave in the corner of a key-figure card. The tone names the card's subject, never its value: blue (capital), green (result), grey (positions), amber (waiting). */
export function WaveCorner({ tone = "blue" }: { tone?: "blue" | "green" | "grey" | "amber" }) {
  return (
    <svg className={`wave-corner wc-${tone}`} viewBox="0 0 120 70" aria-hidden="true" focusable="false" preserveAspectRatio="none">
      <path d="M0 70C30 66 48 52 70 34S104 6 120 2V70z" />
    </svg>
  );
}

/** The faint mountain wave at the foot of the sidebar. */
export function RailWave() {
  return (
    <svg className="rail-wave" viewBox="0 0 240 120" aria-hidden="true" focusable="false" preserveAspectRatio="none">
      <path className="w1" d="M0 120V88C40 84 70 60 110 40S180 6 240 20V120z" />
      <path className="w2" d="M0 120V104C50 100 90 82 130 70S200 50 240 56V120z" />
    </svg>
  );
}

/** Small line pictures for empty states. */
export function EmptyArt({ kind = "chart" }: { kind?: "chart" | "inbox" | "search" | "shield" }) {
  return (
    <svg className="empty-art" viewBox="0 0 64 48" aria-hidden="true" focusable="false">
      <rect x="6" y="6" width="52" height="36" rx="6" className="ea-card" />
      {kind === "chart" && <><path d="M14 32l9-8 7 5 9-11 9 6" className="ea-line" /><circle cx="48" cy="24" r="2" className="ea-dot" /></>}
      {kind === "inbox" && <><path d="M14 26h9l3 5h12l3-5h9" className="ea-line" /><path d="M20 16h24M24 21h16" className="ea-soft" /></>}
      {kind === "search" && <><circle cx="29" cy="23" r="7" className="ea-line" /><path d="M34 28l7 7" className="ea-line" /></>}
      {kind === "shield" && <path d="M32 13l10 4v6c0 6-4.4 10.4-10 12-5.6-1.6-10-6-10-12v-6z" className="ea-line" />}
    </svg>
  );
}
