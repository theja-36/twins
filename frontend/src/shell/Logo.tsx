/** The TWINS mark: two candles, one up and one down, side by side ("twins"). Decorative; the word TWINS always sits beside it. */
export function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden focusable="false" className="logo">
      <rect width="32" height="32" rx="9" className="logo-bg" />
      <path d="M11 7v18M21 9v14" className="logo-wick" strokeWidth="1.8" strokeLinecap="round" />
      <rect x="8" y="11" width="6" height="9" rx="1.6" className="logo-up" />
      <rect x="18" y="13" width="6" height="6" rx="1.6" className="logo-down" />
    </svg>
  );
}
