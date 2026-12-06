/**
 * PER-TRADER LIVE RECONCILIATION LOOP (owner decision, 5 Dec 2026). Every interval, for each trader with a live order not yet final or a LIVE selection (door twins_live_trader_users, 0113):
 *   - reconcile the trader's open live orders with their broker's order book (UNKNOWN orders resolved; orders missing at the broker and orphans at the broker alerted CRITICAL);
 *   - when the platform kill switch is on: cancel every open live order of the trader (cancelling is never blocked);
 *   - when the trader's daily loss limit is reached: cancel their open live orders (new live orders are refused by the limit check);
 *   - live auto-execution for decisions the trader approved after selecting LIVE (only if the trader turned it on and every limit passes).
 * With the master switch off (the shared guard reports liveAllowed false) order calls are locked at the transport, so nothing can be placed; reconciliation still reads and cancels stay possible.
 * Logs carry counts and codes only, never a token, credential or order term.
 */
import { ALL_BROKER_HOSTS, EnvelopeCipher, LiveTradingService, cachedInstrumentMasters, fetchBrokerHttp, loadKeyRing } from "@twins/brokers";
import { listLiveTraderUsers, type Db } from "@twins/database";
import { isKillSwitchActive } from "@twins/runtime-state";

export interface LiveLoopDeps { db: Db; env?: Record<string, string | undefined>; log: (event: string, fields: Record<string, unknown>) => void; intervalMs?: number }
export function buildWorkerLiveService(db: Db, env: Record<string, string | undefined> = process.env): LiveTradingService {
  const http = fetchBrokerHttp({ allowedHosts: ALL_BROKER_HOSTS });
  return new LiveTradingService({ db, env, cipher: new EnvelopeCipher(loadKeyRing(env)), http, instruments: cachedInstrumentMasters(http), killSwitchActive: () => isKillSwitchActive().catch(() => true), redirectUri: env["TWINS_BROKER_REDIRECT_URL"] || "https://localhost/brokers" });
}
export async function runLiveReconcileCycle(live: LiveTradingService, db: Db, log: LiveLoopDeps["log"]): Promise<{ traders: number; failed: number }> {
  const users = await listLiveTraderUsers(db, 1000); let failed = 0;
  for (const u of users) {
    try {
      const r = await live.reconcileTrader(u);
      if (r.changed || r.orphans || r.killSwitchCancel || r.dailyLossHalt) log("live.reconcile", { changed: r.changed, orphans: r.orphans, killSwitchCancel: r.killSwitchCancel, dailyLossHalt: r.dailyLossHalt });
      if (!r.killSwitchCancel && !r.dailyLossHalt) { const a = await live.autoExecuteDue(u); if (a.length) log("live.auto_execute", { tickets: a.length, submitted: a.filter((x) => x.status === "SUBMITTED").length }); }
    } catch (e) { failed++; log("live.reconcile_failed", { errorName: e instanceof Error ? e.name : "Error" }); }
  }
  return { traders: users.length, failed };
}
/** Starts the loop (default every 15 s). Returns the timer so the worker can stop it on shutdown. */
export function startLiveReconcileLoop(d: LiveLoopDeps): ReturnType<typeof setInterval> {
  const live = buildWorkerLiveService(d.db, d.env); let running = false;
  return setInterval(() => { if (running) return; running = true; void runLiveReconcileCycle(live, d.db, d.log).catch((e: unknown) => d.log("live.cycle_failed", { errorName: e instanceof Error ? e.name : "Error" })).finally(() => { running = false; }); }, d.intervalMs ?? 15_000);
}
