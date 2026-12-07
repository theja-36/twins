import { describe, expect, it } from "vitest";
import { assessChannelSilence, evaluateOpsAlerts, loadChannelSilenceConfig, RULE, safeLabel, tradingSecondsBetween, type ExchangeCalendar } from "../../../packages/shared/src/ops/index";

// IST = UTC+05:30. Fri 2026-12-04, Sat 05, Sun 06, Mon 07.
const ist = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00+05:30`);
const cal = (holidays: string[] = []): ExchangeCalendar => ({ holidays: new Set(holidays), configured: true });
const H = 3600;

describe("signal-channel-silence-v1: trading time only", () => {
  it("counts only the regular session on trading days", () => {
    expect(tradingSecondsBetween(ist("2026-12-04", "09:15"), ist("2026-12-04", "15:30"), cal())).toBe(6.25 * H);
    expect(tradingSecondsBetween(ist("2026-12-04", "08:00"), ist("2026-12-04", "10:15"), cal())).toBe(1 * H);
    expect(tradingSecondsBetween(ist("2026-12-04", "15:00"), ist("2026-12-07", "10:00"), cal())).toBe(0.5 * H + 0.75 * H); // Friday's last half hour + Monday's first 45 min; the weekend never counts
    expect(tradingSecondsBetween(ist("2026-12-05", "00:00"), ist("2026-12-06", "23:59"), cal())).toBe(0);
    expect(tradingSecondsBetween(ist("2026-12-04", "09:00"), ist("2026-12-04", "16:00"), cal(["2026-12-04"]))).toBe(0); // a holiday
    expect(tradingSecondsBetween(ist("2026-12-04", "12:00"), ist("2026-12-04", "11:00"), cal())).toBe(0);
  });
  it("a special session counts with its own hours", () => {
    const c: ExchangeCalendar = { holidays: new Set(), configured: true, specialSessions: new Map([["2026-12-06", { date: "2026-12-06", openMinute: 18 * 60, closeMinute: 19 * 60 }]]) };
    expect(tradingSecondsBetween(ist("2026-12-06", "00:00"), ist("2026-12-06", "23:00"), c)).toBe(1 * H);
  });
  it("config: default 6 trading hours, off/0 disables, junk refuses to start", () => {
    expect(loadChannelSilenceConfig({}).thresholdTradingHours).toBe(6);
    expect(loadChannelSilenceConfig({ TWINS_SIGNAL_CHANNEL_SILENCE_TRADING_HOURS: "off" }).thresholdTradingHours).toBeNull();
    expect(loadChannelSilenceConfig({ TWINS_SIGNAL_CHANNEL_SILENCE_TRADING_HOURS: "0" }).thresholdTradingHours).toBeNull();
    expect(loadChannelSilenceConfig({ TWINS_SIGNAL_CHANNEL_SILENCE_TRADING_HOURS: "12.5" }).thresholdTradingHours).toBe(12.5);
    expect(() => loadChannelSilenceConfig({ TWINS_SIGNAL_CHANNEL_SILENCE_TRADING_HOURS: "always" })).toThrow();
    expect(() => loadChannelSilenceConfig({ TWINS_SIGNAL_CHANNEL_SILENCE_TRADING_HOURS: "500" })).toThrow();
  });
  it("starts from the newer of the last message and the time the channel became ACTIVE; a quiet weekend never alerts", () => {
    const now = ist("2026-12-07", "10:00");
    const v = assessChannelSilence([
      { channelId: "a", label: "Signals <A>", lastMessageAt: ist("2026-12-04", "11:00").toISOString(), activeSince: ist("2026-11-01", "10:00").toISOString() }, // 4.5 h Fri + 0.75 h Mon = 5.25 h
      { channelId: "b", label: "B", lastMessageAt: ist("2026-12-03", "11:00").toISOString(), activeSince: null }, // Thu 4.5 + Fri 6.25 + Mon 0.75
      { channelId: "c", label: "C", lastMessageAt: ist("2026-11-20", "11:00").toISOString(), activeSince: ist("2026-12-07", "09:30").toISOString() }, // resumed today
      { channelId: "d", label: "D", lastMessageAt: null, activeSince: null },
    ], now, cal(), 6);
    expect(v.map((x) => [x.channelId, x.silentTradingSeconds / H, x.silent, x.basis])).toEqual([["a", 5.25, false, "LAST_MESSAGE"], ["b", 11.5, true, "LAST_MESSAGE"], ["c", 0.5, false, "ACTIVE_SINCE"]]);
    expect(v[0]!.label).toBe("Signals A");
    expect(safeLabel("\u0000‮")).toBe("unnamed channel");
  });
  it("the rule: one external WARNING per silent channel, numbers and ids only in the details", () => {
    const now = ist("2026-12-07", "10:00");
    const verdicts = assessChannelSilence([{ channelId: "11111111-1111-4111-8111-111111111111", label: "Signal room", lastMessageAt: ist("2026-12-03", "11:00").toISOString(), activeSince: null }], now, cal(), 6);
    const out = evaluateOpsAlerts({ now: now.getTime(), components: [], queues: [], schedules: [], budgets: [], backup: { exported: true, lastOkAt: now.toISOString(), lastAttemptOk: true }, redisOk: true, channelSilence: verdicts });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ ruleId: "ops.telegram.channel_silent", severity: "WARNING", subject: "channel:11111111-1111-4111-8111-111111111111", details: { channelId: "11111111-1111-4111-8111-111111111111", ageSeconds: 11.5 * H, windowSeconds: 6 * H, reason: "LAST_MESSAGE" } });
    expect(out[0]!.summary).toContain("11.5 trading hours");
    expect(RULE["ops.telegram.channel_silent"]!.external).toBe(true);
    expect(evaluateOpsAlerts({ now: now.getTime(), components: [], queues: [], schedules: [], budgets: [], backup: { exported: true, lastOkAt: now.toISOString(), lastAttemptOk: true }, redisOk: true, channelSilence: verdicts.map((x) => ({ ...x, silent: false })) })).toEqual([]);
  });
});
