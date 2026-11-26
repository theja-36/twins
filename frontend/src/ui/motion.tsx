"use client";
/**
 * The motion system's two JavaScript pieces (design system v5); everything else is CSS (desk.css parts 7 and 10). Both are presentation only and respect prefers-reduced-motion.
 *   CountUp       — a whole-number COUNT (positions, pending decisions, signals …) rises to its value in 500ms. It always ends on the exact value it was given, it is never used for money,
 *                   prices or ratios (those fade in at their exact value), and assistive technology reads the exact value from the start.
 *   TabIndicator  — the selected tab's underline slides to the newly selected tab (180ms) in every tab row and section switcher of the page, measured from the DOM.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";

const reduced = (): boolean => typeof window === "undefined" || !window.matchMedia || window.matchMedia("(prefers-reduced-motion: reduce)").matches || /jsdom/i.test(navigator.userAgent);

export function CountUp({ value, ms = 500 }: { value: number; ms?: number }) {
  const [shown, setShown] = useState(value), from = useRef(0);
  // a layout effect: the first frame already starts from the previous value, so the exact figure never flashes before the count begins
  useLayoutEffect(() => {
    if (reduced() || value <= 0 || !Number.isInteger(value)) { setShown(value); from.current = value; return; }
    let raf = 0; const start = performance.now(), base = from.current; setShown(base);
    const step = (t: number) => { const k = t >= start + ms ? 1 : (t - start) / ms, eased = 1 - (1 - k) * (1 - k) * (1 - k); setShown(base + (((value - base) * eased + 0.5) | 0)); if (k < 1) raf = requestAnimationFrame(step); else from.current = value; };
    raf = requestAnimationFrame(step); return () => { cancelAnimationFrame(raf); from.current = value; };
  }, [value, ms]);
  return <span className="num">{shown}</span>;
}

const ROWS = '.tabs, .hub-tabs, nav[aria-label$="sections"]', ACTIVE = '[aria-selected="true"], [aria-current="page"], .btn.primary';
/** Keeps a sliding underline under the selected tab of every tab row on the page (mounted once by the shell). */
export function TabIndicator() {
  useEffect(() => {
    if (typeof window === "undefined" || typeof MutationObserver === "undefined") return;
    let raf = 0;
    const place = () => {
      for (const row of document.querySelectorAll<HTMLElement>(ROWS)) {
        const on = row.querySelector<HTMLElement>(`:scope > ${ACTIVE.split(", ").join(`, :scope > `)}`);
        if (!on || getComputedStyle(row).flexDirection === "column") { row.classList.remove("has-ind"); continue; }
        row.style.setProperty("--ti-x", `${on.offsetLeft}px`); row.style.setProperty("--ti-w", `${on.offsetWidth}px`);
        if (!row.classList.contains("has-ind")) requestAnimationFrame(() => row.classList.add("has-ind"));
      }
    };
    const soon = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(place); };
    const mo = new MutationObserver(soon); mo.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["aria-selected", "aria-current", "class"] });
    window.addEventListener("resize", soon); soon();
    return () => { mo.disconnect(); window.removeEventListener("resize", soon); cancelAnimationFrame(raf); };
  }, []);
  return null;
}
