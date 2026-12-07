import { platformFeeSchedulesAt, sizingTermInForce, type Db } from "@twins/database";
import { feeProblem, specProblem, type FeeSchedule, type InstrumentSpec, type SpecProvider } from "./specs";

/**
 * Instrument terms and fee schedules for SIZING from the DATABASE (master roadmap WS-13, owner decision D4): what an administrator entered on the platform-data screen, instead of a file on the server.
 *
 *   instrument terms   `quant_sizing_terms` (migration 0070): one row per exchange, underlying and instrument type, entered by an active administrator.
 *   fee schedules      the PLATFORM rows of `quant_fee_schedules` (0067). A trader's private schedule is never used to size anything.
 *
 * WHAT DECIDES. For a day, the row with the LATEST start date on or before that day. If that row has ended, or two fee schedules of a segment start at the same moment, the answer is "none":
 * nothing older is brought back and nothing is chosen between equals. "None" is the existing fail-closed state (SPEC_UNAVAILABLE / FEES_UNAVAILABLE): the candidate is not sized.
 * WHAT IS VERIFIED. Only a row marked OFFICIAL, which the database stores only together with its reference. Every other row keeps the existing RESTRICTED treatment, exactly as an operator's file does.
 * WHO IS ASKING. The tables are readable only by a database session bound to a user, so each question names the user it is asked for. With no user the answer is "none".
 * Every value is validated again with the same checks a specification file passes (`specProblem`, `feeProblem`) before it is returned. Nothing is cached: a row added now is used by the next question.
 */
export const DATABASE_SPECS_NAME = "database-specs";
const IST_MS = 330 * 60_000;
/** The exchange's calendar day (IST) of an instant. */
const istDay = (at: Date): string => new Date(at.getTime() + IST_MS).toISOString().slice(0, 10);
const istMidnight = (day: string): string => new Date(Date.parse(`${day}T00:00:00.000Z`) - IST_MS).toISOString();

export function databaseSpecProvider(db: Pick<Db, "transaction">): SpecProvider {
  return {
    name: DATABASE_SPECS_NAME,
    async instrument(q) {
      if (!q.userId) return null;
      const row = await sizingTermInForce(db, q.userId, { exchange: q.exchange, underlying: q.underlying, instrumentType: q.instrumentType, day: istDay(q.at) });
      if (!row) return null;
      const spec: InstrumentSpec = {
        specVersion: `db:${row.id}`, sourceKind: row.sourceKind, sourceRef: row.sourceRef, effectiveFrom: istMidnight(row.effectiveFrom), effectiveTo: row.effectiveTo === null ? null : istMidnight(row.effectiveTo),
        exchange: row.exchange, underlying: row.underlying, instrumentType: row.instrumentType, segment: row.segment, lotSize: String(row.lotSize), tickSize: row.tickSize, freezeQuantity: row.freezeQuantity, maxLots: row.maxLots,
      };
      return specProblem(spec) === null ? spec : null;
    },
    async fees(q) {
      if (!q.userId) return null;
      const rows = await platformFeeSchedulesAt(db, q.userId, { segment: q.segment, at: q.at });
      const top = rows[0]; if (!top) return null;
      if (rows[1] && rows[1].effectiveFrom === top.effectiveFrom) return null; // two schedules of one segment starting at the same moment: neither is chosen
      if (top.effectiveTo !== null && Date.parse(top.effectiveTo) <= q.at.getTime()) return null; // the schedule that decides has ended
      const f = top.schedule as unknown as FeeSchedule;
      if (feeProblem(f) !== null || f.segment !== q.segment || f.sourceKind === "FIXTURE") return null; // a platform schedule is never a fixture; one that would not pass a file's checks is not used
      return f;
    },
  };
}
