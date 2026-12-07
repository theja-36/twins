// DEMO ONLY (opt-in, loaded by tools/local-demo.sh only when TWINS_DEMO_CLOCK is set): shifts the JavaScript clock of the DEMO API process so it reads a chosen instant (for example a weekday inside the NSE session), keeping the
// shift constant. It changes WHAT TIME THE DEMO BELIEVES IT IS, never any rule: the session, risk and size checks run unchanged against that time. Never set on staging or production.
const target = Date.parse(process.env.TWINS_DEMO_CLOCK ?? ""); if (!Number.isFinite(target)) throw new Error("TWINS_DEMO_CLOCK must be an ISO instant");
const offset = target - Date.now(), RealDate = Date;
class ShiftedDate extends RealDate { constructor(...a) { if (a.length === 0) super(RealDate.now() + offset); else super(...a); } static now() { return RealDate.now() + offset; } }
globalThis.Date = ShiftedDate;
console.error(`[demo-clock] the demo API clock is shifted to start at ${new RealDate(target).toISOString()}`);
