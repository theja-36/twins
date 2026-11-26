"use client";
import { useEffect, useRef, useState } from "react";
import { providerReturnTarget } from "@/lib/providerReturn";

/** The one full-page navigation this page performs (replaced in tests). `replace` leaves no history entry for the address that carried the one-time code. */
export const providerReturnNavigation = { replace: (url: string): void => { window.location.replace(url); } };

/**
 * The landing page for a provider's return (see lib/providerReturn.ts for why it exists). It shows nothing about the sign-in, reads no storage and calls no API: it moves the browser on to the hub,
 * once, carrying only the one-time code and the state. The hub (signed in, because that move is TWINS' own) verifies the state with the server and completes the sign-in.
 */
export function ProviderReturn({ publicOrigin }: { publicOrigin: string | null }) {
  const ran = useRef(false), [stopped, setStopped] = useState(false);
  useEffect(() => {
    if (ran.current) return; ran.current = true;
    const t = providerReturnTarget({ search: window.location.search, origin: window.location.origin, publicOrigin });
    if (t.kind === "stop") { window.history.replaceState(null, "", window.location.pathname); setStopped(true); return; }
    providerReturnNavigation.replace(t.url);
  }, [publicOrigin]);
  return (
    <main className="login" id="main">
      <div className="panel">
        <h1>TWINS</h1>
        {stopped
          ? <p role="alert" data-testid="provider-return-stopped">This is not the address TWINS is used on, so the sign-in was not continued. Open TWINS at its usual address and start the sign-in again from the connection.</p>
          : <p role="status" data-testid="provider-return">Returning to TWINS…</p>}
      </div>
    </main>
  );
}
