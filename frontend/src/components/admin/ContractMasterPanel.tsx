"use client";
/**
 * Step 45 (requirement MD-03): the stored options CONTRACT MASTER on the administrator's Platform datasets screen. An administrator imports a provider's instruments FILE (the Kite
 * instruments dump as downloaded, or the snapshot the offline command writes from it); nothing here downloads anything. The import is two steps through the existing administrator route:
 * a DRY RUN that shows what would change (added / changed / unchanged / missing contracts and the changed fields) and writes nothing, then an APPLY that carries the dry run's checksum,
 * so exactly the diff that was read is what is stored. The server and the database decide everything: who may apply, that a file is later than the last one, that nothing is ever
 * changed or removed.
 * PROVIDER-LISTED, not official: what is shown here is what a broker's file listed. Sizing never reads it: sizing reads "Terms used for sizing", which only an administrator enters.
 * Where the two disagree, this panel says so and changes nothing.
 */
import { useState, type FormEvent, type ReactNode } from "react";
import { useContractMasterImport } from "@/api/quantIntelHooks";
import type { ContractMasterDiffT, ContractMasterT } from "@/api/quantIntelTypes";
import { formatIst } from "@/lib/format";
import { Banner, Button } from "@/ui/primitives";
import { DataTable } from "@/ui/table";
import { ErrorNote } from "@/components/quant/parts";
import { Hash, useFileText } from "@/components/quant/QuantNav";

type ProviderState = ContractMasterT["providers"][number];
type Listed = ProviderState["listed"][number];
const NAME: Record<"kite" | "dhan", string> = { kite: "Kite", dhan: "Dhan" };
const YMD = /^\d{4}-\d{2}-\d{2}$/;
const CHECK: Record<ProviderState["sizingCrossCheck"][number]["status"], { text: string; tone: string }> = {
  AGREES: { text: "Same lot size as the sizing term", tone: "b-ok" }, DIFFERS: { text: "Differs from the sizing term", tone: "b-warn" },
  NO_SIZING_TERM: { text: "No sizing term entered", tone: "b-na" }, SIZING_TERM_AMBIGUOUS: { text: "More than one sizing term: not compared", tone: "b-warn" },
};
const FIELD: Record<string, string> = { segment: "segment", lotSize: "lot size", tickSizeRaw: "tick size", providerToken: "provider token", tradingSymbol: "trading symbol" };
const lots = (l: Listed): string => l.lots.map((x) => (x.firstExpiry === x.lastExpiry ? `${x.lotSize} (expiry ${x.firstExpiry})` : `${x.lotSize} (expiries ${x.firstExpiry} to ${x.lastExpiry})`)).join("; ");
const Field = ({ id, label, hint, children }: { id: string; label: string; hint?: string; children: ReactNode }) => <div className="field"><label htmlFor={id}>{label}</label>{children}{hint && <div className="xs muted">{hint}</div>}</div>;

