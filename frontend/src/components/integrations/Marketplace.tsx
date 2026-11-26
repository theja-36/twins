"use client";
import { useState } from "react";
import { newIdempotencyKey } from "@/api/approvalHooks";
import { MARKET_CODE, live, marketError, useCancelJob, useRefreshWhenSettled, useInstall, useInstallation, useJob, useMarketplace, useQueueJob, useSetEnabled } from "@/api/marketplaceHooks";
import { KIND_TEXT, failureGuide, retryText } from "@/lib/failureGuide";
import type { InstallationT, JobT, MarketModuleT, MarketplaceT } from "@/api/marketplaceTypes";
import { deriveState } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { Banner, Button, Field } from "@/ui/primitives";
import { Dialog } from "@/ui/dialog";
import { DataTable } from "@/ui/table";
import { DataRegion } from "@/ui/state";
import { LoadedAt, Section } from "@/components/desk/parts";

const INST_CLS: Record<string, string> = { INSTALLABLE: "b-ok", BLOCKED: "b-warn", REJECTED: "b-na", NOT_APPLICABLE: "b-neutral" };
const INST_TEXT: Record<string, string> = { INSTALLABLE: "Installable", BLOCKED: "Blocked", REJECTED: "Rejected", NOT_APPLICABLE: "Not a server module" };
const JOB_CLS: Record<string, string> = { SUCCEEDED: "b-ok", FAILED: "b-warn", BLOCKED: "b-na", QUEUED: "b-neutral", RUNNING: "b-neutral", RECOVERY_REQUIRED: "b-warn", CANCELLED: "b-na" };
const JOB_TEXT: Record<string, string> = { RECOVERY_REQUIRED: "HELD FOR REVIEW", CANCELLED: "CANCELLED" };
/** What the job state means for the owner: is anything still happening, is it safe to try again, does an administrator have to act. Only from the recorded state. */
function JobMeaning({ j }: { j: JobT }) {
  const g = failureGuide(j.errorCode), last = j.recovery.at(-1);
  return (
    <span className="xs" data-testid="job-meaning">
      {j.status === "RUNNING" && (j.lease === "EXPIRED" ? " The runner handling this stopped responding; another runner will reconcile it before doing anything." : ` In progress${j.phase ? ` (${j.phase.toLowerCase().replace(/_/g, " ")})` : ""}.`)}
      {j.attempts > 1 && ` Attempt ${j.attempts} of ${j.maxAttempts}.`}
      {last && ` Recovery: ${last.decision.toLowerCase().replace(/_/g, " ")}${last.code ? ` (${last.code})` : ""}.`}
      {g && j.status !== "SUCCEEDED" && <> {KIND_TEXT[g.kind]}: {MARKET_CODE[j.errorCode ?? ""] ?? g.what} {retryText(g)}{g.adminAction ? " An administrator must act." : ""}</>}
    </span>
  );
}
const short = (h: string | null) => (h ? `${h.slice(0, 12)}…` : "none");
function Err({ e }: { e: unknown }) { const x = marketError(e); return <Banner tone="info" label={x.title.toUpperCase()}>{x.detail}</Banner>; }

function Runtime({ r }: { r: MarketplaceT["runtime"] }) {
  if (r.status === "READY") return <Banner tone="info" label="RUNTIME READY">Modules run in an isolated container: no network, read-only filesystem, no credentials, no TWINS data except what you pass in. {r.engine ?? ""}{r.rootless === false ? " · engine is not rootless (see limitations)" : ""}{r.reportedAt ? ` · checked ${formatIst(r.reportedAt)}` : ""}</Banner>;
  if (r.status === "BLOCKED") return <Banner label="RUNTIME BLOCKED">This host cannot enforce the isolation policy, so nothing is installed or run. Failed checks: {r.checks.filter((c) => !c.ok).map((c) => `${c.id} (${c.detail})`).join("; ") || "unknown"}.</Banner>;
  return <Banner label="RUNTIME NOT RUNNING">{r.detail ?? "No marketplace runner is running."} Requests are queued, not performed.</Banner>;
}

