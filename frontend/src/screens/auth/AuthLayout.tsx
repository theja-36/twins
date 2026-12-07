import type { ReactNode } from "react";
import { CircleCheck } from "lucide-react";
import { Logo } from "@/shell/Logo";

/**
 * The page every pre-session screen uses (sign in, create account, reset, setup), terminal edition: one centred card on a quiet canvas, the TWINS mark on top, the form alone,
 * and under the card the three promises in one line. Purely presentational: no data, no session.
 */
export function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="auth">
      <main className="auth-main" id="main">
        <div className="auth-card">
          <div className="auth-logo"><span className="brand"><Logo size={36} /></span><span className="rail-brand">TWINS</span></div>
          {children}
        </div>
      </main>
      <footer className="auth-foot">
        <ul className="auth-points" aria-label="TWINS promises">
          <li><CircleCheck aria-hidden />Every trade waits for your approval</li>
          <li><CircleCheck aria-hidden />Paper is the default</li>
          <li><CircleCheck aria-hidden />Your capital and results are yours alone</li>
        </ul>
        <p>Private platform · every access is recorded</p>
      </footer>
    </div>
  );
}
