"use client";
import { useRefreshOptionData, type OptionDataResultT, type OptionKindReportT } from "@/api/integrationHooks";
import type { IntegrationInstanceT } from "@/api/integrationTypes";
import { formatIst } from "@/lib/format";
import { ApiError } from "@/state/dataState";
import { Button } from "@/ui/primitives";

/**
 * The option-data button (owner decision D15: "a separate button"). Shown on a broker connection that can supply option data. Pressing it asks the server to read the instrument list and the
 * near-the-money NIFTY and BANKNIFTY option quotes through THIS connection and hand them to the research engines. It is NOT the price-bar refresh: neither button runs the other, and nothing repeats either.
 * The server decides everything: who may press it, which contracts are read, and what is written. This panel shows no price; it reports what was written and why anything was left out.
 */
const WHY: Record<string, string> = {
  no_licensed_market_feed_for_this_account: "The market feed on this platform is set up for another account.", no_feed_owner: "No market feed owner is set on this server yet.",
  feed_directory_not_configured: "The server has no place configured to write the feed.", not_enabled: "Turn this connection on first.", not_configured: "Finish setting up this connection first.",
  disconnected: "Reconnect this connection first.", no_credential: "Add a credential to this connection first.", credential_expired: "Sign in to the provider again first.", credential_revoked: "Sign in to the provider again first.",
  no_option_data: "This connection cannot supply option data.", secret_store_not_configured: "Secure credential storage is not configured on this server.", option_feed_misconfigured: "The option feed's settings are not valid on this server.",
};
const FALLBACK = "The option data could not be refreshed.";
export const optionDataError = (e: unknown): string => (e instanceof ApiError ? (e.reasons.map((r) => WHY[r]).find(Boolean) ?? FALLBACK) : FALLBACK);

const KIND: Record<OptionKindReportT["kind"], { name: string; unit: string }> = { "instrument-reference": { name: "Instrument list", unit: "contracts" }, quotes: { name: "Quotes", unit: "instruments" }, "option-quotes": { name: "Option quotes", unit: "contracts" }, "option-chain": { name: "Option chain", unit: "chains" } };
const STAGE: Record<Extract<OptionDataResultT, { status: "PROVIDER_ERROR" }>["stage"], string> = { REQUEST: "before anything was sent", INSTRUMENTS: "while reading the instrument list", INDEX_QUOTES: "while reading the index quotes", OPTION_QUOTES: "while reading the option quotes" };
const ERROR: Record<string, string> = {
  AUTH_FAILED: "the provider refused the sign-in", CREDENTIAL_EXPIRED: "the sign-in has expired; sign in to the provider again", PERMISSION_DENIED: "the provider's plan does not allow this read", RATE_LIMITED: "too many requests; try again in a minute",
  TIMEOUT: "the provider took too long to answer", NETWORK: "the provider could not be reached", SERVER_ERROR: "the provider reported an error", BAD_RESPONSE: "the provider's answer could not be trusted, so it was not used", NOT_SUPPORTED: "this read is not supported",
};
/** Why entries were left out, in plain words. A code this page has no sentence for is shown as it is, never hidden. */
const REASON: Record<string, string> = {
  stale: "the quote was too old", no_upstream_timestamp: "the quote carried no exchange time", missing_in_response: "the provider did not return it", timestamp_in_future: "the quote's time was ahead of the clock", not_requested: "it was not requested",
  INVALID_DOCUMENT: "the document did not pass the engines' own check", STALE_DOCUMENT: "the data was too old to hand on", NO_DOCUMENT_TIME: "the document had no time", DOCUMENT_TIME_IN_FUTURE: "the document's time was ahead of the clock",
  row_stale: "a strike in the chain had a quote that was too old", row_no_upstream_timestamp: "a strike in the chain had no exchange time", row_missing_in_response: "a strike in the chain was not returned", spot_stale: "the index quote was too old", expiry_not_listed: "the expiry is not listed",
};
export const optionReason = (code: string): string => REASON[code] ?? code.replaceAll("_", " ");
const INDEX_WHY: Record<string, string> = { stale: "its quote was too old (the market may be closed)", no_upstream_timestamp: "its quote carried no exchange time", missing_in_response: "the provider did not return it", no_last_price: "it had no last price" };

function kindLine(k: OptionKindReportT): string {
  const { name, unit } = KIND[k.kind], left = k.missing.map((m) => `${m.count} ${optionReason(m.reason)}`).join("; ");
  if (k.status === "not_requested") return `${name}: not requested this time.`;
  if (k.status === "omitted") return `${name}: not written${left ? ` (${left})` : ""}. The previous file was left as it was.`;
  return `${name}: updated, ${k.included} of ${k.requested} ${unit}${k.included < k.requested && left ? `; left out: ${left}` : ""}.`;
}

export function OptionDataPanel({ inst }: { inst: IntegrationInstanceT }) {
  const refresh = useRefreshOptionData(), r = refresh.data;
  return (
    <details className="more" data-testid="option-data">
      <summary>Option data</summary>
      <div className="grid">
        <p className="small">Reads the instrument list and the NIFTY and BANKNIFTY option quotes near the current index level (two nearest expiries) through this connection, for your own research screens. This is separate from the market feed: it runs only when you press this button, and replaces the previous files. No implied volatility or greek is supplied by the provider, and none is made up here.</p>
        <div><Button disabled={refresh.isPending} onClick={() => refresh.mutate({ instanceId: inst.id })}>Refresh option data</Button></div>
        {refresh.isError && <p className="small" role="alert">{optionDataError(refresh.error)}</p>}
        {r && !refresh.isError && (
          <div role="status" data-testid="option-data-result">
            {r.status === "PROVIDER_ERROR" ? (
              <p className="small"><b>Nothing was written.</b> The read stopped {STAGE[r.stage]}: {ERROR[r.errorCode] ?? "the provider did not answer"}. The previous files were left as they were. <span className="xs muted">{formatIst(r.asOf)}</span></p>
            ) : (
              <>
                <p className="small"><b>{r.status === "WRITTEN" ? "Option data updated." : "Nothing usable was read. The previous files were left as they were."}</b> <span className="xs muted">{formatIst(r.asOf)} · {r.requests} requests to the provider</span></p>
                <ul className="plain small">{r.kinds.map((k) => <li key={k.kind}>{kindLine(k)}</li>)}</ul>
                <ul className="plain small">{r.underlyings.map((u) => (
                  <li key={u.underlying}>{u.underlying}: {u.status === "OK" ? `${u.contracts} option contracts read for ${u.expiries.join(" and ")}` : u.status === "NO_INDEX_QUOTE" ? `no options were requested, because the index had no usable quote: ${INDEX_WHY[u.detail ?? ""] ?? optionReason(u.detail ?? "unknown")}` : "no option expiry is listed from today on"}.</li>
                ))}</ul>
                {r.instruments.rejected > 0 && <p className="xs muted">{r.instruments.rejected} rows of the instrument list were refused as malformed and left out; nothing was repaired.</p>}
              </>
            )}
          </div>
        )}
      </div>
    </details>
  );
}
