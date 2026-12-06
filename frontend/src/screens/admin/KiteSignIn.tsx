"use client";
/**
 * ADMIN · Kite sign-in (path /integrations/kite/sign-in; T4, kite-session-v1, owner item 1). The page every Kite reminder and evening notice links to.
 *  - On load it reads GET /integrations/kite/sign-in: which of the administrator's OWN Kite connections is signed in, and why (never a credential).
 *  - When the server names a login-start path, one button, "Sign in on Zerodha", POSTs it (empty body) and sends the browser to the returned address, which the relay only lets through
 *    when it is on Zerodha's own sign-in host.
 *  - It always says when the session ends (06:00 IST), and links to Connections when there is no Kite connection or more than one.
 */
import Link from "next/link";
import type { PublicUser } from "@twins/api-contracts";
import { useKiteSignIn, useLoginStart } from "@/api/integrationHooks";
import type { KiteSignInT } from "@/api/integrationTypes";
import { formatIst } from "@/lib/format";
import { Badge, Button, Card, KeyValue, Notice, Region, type Tone } from "@/design/ui";
import { ConsolePage } from "./console";

export const KITE_STATE: Record<KiteSignInT["state"], [string, Tone, string]> = {
  SIGNED_IN: ["Signed in", "ok", "Your Kite connection is signed in for today. TWINS refreshes prices by itself until 15:35 IST."],
  SIGN_IN_REQUIRED: ["Sign-in needed", "warn", "Kite needs a fresh sign-in for today's market data."],
  NOT_YET_PROVEN: ["Signed in, not yet checked", "info", "A session exists but has not been proven by a market-data read yet. Signing in again is safe."],
  NO_KITE_CONNECTION: ["No Kite connection", "bad", "There is no Kite connection on your account, so there is nothing to sign in. Add one on Connections."],
  MORE_THAN_ONE_CONNECTION: ["More than one connection", "bad", "You have more than one enabled Kite connection, so TWINS cannot tell which one to sign in. Keep one enabled on Connections."],
};
/** The IST calendar date of an ISO time, e.g. "Mon, 7 Dec 2026". */
export const istDate = (iso: string): string => {
  const t = Date.parse(iso); if (!Number.isFinite(t)) return "an unknown date";
  return new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short", year: "numeric" }).format(new Date(t));
};
/** The connection id inside the server's login-start path (the relay has already checked its exact shape). */
export const startId = (path: string | null): string | null => (path ? /^\/integrations\/instances\/([0-9a-fA-F-]{36})\/login\/start$/.exec(path)?.[1] ?? null : null);

function SignIn({ d }: { d: KiteSignInT }) {
  const start = useLoginStart(), id = startId(d.loginStartPath), [label, tone, text] = KITE_STATE[d.state];
  const ends = d.sessionEndsAt ?? d.nextCutoffAt;
  const go = () => { if (id) start.mutate({ id }, { onSuccess: (r) => window.location.assign(r.url) }); };
  return (
    <Card title="Today's Kite session" aside={<Badge tone={tone}>{label}</Badge>} testId="kite-sign-in">
      <p>{text}</p>
      <p data-testid="kite-session-ends">Your session ends at {d.cutoffIst} on {istDate(ends)}.</p>
      {id && <Button variant="primary" disabled={start.isPending} onClick={go}>{start.isPending ? "Opening Zerodha…" : "Sign in on Zerodha"}</Button>}
      {start.error && <Notice tone="bad" title="The sign-in did not start">{start.error.message}{start.error.reasons.length ? ` (${start.error.reasons.join(", ")})` : ""}</Notice>}
      {(d.state === "NO_KITE_CONNECTION" || d.state === "MORE_THAN_ONE_CONNECTION") && <p><Link href={d.connectionsPath}>Open Connections</Link></p>}
      <KeyValue label="Session facts" rows={[["Current session ends", d.sessionEndsAt ? formatIst(d.sessionEndsAt) : "No valid session"], ["A sign-in now lasts until", formatIst(d.nextCutoffAt)]]} />
    </Card>
  );
}

export function KiteSignInScreen({ path }: { user: PublicUser; path: string }) {
  const q = useKiteSignIn();
  return (
    <ConsolePage path={path} title="Kite sign-in" purpose="One click signs your read-only Kite market-data connection in for today, on Zerodha's own page. TWINS never sees your Zerodha password."
      back={{ href: "/integrations", label: "Connections" }}>
      <Region q={q} what="your Kite sign-in">{(d) => <SignIn d={d} />}</Region>
    </ConsolePage>
  );
}
