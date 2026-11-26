/**
 * The TWINS theme preference (26 Nov 2026): "light" (default) or "dark". It is kept in the `twins_theme` cookie of THIS browser, which the root layout reads on every request, so the
 * first paint is already in the chosen theme (no flash) and the choice survives refresh, navigation and sign-out. It is a display preference only: it carries nothing
 * personal, the server accepts only the two exact values, and nothing about it is sent to the backend (there is no account-level field for it).
 * The old opt-in key `twins-theme` in localStorage (removed 22 Nov 2026) is ignored on purpose, so an old stored choice cannot switch anyone's theme.
 */
export type Theme = "light" | "dark";
export const THEME_COOKIE = "twins_theme";
export const THEME_EVENT = "twins:theme";
const YEAR = 60 * 60 * 24 * 365;

/** The theme a stored cookie value names; anything else is the light default. */
export function parseTheme(value: string | undefined | null): Theme { return value === "dark" ? "dark" : "light"; }

/** The theme the page is showing now (the server set `data-theme` on <html>). */
export function currentTheme(): Theme { return typeof document === "undefined" ? "light" : parseTheme(document.documentElement.dataset["theme"]); }

/** Shows `theme` at once, remembers it in this browser, and tells charts to redraw with the new colours. */
export function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  root.classList.add("theme-anim");
  root.dataset["theme"] = theme;
  document.cookie = `${THEME_COOKIE}=${theme}; Path=/; Max-Age=${YEAR}; SameSite=Lax`;
  const meta = document.querySelector('meta[name="theme-color"]'); if (meta) meta.setAttribute("content", theme === "dark" ? "#0b1120" : "#ffffff");
  window.dispatchEvent(new CustomEvent(THEME_EVENT, { detail: theme }));
  window.setTimeout(() => root.classList.remove("theme-anim"), 220);
}
