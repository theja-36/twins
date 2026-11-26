import type { ReactNode } from "react";
import { Logo, RailWave } from "@/ui/art";
import { Artwork } from "@/ui/artLibrary";

/**
 * The sheet every pre-session page uses (sign in, setup, registration, recovery). On wide screens a ruled statement column says what TWINS is and what it will never do; on phones only the form
 * is shown. Purely presentational: no data, no session, no colour of its own (desk.css tokens only).
 */
const POINTS: Array<[string, string]> = [
  ["Every trade is yours to approve", "TWINS researches, sizes and checks risk. Nothing is placed until you approve it."],
  ["Paper trading only", "Live trading is not available. No broker order can be placed from TWINS."],
  ["By approval", "Every account is approved first: a trader by their administrator, an administrator by the platform owner. Credentials go only to your own e-mail."],
  ["Your desk stays yours", "Each trader sees only their own capital, decisions and results."],
];
export function AuthShell({ labelledBy, children }: { labelledBy: string; children: ReactNode }) {
  return (
    <div className="auth">
      <aside className="auth-side" aria-label="About TWINS">
        <div>
          <div className="brand"><Logo size={32} /><div><b>TWINS</b><small>Research and paper-trading desk</small></div></div>
          <div className="auth-art" aria-hidden="true"><Artwork name="signin-horizon" /></div>
          <h2>A private desk for NSE options research.</h2>
          <ul>{POINTS.map(([t, d]) => <li key={t}><span className="auth-tick" aria-hidden="true">✓</span><span><b>{t}</b>{d}</span></li>)}</ul>
        </div>
        <footer>Private platform · access is logged and audited</footer>
        <RailWave />
      </aside>
      <main className="auth-main" id="main">
        <section className="auth-card" aria-labelledby={labelledBy}>
          <div className="brand"><Logo /><div><b>TWINS</b></div></div>
          {children}
          <p className="xs muted m-0 mt-4">Paper trading only. No live trading is available.</p>
        </section>
      </main>
    </div>
  );
}
