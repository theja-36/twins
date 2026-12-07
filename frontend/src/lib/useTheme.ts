"use client";
import { useEffect, useState } from "react";
import { THEME_EVENT, currentTheme, type Theme } from "@/lib/theme";

/** The theme on screen, updated when the top-bar switch changes it. Charts drawn on a canvas read colours once, so they list this in their effect dependencies to redraw. */
export function useTheme(): Theme {
  const [theme, setTheme] = useState<Theme>("light");
  useEffect(() => {
    setTheme(currentTheme());
    const on = (): void => setTheme(currentTheme());
    window.addEventListener(THEME_EVENT, on); return () => window.removeEventListener(THEME_EVENT, on);
  }, []);
  return theme;
}
