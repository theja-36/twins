import { readBoundedText } from "@twins/shared";
import type { ErrorCode, ProviderAdapter, ProviderManifest, TestContext, TestResult } from "../contract.js";

/**
 * Apify adapter (Stage 10.4), written against the official Apify API v2 documentation (https://docs.apify.com/api/v2): base https://api.apify.com/v2, `Authorization: Bearer <token>`, Run Actor
 * (`POST /acts/{actorId}/runs` with `timeout`, `memory`, `maxItems`, `maxTotalChargeUsd`, `waitForFinish` query parameters and the actor input as the JSON body), run status values
 * READY | RUNNING | SUCCEEDED | FAILED | TIMING-OUT | TIMED-OUT | ABORTING | ABORTED, the run's `defaultDatasetId` and PROVIDER-REPORTED `usageTotalUsd`, and dataset items with `limit`/`offset` and `X-Apify-Pagination-*` headers.
 * `GET /users/me` (the private-user endpoint used for the connection test) is not on the pages fetched for this stage and is verified only by an offline contract test until a real token is available.
 *
 * Safety properties that hold in this file:
 *  - the host is FIXED (api.apify.com); no URL is ever taken from input; redirects are refused; responses are size-capped;
 *  - READS retry a bounded number of times on 429/5xx; the RUN call is NEVER retried (a retry could create a second paid run);
 *  - a run is always started with an explicit timeout, a hard cost cap (`maxTotalChargeUsd`) and an item cap;
 *  - the token is sent only in the Authorization header and never appears in a result, an error or a log.
 */
export const APIFY_MANIFEST: ProviderManifest = {
  id: "apify", version: "1", name: "Apify", category: "NEWS", classification: "THIRD_PARTY_SERVICE", hubSupport: "FULL", authMethod: "API_KEY", docUrl: "https://docs.apify.com/api/v2",
  summary: "Runs administrator-approved Apify actors to collect news and research pages. Each run is billed by Apify; TWINS enforces a frozen input, a per-run cost cap, a timeout and a monthly budget, and never retries a paid run.",
  fields: [
    { key: "label", label: "Connection label", type: "string", required: true, secret: false, pattern: "[A-Za-z0-9 _.-]{1,60}", maxLength: 60, help: "A name for this connection." },
    { key: "monthly_budget_usd", label: "Monthly budget (USD)", type: "number", required: true, secret: false, min: 0, max: 10000, help: "TWINS refuses to start a run that could take month-to-date spend past this. 0 blocks all runs." },
    { key: "daily_run_limit", label: "Runs per day", type: "number", required: true, secret: false, min: 0, max: 100, help: "Hard limit on actor runs started per UTC day." },
    { key: "keywords", label: "Relevance keywords (comma-separated)", type: "string", required: false, secret: false, maxLength: 200, help: "Optional. Only items mentioning one of these are kept." },
    { key: "api_token", label: "Apify API token", type: "string", required: true, secret: true, maxLength: 200, hint: "LAST4", help: "Create a token in the Apify console. It is stored encrypted and never shown again." },
  ],
  capabilities: ["API_KEY", "TEST_CONNECTION", "DISCONNECT", "CREDENTIAL_ROTATION", "USAGE_REPORTING", "COST_REPORTING", "POLLING"],
  licensingNote: "Apify bills usage to your Apify account; TWINS shows the provider-reported cost per run and never invents one. The data licence depends on the actor and the target site.",
};

const HOST = "https://api.apify.com/v2", MAX_BYTES = 8_000_000;
export type ApifyStatus = "READY" | "RUNNING" | "SUCCEEDED" | "FAILED" | "TIMING-OUT" | "TIMED-OUT" | "ABORTING" | "ABORTED";
const STATUSES: readonly string[] = ["READY", "RUNNING", "SUCCEEDED", "FAILED", "TIMING-OUT", "TIMED-OUT", "ABORTING", "ABORTED"];
export const TERMINAL: readonly string[] = ["SUCCEEDED", "FAILED", "TIMED-OUT", "ABORTED"];
export interface ApifyRun { id: string; actId: string | null; status: ApifyStatus; defaultDatasetId: string | null; usageTotalUsd: number | null; startedAt: string | null; finishedAt: string | null }
export type ApifyResult<T> = { ok: true; value: T } | { ok: false; code: ErrorCode; status: number | null };
export interface ApifyOptions { token: string; signal?: AbortSignal; fetch?: typeof fetch; sleep?: (ms: number) => Promise<void>; maxReadAttempts?: number }

