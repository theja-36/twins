/**
 * Which interface a browser sees (final rebuild, Dec 2026): "classic" (the interface in production today) or "terminal" (the rebuilt one).
 * Owner rule: the classic interface stays the default and fully recoverable until the owner approves the replacement. The choice is a display preference kept in the
 * `twins_ui` cookie of this browser; a deployment can change the default with TWINS_UI_DEFAULT=terminal (unset = classic). It carries nothing personal and grants nothing:
 * both interfaces sit behind the same server-verified session, the same BFF and the same permission checks.
 */
export type UiMode = "classic" | "terminal";
export const UI_COOKIE = "twins_ui";
export function defaultUiMode(env: Record<string, string | undefined> = process.env): UiMode { return env["TWINS_UI_DEFAULT"] === "terminal" ? "terminal" : "classic"; }
/** The mode a cookie value names; anything else is the deployment default. */
export function parseUiMode(value: string | undefined | null, env: Record<string, string | undefined> = process.env): UiMode {
  return value === "terminal" || value === "classic" ? value : defaultUiMode(env);
}
