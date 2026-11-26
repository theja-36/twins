import Link from "next/link";

/**
 * The trader's Home sections (design v6): Overview, Approvals, Activity and Alerts are four views of "what is happening on my desk", so they share one tab row instead of
 * sitting in the sidebar (D25 keeps the sidebar at six entries). These are links between existing routes: nothing new is loaded, and the row is navigation only.
 */
const TABS = [{ id: "overview", href: "/", label: "Overview" }, { id: "approvals", href: "/approvals", label: "Approvals" }, { id: "activity", href: "/decisions", label: "Activity" }, { id: "alerts", href: "/alerts", label: "Alerts" }] as const;
export function HomeTabs({ current, pending }: { current: (typeof TABS)[number]["id"]; pending?: number }) {
  return (
    <nav className="rtabs home-tabs" aria-label="Home sections">
      {TABS.map((t) => <Link key={t.id} className={`rtab ${t.id === "approvals" && pending ? "pending" : "neutral"}`} href={t.href} aria-current={t.id === current ? "page" : undefined}>{t.label}{t.id === "approvals" && pending ? <span className="rtab-n" aria-label={`${pending} waiting`}>{pending}</span> : null}</Link>)}
    </nav>
  );
}