function ModuleDetail({ m, installed, onClose }: { m: MarketModuleT; installed: InstallationT | undefined; onClose: () => void }) {
  const install = useInstall();
  return (
    <Dialog open onClose={onClose} title={m.name}>
      <div className="grid" data-testid="module-detail">
        <p>{m.summary}</p>
        <p className="small"><span className={`badge ${INST_CLS[m.installability]}`}>{INST_TEXT[m.installability]}</span> {m.firstParty ? "First-party (this repository)" : `${m.publisher} · ${m.registry}`}</p>
        {m.reasons.length > 0 && <Banner label="WHY NOT INSTALLABLE"><ul>{m.reasons.map((r) => <li key={r}>{r}</li>)}</ul></Banner>}
        <dl className="small">
          <dt>Licence</dt><dd>{m.licence.spdx ?? "n/a"} · {m.licence.osiApproved === null ? "n/a" : m.licence.osiApproved ? "OSI-approved" : "not OSI open source"} · {m.licence.summary}</dd>
          <dt>Source</dt><dd className="xs">{m.sourceUrl}</dd>
          <dt>Maintenance</dt><dd>{m.maintenance}</dd>
          <dt>Runtime</dt><dd>{m.runtime ? `${m.runtime.description}` : m.runtimeNeeded}</dd>
          <dt>Permissions it would get</dt><dd>{m.permissions.length ? m.permissions.map((p) => `${p.id}: ${p.description}`).join(" · ") : "none"}</dd>
          <dt>Network</dt><dd>{m.network.length ? m.network.join(", ") : "none (no egress)"}</dd>
          <dt>Evidence</dt><dd><ul>{m.evidence.map((e) => <li key={e} className="xs">{e}</li>)}</ul></dd>
        </dl>
        {install.isError && <Err e={install.error} />}
        {install.isSuccess && <Banner tone="info" label="QUEUED">Installation queued. It appears under My modules, DISABLED until you enable it.</Banner>}
        <DataTable caption={`${m.name} versions`} rows={m.versions} rowKey={(v) => v.version} columns={[
          { key: "v", header: "Version", render: (v) => <b>{v.version}</b> },
          { key: "d", header: "Pinned digest", hideOnMobile: true, render: (v) => <span className="xs mono">{v.sha256 ? `sha256 ${short(v.sha256)}` : v.sha512Integrity ? "sha512 (integrity)" : "none"}</span> },
          { key: "o", header: "Operations", render: (v) => v.operations.map((o) => o.id).join(", ") || "none" },
          { key: "a", header: "Approval", render: (v) => (v.approval ? <span className="badge b-ok">Approved</span> : <span className="badge b-na">Not approved</span>) },
          { key: "i", header: "Install", render: (v) => (m.installability === "INSTALLABLE" ? <Button disabled={!v.approval || !!installed || install.isPending} aria-label={`Install ${m.name} ${v.version}`} onClick={() => install.mutate({ moduleId: m.id, version: v.version, idempotencyKey: newIdempotencyKey() })}>Install</Button> : <span className="muted">n/a</span>) },
        ]} />
        {m.installability === "INSTALLABLE" && !m.versions.some((v) => v.approval) && <p className="small muted">An administrator must approve an exact version before it can be installed.</p>}
      </div>
    </Dialog>
  );
}

function JobLine({ id }: { id: string | null }) {
  const j = useJob(id).data?.job; useRefreshWhenSettled(j ? (live(j.status) ? 1 : 0) : undefined); if (!j) return null;
  return (
    <div data-testid="job-result" className="small">
      <span className={`badge ${JOB_CLS[j.status]}`}>{JOB_TEXT[j.status] ?? j.status}</span> {j.kind}{j.operation ? ` ${j.operation}` : ""}<JobMeaning j={j} />
      {j.result?.output && <p className="xs mono" data-testid="job-output">{j.result.output.map((x) => (x === null ? "–" : x.toFixed(4))).join(", ")}</p>}
      {j.result?.label === "MODULE_COMPUTED" && <p className="xs muted">Computed by the module from the values you supplied (not market data, not advice).</p>}
    </div>
  );
}

