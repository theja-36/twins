import { describe, expect, it } from "vitest";
import { accountsInScope } from "../../../packages/planning/src/index";

/** The cycles' optional account scope (27 Nov 2026): unset means EVERY active account, exactly as before; set, only those users' accounts (isolation for tests and staged roll-outs). */
describe("accountsInScope", () => {
  const all = [{ userId: "u1", accountId: "a1" }, { userId: "u2", accountId: "a2" }, { userId: "u2", accountId: "a3" }];
  it("no scope, or a scope without users, keeps every account", () => {
    expect(accountsInScope(all)).toEqual(all); expect(accountsInScope(all, { underlyings: ["NIFTY"] })).toEqual(all);
  });
  it("a users scope keeps exactly those users' accounts, all of them", () => {
    expect(accountsInScope(all, { underlyings: [], users: ["u2"] })).toEqual([all[1], all[2]]);
    expect(accountsInScope(all, { underlyings: [], users: [] })).toEqual([]);
  });
  it("never mutates the input", () => { const copy = [...all]; accountsInScope(all, { underlyings: [], users: ["u1"] }); expect(all).toEqual(copy); });
});