/** What the stored master holds today, per provider, beside the sizing terms in force. Read-only. */
export function ContractMasterStatus({ master }: { master: ContractMasterT | undefined }) {
  if (!master || master.providers.length === 0) return <p className="small muted" data-testid="cm-empty">No provider instruments file has been imported, so the contract master is empty. Nothing depends on it yet: sizing reads only the terms above.</p>;
  return (
    <>
      <Banner tone="info" label="PROVIDER-LISTED">What a broker&apos;s instruments file listed on its data date. It is not an exchange circular and it sizes nothing: sizing reads only &ldquo;Terms used for sizing&rdquo;. A difference below is reported, never applied.</Banner>
      {master.providers.map((p) => {
        const check = new Map(p.sizingCrossCheck.map((c) => [`${c.exchange}|${c.underlying}`, c]));
        return (
          <div key={p.provider} className="grid" data-testid={`cm-${p.provider}`}>
            <p className="small"><b>{NAME[p.provider]}</b>: last file describes <b>{p.lastImport.dataDate}</b> ({p.ageDays === 0 ? "today" : p.ageDays === 1 ? "1 day ago" : `${p.ageDays} days ago`}), <span className="num">{p.contractsListed}</span> unexpired contracts{p.truncated ? " (more exist than are summarised here)" : ""}. File checksum <Hash value={p.lastImport.contentSha256} />.</p>
            <DataTable wide caption={`What ${NAME[p.provider]} lists, beside the sizing terms`} rows={p.listed} rowKey={(x) => `${x.exchange}|${x.underlying}`} columns={[
              { key: "u", header: "Underlying", render: (x) => <><b>{x.underlying}</b> <span className="xs muted">{x.exchange}</span></> },
              { key: "l", header: "Listed lot size", wrap: true, render: (x) => <span className="xs">{lots(x)}</span> },
              { key: "t", header: "Tick size (provider's text)", hideOnMobile: true, render: (x) => <span className="xs">{x.tickSizesRaw.join(", ") || "not listed"}</span> },
              { key: "c", header: "Contracts", hideOnMobile: true, render: (x) => <span className="num">{x.contracts}</span> },
              { key: "s", header: "Against the sizing term", wrap: true, render: (x) => { const c = check.get(`${x.exchange}|${x.underlying}`); return c ? <><span className={`badge ${CHECK[c.status].tone}`}>{CHECK[c.status].text}</span> <span className="xs">{c.detail}</span></> : <span className="muted">not compared</span>; } },
            ]} />
          </div>
        );
      })}
      <DataTable wide caption="Imported instruments files" rows={master.imports} rowKey={(x) => x.id} columns={[
        { key: "d", header: "Data date", render: (x) => <b>{x.dataDate}</b> }, { key: "p", header: "Provider", render: (x) => NAME[x.provider] },
        { key: "a", header: "Added", render: (x) => <span className="num">{x.counts.added}</span> }, { key: "c", header: "Changed", render: (x) => <span className="num">{x.counts.changed}</span> },
        { key: "u", header: "Unchanged", hideOnMobile: true, render: (x) => <span className="num">{x.counts.unchanged}</span> },
        { key: "m", header: "Missing, unexpired", hideOnMobile: true, render: (x) => <span className="num">{x.counts.missingListed}</span> },
        { key: "i", header: "Imported", hideOnMobile: true, render: (x) => <span className="xs">{formatIst(x.importedAt)}</span> }, { key: "h", header: "File checksum", hideOnMobile: true, render: (x) => <Hash value={x.contentSha256} /> },
      ]} />
    </>
  );
}

const EMPTY = { provider: "kite" as "kite" | "dhan", dataDate: "", retrievedAt: "", sourceUrl: "" };
type Chosen = { name: string; csv: string } | { name: string; snapshot: unknown };
/** What is wrong with the form, in plain words, or null. The server checks everything again. */
export function contractMasterProblem(f: typeof EMPTY, file: Chosen | null): string | null {
  if (!file) return "Choose the instruments file.";
  if (!YMD.test(f.dataDate)) return "Choose the day the file describes.";
  if ("csv" in file && (f.retrievedAt === "" || Number.isNaN(Date.parse(f.retrievedAt)))) return "Say when you downloaded the file.";
  if ("csv" in file && f.provider === "dhan" && !/^https:\/\/\S{4,300}$/.test(f.sourceUrl)) return "For a Dhan file, give the https address you downloaded it from (it is recorded, never fetched).";
  return null;
}
/** The import document (`twins-contract-master-import-v1`). The file's own text is sent as it is; a snapshot JSON is sent as the snapshot. */
export function contractMasterDocument(f: typeof EMPTY, file: Chosen, expectedDiffSha256?: string) {
  return { format: "twins-contract-master-import-v1" as const, provider: f.provider, dataDate: f.dataDate,
    ...("csv" in file ? { csv: file.csv, retrievedAt: new Date(f.retrievedAt).toISOString(), ...(f.provider === "dhan" ? { sourceUrl: f.sourceUrl } : {}) } : { snapshot: file.snapshot }), ...(expectedDiffSha256 ? { expectedDiffSha256 } : {}) };
}

