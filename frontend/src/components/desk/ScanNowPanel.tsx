"use client";
import type { ScanView } from "@twins/api-contracts";
import { useScanNow } from "@/api/scanHooks";
import { formatIst } from "@/lib/format";
import { NO_FEED_NOTE } from "@/lib/marketFeed";
import { ApiError } from "@/state/dataState";
import { Button } from "@/ui/primitives";
import { Section, label } from "./parts";
import { evidenceLines, type EvidenceLines } from "@/lib/scanEvidence";

/**
 * "Scan now" (owner decisions D3 and D13, continued). One button: it asks the server to run the scanner once on the price bars the last feed refresh wrote. The server decides who may press it (the one
 * account the feed is set up for), what is scanned and when; this panel sends nothing but the request and reports the answer. Below the button it reads back the latest scan AS RECORDED: its status, how many
 * candidates it created, and why each instrument was passed over. It calculates nothing.
 */
const WHY: Record<string, string> = {
  no_licensed_market_feed_for_this_account: NO_FEED_NOTE, no_feed_owner: "No market feed owner is set on this server, so a scan cannot be started by hand.",
  scanner_not_running: "The scanner is not running, so nothing was requested.", scan_queue_unavailable: "The scanner could not be reached. Nothing was requested.",
};
export const scanNowError = (e: unknown): string => (e instanceof ApiError ? (e.reasons.map((r) => WHY[r]).find(Boolean) ?? "The scan could not be requested.") : "The scan could not be requested.");
const FAILED: Record<string, string> = {
  NO_USABLE_DATA: "No usable price bars. Refresh your market feed, then scan again.", NO_PROVIDER: "No price-bar source is configured for the scanner.", NO_UNIVERSE: "No instruments are configured for the scanner.",
  PERSISTENCE: "The result could not be saved.",
};
const entries = (v: unknown): EvidenceLines[] => (Array.isArray(v) ? v.slice(0, 50).map(evidenceLines).filter((x): x is EvidenceLines => x !== null) : []);
const byHand = (s: ScanView): boolean => (s.slot ?? "").startsWith("manual-");

export function ScanNowPanel({ lastScan }: { lastScan: ScanView | undefined }) {
  const scan = useScanNow(), r = scan.data, passed = lastScan ? entries(lastScan.skipped) : [];
  return (
    <Section id="scan-h" title="Scanner">
      <div className="grid" data-testid="scan-now">
        <p className="small">Runs the scanner once on the price bars from your last market feed refresh. It finds research candidates only: it places no order and approves nothing.</p>
        <div><Button disabled={scan.isPending} onClick={() => scan.mutate()}>Scan now</Button></div>
        {scan.isError && <p className="small" role="alert">{scanNowError(scan.error)}</p>}
        {r && !scan.isError && <p className="small" role="status" data-testid="scan-now-result"><b>{r.status === "QUEUED" ? "Scan requested." : "A scan was already requested this minute."}</b> It usually finishes within a few seconds and then shows below. <span className="xs muted">{formatIst(r.requestedAt)}</span></p>}
        {lastScan ? (
          <div data-testid="scan-latest">
            <p className="small"><b>Latest scan:</b> {formatIst(lastScan.startedAt)}, {byHand(lastScan) ? "requested by hand" : "scheduled"}. {lastScan.status === "COMPLETED" ? `Completed: ${lastScan.candidates} candidate${lastScan.candidates === 1 ? "" : "s"} from ${lastScan.universeSize} instrument${lastScan.universeSize === 1 ? "" : "s"}.` : lastScan.status === "FAILED" ? `Failed. ${FAILED[lastScan.errorKind ?? ""] ?? `Reason recorded: ${label(lastScan.errorKind ?? "unknown")}.`}` : `${label(lastScan.status)}.`}</p>
            {passed.length > 0 && (
              <details className="more">
                <summary>Why instruments were passed over ({passed.length})</summary>
                <ul className="plain small">{passed.map((s, i) => (
                  <li key={`${s.reason}-${i}`}>{s.reason}
                    {s.lines.length > 0 && <ul className="plain xs muted" data-testid="scan-evidence">{s.lines.map((l, k) => <li key={k}>{l}</li>)}</ul>}
                  </li>
                ))}</ul>
                <p className="xs muted">Every figure is the one the scanner recorded for this scan. Nothing here is recalculated, and none of it is a recommendation.</p>
              </details>
            )}
          </div>
        ) : <p className="small muted">No scan has run yet.</p>}
      </div>
    </Section>
  );
}
