/**
 * The exchange's regular session BY THE CLOCK (Monday to Friday, 09:15 to 15:30 IST). Exchange holidays are not known to the frontend, so on a holiday it can say "open" when the
 * market is closed: every place that shows it says "by the clock". Nothing is fetched and nothing trades on it; it only orients the person.
 */
const IST_MS = 19_800_000;
export function marketByClock(now: Date): { open: boolean; text: string } {
  const ist = new Date(now.getTime() + IST_MS), day = ist.getUTCDay(), mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  if (day === 0 || day === 6) return { open: false, text: "Closed (weekend)" };
  if (mins < 9 * 60 + 15) return { open: false, text: "Opens 09:15 IST" };
  if (mins >= 15 * 60 + 30) return { open: false, text: "Closed for the day" };
  return { open: true, text: "Open until 15:30 IST" };
}
/** The calendar day in IST (YYYY-MM-DD), for "today" filters. */
export const istDay = (d: Date): string => new Date(d.getTime() + IST_MS).toISOString().slice(0, 10);
const TIME = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: false });
const DATE = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric" });
/** The shell clock: "03:41" and "22 Nov 2026", both in IST. */
export const istClock = (d: Date): { time: string; date: string } => ({ time: TIME.format(d), date: DATE.format(d) });
