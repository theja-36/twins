/**
 * A scan the feed owner asks for by hand ("scan now"), as opposed to one the scheduler fires. Pure naming and timing rules shared by the API (which queues the job) and the worker (which runs it).
 *
 *   - ONE PER MINUTE. The slot is the UTC minute of the request, so a second press in the same minute names the same slot and the same job: it is not a second scan.
 *   - LABELLED. The slot key starts with `manual-`, so a scan record always shows that a person asked for it and it can never collide with a scheduler slot (`YYYY-MM-DDTHH:MMZ`).
 *   - NEVER RUN LATE. A request is for "now". If no worker picks the job up within `MANUAL_SCAN_MAX_WAIT_MS` of the requested minute (the worker was down, or was started later), the worker skips it instead of
 *     scanning at a moment nobody asked for.
 */
export const MANUAL_SCAN_PREFIX = "manual-";
export const MANUAL_SCAN_MAX_WAIT_MS = 10 * 60_000;
const MANUAL_SLOT = /^manual-(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})Z$/;

/** The slot and queue job id for a request made at `now`. The job id carries no colon (the queue refuses one). */
export function manualScanSlot(now: Date): { slotKey: string; jobId: string; minute: string } {
  const minute = new Date(Math.floor(now.getTime() / 60_000) * 60_000).toISOString().slice(0, 16) + "Z";
  return { slotKey: `${MANUAL_SCAN_PREFIX}${minute}`, jobId: `opportunity-manual-${minute.replace(/:/g, "")}`, minute };
}
export const isManualScanSlot = (slotKey: string): boolean => MANUAL_SLOT.test(slotKey);
/** The minute a manual slot was requested for, or null when the key is not a well-formed manual slot. */
export function manualScanRequestedAt(slotKey: string): Date | null {
  const m = MANUAL_SLOT.exec(slotKey); if (!m) return null;
  const t = Date.parse(`${m[1]}:00.000Z`); return Number.isFinite(t) ? new Date(t) : null;
}
/**
 * Whether a job must be skipped because it is a hand-requested scan that waited too long. A scheduler slot is never expired by this rule. A key that claims to be manual but is malformed, or is dated in the
 * future beyond one minute, is expired too (fail closed: it was not produced by `manualScanSlot`).
 */
export function manualScanExpired(slotKey: string, now: Date): boolean {
  if (!slotKey.startsWith(MANUAL_SCAN_PREFIX)) return false;
  const at = manualScanRequestedAt(slotKey); if (!at) return true;
  const waited = now.getTime() - at.getTime();
  return waited > MANUAL_SCAN_MAX_WAIT_MS + 60_000 || waited < -60_000;
}
