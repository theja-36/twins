import { Lock, PlugZap } from "lucide-react";
import type { Role } from "@twins/api-contracts";
import { Logo } from "@/shell/Logo";

/** A page this role may not open. Access is decided by the backend on every request; this only explains it, and the refused page requests no data. */
export function Blocked({ role, title }: { role: Role; title: string }) {
  return (
    <div className="page">
      <header className="page-head"><div><div className="eyebrow">{title}</div><h1 className="page-title">{role === "ADMIN" ? "Not available to administrators" : "Not available to you"}</h1></div></header>
      <div className="card"><div className="state"><span className="state-icon" aria-hidden><Lock /></span>
        <h3>{role === "ADMIN" ? "Trader areas belong to each trader" : "This area is for administrators"}</h3>
        <p>{role === "ADMIN" ? "A trader's capital, decisions and trades are private to that trader. Administrators manage access, not trading; the server answers “not found” by design." : "Your account does not include this area. If you need it, ask your administrator."}</p>
      </div></div>
    </div>
  );
}
/** The backend could not be reached while checking the session: say so, never guess who the user is. */
export function ServiceDown() {
  return (
    <main className="auth-main" id="main"><div className="auth-card"><div className="auth-logo"><Logo size={36} /><span className="rail-brand">TWINS</span></div>
      <div className="state" data-tone="warn"><span className="state-icon" aria-hidden><PlugZap /></span><h1 className="page-title">Service unavailable</h1><p>The service is not reachable right now. Nothing was changed. Please try again shortly.</p></div>
    </div></main>
  );
}
