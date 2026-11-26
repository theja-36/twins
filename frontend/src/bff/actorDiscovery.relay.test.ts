/** 26 Nov 2026: Apify ACTOR DISCOVERY through the REAL relay handler with a fetch double for the backend. SYNTHETIC values. GET only; the query must match the search pattern; anything
 *  undeclared (a token, a run id, a stray URL) is stripped; an out-of-contract answer (an "APPROVED" verdict, a non-Apify URL) is refused. */
import { describe, expect, it } from "vitest";
import { relay } from "./handlers";
import { matchRoute } from "./allowlist";
import { cfgHost, fakeFetch, get, sessionCookie, TOKEN } from "@/test/helpers";

const CID = "22222222-2222-4222-8222-222222222222", AID = "NseAnnc0123456789A";
const STORE = `/news/connections/${CID}/actor-store`, DETAIL = `/news/connections/${CID}/actor-store/detail`;
const ACTOR = { id: AID, name: "nse-corporate-announcements", username: "data_dev", title: "NSE Corporate Announcements", description: "Corporate announcements.", categories: ["NEWS"], url: "https://apify.com/data_dev/nse-corporate-announcements", isVerified: false,
  stats: { totalUsers: 9, totalRuns: 120, rating: null, reviews: null }, pricing: { model: "PAY_PER_EVENT", events: [{ key: "result-item", title: "Result", priceUsd: 0.002, tiered: false, primary: true, oneTime: false }], platformUsagePaidByUser: false } };
const CONCERN = { site: "nseindia.com", permission: "NOT_REVIEWED", note: "Not reviewed." };
const SEARCH = { total: 1, dropped: 0, actors: [{ ...ACTOR, concerns: [CONCERN], verdict: "NEEDS_TERMS_REVIEW", approval: null }] };
const DETAIL_BODY = { summary: ACTOR, isPublic: true, defaultRunOptions: { timeoutSecs: 300, memoryMbytes: 512, maxItems: null, maxTotalChargeUsd: null }, input: { fields: [{ name: "symbols", type: "array", title: "Symbols", description: null, required: true, editor: null, hasDefault: false }], truncated: false }, concerns: [CONCERN], verdict: "NEEDS_TERMS_REVIEW" };
const go = (pathAndQuery: string, answer: () => { status: number; body: unknown }) => {
  const f = fakeFetch(answer), path = pathAndQuery.split("?")[0]!;
  return relay(get(`/api/session${pathAndQuery}`, { cookie: sessionCookie }), path.split("/").filter(Boolean), { cfg: cfgHost(), fetcher: f.fetcher }).then((res) => ({ res, f }));
};

describe("Actor discovery through the relay", () => {
  it("both routes are relayed GETs only; no POST exists for them", () => {
    expect(matchRoute("GET", STORE)?.entry.id).toBe("news.actorStore");
    expect(matchRoute("GET", DETAIL)?.entry.id).toBe("news.actorStoreDetail");
    expect(matchRoute("POST", STORE)).toBeNull(); expect(matchRoute("POST", DETAIL)).toBeNull();
  });
  it("a search is forwarded with the session token only; the answer is passed through within the contract", async () => {
    const { res, f } = await go(`${STORE}?q=NSE%20announcements`, () => ({ status: 200, body: SEARCH }));
    expect(res.status).toBe(200); const u = f.seen[0]!; expect(u.method).toBe("GET"); expect(u.headers["authorization"]).toBe(`Bearer ${TOKEN}`); expect(u.headers["x-api-key"]).toBeUndefined();
    expect(new URL(u.url).searchParams.get("q")).toBe("NSE announcements");
    expect(await res.json()).toMatchObject({ actors: [{ id: AID, verdict: "NEEDS_TERMS_REVIEW", concerns: [{ permission: "NOT_REVIEWED" }] }] });
  });
  it("an out-of-pattern query or an unknown parameter never reaches the backend", async () => {
    for (const qs of ["q=a", `q=${encodeURIComponent("<script>")}`, "q=NSE&limit=99", "q=NSE&token=x"]) {
      const { res, f } = await go(`${STORE}?${qs}`, () => ({ status: 200, body: SEARCH }));
      expect(res.status, qs).toBeGreaterThanOrEqual(400); expect(f.seen, qs).toEqual([]);
    }
  });
  it("undeclared fields (a token, a run id) are stripped from the answer", async () => {
    const leaky = { ...SEARCH, apiToken: "apify_api_TOPSECRET", actors: [{ ...SEARCH.actors[0], runId: "RUNSECRET01", token: "TOPSECRET" }] };
    const text = await (await go(`${STORE}?q=NSE`, () => ({ status: 200, body: leaky }))).res.text();
    for (const s of ["TOPSECRET", "RUNSECRET01"]) expect(text).not.toContain(s);
  });
  it("an out-of-contract answer is refused: an approval-like verdict, a URL outside apify.com", async () => {
    expect((await go(`${STORE}?q=NSE`, () => ({ status: 200, body: { ...SEARCH, actors: [{ ...SEARCH.actors[0], verdict: "APPROVED" }] } }))).res.status).toBe(502);
    expect((await go(`${STORE}?q=NSE`, () => ({ status: 200, body: { ...SEARCH, actors: [{ ...SEARCH.actors[0], url: "https://evil.example/x" }] } }))).res.status).toBe(502);
  });
  it("details: forwarded with the Actor id; the input schema and default limits pass through", async () => {
    const { res, f } = await go(`${DETAIL}?actor=${AID}`, () => ({ status: 200, body: DETAIL_BODY }));
    expect(res.status).toBe(200); expect(new URL(f.seen[0]!.url).searchParams.get("actor")).toBe(AID);
    expect(await res.json()).toMatchObject({ input: { fields: [{ name: "symbols", required: true }] }, defaultRunOptions: { timeoutSecs: 300 } });
  });
});
