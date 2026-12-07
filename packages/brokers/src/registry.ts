import { BrokerRejection } from "@twins/execution";
import type { AdapterOptions } from "./adapterBase";
import { ANGEL, AngelOneTraderAdapter, angelLoginUrl, angelSessionFromRedirect } from "./angelone";
import { DHAN, DhanTraderAdapter, dhanConsumeConsent, dhanPastedSession, dhanStartConsent } from "./dhan";
import { GROWW, GrowwTraderAdapter, growwPastedSession, growwTokenFromKey } from "./groww";
import type { BrokerHttp } from "./http";
import { KITE, KiteTraderAdapter, kiteExchangeToken, kiteLoginUrl } from "./kite";
import type { AppCredentials, BrokerId, BrokerSession, TraderBrokerAdapter } from "./types";
import { UPSTOX, UpstoxTraderAdapter, upstoxExchangeCode, upstoxLoginUrl } from "./upstox";

/** One field the trader types when connecting. `secret` fields are sealed in the vault and never shown again. */
export interface CredentialField { key: string; label: string; secret: boolean; pattern: string }
export interface BrokerMeta {
  id: BrokerId; name: string;
  /** REDIRECT: the trader signs in on the broker's page and comes back (OAuth-style). PASTE: the trader pastes a token the broker issued. KEY: the server obtains the day's token from the stored key + secret. */
  signIn: readonly ("REDIRECT" | "PASTE" | "KEY")[];
  appFields: readonly CredentialField[];
  /** What the session step accepts from the trader or the redirect. */
  sessionFields: readonly CredentialField[];
  supportsStopOrders: boolean; marketOrdersAllowedByBroker: boolean;
  hosts: readonly string[]; docs: readonly string[]; notes: readonly string[];
}
const F = (key: string, label: string, secret: boolean, pattern = "^[A-Za-z0-9._-]{4,256}$"): CredentialField => ({ key, label, secret, pattern });
export const BROKER_REGISTRY: Readonly<Record<BrokerId, BrokerMeta>> = {
  kite: { id: "kite", name: "Zerodha Kite Connect", signIn: ["REDIRECT"], appFields: [F("apiKey", "API key", false), F("apiSecret", "API secret", true)], sessionFields: [F("requestToken", "Request token", true)],
    supportsStopOrders: true, marketOrdersAllowedByBroker: true, hosts: KITE.hosts, docs: ["https://kite.trade/docs/connect/v3/user/", "https://kite.trade/docs/connect/v3/orders/", "https://kite.trade/docs/connect/v3/margins/"],
    notes: ["Your own Kite Connect app; its redirect URL must be the TWINS Brokers page.", "Sessions end at 6:00 AM IST; sign in again each trading day.", "Order calls must come from the static IP registered on your Kite app (from 1 Apr 2026)."] },
  upstox: { id: "upstox", name: "Upstox", signIn: ["REDIRECT"], appFields: [F("clientId", "API key (client id)", false), F("clientSecret", "API secret", true)], sessionFields: [F("code", "Authorization code", true)],
    supportsStopOrders: true, marketOrdersAllowedByBroker: true, hosts: UPSTOX.hosts, docs: ["https://upstox.com/developer/api-documentation/authentication/", "https://upstox.com/developer/api-documentation/v3/place-order/", "https://upstox.com/developer/api-documentation/announcements/static-ip-apis/"],
    notes: ["Your own Upstox app; its redirect URL must be the TWINS Brokers page.", "Sessions end at 3:30 AM IST.", "Order calls must come from your registered static IP (from 1 Apr 2026)."] },
  dhan: { id: "dhan", name: "Dhan", signIn: ["PASTE", "REDIRECT"], appFields: [F("clientId", "Dhan client id", false, "^[0-9]{4,20}$"), F("appId", "API key (optional)", false), F("appSecret", "API secret (optional)", true)],
    sessionFields: [F("accessToken", "Access token from web.dhan.co", true, "^[A-Za-z0-9._-]{20,4096}$"), F("tokenId", "Token id (redirect)", true)],
    supportsStopOrders: true, marketOrdersAllowedByBroker: true, hosts: DHAN.hosts, docs: ["https://docs.dhanhq.co/api/v2/authentication", "https://docs.dhanhq.co/api/v2/orders/place-order", "https://docs.dhanhq.co/api/v2/market-quote"],
    notes: ["Paste a 24-hour access token from web.dhan.co, or register an API key and secret for the sign-in page.", "Quotes need Dhan's paid Data API.", "Order calls must come from your registered static IP."] },
  angelone: { id: "angelone", name: "Angel One SmartAPI", signIn: ["REDIRECT"], appFields: [F("apiKey", "SmartAPI key", false), F("staticIp", "Registered static IP (optional)", false, "^[0-9.:a-fA-F]{3,45}$")],
    sessionFields: [F("authToken", "Auth token (redirect)", true, "^[A-Za-z0-9._-]{20,4096}$"), F("refreshToken", "Refresh token (redirect)", true), F("feedToken", "Feed token (redirect)", true)],
    supportsStopOrders: true, marketOrdersAllowedByBroker: false, hosts: ANGEL.hosts, docs: ["https://github.com/angel-one/smartapi-python/blob/main/SmartApi/smartConnect.py", "https://www.angelone.in/news/market-updates/what-s-changing-in-angel-one-s-smartapi-access-from-april-1-2026"],
    notes: ["Your own SmartAPI app; sign in through Angel One's publisher login. TWINS never asks for your PIN or TOTP.", "Sessions end at midnight IST.", "Angel One does not allow market orders for API trading; limit and stop-limit only."] },
  groww: { id: "groww", name: "Groww", signIn: ["PASTE", "KEY"], appFields: [F("apiKey", "API key (optional)", true, "^[A-Za-z0-9._-]{8,4096}$"), F("apiSecret", "API secret (optional)", true)], sessionFields: [F("accessToken", "Access token from Groww's API keys page", true, "^[A-Za-z0-9._-]{20,4096}$")],
    supportsStopOrders: true, marketOrdersAllowedByBroker: true, hosts: GROWW.hosts, docs: ["https://groww.in/trade-api/docs/curl", "https://groww.in/trade-api/docs/curl/orders", "https://groww.in/blog/static-ip-api-trading-setup"],
    notes: ["Paste the day's access token, or store an API key and secret (approve the key in Groww each day).", "Sessions end at 6:00 AM IST.", "Order calls must come from your registered static IP."] },
};
export const ALL_BROKER_HOSTS: readonly string[] = [...new Set(Object.values(BROKER_REGISTRY).flatMap((m) => m.hosts))];

