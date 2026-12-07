"use client";
/**
 * The trader's P&L calendar: one square per day of a month, coloured by the SERVER's exact daily total (GET /analytics/daily-pnl). Nothing is summed here.
 *  - profit green, loss red, four shades each by RANK within the month (quartiles of that month's profit days, and of its loss days), so one large day never washes out the rest;
 *  - colour is never the only cue: a + or − mark on the square, and a spoken name with the day, profit or loss, the amount and the trades;
 *  - a day with only TEST (fixture) outcomes is hatched and named "test data", never coloured as money; partial, missing and corrected outcomes are said in the name;
 *  - the month total, profit and loss days, best and worst day are the server's summary (real outcomes only). A month that could not load says so; it is never drawn empty.
 */
import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useDailyPnl, type DailyPnlDayT } from "@/api/dailyPnlHooks";
import { formatMoney } from "@/lib/format";
import { IconButton, Loading } from "@/design/ui";

const IST = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" });
export const istToday = (now = new Date()): string => IST.format(now);
export const monthName = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
const shift = (m: string, by: number): string => { const [y, mo] = m.split("-").map(Number) as [number, number]; const d = new Date(Date.UTC(y, mo - 1 + by, 1)); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`; };
const sign = (v: string | null): 1 | -1 | 0 | null => (v === null ? null : v.startsWith("-") ? -1 : /^0(\.0+)?$/.test(v) ? 0 : 1);
/** Level 1-4 by rank among the month's days of the same sign (ordering for display only; never arithmetic on money). */
function levels(days: DailyPnlDayT[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const s of [1, -1] as const) {
    const xs = days.filter((d) => sign(d.netPnl) === s).sort((a, b) => Number((a.netPnl ?? "0").replace("-", "")) - Number((b.netPnl ?? "0").replace("-", "")));
    xs.forEach((d, i) => out.set(d.day, xs.length === 1 ? 3 : 1 + Number(String((i * 4) / xs.length).split(".")[0])));
  }
  return out;
}

export function PnlCalendar({ compact = false, accountId }: { compact?: boolean; accountId?: string }) {
  const today = istToday(), [month, setMonth] = useState(today.slice(0, 7)), q = useDailyPnl(month, accountId), data = q.data;
  const byDay = useMemo(() => new Map((data?.days ?? []).map((d) => [d.day, d] as const)), [data]), lv = useMemo(() => levels(data?.days ?? []), [data]);
  const [y, m] = month.split("-").map(Number) as [number, number], lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7, count = new Date(Date.UTC(y, m, 0)).getUTCDate(), s = data?.summary;
  return (
    <section className="cal" data-compact={compact ? "" : undefined} aria-label={`Profit and loss calendar, ${monthName(month)}`} data-testid="pnl-calendar">
      <div className="cal-head">
        <h3>{monthName(month)}</h3>
        <span className="cal-nav">
          <IconButton label="Previous month" onClick={() => setMonth(shift(month, -1))}><ChevronLeft /></IconButton>
          <IconButton label="Next month" disabled={month >= today.slice(0, 7)} onClick={() => setMonth(shift(month, 1))}><ChevronRight /></IconButton>
        </span>
      </div>
      {q.isError ? <p className="error-text" role="alert" data-testid="pnl-error">The P&amp;L for {monthName(month)} could not be loaded. Nothing is shown rather than an empty month.</p>
        : q.isLoading ? <Loading label={`Loading ${monthName(month)}`} /> : <>
        <dl className="cal-sum" aria-label="Month summary (real outcomes only)">
          <div><dt>Month</dt><dd className={s?.netPnl ? (sign(s.netPnl) === -1 ? "down" : "up") : "faint"}>{s?.netPnl ? formatMoney(s.netPnl) : "No closed trades"}</dd></div>
          <div><dt>Profit days</dt><dd>{s ? s.profitDays : 0}</dd></div>
          <div><dt>Loss days</dt><dd>{s ? s.lossDays : 0}</dd></div>
          {!compact && <div><dt>Best day</dt>{s?.best ? <dd className="up">{formatMoney(s.best.netPnl)}</dd> : <dd className="faint">None yet</dd>}</div>}
          {!compact && <div><dt>Worst day</dt>{s?.worst ? <dd className="down">{formatMoney(s.worst.netPnl)}</dd> : <dd className="faint">None yet</dd>}</div>}
        </dl>
        <div className="cal-grid" aria-hidden="true">{["M", "T", "W", "T", "F", "S", "S"].map((d, i) => <span key={i} className="cal-dow">{d}</span>)}</div>
        <ol className="cal-grid" aria-label="Days">
          {Array.from({ length: lead }, (_, i) => <li key={`e${i}`} className="cal-day" data-empty="" aria-hidden="true" />)}
          {Array.from({ length: count }, (_, i) => {
            const day = `${month}-${String(i + 1).padStart(2, "0")}`, d = byDay.get(day), sg = sign(d?.netPnl ?? null), testOnly = !!d && d.trades === 0 && d.fixtureTrades > 0;
            const notes = d ? [d.partial ? `${d.partial} not final` : "", d.missing ? `${d.missing} without a recorded result` : "", d.corrected ? `${d.corrected} corrected` : "", d.fixtureTrades && d.trades ? `${d.fixtureTrades} test` : ""].filter(Boolean).join(", ") : "";
            const name = `${i + 1} ${monthName(month)}: ${!d ? "no closed trade" : testOnly ? `test data only, ${d.fixtureTrades} trade${d.fixtureTrades === 1 ? "" : "s"}` : `${sg === -1 ? "loss" : sg === 0 ? "flat" : "profit"} ${formatMoney(d.netPnl)}, ${d.trades} trade${d.trades === 1 ? "" : "s"}`}${notes ? ` (${notes})` : ""}`;
            return (
              <li key={day} className="cal-day" aria-label={name} title={name} data-sign={testOnly ? "test" : sg === 1 ? "up" : sg === -1 ? "down" : d ? "flat" : undefined} data-level={d && !testOnly && sg ? lv.get(day) : undefined} data-today={day === today ? "" : undefined}>
                <span>{i + 1}</span>{d && <span className="cal-mark" aria-hidden="true">{testOnly ? "T" : sg === -1 ? "−" : sg === 0 ? "0" : "+"}</span>}
              </li>
            );
          })}
        </ol>
        <p className="cal-legend" aria-hidden="true"><span>Loss</span><i data-sign="down" data-level="4" /><i data-sign="down" data-level="3" /><i data-sign="down" data-level="2" /><i data-sign="down" data-level="1" /><i /><i data-sign="up" data-level="1" /><i data-sign="up" data-level="2" /><i data-sign="up" data-level="3" /><i data-sign="up" data-level="4" /><span>Profit</span><i data-sign="test" /><span>Test data</span></p>
      </>}
    </section>
  );
}
