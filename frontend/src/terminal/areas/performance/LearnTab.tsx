"use client";
/**
 * Performance · Learn (replaces classic LearnScreen). Module filter with lesson counts, a search, the lessons on the left and the open lesson on the right ([1] In short, [2] Key points,
 * [3] In TWINS), previous / next, and /learn#lesson-<id> opens that lesson. Static teaching content only (./lessons.ts). A lesson's link is shown only when the reader's role can open it.
 */
import Link from "next/link";
import { useEffect, useState } from "react";
import type { PublicUser } from "@twins/api-contracts";
import { canView, findScreen } from "@/nav/registry";
import { Badge, Button, Callout, EmptyState, Grid, Panel, SearchInput, Toolbar } from "@/ds/components";
import { MODULES } from "./lessons";

const ALL = MODULES.flatMap((m) => m.lessons.map((l) => ({ ...l, module: m.id, moduleTitle: m.title.replace(/^\d+\. /, "") })));
type Mod = "all" | string;

export function LearnTab({ user }: { user: PublicUser }) {
  const [mod, setMod] = useState<Mod>("all"), [text, setText] = useState(""), [pick, setPick] = useState<string>(ALL[0]?.id ?? "");
  useEffect(() => { const h = typeof window !== "undefined" ? window.location.hash.replace(/^#lesson-/, "") : ""; if (h && ALL.some((l) => l.id === h)) setPick(h); }, []);
  const needle = text.trim().toLowerCase();
  const shown = ALL.filter((l) => (mod === "all" || l.module === mod) && (!needle || `${l.title} ${l.summary} ${l.points.join(" ")} ${l.inTwins}`.toLowerCase().includes(needle)));
  const cur = shown.find((l) => l.id === pick) ?? shown[0] ?? null, idx = cur ? ALL.findIndex((l) => l.id === cur.id) : -1;
  const choose = (id: string) => { setPick(id); try { window.history.replaceState(null, "", `#lesson-${id}`); } catch { /* the address bar is a convenience */ } };
  const linkOk = (href: string) => { const s = findScreen(href); return !!s && canView(user.role, s); };
  const prev = idx > 0 ? ALL[idx - 1] : undefined, next = idx >= 0 && idx < ALL.length - 1 ? ALL[idx + 1] : undefined;
  return (
    <div className="ds-grid">
      <p className="ds-small ds-muted">Teaching content only · no market figures · not advice. Your own results are on the Results tab, from your own closed paper trades.</p>
      <Toolbar>
        <div className="ds-toolbar" role="group" aria-label="Modules" data-testid="learn-index">
          {[{ id: "all", title: "All lessons", n: ALL.length }, ...MODULES.map((m) => ({ id: m.id, title: m.title.replace(/^\d+\. /, ""), n: m.lessons.length }))].map((m) => (
            <Button key={m.id} size="sm" variant={mod === m.id ? "primary" : "default"} aria-pressed={mod === m.id} onClick={() => setMod(m.id)}>{m.title} <span className="ds-tab-count">{m.n}</span></Button>
          ))}
        </div>
        <SearchInput label="Search lessons" value={text} onChange={(e) => setText(e.target.value)} />
      </Toolbar>
      {shown.length === 0 ? <EmptyState title="No lesson matches">No lesson matches &ldquo;{text}&rdquo;.</EmptyState> : (
        <Grid main>
          <Panel title="Lessons" meta={`${shown.length} of ${ALL.length}`} flush>
            <ul className="ds-list" aria-label="Lessons" data-testid="lesson-list">
              {shown.map((l) => (
                <li key={l.id}>
                  <div className="ds-list-main">
                    <button type="button" className="ds-btn ds-btn-ghost ds-btn-sm" aria-pressed={cur?.id === l.id} onClick={() => choose(l.id)}>{l.title}</button>
                    <div className="ds-list-sub">{l.summary}</div>
                  </div>
                  <span className="ds-list-aside"><Badge>{l.moduleTitle}</Badge></span>
                </li>
              ))}
            </ul>
          </Panel>
          {cur && (
            <Panel title={cur.title} meta={<Badge tone="info">{cur.moduleTitle}</Badge>} id={`lesson-${cur.id}`}>
              <div className="ds-grid" data-testid="lesson">
                <section aria-label="In short"><h3 className="ds-strong ds-small">1 · In short</h3><p className="ds-small">{cur.summary}</p></section>
                <section aria-label="Key points"><h3 className="ds-strong ds-small">2 · Key points</h3><ul className="ds-small">{cur.points.map((p, i) => <li key={i}>{p}</li>)}</ul></section>
                <section aria-label="In TWINS"><h3 className="ds-strong ds-small">3 · In TWINS</h3><Callout tone="info"><span>{cur.inTwins}</span></Callout></section>
                <div className="ds-toolbar">
                  {prev && <Button onClick={() => { setMod("all"); choose(prev.id); }}>Previous lesson</Button>}
                  {cur.link && linkOk(cur.link.href) && <Link className="ds-btn" href={cur.link.href}>{cur.link.label}</Link>}
                  {next && <Button variant="primary" onClick={() => { setMod("all"); choose(next.id); }}>Next lesson</Button>}
                </div>
              </div>
            </Panel>
          )}
        </Grid>
      )}
    </div>
  );
}