function DiffSummary({ diff }: { diff: ContractMasterDiffT }) {
  const c = diff.counts;
  return (
    <div className="grid" data-testid="cm-diff">
      <p className="small"><b>Dry run. Nothing has been stored.</b> Compared with {diff.basis.lastDataDate ? <>the master as of <b>{diff.basis.lastDataDate}</b> ({diff.basis.contractsInMaster} contracts)</> : "an empty master"}; this file describes <b>{diff.dataDate}</b>.</p>
      <ul className="small" data-testid="cm-counts">
        <li><b>{c.added}</b> added (new rows from {diff.dataDate})</li>
        <li><b>{c.changed}</b> changed (a new row each from {diff.dataDate}; the earlier row stays){c.changed > 0 ? `: ${Object.entries(diff.changedFieldCounts).filter(([, n]) => n > 0).map(([k, n]) => `${FIELD[k] ?? k} ${n}`).join(", ")}` : ""}</li>
        <li><b>{c.unchanged}</b> unchanged (nothing is written)</li>
        <li><b>{c.missingListed}</b> no longer in the file though unexpired (kept, never deleted){diff.missingListed.sample.length > 0 ? `: ${diff.missingListed.sample.join("; ")}${diff.missingListed.truncated ? "; and more" : ""}` : ""}</li>
        <li><b>{c.missingExpired}</b> no longer in the file because they expired (kept)</li>
      </ul>
      {diff.changed.rows.length > 0 && <DataTable wide caption="Changed contracts" rows={diff.changed.rows} rowKey={(x) => x.contract} columns={[
        { key: "c", header: "Contract", render: (x) => <b>{x.contract}</b> },
        { key: "f", header: "What changed", wrap: true, render: (x) => <span className="xs">{x.fields.map((f) => `${FIELD[f.field] ?? f.field}: ${f.from ?? "none"} to ${f.to ?? "none"}`).join("; ")}</span> },
        { key: "p", header: "Earlier row from", hideOnMobile: true, render: (x) => <span className="xs">{x.previousFrom}</span> },
      ]} />}
      {diff.changed.truncated && <p className="xs muted">More contracts changed than are listed here; the counts above are complete.</p>}
      {diff.added.sample.length > 0 && <p className="xs">Added, for example: {diff.added.sample.slice(0, 5).join("; ")}{diff.added.truncated || diff.added.sample.length > 5 ? "; and more" : ""}.</p>}
      {diff.listed.length > 0 && <p className="xs" data-testid="cm-listed">The file lists: {diff.listed.map((l) => `${l.underlying} lot ${lots(l)}`).join(" · ")}.</p>}
      {diff.blockers.map((b) => <Banner key={b.code} tone="warn" label="CANNOT BE APPLIED"><span role="alert">{b.detail}</span></Banner>)}
    </div>
  );
}

