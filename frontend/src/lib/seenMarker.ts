/**
 * "Alerts seen up to" marker: a per-viewer convenience kept in this browser only (the backend has no notification read state). It stores one number (the newest alert time, in milliseconds) under one fixed key per
 * signed-in user, never a token and never any alert content. Every access is in try/catch and the screens render correctly without storage (everything then shows as unread).
 */
const key = (scope: string): string => `twins-alerts-seen:${scope}`;
export function readSeen(scope: string): number | null {
  try { const v = window.localStorage.getItem(key(scope)); const n = v === null ? NaN : Number(v); return Number.isFinite(n) ? n : null; } catch { return null; }
}
export function writeSeen(scope: string, epochMs: number): void {
  try { window.localStorage.setItem(key(scope), String(epochMs)); } catch { /* storage blocked: the marker is optional */ }
}