function Manage({ inst, m, onClose }: { inst: InstallationT; m: MarketModuleT | undefined; onClose: () => void }) {
  const d = useInstallation(inst.id), setEnabled = useSetEnabled(), queue = useQueueJob(), cancel = useCancelJob(), [last, setLast] = useState<string | null>(null), [period, setPeriod] = useState("3"), [values, setValues] = useState(""), [op, setOp] = useState("sma"), [confirm, setConfirm] = useState(false), [target, setTarget] = useState("");
  useRefreshWhenSettled(d.data ? d.data.jobs.filter((j) => live(j.status)).length : undefined);
  const cur = d.data?.installation ?? inst, ops = m?.versions.find((v) => v.version === cur.version)?.operations ?? [], others = (m?.versions ?? []).filter((v) => v.version !== cur.version && v.approval);
  const run = (body: Record<string, unknown>) => queue.mutate({ id: inst.id, body: { ...body, idempotencyKey: newIdempotencyKey() } }, { onSuccess: (r) => setLast(r.job.id) });
  const parsed = values.split(/[\s,]+/).filter(Boolean).map(Number), valid = parsed.length > 0 && parsed.length <= 2000 && parsed.every((x) => Number.isFinite(x)) && /^\d{1,3}$/.test(period);
  const final = cur.status === "UNINSTALLED";
  return (
    <Section id="mk-manage" title={`Manage ${m?.name ?? cur.moduleId}`} aside={<Button onClick={onClose}>Close</Button>}>
      <div className="grid" data-testid="module-manage">
        <p className="small">Status <b>{cur.status}</b>{cur.version ? ` · version ${cur.version}` : ""} · {cur.enabled ? <span className="badge b-ok">Enabled</span> : <span className="badge b-na">Disabled</span>}{cur.previousVersion ? ` · rollback available to ${cur.previousVersion}` : ""}{cur.lastHealth ? ` · health ${cur.lastHealth.ok ? "OK" : "FAILED"} ${formatIst(cur.lastHealth.at)}` : ""}</p>
        {(setEnabled.isError || queue.isError || cancel.isError) && <Err e={setEnabled.error ?? queue.error ?? cancel.error} />}
        {!final && cur.status === "INSTALLED" && (
          <span className="row">
            <Button variant={cur.enabled ? "default" : "primary"} disabled={setEnabled.isPending} onClick={() => setEnabled.mutate({ id: inst.id, enabled: !cur.enabled })}>{cur.enabled ? "Disable" : "Enable"}</Button>
            <Button disabled={queue.isPending} onClick={() => run({ kind: "HEALTH" })}>Health check</Button>
            {cur.previousVersion && <Button disabled={queue.isPending} onClick={() => run({ kind: "ROLLBACK" })}>Roll back to {cur.previousVersion}</Button>}
            <Button disabled={queue.isPending} onClick={() => setConfirm(true)}>Uninstall</Button>
          </span>
        )}
        {!final && cur.status === "INSTALLED" && others.length > 0 && (
          <span className="cluster end">
            <label className="small">Update to <select value={target} onChange={(e) => setTarget(e.target.value)} aria-label="Update to version"><option value="">choose…</option>{others.map((v) => <option key={v.version} value={v.version}>{v.version}</option>)}</select></label>
            <Button disabled={!target || queue.isPending} onClick={() => run({ kind: "UPDATE", version: target })}>Update</Button>
            <span className="xs muted">The module is disabled after an update until you enable it again.</span>
          </span>
        )}
        {cur.status === "FAILED" && <Button disabled={queue.isPending} onClick={() => setConfirm(true)}>Remove</Button>}
        {cur.enabled && ops.length > 0 && (
          <form className="grid" onSubmit={(e) => { e.preventDefault(); if (valid) run({ kind: "EXECUTE", operation: op, input: { period: Number(period), values: parsed } }); }}>
            <b className="small">Run</b>
            <label className="small">Operation <select value={op} onChange={(e) => setOp(e.target.value)} aria-label="Operation">{ops.map((o) => <option key={o.id} value={o.id}>{o.title}</option>)}</select></label>
            <Field id="mk-period" label="Period" inputMode="numeric" value={period} onChange={(e) => setPeriod(e.target.value)} maxLength={3} />
            <Field id="mk-values" label="Values (numbers separated by commas or spaces)" value={values} onChange={(e) => setValues(e.target.value)} maxLength={40000} />
            <Button type="submit" variant="primary" disabled={!valid || queue.isPending}>Run in sandbox</Button>
          </form>
        )}
        <JobLine id={last} />
        <DataRegion state={deriveState({ loading: d.isLoading, error: d.error, hasData: !!d.data, empty: (d.data?.jobs.length ?? 0) === 0, privateRoute: true })} what="jobs" emptyHint="No jobs yet." onRetry={() => void d.refetch()}>
          <DataTable caption="Jobs" rows={d.data?.jobs ?? []} rowKey={(j) => j.id} columns={[
            { key: "w", header: "When", render: (j) => <span className="xs">{formatIst(j.createdAt)}</span> },
            { key: "k", header: "Job", render: (j) => `${j.kind}${j.targetVersion ? ` ${j.targetVersion}` : ""}${j.operation ? ` ${j.operation}` : ""}` },
            { key: "s", header: "Result", wrap: true, render: (j) => <><span className={`badge ${JOB_CLS[j.status]}`}>{JOB_TEXT[j.status] ?? j.status}</span><JobMeaning j={j} />{j.result?.cleanup && <span className="xs"> cleanup verified: {String(j.result.cleanup.verified)}</span>}</> },
            { key: "c", header: "Action", render: (j) => (j.status === "QUEUED" ? <Button disabled={cancel.isPending} onClick={() => cancel.mutate({ id: j.id })} aria-label={`Cancel ${j.kind} job`}>Cancel</Button> : <span className="muted">–</span>) },
          ]} />
        </DataRegion>
        {d.data && d.data.events.length > 0 && <details><summary className="small">History ({d.data.events.length})</summary><ul className="xs">{d.data.events.map((e) => <li key={e.id}>{formatIst(e.createdAt)} · {e.event}</li>)}</ul></details>}
        {cur.files.length > 0 && <details><summary className="small">Installed files and SBOM</summary><ul className="xs mono">{cur.files.map((f) => <li key={f.path}>{f.path} · {f.size} B · sha256 {short(f.sha256)}{f.executable ? " · entrypoint" : ""}</li>)}</ul>{cur.sbom && <p className="xs">SBOM {cur.sbom.format}: {cur.sbom.component.name} {cur.sbom.component.version}, {cur.sbom.dependencies.length} dependencies, {cur.sbom.files} files.</p>}</details>}
      </div>
      <Dialog open={confirm} onClose={() => setConfirm(false)} title="Uninstall module?" actions={<Button variant="primary" onClick={() => { setConfirm(false); run({ kind: "UNINSTALL" }); }}>Uninstall</Button>}>
        <p>This removes every file and container of this module and verifies the cleanup. Run history is kept.</p>
      </Dialog>
    </Section>
  );
}

