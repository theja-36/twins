"use client";
/**
 * Phase 6 step 8: FRESHNESS, QUALITY, LINEAGE and RECONCILIATION of the market feed files (Data Sources, administrators, read-only). One row per feed file:
 * - its provider and the data's own time;
 * - the freshness verdict (freshness-policy-v1: session-aware for market data);
 * - the quality checks that failed, with counts. Nothing is repaired.
 * The file's SHA-256 and size are in the lineage fold, and reconciliation reads BLOCKED until a second provider exists.
 * Step 45 (GR-01): under it, the reconciliation of the observations TWINS already stores (provider-reconciliation-v1), NOT AVAILABLE until two providers have stored data for the same instrument.
 */
import { useAdminDataQuality } from "@/api/adminHooks";
import type { AdminDataQualityT, FeedFileQualityT } from "@/api/feedAnalyticsTypes";
import { deriveState } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { DataTable } from "@/ui/table";
import { DataRegion } from "@/ui/state";
import { LoadedAt } from "@/components/desk/parts";
import { RSection } from "@/ui/reference";
import { FreshnessBadge } from "@/components/desk/OptionsAnalyticsPanel";

const STATE_TONE: Record<string, string> = { GOOD: "b-ok", FLAGGED: "b-warn", BAD: "b-bad", MISSING: "b-na", UNREADABLE: "b-bad" };
/** Step 45 (GR-01): the reconciliation of STORED observations. NOT_AVAILABLE and NOT_COMPARABLE are never shown as a pass; a DIVERGENT pair names both providers and neither is called correct. */
const RECON_TONE: Record<string, string> = { MATCH: "b-ok", DIVERGENT: "b-bad", NOT_COMPARABLE: "b-warn", NOT_AVAILABLE: "b-na" };
type StoredReconciliationT = NonNullable<AdminDataQualityT["reconciliation"]["stored"]>;
const sideText = (s: StoredReconciliationT["pairs"][number]["a"]) => (s ? `${s.provider} ${s.values.close ?? s.values.last ?? "no price"} at ${s.dataTime ? formatIst(s.dataTime) : "unknown time"}` : "missing");
function StoredReconciliation({ s }: { s: StoredReconciliationT }) {
  return (
    <div className="small mt-2" data-testid="reconciliation-stored">
      <p className="m-0"><span className={`badge ${RECON_TONE[s.state] ?? "b-na"}`}>{s.state.replace(/_/g, " ")}</span> <b>Stored observations</b> ({s.policy}): {s.reason.replace(/^NOT_AVAILABLE: /, "")}.{s.providers.length > 0 && <> Providers with stored data: {s.providers.join(", ")}.</>}</p>
      {s.pairs.length > 0 && <ul className="plain small">{s.pairs.slice(0, 10).map((p) => (
        <li key={`${p.instrument ?? "?"}:${p.kind ?? ""}:${p.intervalSeconds ?? ""}:${p.a?.provider ?? ""}:${p.b?.provider ?? ""}`}><span className={`badge ${RECON_TONE[p.verdict] ?? "b-na"}`}>{p.verdict.replace(/_/g, " ")}</span> <b>{p.instrument ?? "unknown instrument"}</b>: {sideText(p.a)} and {sideText(p.b)}{p.reasons.length > 0 && <> ({p.reasons.join(", ")})</>}</li>
      ))}</ul>}
    </div>
  );
}
export function FeedQualityPanel() {
  const q = useAdminDataQuality(), d = q.data;
  const cols = [
    { key: "f", header: "Feed file", render: (f: FeedFileQualityT) => <><b>{f.file.replace(/^owner-feed\./, "").replace(/\.json$/, "")}</b><div className="xs muted">{f.lineage.provider ?? "provider unknown"}</div></> },
    { key: "t", header: "Data time", render: (f: FeedFileQualityT) => (f.lineage.asOf ? formatIst(f.lineage.asOf) : <span className="muted">unknown</span>) },
    { key: "r", header: "Freshness", render: (f: FeedFileQualityT) => (f.freshness ? <><FreshnessBadge state={f.freshness.state} /><div className="xs muted">{f.freshness.reason}</div></> : <span className="muted">—</span>) },
    { key: "q", header: "Quality", render: (f: FeedFileQualityT) => <><span className={`badge ${STATE_TONE[f.state] ?? "b-na"}`}>{f.state}</span>{f.score !== null && <span className="num small"> {f.score}%</span>}
      {f.checks.some((c) => c.failed > 0) && <div className="xs">{f.checks.filter((c) => c.failed > 0).map((c) => `${c.id}: ${c.failed} of ${c.checked}`).join("; ")}</div>}</> },
  ];
  return (
    <RSection n={5} icon="gauge" className="page-block span2" id="ds-quality" title="Feed freshness, quality and lineage" aside={<LoadedAt updatedAt={q.dataUpdatedAt} />}>
      <DataRegion state={deriveState({ loading: q.isLoading, error: q.error, hasData: !!d, empty: !!d && !d.feedConfigured })} what="the feed quality report" emptyHint="No market feed directory is configured for this instance." onRetry={() => void q.refetch()}>
        {d && (
          <div data-testid="feed-quality">
            <DataTable caption="Market feed files: freshness and quality" columns={cols} rows={d.files} rowKey={(f) => f.file} />
            <p className="small m-0 mt-2" data-testid="reconciliation"><span className="badge b-na">NOT AVAILABLE</span> <b>Reconciliation</b>: {d.reconciliation.reason}. Sources in use: {d.reconciliation.providers.join(", ") || "none"}.</p>
            {d.reconciliation.stored && <StoredReconciliation s={d.reconciliation.stored} />}
            <details className="explain mt-3" data-testid="feed-lineage"><summary>Lineage of each file and the checks run</summary>
              <ul className="plain small">{d.files.filter((f) => f.lineage.present).map((f) => (
                <li key={f.file}><b>{f.file}</b>: format {f.lineage.format ?? "unknown"}, {f.lineage.bytes ?? "?"} bytes, written {f.lineage.modifiedAt ? formatIst(f.lineage.modifiedAt) : "unknown"}, SHA-256 <code className="xs">{f.lineage.sha256?.slice(0, 16)}…</code>
                  {f.checks.length > 0 && <> · checks: {f.checks.map((c) => c.detail).filter((x, i, a) => a.indexOf(x) === i).join("; ")}</>}</li>
              ))}</ul>
              <p className="xs m-0">Freshness policy {d.freshnessPolicy}: {d.files.find((f) => f.freshness)?.freshness?.calendarConfigured ? "exchange holidays configured" : "no exchange holiday calendar configured, so only weekends count as closed"}.</p>
            </details>
          </div>
        )}
      </DataRegion>
    </RSection>
  );
}
