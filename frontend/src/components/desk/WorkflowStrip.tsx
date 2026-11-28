import Link from "next/link";

/**
 * The TWINS pipeline as twelve numbered, linked stages: how a signal becomes evidence, research, a risk-checked decision, a human approval, a paper trade and finally a recorded outcome that feeds learning.
 * Presentational only: the stages are fixed text and links to existing screens. A count is shown only when the caller passes one that the backend actually reported; nothing here is computed or invented.
 */
export interface FlowCounts { opportunities?: number; approvals?: number; positions?: number }
const STAGES: ReadonlyArray<{ name: string; href: string; text: string; count?: keyof FlowCounts }> = [
  { name: "Signals", href: "/opportunities", text: "Telegram messages and independent scans become candidates.", count: "opportunities" },
  { name: "Evidence", href: "/market", text: "Every message is kept, unedited, as an immutable record." },
  { name: "Claims", href: "/market", text: "Instruments, entries, stops and targets are extracted and checked." },
  { name: "Research", href: "/research", text: "Specialist agents read the chart, options data, news and history." },
  { name: "Validation", href: "/research", text: "Challenger findings and contradictions are surfaced, not hidden." },
  { name: "Risk & sizing", href: "/capital-risk", text: "Your capital and limits decide whether, and how much." },
  { name: "Decision", href: "/decisions", text: "A reasoned recommendation with its evidence and expiry." },
  { name: "Approval", href: "/approvals", text: "A person approves: by a click, or by their own automatic rule (paper only). Nothing proceeds without one.", count: "approvals" },
  { name: "Paper trading", href: "/paper", text: "Simulated orders and fills. No broker is connected.", count: "positions" },
  { name: "Portfolio", href: "/portfolio", text: "Positions, exposure and realised result per account." },
  { name: "Outcomes", href: "/performance", text: "Closed trades become recorded, reproducible outcomes." },
  { name: "Learning", href: "/insights", text: "What the evidence supports about sources, patterns and models." },
];
export function WorkflowStrip({ counts = {} }: { counts?: FlowCounts }) {
  return (
    <nav aria-label="How TWINS works">
      <ol className="flow">
        {STAGES.map((s, i) => {
          const n = s.count ? counts[s.count] : undefined;
          return (
            <li key={s.name}>
              <Link className="fl" href={s.href}>
                <span className="ix"><b>{String(i + 1).padStart(2, "0")}</b><span className="ix-of"> / 12</span></span>
                <span className="nm">{s.name}{n !== undefined && <span className="ct" title="As reported by the backend">{n}</span>}</span>
                <span className="ds">{s.text}</span>
              </Link>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