const ACTOR_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,59}[~/][A-Za-z0-9][A-Za-z0-9_-]{0,59}$|^[A-Za-z0-9]{12,24}$/;
export const isActorId = (s: string): boolean => ACTOR_ID.test(s);
const actorPath = (id: string): string => id.replace("/", "~");
const ID = /^[A-Za-z0-9_-]{4,64}$/;
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/**
 * ACTOR DISCOVERY (26 Nov 2026, admin/trader integration correction). Read-only views of the Apify Store and of one Actor, written against the official API v2 pages read on 26 Nov 2026:
 * `GET /v2/store` (search: one page of at most 100, ranked by relevance; item fields id, title, name, username, description, categories, url, isVerified, stats, currentPricingInfo) and
 * `GET /v2/acts/{actorId}` + `GET /v2/acts/{actorId}/builds/default` (`actorDefinition.input` is the input schema object; `inputSchema` is a deprecated JSON string). Nothing here starts a run:
 * discovery is GET only, and a run still needs an administrator's approval of exactly that actor, a frozen input and a cost cap (requestActor / collect).
 * Every value is bounded and parsed; prices are the PROVIDER's figures, labelled as such, never computed here.
 */
export interface ActorPriceEvent { key: string; title: string | null; priceUsd: number | null; tiered: boolean; primary: boolean; oneTime: boolean }
export interface ActorSummary {
  id: string; name: string; username: string; title: string | null; description: string | null; categories: string[]; url: string | null; isVerified: boolean | null;
  stats: { totalUsers: number | null; totalRuns: number | null; rating: number | null; reviews: number | null };
  pricing: { model: string | null; events: ActorPriceEvent[]; platformUsagePaidByUser: boolean | null };
}
export interface ActorInputField { name: string; type: string | null; title: string | null; description: string | null; required: boolean; editor: string | null; hasDefault: boolean }
export interface ActorDetail { summary: ActorSummary | null; isPublic: boolean | null; defaultRunOptions: { timeoutSecs: number | null; memoryMbytes: number | null; maxItems: number | null; maxTotalChargeUsd: number | null }; input: { fields: ActorInputField[]; truncated: boolean } | null }
const STORE_ID = /^[A-Za-z0-9]{12,24}$/;
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const clip = (v: unknown, n: number): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, n) : null);
function priceEvents(info: Record<string, unknown> | null): ActorPriceEvent[] {
  const ev = rec(rec(info?.["pricingPerEvent"])?.["actorChargeEvents"]); if (!ev) return [];
  return Object.entries(ev).slice(0, 12).flatMap(([key, raw]) => {
    const e = rec(raw); if (!e || !/^[A-Za-z0-9_-]{1,60}$/.test(key)) return [];
    const flat = num(e["eventPriceUsd"]), tiers = rec(e["eventTieredPricingUsd"]), free = rec(tiers?.["FREE"]), tiered = tiers !== null;
    return [{ key, title: clip(e["eventTitle"], 120), priceUsd: flat ?? num(free?.["tieredEventPriceUsd"]), tiered, primary: e["isPrimaryEvent"] === true, oneTime: e["isOneTimeEvent"] === true }];
  });
}
export function parseActorSummary(raw: unknown): ActorSummary | null {
  const d = rec(raw); if (!d) return null;
  const id = str(d["id"]), name = str(d["name"]), username = str(d["username"]);
  if (!id || !STORE_ID.test(id) || !name || !/^[A-Za-z0-9_-]{1,60}$/.test(name) || !username || !/^[A-Za-z0-9_.-]{1,60}$/.test(username)) return null;
  const st = rec(d["stats"]), info = rec(d["currentPricingInfo"]), url = str(d["url"]);
  return {
    id, name, username, title: clip(d["title"], 160), description: clip(d["description"], 500),
    categories: Array.isArray(d["categories"]) ? (d["categories"] as unknown[]).filter((c): c is string => typeof c === "string" && /^[A-Z0-9_]{1,60}$/.test(c)).slice(0, 15) : [],
    url: url && /^https:\/\/apify\.com\/[A-Za-z0-9_.~/-]{1,140}$/.test(url) ? url : null, isVerified: typeof d["isVerified"] === "boolean" ? d["isVerified"] : null,
    stats: { totalUsers: num(st?.["totalUsers"]), totalRuns: num(st?.["totalRuns"]), rating: num(st?.["actorReviewRating"]), reviews: num(st?.["actorReviewCount"]) },
    pricing: { model: clip(info?.["pricingModel"], 40), events: priceEvents(info), platformUsagePaidByUser: typeof info?.["isPPEPlatformUsagePaidByUser"] === "boolean" ? (info["isPPEPlatformUsagePaidByUser"] as boolean) : null },
  };
}
export function parseInputSchema(build: Record<string, unknown> | null): ActorDetail["input"] {
  let schema = rec(rec(build?.["actorDefinition"])?.["input"]);
  if (!schema && typeof build?.["inputSchema"] === "string" && build["inputSchema"].length <= 200_000) { try { schema = rec(JSON.parse(build["inputSchema"])); } catch { schema = null; } }
  const props = rec(schema?.["properties"]); if (!props) return null;
  const req = new Set(Array.isArray(schema?.["required"]) ? (schema["required"] as unknown[]).filter((x): x is string => typeof x === "string") : []);
  const names = Object.keys(props).filter((k) => /^[A-Za-z0-9_.-]{1,80}$/.test(k));
  return { fields: names.slice(0, 60).map((name) => { const f = rec(props[name]); return { name, type: clip(f?.["type"], 20), title: clip(f?.["title"], 120), description: clip(f?.["description"], 240), required: req.has(name), editor: clip(f?.["editor"], 30), hasDefault: f !== null && ("default" in f || "prefill" in f) }; }), truncated: names.length > 60 };
}

