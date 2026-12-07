/**
 * Final-audit completion (gaps B-18, AI-12): the API schedules failed on every tick for a day and said so only at info level, with no error code and no alert. Two small helpers make a failure
 * visible without ever logging an error message (which could carry provider text or a connection string):
 *  - `errorCodeOf` returns a code only: the PostgreSQL SQLSTATE (e.g. 42501, found on the error or its `cause` chain, as drizzle wraps the driver error), else the platform reason code, else the
 *    error's class name;
 *  - `FailureStreak` counts consecutive failing ticks and raises ONE alert when a streak reaches its threshold, and one "recovered" log line when it ends. A new streak can alert again.
 */
export function errorCodeOf(e: unknown): string {
  let x: unknown = e;
  for (let i = 0; i < 5 && x !== null && typeof x === "object"; i += 1) {
    const code = (x as { code?: unknown }).code;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return code;
    x = (x as { cause?: unknown }).cause;
  }
  const details = (e as { details?: unknown } | null)?.details;
  if (Array.isArray(details) && typeof details[0] === "string" && /^[a-z0-9_]{1,64}$/.test(details[0])) return details[0];
  return e instanceof Error ? e.name : "Error";
}

export interface ScheduleAlert { event: string; code: string; summary: string; details: Record<string, string | number> }
export type ScheduleAlertSink = (a: ScheduleAlert) => Promise<unknown> | void;

export class FailureStreak {
  private count = 0;
  private alerted = false;
  constructor(private readonly o: { threshold: number; event: string; code: string; summary: string; alert?: ScheduleAlertSink; log?: (event: string, fields: Record<string, string | number | boolean | null>) => void }) {
    if (!Number.isInteger(o.threshold) || o.threshold < 1) throw new TypeError("FailureStreak needs a positive integer threshold");
  }
  get length(): number { return this.count; }
  /** Records one failing tick; returns true when this tick raised the alert. */
  fail(lastCode: string): boolean {
    this.count += 1;
    if (this.alerted || this.count < this.o.threshold) return false;
    this.alerted = true;
    this.o.log?.(this.o.event, { consecutive: this.count, code: lastCode });
    if (this.o.alert) {
      try { void Promise.resolve(this.o.alert({ event: this.o.event, code: this.o.code, summary: this.o.summary, details: { consecutive: this.count, last_error: lastCode } })).catch(() => undefined); } catch { /* an alert sink never breaks the schedule */ }
    }
    return true;
  }
  /** Records one healthy tick; a streak that had alerted says it recovered. */
  ok(): void {
    if (this.alerted) this.o.log?.(`${this.o.event.replace(/_failing$/, "")}_recovered`, { after: this.count });
    this.count = 0; this.alerted = false;
  }
}
