/**
 * D-4 (27 Nov 2026 acceptance audit): the scheduler's PROVIDER-FREE mode.
 *
 * The operational alert rules (`ops_alert_evaluation`) run only inside the scheduler. The persistent local instance (:3180) never started the scheduler, because its daily market-bars job makes the
 * worker call an outside provider (Yahoo Finance), and that is not approved there. So no operational alert could ever fire there: a dead worker or a stuck queue went unnoticed.
 *
 * With `TWINS_SCHEDULER_PROVIDER_JOBS=off`, every job that leads to an outside provider call is registered DISABLED. It is published (the Operations Centre shows it as disabled), but it is never
 * fired and never caught up. A non-empty `MARKET_WATCHLIST` is refused. The other jobs run as before:
 * - operational alerts and retention;
 * - risk-decision expiry and the loss circuit breakers;
 * - the opportunity enqueue, still OFF unless `TWINS_OPPORTUNITY_ENABLED`.
 *
 * Unset, or `on`: unchanged behaviour. Any other value is refused at start, so a typo cannot silently re-enable a provider job.
 */
export const PROVIDER_JOB_IDS: readonly string[] = ["market_bars_enqueue"];

export function providerJobsEnabled(env: Record<string, string | undefined>): boolean {
  const v = env["TWINS_SCHEDULER_PROVIDER_JOBS"];
  if (v === undefined || v === "" || v === "on") return true;
  if (v === "off") {
    if ((env["MARKET_WATCHLIST"] ?? "").trim() !== "") throw new Error("TWINS_SCHEDULER_PROVIDER_JOBS=off refuses a non-empty MARKET_WATCHLIST (it lists what the provider job would fetch)");
    return false;
  }
  throw new Error('TWINS_SCHEDULER_PROVIDER_JOBS must be "on" or "off"');
}

/** Whether a schedule fires: a provider job only while provider jobs are on; every other job always. */
export const jobEnabled = (id: string, env: Record<string, string | undefined>): boolean => !PROVIDER_JOB_IDS.includes(id) || providerJobsEnabled(env);