/** Dry run, then apply. Any change to the file or the fields discards the dry run: only the diff that is on screen can be applied. */
export function ContractMasterImportForm() {
  const run = useContractMasterImport(), reader = useFileText();
  const [f, setF] = useState(EMPTY), [file, setFile] = useState<Chosen | null>(null), [diff, setDiff] = useState<ContractMasterDiffT | null>(null), [msg, setMsg] = useState<string | null>(null), [problem, setProblem] = useState<string | null>(null);
  const reset = () => { setDiff(null); setMsg(null); setProblem(null); run.reset(); };
  const set = (k: keyof typeof EMPTY) => (e: { target: { value: string } }) => { reset(); setF((p) => ({ ...p, [k]: e.target.value })); };
  const choose = async (chosen: File | undefined) => {
    reset(); setFile(null); if (!chosen) return;
    const isJson = /\.json$/i.test(chosen.name), r = await reader.read(chosen, { json: isJson, maxBytes: 11_500_000 });
    if (r) setFile(isJson ? { name: chosen.name, snapshot: r.json } : { name: chosen.name, csv: r.text });
  };
  const stored = (r: { status: string; import?: { dataDate: string } }): string => `This exact file is already stored (its data date is ${r.import?.dataDate ?? "recorded"}). Nothing was changed.`;
  const dryRun = (e: FormEvent) => {
    e.preventDefault(); const p = contractMasterProblem(f, file); setProblem(p); setMsg(null); setDiff(null); if (p || !file) return;
    run.mutate({ kind: "CONTRACT_MASTER_DIFF", payload: contractMasterDocument(f, file) }, { onSuccess: (r) => { if (r.status === "DIFF") setDiff(r.diff); else setMsg(stored(r)); } });
  };
  const apply = () => {
    if (!file || !diff || !diff.appliable) return;
    run.mutate({ kind: "CONTRACT_MASTER", payload: contractMasterDocument(f, file, diff.diffSha256) }, { onSuccess: (r) => { if (r.status === "DIFF") return; setDiff(null); setMsg(r.status === "CREATED" ? `Stored: ${r.count} row(s) appended from ${f.dataDate}. Earlier rows were not changed.` : stored(r)); } });
  };
  const isCsv = file !== null && "csv" in file;
  return (
    <form className="grid" onSubmit={dryRun} data-testid="cm-form" noValidate>
      <p className="small">Import the instruments file you downloaded from your provider (for Kite: the instruments dump, as a .csv). This page downloads nothing. First a dry run shows what would change; nothing is stored until you apply it. What is stored cannot be changed or removed, and a file must describe a later day than the last one.</p>
      <Field id="cm-prov" label="Provider"><select id="cm-prov" className="input" value={f.provider} onChange={set("provider")}><option value="kite">Kite (instruments dump)</option><option value="dhan">Dhan (instrument master)</option></select></Field>
      <Field id="cm-file" label="Instruments file (.csv, or the snapshot .json)" hint="A file above 11 MB: run the offline import command on it first and choose the snapshot it writes."><input id="cm-file" className="input" type="file" accept=".csv,.json,text/csv,application/json" disabled={run.isPending} onChange={(e) => { void choose(e.target.files?.[0]); }} /></Field>
      <Field id="cm-date" label="Day the file describes" hint="The trading day (India time) this list is for. Rows it adds or changes start on this day."><input id="cm-date" className="input" type="date" value={f.dataDate} onChange={set("dataDate")} /></Field>
      {isCsv && <Field id="cm-at" label="When you downloaded it"><input id="cm-at" className="input" type="datetime-local" value={f.retrievedAt} onChange={set("retrievedAt")} /></Field>}
      {isCsv && f.provider === "dhan" && <Field id="cm-url" label="Address it was downloaded from" hint="Recorded as the source. It is never fetched."><input id="cm-url" className="input" value={f.sourceUrl} onChange={set("sourceUrl")} maxLength={300} autoComplete="off" /></Field>}
      {file && <p className="xs muted" data-testid="cm-ready">Ready: {file.name} ({isCsv ? "the file's own text; its checksum is computed by the server" : "a snapshot written by the offline command"}).</p>}
      <div><Button type="submit" variant="primary" disabled={run.isPending}>Compare with the stored master (dry run)</Button></div>
      {reader.error && <Banner tone="info" label="REFUSED"><span role="alert">{reader.error}</span></Banner>}
      {problem && <p className="small" role="alert" data-testid="cm-problem">{problem}</p>}
      {diff && <DiffSummary diff={diff} />}
      {diff && diff.appliable && <div><Button type="button" variant="primary" disabled={run.isPending} onClick={apply} data-testid="cm-apply">{diff.rowsToWrite === 0 ? `Record that the master is unchanged as of ${diff.dataDate}` : `Apply: append ${diff.rowsToWrite} row(s) from ${diff.dataDate}`}</Button></div>}
      {msg && <p role="status" className="small" data-testid="cm-done"><b>{msg}</b></p>}
      {run.isError && <ErrorNote e={run.error} />}
    </form>
  );
}