/** Stage 10.8: the open-source marketplace inside the Integration Hub. Review, request installation of administrator-approved artifacts, and manage your installed modules. */
export function Marketplace() {
  const q = useMarketplace(), [open, setOpen] = useState<string | null>(null), [sel, setSel] = useState<string | null>(null);
  const mods = q.data?.modules ?? [], mine = (q.data?.installations ?? []).filter((i) => i.status !== "UNINSTALLED");
  const openMod = mods.find((m) => m.id === open), selInst = mine.find((i) => i.id === sel);
  return (
    <>
      <Section id="mk" title="Open-source marketplace" aside={<LoadedAt updatedAt={q.dataUpdatedAt} />}>
        <div className="grid">
          {q.data && <Runtime r={q.data.runtime} />}
          {q.data && <p className="xs muted">Modules can never be granted: {q.data.policy.neverGranted.join(", ").toLowerCase().replace(/_/g, " ")}. Nothing is installed or enabled by default.</p>}
          <DataRegion state={deriveState({ loading: q.isLoading, error: q.error, hasData: !!q.data, empty: mods.length === 0, privateRoute: true })} what="the marketplace catalogue" emptyHint="The catalogue is empty." onRetry={() => void q.refetch()}>
            <DataTable wide caption="Marketplace catalogue" rows={mods} rowKey={(m) => m.id} columns={[
              { key: "n", header: "Module", wrap: true, render: (m) => <><b>{m.name}</b><span className="xs muted"> · {m.firstParty ? "first-party" : m.publisher}</span></> },
              { key: "c", header: "Category", hideOnMobile: true, render: (m) => m.category.replace("_", " ").toLowerCase() },
              { key: "l", header: "Licence", hideOnMobile: true, render: (m) => m.licence.spdx ?? (m.firstParty ? "first-party" : "non-OSI") },
              { key: "s", header: "Status", render: (m) => <span className={`badge ${INST_CLS[m.installability]}`}>{INST_TEXT[m.installability]}</span> },
              { key: "d", header: "Details", render: (m) => <Button onClick={() => setOpen(m.id)} aria-label={`Review ${m.name}`}>Review</Button> },
            ]} />
          </DataRegion>
        </div>
      </Section>
      <Section id="mk-mine" title="My modules">
        <DataRegion state={deriveState({ loading: q.isLoading, error: q.error, hasData: !!q.data, empty: mine.length === 0, privateRoute: true })} what="your modules" emptyHint="You have no modules installed." onRetry={() => void q.refetch()}>
          <DataTable caption="My modules" rows={mine} rowKey={(i) => i.id} columns={[
            { key: "m", header: "Module", render: (i) => <b>{mods.find((m) => m.id === i.moduleId)?.name ?? i.moduleId}</b> },
            { key: "v", header: "Version", render: (i) => i.version ?? "–" },
            { key: "s", header: "Status", render: (i) => (i.status === "PENDING" ? <span className="badge b-neutral">Installing</span> : i.status === "FAILED" ? <span className="badge b-warn">Failed</span> : i.enabled ? <span className="badge b-ok">Enabled</span> : <span className="badge b-na">Disabled</span>) },
            { key: "x", header: "Manage", render: (i) => <Button onClick={() => setSel(i.id)} aria-label={`Manage ${i.moduleId}`}>Manage</Button> },
          ]} />
        </DataRegion>
      </Section>
      {selInst && <Manage key={selInst.id} inst={selInst} m={mods.find((m) => m.id === selInst.moduleId)} onClose={() => setSel(null)} />}
      {openMod && <ModuleDetail m={openMod} installed={mine.find((i) => i.moduleId === openMod.id)} onClose={() => setOpen(null)} />}
    </>
  );
}
