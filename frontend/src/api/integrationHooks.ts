"use client";
/**
 * Stage 10.2: Integration Hub queries and mutations. Credentials are WRITE-ONLY: the credential mutation sends the secret once through the same-origin relay and the page clears its fields; no hook ever reads a secret back, and nothing here
 * touches browser storage. Every mutation re-reads the list and the instance so the screen always shows server truth.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, getSessionRoute } from "./client";
import { ApiError } from "@/state/dataState";
import type { BrokerAccountT, IntegrationCatalogue, IntegrationHistoryT, IntegrationInstanceT, IntegrationTestT, KiteSignInT, MarketDataCheckT, MarketDataSourceT, ReadinessRowT } from "./integrationTypes";

const Q = { staleTime: 10_000, retry: false, refetchOnWindowFocus: false } as const;
export const useIntegrationCatalogue = () => useQuery({ queryKey: ["integration-catalogue"], queryFn: () => getSessionRoute<IntegrationCatalogue>("/integrations/catalogue"), ...Q });
export const useIntegrationInstances = () => useQuery({ queryKey: ["integration-instances"], queryFn: () => getSessionRoute<{ instances: IntegrationInstanceT[] }>("/integrations/instances"), ...Q });
export const useIntegrationHistory = (id: string | null) => useQuery({ queryKey: ["integration-history", id], enabled: id !== null, queryFn: () => getSessionRoute<IntegrationHistoryT>(`/integrations/instances/${id}/history`), ...Q });

/** R4: provider readiness (documented capability + your own connection facts) and read-only market-data verification. */
/** 26 Nov 2026: the caller's OWN broker account, read-only. Fetched only when the person asks (enabled = false until pressed): no automatic broker calls. Never cached by the browser beyond the page. */
export const useBrokerAccount = (id: string | null, asked: boolean) => useQuery({ queryKey: ["broker-account", id], enabled: id !== null && asked, queryFn: () => getSessionRoute<BrokerAccountT>(`/integrations/instances/${id}/broker-account`), ...Q, staleTime: 0, gcTime: 0, refetchOnWindowFocus: false });
export const useProviderReadiness = () => useQuery({ queryKey: ["integration-readiness"], queryFn: () => getSessionRoute<{ providers: ReadinessRowT[] }>("/integrations/readiness"), ...Q });
/** T4 (kite-session-v1): the caller's own Kite connection for the one-click sign-in page, its state and the 06:00 IST cutoff. Never cached across a sign-in. */
export const useKiteSignIn = () => useQuery({ queryKey: ["kite-sign-in"], queryFn: () => getSessionRoute<KiteSignInT>("/integrations/kite/sign-in"), ...Q, staleTime: 0 });
/** 0116: which read-only market-data source feeds TWINS (Kite, Upstox or Dhan) and whether the caller may change it. Never cached across a change. */
export const useMarketDataSource = () => useQuery({ queryKey: ["market-data-source"], queryFn: () => getSessionRoute<MarketDataSourceT>("/integrations/market-data-source"), ...Q, staleTime: 0 });
/** 0116: the market feed owner chooses the source. The server refuses anyone else, and refuses Upstox or Dhan until a working connection of that kind exists. */
export const useChooseMarketDataSource = () => {
  const qc = useQueryClient();
  return useMutation<MarketDataSourceT, ApiError, { source: "KITE" | "UPSTOX" | "DHAN" }>({ mutationFn: (b) => apiFetch("/api/session/integrations/market-data-source", { method: "POST", body: b }), onSettled: () => { for (const k of ["market-data-source", "kite-sign-in"]) void qc.invalidateQueries({ queryKey: [k] }); } });
};
export const useMarketDataChecks = () => useQuery({ queryKey: ["market-data-checks"], queryFn: () => getSessionRoute<{ checks: MarketDataCheckT[] }>("/integrations/market-data/checks"), ...Q });
export const useRunMarketDataCheck = () => {
  const qc = useQueryClient();
  return useMutation<{ check: MarketDataCheckT }, ApiError, { instrument: string; instanceIds: string[] }>({
    mutationFn: (b) => apiFetch("/api/session/integrations/market-data/checks", { method: "POST", body: b }),
    onSettled: () => { for (const k of ["market-data-checks", "integration-readiness", "integration-history", "integration-instances" /* a VALID check moves the last-data time of the connection */]) void qc.invalidateQueries({ queryKey: [k] }); },
  });
};

