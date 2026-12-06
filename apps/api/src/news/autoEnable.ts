/**
 * T4 (5 Dec 2026, owner item 4 "approve each RSS source's licence"): AFTER THE ADMINISTRATOR APPROVES, COLLECTION STARTS BY ITSELF. `news-auto-enable-v1`.
 * Before this, an approved feed connection stayed DISABLED until someone found it again and pressed "Turn on", so an approval in the app collected nothing. Now the existing RSS/Atom
 * schedule (./feedSchedule.ts, run as the connection's owner) turns such a connection on, through the SAME enable path as the button (the licence gate re-checked, a passing
 * connection test required, the change audited), and collects it from the next tick on its normal frequency. It turns a connection on ONLY when ALL hold:
 *  - the switch is on (TWINS_NEWS_FEED_AUTO_ENABLE, default on; "off" restores the manual button only);
 *  - it is an RSS/Atom feed connection whose only refusal is NOT_ENABLED (every other schedule refusal, the source's access review and the licence register still apply first);
 *  - an administrator APPROVED a licence for THIS connection and source (a source that needs no approval is turned on by a person, as before);
 *  - it was NEVER turned on before (a connection a person turned off stays off: the approval is not a reason to override them);
 *  - its newest connection test passed. If there is none, or it failed, the schedule runs the connection's own test (the Hub's Test button) at most once an hour.
 * Nothing here decides a licence, and nothing is ever turned off.
 */
export const NEWS_AUTO_ENABLE_VERSION = "news-auto-enable-v1";
export const NEWS_AUTO_ENABLE_ENV = "TWINS_NEWS_FEED_AUTO_ENABLE";
export const AUTO_TEST_EVERY_MS = 60 * 60_000;

export function loadNewsAutoEnable(env: Record<string, string | undefined> = process.env): boolean {
  const v = (env[NEWS_AUTO_ENABLE_ENV] ?? "").trim();
  if (v === "" || v === "on") return true;
  if (v === "off") return false;
  throw new Error(`${NEWS_AUTO_ENABLE_ENV} must be on or off`);
}

export interface AutoEnableFacts { approved: boolean; everEnabled: boolean; lastTest: { passed: boolean; at: string } | null }
export interface AutoEnableDeps {
  facts(ownerId: string, instanceId: string): Promise<AutoEnableFacts>;
  /** The connection's own test (the Hub's Test button). True when it passed. */
  test(ownerId: string, instanceId: string): Promise<boolean>;
  /** The Hub's enable path (licence gate, passing test, audit), recorded as done by the schedule after the approval. Throws when refused. */
  enable(ownerId: string, instanceId: string): Promise<void>;
  now?: () => Date;
}
export type AutoEnableOutcome = "ENABLED" | "NO_APPROVAL" | "TURNED_OFF_BY_A_PERSON" | "TEST_FAILED" | "TEST_LATER" | "REFUSED";
/** Per process: when the schedule last ran a test for a connection (so a failing feed is tested at most once an hour, not every tick). */
export type AutoTestMemory = Map<string, number>;

export async function autoEnableAfterApproval(d: AutoEnableDeps, ownerId: string, instanceId: string, memory: AutoTestMemory): Promise<AutoEnableOutcome> {
  const f = await d.facts(ownerId, instanceId), t = (d.now ?? (() => new Date()))().getTime();
  if (!f.approved) return "NO_APPROVAL";
  if (f.everEnabled) return "TURNED_OFF_BY_A_PERSON";
  if (!f.lastTest?.passed) {
    const last = memory.get(instanceId);
    if (last !== undefined && t - last < AUTO_TEST_EVERY_MS) return "TEST_LATER";
    memory.set(instanceId, t);
    let passed = false; try { passed = await d.test(ownerId, instanceId); } catch { passed = false; }
    if (!passed) return "TEST_FAILED";
  }
  try { await d.enable(ownerId, instanceId); } catch { return "REFUSED"; }
  memory.delete(instanceId);
  return "ENABLED";
}