export function createApifyClient(o: ApifyOptions) {
  const doFetch = o.fetch ?? fetch, sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms))), attempts = Math.min(Math.max(o.maxReadAttempts ?? 3, 1), 4);
  async function call(method: "GET" | "POST", path: string, query: Record<string, string | number> = {}, body?: unknown): Promise<ApifyResult<{ json: unknown; headers: Headers }>> {
    const qs = new URLSearchParams(Object.entries(query).map(([k, v]): [string, string] => [k, String(v)])).toString(), url = `${HOST}${path}${qs ? `?${qs}` : ""}`;
    const max = method === "GET" ? attempts : 1; // a POST (it may start a paid run) is attempted exactly once
    let last: ApifyResult<never> = { ok: false, code: "NETWORK", status: null };
    for (let a = 1; a <= max; a++) {
      let res: Response;
      try { res = await doFetch(url, { method, headers: { authorization: `Bearer ${o.token}`, accept: "application/json", ...(body !== undefined ? { "content-type": "application/json" } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}), redirect: "error", ...(o.signal ? { signal: o.signal } : {}) }); }
      catch (e) { last = { ok: false, code: o.signal?.aborted || (e as { name?: string })?.name === "AbortError" ? "TIMEOUT" : "NETWORK", status: null }; if (last.code === "TIMEOUT" || a === max) return last; await sleep(250 * 2 ** (a - 1)); continue; }
      const s = res.status;
      if (s === 401) return { ok: false, code: "AUTH_FAILED", status: s };
      if (s === 403) return { ok: false, code: "PERMISSION_DENIED", status: s };
      if (s === 404) return { ok: false, code: "NOT_SUPPORTED", status: s };
      if (s === 429 || s >= 500) { last = { ok: false, code: s === 429 ? "RATE_LIMITED" : "SERVER_ERROR", status: s }; if (a === max) return last; const ra = Number(res.headers.get("retry-after")); await sleep(Number.isFinite(ra) && ra > 0 ? Math.min(ra * 1000, 5000) : 500 * 2 ** (a - 1)); continue; } // 500 ms first back-off: Apify's documented starting delay
      if (s < 200 || s >= 300) return { ok: false, code: "BAD_RESPONSE", status: s };
      const b = await readBoundedText(res, MAX_BYTES); if (!b.ok) return { ok: false, code: b.reason === "too_large" ? "BAD_RESPONSE" : "NETWORK", status: s }; // R4: bounded while reading
      try { return { ok: true, value: { json: JSON.parse(b.text), headers: res.headers } }; } catch { return { ok: false, code: "BAD_RESPONSE", status: s }; }
    }
    return last;
  }
  const data = (r: ApifyResult<{ json: unknown; headers: Headers }>): ApifyResult<Record<string, unknown>> => { if (!r.ok) return r; const d = rec(rec(r.value.json)?.["data"]); return d ? { ok: true, value: d } : { ok: false, code: "BAD_RESPONSE", status: null }; };
  const toRun = (d: Record<string, unknown>): ApifyResult<ApifyRun> => {
    const id = str(d["id"]), status = str(d["status"]);
    if (!id || !ID.test(id) || !status || !STATUSES.includes(status)) return { ok: false, code: "BAD_RESPONSE", status: null };
    const ds = str(d["defaultDatasetId"]), usage = typeof d["usageTotalUsd"] === "number" && Number.isFinite(d["usageTotalUsd"]) && d["usageTotalUsd"] >= 0 ? d["usageTotalUsd"] : null;
    return { ok: true, value: { id, actId: str(d["actId"]), status: status as ApifyStatus, defaultDatasetId: ds && ID.test(ds) ? ds : null, usageTotalUsd: usage, startedAt: str(d["startedAt"]), finishedAt: str(d["finishedAt"]) } };
  };
  return {
    /** DISCOVERY: one store search (GET, one page, at most 20 here). Starts nothing. */
    async storeSearch(q: string, limit = 20): Promise<ApifyResult<{ total: number | null; items: ActorSummary[]; dropped: number }>> {
      if (typeof q !== "string" || !/^[A-Za-z0-9 _.,:-]{2,100}$/.test(q)) return { ok: false, code: "BAD_RESPONSE", status: null };
      const r = await call("GET", "/store", { search: q, limit: Math.min(Math.max(Math.trunc(limit), 1), 20) }); if (!r.ok) return r;
      const d = rec(rec(r.value.json)?.["data"]), items = Array.isArray(d?.["items"]) ? (d["items"] as unknown[]) : null; if (!items) return { ok: false, code: "BAD_RESPONSE", status: null };
      const parsed = items.slice(0, 20).map(parseActorSummary), kept = parsed.filter((x): x is ActorSummary => x !== null);
      return { ok: true, value: { total: num(d?.["total"]), items: kept, dropped: parsed.length - kept.length } };
    },
    /** DISCOVERY: one Actor's public facts and its default build's input schema (two GETs). Starts nothing. */
    async actorDetail(actorId: string): Promise<ApifyResult<ActorDetail>> {
      if (!STORE_ID.test(actorId)) return { ok: false, code: "BAD_RESPONSE", status: null };
      const a = data(await call("GET", `/acts/${actorId}`)); if (!a.ok) return a;
      const b = data(await call("GET", `/acts/${actorId}/builds/default`)), opts = rec(a.value["defaultRunOptions"]);
      return { ok: true, value: { summary: parseActorSummary({ ...a.value, currentPricingInfo: Array.isArray(a.value["pricingInfos"]) ? (a.value["pricingInfos"] as unknown[]).slice(-1)[0] : null }), isPublic: typeof a.value["isPublic"] === "boolean" ? a.value["isPublic"] : null,
        defaultRunOptions: { timeoutSecs: num(opts?.["timeoutSecs"]), memoryMbytes: num(opts?.["memoryMbytes"]), maxItems: num(opts?.["maxItems"]), maxTotalChargeUsd: num(opts?.["maxTotalChargeUsd"]) }, input: b.ok ? parseInputSchema(b.value) : null } };
    },
    async me(): Promise<ApifyResult<{ username: string | null }>> { const d = data(await call("GET", "/users/me")); return d.ok ? { ok: true, value: { username: str(d.value["username"]) } } : d; },
    async actor(actorId: string): Promise<ApifyResult<{ id: string | null; name: string | null; title: string | null; isPublic: boolean | null }>> {
      if (!isActorId(actorId)) return { ok: false, code: "BAD_RESPONSE", status: null };
      const d = data(await call("GET", `/acts/${encodeURIComponent(actorPath(actorId))}`)); return d.ok ? { ok: true, value: { id: str(d.value["id"]), name: str(d.value["name"]), title: str(d.value["title"]), isPublic: typeof d.value["isPublic"] === "boolean" ? d.value["isPublic"] : null } } : d;
    },
    /** NEVER retried. The caller must already have verified approval, budget and the idempotency key. */
    async startRun(actorId: string, input: Record<string, unknown>, caps: { timeoutSecs: number; memoryMbytes: number; maxItems: number; maxTotalChargeUsd: number }): Promise<ApifyResult<ApifyRun>> {
      if (!isActorId(actorId) || !(caps.maxTotalChargeUsd >= 0) || caps.timeoutSecs < 1 || caps.maxItems < 1) return { ok: false, code: "BAD_RESPONSE", status: null };
      const r = data(await call("POST", `/acts/${encodeURIComponent(actorPath(actorId))}/runs`, { timeout: caps.timeoutSecs, memory: caps.memoryMbytes, maxItems: caps.maxItems, maxTotalChargeUsd: caps.maxTotalChargeUsd, waitForFinish: 0 }, input));
      return r.ok ? toRun(r.value) : r;
    },
    async run(runId: string): Promise<ApifyResult<ApifyRun>> { if (!ID.test(runId)) return { ok: false, code: "BAD_RESPONSE", status: null }; const r = data(await call("GET", `/actor-runs/${runId}`)); return r.ok ? toRun(r.value) : r; },
    async abort(runId: string): Promise<ApifyResult<ApifyRun>> { if (!ID.test(runId)) return { ok: false, code: "BAD_RESPONSE", status: null }; const r = data(await call("POST", `/actor-runs/${runId}/abort`)); return r.ok ? toRun(r.value) : r; },
    /** One bounded page of dataset items. Items are returned as untrusted records; `total` comes from X-Apify-Pagination-Total when present. */
    async items(datasetId: string, page: { offset: number; limit: number }): Promise<ApifyResult<{ items: Array<Record<string, unknown>>; total: number | null }>> {
      if (!ID.test(datasetId) || page.limit < 1 || page.limit > 1000 || page.offset < 0) return { ok: false, code: "BAD_RESPONSE", status: null };
      const r = await call("GET", `/datasets/${datasetId}/items`, { format: "json", clean: 1, limit: page.limit, offset: page.offset });
      if (!r.ok) return r;
      if (!Array.isArray(r.value.json)) return { ok: false, code: "BAD_RESPONSE", status: null };
      const t = Number(r.value.headers.get("x-apify-pagination-total"));
      return { ok: true, value: { items: r.value.json.filter((x): x is Record<string, unknown> => rec(x) !== null), total: Number.isFinite(t) && t >= 0 ? t : null } };
    },
  };
}

export function createApifyAdapter(opts: { fetch?: typeof fetch } = {}): ProviderAdapter {
  return {
    manifest: APIFY_MANIFEST,
    async test(ctx: TestContext): Promise<TestResult> {
      const t0 = Date.now(), ms = () => Date.now() - t0, token = ctx.secret["api_token"];
      if (!token) return { ok: false, errorCode: "AUTH_FAILED", latencyMs: ms(), authenticated: false, receivingData: null };
      const r = await createApifyClient({ token, signal: ctx.signal, maxReadAttempts: 1, ...(opts.fetch ? { fetch: opts.fetch } : {}) }).me();
      if (!r.ok) return { ok: false, errorCode: r.status === 401 ? "CREDENTIAL_EXPIRED" : r.code, latencyMs: ms(), authenticated: false, receivingData: null };
      return { ok: true, errorCode: null, latencyMs: ms(), authenticated: true, receivingData: null }; // a valid token proves access, not that data flows: nothing is collected by a test (a run costs money)
    },
  };
}