export function createTraderAdapter(broker: BrokerId, o: AdapterOptions): TraderBrokerAdapter {
  switch (broker) {
    case "kite": return new KiteTraderAdapter(o);
    case "upstox": return new UpstoxTraderAdapter(o);
    case "dhan": return new DhanTraderAdapter(o);
    case "angelone": return new AngelOneTraderAdapter(o);
    case "groww": return new GrowwTraderAdapter(o);
  }
}
const need = (app: AppCredentials, k: string): string => { const v = app[k]; if (!v) throw new BrokerRejection("APP_CREDENTIALS_MISSING"); return v; };

/** Starts a REDIRECT sign-in: the URL to send the trader to. `state` is TWINS' one-time value (Kite returns it in redirect_params, Upstox and Angel One as `state`; Dhan's consent has none). */
export async function startSignIn(broker: BrokerId, o: { http: BrokerHttp; app: AppCredentials; state: string; redirectUri: string }): Promise<{ loginUrl: string }> {
  switch (broker) {
    case "kite": return { loginUrl: kiteLoginUrl(need(o.app, "apiKey"), o.state) };
    case "upstox": return { loginUrl: upstoxLoginUrl(need(o.app, "clientId"), o.redirectUri, o.state) };
    case "angelone": return { loginUrl: angelLoginUrl(need(o.app, "apiKey"), o.state) };
    case "dhan": return dhanStartConsent(o.http, { appId: need(o.app, "appId"), appSecret: need(o.app, "appSecret"), clientId: need(o.app, "clientId") });
    case "groww": throw new BrokerRejection("SIGN_IN_NOT_REDIRECT");
  }
}
/** Completes a sign-in from what the redirect (or the trader) supplied, or from the stored key (Groww). Returns the session to seal; nothing is stored here. */
export async function completeSignIn(broker: BrokerId, o: { http: BrokerHttp; app: AppCredentials; params: Readonly<Record<string, string>>; redirectUri: string; now: Date }): Promise<BrokerSession> {
  const p = o.params;
  switch (broker) {
    case "kite": return kiteExchangeToken(o.http, { apiKey: need(o.app, "apiKey"), apiSecret: need(o.app, "apiSecret") }, p["requestToken"] ?? "", o.now);
    case "upstox": return upstoxExchangeCode(o.http, { clientId: need(o.app, "clientId"), clientSecret: need(o.app, "clientSecret"), redirectUri: o.redirectUri }, p["code"] ?? "", o.now);
    case "dhan": return p["accessToken"] ? dhanPastedSession(p["accessToken"], need(o.app, "clientId"), o.now) : dhanConsumeConsent(o.http, { appId: need(o.app, "appId"), appSecret: need(o.app, "appSecret") }, p["tokenId"] ?? "", o.now);
    case "angelone": return angelSessionFromRedirect({ authToken: p["authToken"] ?? "", refreshToken: p["refreshToken"] ?? null, feedToken: p["feedToken"] ?? null }, o.now);
    case "groww": return p["accessToken"] ? growwPastedSession(p["accessToken"], o.now) : growwTokenFromKey(o.http, { apiKey: need(o.app, "apiKey"), apiSecret: need(o.app, "apiSecret") }, o.now);
  }
}
