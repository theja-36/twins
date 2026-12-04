"use client";
/**
 * "Scan now" and the latest scan as recorded (replaces the classic ScanNowPanel). The button sends an EMPTY request through the same hook (useScanNow); the server decides who may press it and what is
 * scanned. Below it, the latest scan exactly as recorded: status, count and why each instrument was passed over (the skip reasons). Nothing is calculated.
 */
import type { ScanView } from "@twins/api-contracts";
import { useScanNow } from "@/api/scanHooks";
import { useScans } from "@/api/hooks";
import { formatIst } from "@/lib/format";
import { evidenceLines, type EvidenceLines } from "@/lib/scanEvidence";
import { label } from "@/components/desk/parts";
import { scanNowError } from "@/components/desk/ScanNowPanel";
import { Button, EmptyState, Freshness, KeyValue, Panel } from "@/ds/components";
import { DataTag, FeedAsync, iso } from "./shared";

const FAILED: Record<string, string> = {
  NO_USABLE_DATA: "No usable price bars. Refresh your market feed, then scan again.", NO_PROVIDER: "No price-bar source is configured for the scanner.", NO_UNIVERSE: "No instruments are configured for the scanner.",
  PERSISTENCE: "The result could not be saved.",
};
const entries = (v: unknown): EvidenceLines[] => (Array.isArray(v) ? v.slice(0, 50).map(evidenceLines).filter((x): x is EvidenceLines => x !== null) : []);
const byHand = (s: ScanView): boolean => (s.slot ?? "").startsWith("manual-");
export const scanSentence = (s: ScanView): string => s.status === "COMPLETED"
  ? `Completed: ${s.candidates} candidate${s.candidates === 1 ? "" : "s"} from ${s.universeSize} instrument${s.universeSize === 1 ? "" : "s"}.`
  : s.status === "FAILED" ? `Failed. ${FAILED[s.errorKind ?? ""] ?? `Reason recorded: ${label(s.errorKind ?? "unknown")}.`}` : `${label(s.status)}.`;

export function ScanTab() {
  const scan = useScanNow(), r = scan.data, scans = useScans(1);
  return (
    <div className="opp-stack" data-testid="scan-now">
      <Panel title="Scanner" actions={<Button variant="primary" disabled={scan.isPending} onClick={() => scan.mutate()}>{scan.isPending ? "Requesting…" : "Scan now"}</Button>}>
        <p className="opp-p">Runs the scanner once on the price bars from your last market feed refresh. It finds research candidates only: it places no order and approves nothing.</p>
        {scan.isError && <p className="ds-error-text" role="alert">{scanNowError(scan.error)}</p>}
        {r && !scan.isError && <p className="opp-p" role="status" data-testid="scan-now-result"><strong>{r.status === "QUEUED" ? "Scan requested." : "A scan was already requested this minute."}</strong> It usually finishes within a few seconds and then shows below. <span className="ds-muted ds-small">{formatIst(r.requestedAt)}</span></p>}
      </Panel>
      <FeedAsync q={scans} isEmpty={(d) => d.scans.length === 0} empty={<Panel title="Latest scan"><EmptyState title="No scan has run yet." /></Panel>}>{(d) => {
        const s = d.scans[0]; if (!s) return null; const passed = entries(s.skipped);
        return <>
          <Panel title="Latest scan" meta={<Freshness at={s.completedAt ?? s.startedAt} staleAfterSec={3600} badAfterSec={86_400} />}>
            <div data-testid="scan-latest">
              <KeyValue rows={[["Started", formatIst(s.startedAt)], ["How", byHand(s) ? "requested by hand" : "scheduled"], ["Kind", label(s.kind)], ["Result", scanSentence(s)], ["Scan data", <DataTag key="d" dataSource={s.dataSource} />], ["Detector", <span key="v" className="ds-mono">{s.detectorVersion}</span>]]} />
            </div>
          </Panel>
          <Panel title={`Why instruments were passed over (${passed.length})`} meta={<Freshness at={iso(scans.dataUpdatedAt)} staleAfterSec={300} />}>
            {passed.length === 0 ? <EmptyState title="No instrument was passed over in this scan." /> : <>
              <ul className="opp-plain" aria-label="Skip reasons">{passed.map((x, i) => (
                <li key={`${x.reason}-${i}`}>{x.reason}
                  {x.lines.length > 0 && <ul className="opp-plain" data-testid="scan-evidence">{x.lines.map((l, k) => <li key={k}>{l}</li>)}</ul>}
                </li>
              ))}</ul>
              <p className="ds-muted ds-small">Every figure is the one the scanner recorded for this scan. Nothing here is recalculated, and none of it is a recommendation.</p>
            </>}
          </Panel>
        </>;
      }}</FeedAsync>
    </div>
  );
}