type Act = "config" | "credentials" | "credentials/revoke" | "test" | "enable" | "disable" | "disconnect" | "reconnect";
/** R4.1: provider sign-in. `start` returns the provider's own sign-in address and a state (kept in memory only); `complete` sends the one-time code to the server, which exchanges it. No token ever reaches the browser. */
export interface LoginStartT { url: string; state: string; expiresAt: string; codeParam: "request_token" | "code" }
export const useLoginStart = () => useMutation<LoginStartT, ApiError, { id: string }>({ mutationFn: (v) => apiFetch(`/api/session/integrations/instances/${encodeURIComponent(v.id)}/login/start`, { method: "POST", body: {} }) });
export const useLoginComplete = () => { const r = useRefresh(); return useMutation<{ instance: IntegrationInstanceT; result: { ok: boolean; errorCode: string | null; version: number | null } }, ApiError, { id: string; code: string; state: string }>({ mutationFn: (v) => apiFetch(`/api/session/integrations/instances/${encodeURIComponent(v.id)}/login/complete`, { method: "POST", body: { code: v.code, state: v.state } }), onSettled: r }); };
/** Reads a provider's one-time code and state from a redirect address or a query string. Accepts Kite's `request_token` and OAuth's `code`. Returns null when either is missing or malformed. */
export function parseLoginCallback(text: string): { code: string; state: string | null } | null {
  const t = text.trim(); let q: URLSearchParams;
  try { q = /^https?:\/\//i.test(t) ? new URL(t).searchParams : new URLSearchParams(t.replace(/^[?#]/, "")); } catch { return null; }
  const code = q.get("request_token") ?? q.get("code"), state = q.get("state");
  if (!code || !/^[A-Za-z0-9_-]{4,128}$/.test(code)) return /^[A-Za-z0-9_-]{4,128}$/.test(t) ? { code: t, state: null } : null;
  return { code, state: state && /^[A-Za-z0-9._-]{8,200}$/.test(state) ? state : null };
}
function useRefresh() { const qc = useQueryClient(); return () => { for (const k of ["integration-instances", "integration-history", "integration-catalogue", "integration-readiness", "news-sources"]) void qc.invalidateQueries({ queryKey: [k] }); }; }
export const useCreateIntegration = () => { const r = useRefresh(); return useMutation<{ instance: IntegrationInstanceT; created: boolean }, ApiError, { providerId: string; name: string; config: Record<string, string | number | boolean> }>({ mutationFn: (b) => apiFetch(`/api/session/integrations/instances`, { method: "POST", body: b }), onSettled: r }); };
export const useIntegrationAction = () => {
  const r = useRefresh();
  return useMutation<{ instance: IntegrationInstanceT; result?: IntegrationTestT["result"]; version?: number }, ApiError, { id: string; action: Act; body?: Record<string, unknown> }>({
    mutationFn: (v) => apiFetch(`/api/session/integrations/instances/${encodeURIComponent(v.id)}/${v.action}`, { method: "POST", body: v.body ?? {} }), onSettled: r,
  });
};

/** Plain-language text for the stable reason codes the control plane returns. Unknown codes are shown as given, never hidden. */
const REASON: Record<string, string> = {
  openrouter_platform_owner_only: "Only the platform owner connects OpenRouter: TWINS uses one OpenRouter connection for every administrator.", openrouter_single_connection: "TWINS uses one OpenRouter connection. Disconnect the other one first.", // D49
  secret_store_not_configured: "Secure credential storage is not configured on this server. An administrator must provide the encryption key ring (TWINS_SECRET_KEYS and TWINS_SECRET_ACTIVE_KEY) before credentials can be stored. Nothing was saved.",
  callback_receiver_not_ready: "The address the provider sends you back to is not accepting connections on this computer, so the provider's sign-in page was not opened. Nothing was started.", port_in_use: "Another program is using that port. Close it, or restart TWINS, then try again.", not_answering: "TWINS' callback listener did not answer. Restart TWINS, then try again.", not_listening: "TWINS' callback listener is not running. Restart TWINS, then try again.", bind_refused: "TWINS was not allowed to open that port.", bind_failed: "TWINS could not open that port.", another_program_is_answering: "Another program is answering on that port. Close it, or restart TWINS, then try again.",
  rate_limited: "Too many requests in a short time. Wait a minute and try again.", no_credential: "Add a credential first.", not_configured: "Complete the configuration first.", disconnected: "This connection is disconnected: reconnect it first.",
  status_only: "This provider cannot be connected from the hub; follow its external steps instead.", test_required: "Run a successful connection test before enabling.", decrypt_failed: "The stored credential could not be opened. Store the credential again.",
  licence_approval_required: "An administrator must approve this source's licence for your connection first. Request approval in News & research sources.",
  /* the enable guard answers in upper case */ LICENCE_APPROVAL_REQUIRED: "An administrator must approve this source's licence (for a website: its terms) for your connection first. Next: request licence approval (News & research sources, or the Test step of this connection); an administrator then decides.",
  LICENCE_NOT_AVAILABLE: "No licence is available for this source, so it cannot be turned on.", UNKNOWN_SOURCE: "This connection names a source TWINS does not know.",
  SOURCE_ACCESS_PERMISSION_REQUIRED: "Blocked: the publisher requires written permission before its material is used. Obtain it first; TWINS records it in the source register, and only then can an administrator approve the source.",
  SOURCE_ACCESS_ACCESS_DENIED: "Blocked: the publisher refuses automated readers and requires prior permission. Obtain written permission first; TWINS never works around a refusal.",
  SOURCE_ACCESS_BLOCKED_BY_ROBOTS: "Blocked: the publisher's robots.txt refuses TWINS. Ask the publisher to allow it; TWINS never works around robots rules.",
  SOURCE_ACCESS_TERMS_PROHIBIT: "Blocked: the publisher's terms prohibit automated collection without written permission. It stays off.",
  SOURCE_ACCESS_FEED_UNAVAILABLE: "Blocked: this source's feed does not exist (any more).",
  source_access_blocked: "This source cannot be approved or turned on: its reviewed access status blocks it.", permission_required: "", access_denied: "", blocked_by_robots: "", terms_prohibit: "", feed_unavailable: "", RULES_APPROVAL_REQUIRED: "Approve a version of this website's extraction rules first, under Advanced → Web intelligence.", licence_not_available: "No licence is available for this source, so it cannot be enabled.",
  unknown_key: "The stored credential was sealed with a key this server no longer has. Store the credential again.", not_found: "Not found, or not yours.",
  not_market_data: "This connection cannot fetch market data. Choose a Kite, Upstox or Dhan connection.",
  /* 0116: the market-data source choice and the Upstox Analytics Token */ upstox_not_ready: "Upstox can be chosen only once your Upstox Analytics Token is pasted, checked and switched on.", no_upstox_connection: "There is no Upstox connection yet: paste the Analytics Token first.",
  not_enabled: "The Upstox connection is switched off.", token_missing: "The Upstox connection has no Analytics Token.", token_expired: "The Upstox Analytics Token has expired or was refused: generate a new one on Upstox.", token_not_yet_proven: "The token has not been checked yet: paste it again to check it.",
  more_than_one_connection: "More than one Upstox connection is switched on: keep one.",
  /* 0116: Dhan as the third choice */ dhan_not_ready: "Dhan can be chosen only once your Dhan access token is pasted, checked and switched on.", no_dhan_connection: "There is no Dhan connection yet: paste the Dhan token first.", dhan_not_enabled: "The Dhan connection is switched off.",
  dhan_token_missing: "The Dhan connection has no access token.", dhan_token_expired: "The Dhan access token has expired or was refused: generate a new one on web.dhan.co and paste it.", dhan_token_not_yet_proven: "The Dhan token has not been checked yet: paste it again to check it.", dhan_more_than_one_connection: "More than one Dhan connection is switched on: keep one.", not_the_chosen_source: "This connection is not the chosen market-data source. Change the choice under Market data source first.",
  market_data_source_unreadable: "The chosen market-data source could not be read. Nothing was refreshed.", no_feed_owner: "No market feed owner is configured on this server.", no_licensed_market_feed_for_this_account: "Only the market feed owner chooses the market-data source.",
  instrument_unverified: "This provider's key for the instrument has not been confirmed against the provider's instrument list yet, so it is not requested. Nothing was sent.",
  login_required: "Sign in with the provider first: the app secret is stored, but today's access token is not.", login_not_supported: "This provider has no sign-in from the hub.",
  login_config_missing: "Save the configuration this sign-in needs first (see the sign-in section).", login_secret_missing: "Store the app secret first; sign-in needs it on the server.",
  login_state_invalid: "This sign-in was not started here, or it was already used. Start the sign-in again.", login_state_expired: "This sign-in took longer than 10 minutes. Start it again.", bad_response: "The provider's answer was not in a form TWINS trusts. Nothing was stored.", same_provider: "Choose two connections of DIFFERENT providers to compare them.",
};
/** The plain-language text for one stable reason code, or null when it is not a known code. */
export const reasonText = (code: string): string | null => (Object.prototype.hasOwnProperty.call(REASON, code) ? (REASON[code] as string) : null);
export const integrationError = (e: unknown): { title: string; detail: string; kind: "conflict" | "validation" | "unavailable" | "failure" } => {
  if (!(e instanceof ApiError)) return { title: "Something went wrong", detail: "The request could not be completed. Reload to see the current state.", kind: "failure" };
  const why = e.reasons.map((r) => REASON[r] ?? r).join(" ");
  if (e.status === 503) return { title: "Not available right now", detail: why || "The service is temporarily unavailable. Nothing was changed.", kind: "unavailable" };
  if (e.status === 409) return { title: "Not possible in the current state", detail: why || "The current state does not allow this.", kind: "conflict" };
  if (e.status === 422) return { title: "Check your input", detail: why || "The request was refused as invalid. Values you entered are never echoed back.", kind: "validation" };
  if (e.status === 404) return { title: "Not found", detail: "This item does not exist, or it is not yours.", kind: "failure" };
  if (e.status === 403) return { title: "Session check failed", detail: "Your session check expired. Reload the page and try again.", kind: "failure" };
  return { title: "Request failed", detail: "The action could not be completed. Reload to see the current state.", kind: "failure" };
};

/** Owner feed (owner decisions D3 / D13): the feed owner refreshes the engines' price snapshots from ONE of their own connections. It runs only on this call; nothing polls or repeats it. */
export interface OwnerFeedResultT { status: "WRITTEN" | "NOTHING_USABLE"; version: string; provider: string; asOf: string; written: string[]; instruments: Array<{ instrument: string; status: "OK" | "NO_DATA" | "MALFORMED" | "STALE" | "PROVIDER_ERROR" | "BAD_INSTRUMENT"; bars: number; lastBarAt: string | null; detail: string | null }> }
export const useRefreshOwnerFeed = () => useMutation<OwnerFeedResultT, ApiError, { instanceId: string }>({ mutationFn: (b) => apiFetch<OwnerFeedResultT>("/api/session/integrations/market-feed/refresh", { method: "POST", body: b }) });

/** Option data (owner decision D15): a SEPARATE action from the price-bar refresh. The feed owner reads the instrument list and near-the-money option quotes through ONE of their own connections. It runs only on this call. */
export type OptionDocKindT = "instrument-reference" | "quotes" | "option-quotes" | "option-chain";
export interface OptionKindReportT { kind: OptionDocKindT; status: "included" | "omitted" | "not_requested"; requested: number; included: number; asOf: string | null; missing: Array<{ reason: string; count: number }> }
export type OptionDataResultT =
  | { status: "PROVIDER_ERROR"; version: string; provider: string; asOf: string; stage: "REQUEST" | "INSTRUMENTS" | "INDEX_QUOTES" | "OPTION_QUOTES"; errorCode: string; written: [] }
  | { status: "WRITTEN" | "NOTHING_USABLE"; version: string; provider: string; asOf: string; requests: number; referenceAsOf: string; instruments: { inScope: number; rejected: number };
      underlyings: Array<{ underlying: string; status: "OK" | "NO_INDEX_QUOTE" | "NO_EXPIRY_LISTED"; detail: string | null; expiries: string[]; contracts: number }>; kinds: OptionKindReportT[]; written: OptionDocKindT[]; snapshots: Partial<Record<OptionDocKindT, string>> };
export const useRefreshOptionData = () => useMutation<OptionDataResultT, ApiError, { instanceId: string }>({ mutationFn: (b) => apiFetch<OptionDataResultT>("/api/session/integrations/option-data/refresh", { method: "POST", body: b }) });
