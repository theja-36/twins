"use client";
import { useRefreshOwnerFeed, type OwnerFeedResultT } from "@/api/integrationHooks";
import type { IntegrationInstanceT } from "@/api/integrationTypes";
import { formatIst } from "@/lib/format";
import { ApiError } from "@/state/dataState";
import { Button } from "@/ui/primitives";

/**
 * The owner feed's button (owner decisions D3 and D13). Shown on a broker connection that can supply price bars. Pressing it asks the server to read the latest bars for the three supported indices
 * through THIS connection and hand them to the research engines. It runs only on the press; nothing repeats it. Closed by default, like every other detail of the hub.
 * The server decides everything: who may press it (the one account the feed is set up for), which instruments are read, and what is written. This panel only reports the answer.
 */
const WHY: Record<string, string> = {
  no_licensed_market_feed_for_this_account: "The market feed on this platform is set up for another account.", no_feed_owner: "No market feed owner is set on this server yet.",
  feed_directory_not_configured: "The server has no place configured to write the feed.", not_enabled: "Turn this connection on first.", not_configured: "Finish setting up this connection first.",
  disconnected: "Reconnect this connection first.", no_credential: "Add a credential to this connection first.", credential_expired: "Sign in to the provider again first.", credential_revoked: "Sign in to the provider again first.",
  no_price_bars: "This connection cannot supply price bars.", secret_store_not_configured: "Secure credential storage is not configured on this server.",
};
const STATUS: Record<OwnerFeedResultT["instruments"][number]["status"], string> = { OK: "updated", NO_DATA: "no bars returned", MALFORMED: "refused: the bars were not valid", STALE: "not written: the newest bar is too old", PROVIDER_ERROR: "the provider did not answer", BAD_INSTRUMENT: "not a supported instrument" };
export const ownerFeedError = (e: unknown): string => (e instanceof ApiError ? (e.reasons.map((r) => WHY[r]).find(Boolean) ?? "The feed could not be refreshed.") : "The feed could not be refreshed.");

export function OwnerFeedPanel({ inst }: { inst: IntegrationInstanceT }) {
  const refresh = useRefreshOwnerFeed(), r = refresh.data;
  return (
    <details className="more" data-testid="owner-feed">
      <summary>Market feed</summary>
      <div className="grid">
        <p className="small">Reads the latest NIFTY, BANKNIFTY and SENSEX price bars through this connection for your own research screens. It runs only when you press the button, and replaces the previous snapshot.</p>
        <div><Button disabled={refresh.isPending} onClick={() => refresh.mutate({ instanceId: inst.id })}>Refresh my market feed</Button></div>
        {refresh.isError && <p className="small" role="alert">{ownerFeedError(refresh.error)}</p>}
        {r && !refresh.isError && (
          <div role="status" data-testid="owner-feed-result">
            <p className="small"><b>{r.status === "WRITTEN" ? "Feed updated." : "Nothing usable was read. The previous snapshot was left as it was."}</b> <span className="xs muted">{formatIst(r.asOf)}</span></p>
            <ul className="plain small">{r.instruments.map((i) => <li key={i.instrument}>{i.instrument}: {STATUS[i.status]}{i.status === "OK" && i.lastBarAt ? `, newest bar ${formatIst(i.lastBarAt)}` : ""}</li>)}</ul>
          </div>
        )}
      </div>
    </details>
  );
}
