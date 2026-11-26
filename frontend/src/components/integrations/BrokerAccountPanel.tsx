"use client";
import { useState } from "react";
import { integrationError, useBrokerAccount } from "@/api/integrationHooks";
import type { BrokerAccountT, IntegrationInstanceT } from "@/api/integrationTypes";
import { formatIst } from "@/lib/format";
import { Banner, Button } from "@/ui/primitives";
import { DataTable } from "@/ui/table";
import { Section, label } from "@/components/desk/parts";

/**
 * MY ZERODHA ACCOUNT (26 Nov 2026, admin/trader integration correction). The signed-in person's OWN Kite connection, read-only: profile (no name or e-mail: the server drops them), funds and
 * margins, holdings and positions. Read only when the person presses the button (no automatic broker calls). Separate from paper trading: nothing here feeds TWINS's paper ledger, and
 * nothing here can place, modify or cancel anything. Kite supplies no timestamp for these reads, so the time shown is when TWINS received them.
 */
type Snap = NonNullable<BrokerAccountT["account"]>;
const PART_TEXT: Record<string, string> = { SESSION_INVALID: "Kite rejected the token: sign in to Kite again", NO_SESSION: "no token is held: sign in to Kite first", RATE_LIMITED: "Kite asked TWINS to slow down: try again shortly", MALFORMED_RESPONSE: "Kite's answer was not in the documented form" };
const Refused = ({ what, code }: { what: string; code: string }) => <p className="small" data-testid={`broker-${what}-refused`}><span className="badge b-warn">{label(code)}</span> {what} could not be read: {PART_TEXT[code] ?? "see the code"}.</p>;

function Margins({ m }: { m: Snap["margins"] }) {
  if (!m.ok) return <Refused what="funds" code={m.code} />;
  const rows = (["equity", "commodity"] as const).flatMap((seg) => { const v = m.value[seg]; return v ? [{ seg, ...v }] : []; });
  return <DataTable caption="Funds and margins" rows={rows} rowKey={(r) => r.seg} columns={[
    { key: "s", header: "Segment", render: (r) => label(r.seg) },
    { key: "e", header: "Enabled", render: (r) => (r.enabled ? "yes" : "no") },
    { key: "n", header: "Net available", render: (r) => <span className="num">{r.net}</span> },
    { key: "c", header: "Cash", hideOnMobile: true, render: (r) => <span className="num">{r.available["cash"] ?? "not reported"}</span> },
    { key: "u", header: "Used (debits)", hideOnMobile: true, render: (r) => <span className="num">{r.utilised["debits"] ?? "not reported"}</span> },
  ]} />;
}

export function BrokerAccountPanel({ inst }: { inst: IntegrationInstanceT }) {
  const [asked, setAsked] = useState(false), q = useBrokerAccount(inst.id, asked), d = q.data, a = d?.account ?? null;
  const usable = inst.dimensions.auth === "AUTHENTICATED" && inst.dimensions.admin === "ENABLED" && !inst.disconnected;
  return (
    <Section id={`ba-${inst.id.slice(0, 8)}`} title="My Zerodha account (read-only)">
      <div className="grid" data-testid="broker-account">
        <Banner tone="info" label="READ-ONLY">Your own Kite account, read with your own token. Nobody else sees it: not another trader, and not an administrator. Nothing here can place, change or cancel an order, and it is separate from TWINS&rsquo;s paper trading.</Banner>
        {!usable && <p className="small" data-testid="broker-account-unusable">Sign in to Kite and turn this connection on first ({label(inst.dimensions.auth)}).</p>}
        <div><Button disabled={!usable || q.isFetching} aria-busy={q.isFetching} onClick={() => { if (asked) void q.refetch(); else setAsked(true); }}>{q.isFetching ? "Reading…" : a ? "Read again" : "Read my account"}</Button></div>
        {q.isError && (() => { const x = integrationError(q.error); return <Banner tone="warn" label="NOT READ"><span role="alert"><b>{x.title}.</b> {x.detail}</span></Banner>; })()}
        {d && !a && <Banner tone="warn" label="NOT READ"><span role="alert" data-testid="broker-account-error">Kite did not answer ({label(d.errorCode ?? "unknown")}).{d.errorCode === "CREDENTIAL_EXPIRED" ? " Your daily token has expired: sign in to Kite again." : ""}</span></Banner>}
        {a && (
          <div className="grid">
            <p className="xs muted" data-testid="broker-account-time">Received {formatIst(a.fetchedAt)} (TWINS&rsquo;s clock; Kite gives no time for these figures). Amounts as Kite reported them.</p>
            {a.profile.ok ? <dl className="kv stack" data-testid="broker-profile"><dt>Account reference</dt><dd className="mono">{a.profile.value.accountRef}</dd><dt>Broker</dt><dd>{a.profile.value.broker ?? "not reported"}</dd><dt>Exchanges</dt><dd>{a.profile.value.exchanges.join(", ") || "none"}</dd></dl> : <Refused what="profile" code={a.profile.code} />}
            <Margins m={a.margins} />
            {a.holdings.ok ? <DataTable caption="Holdings" rows={a.holdings.value.holdings} rowKey={(h) => `${h.exchange}:${h.tradingSymbol}`} columns={[
              { key: "s", header: "Instrument", render: (h) => <b>{h.tradingSymbol}</b> },
              { key: "q", header: "Quantity", render: (h) => <span className="num">{h.quantity}</span> },
              { key: "a", header: "Average price", hideOnMobile: true, render: (h) => <span className="num">{h.averagePrice}</span> },
              { key: "l", header: "Last price", render: (h) => <span className="num">{h.lastPrice ?? "not reported"}</span> },
              { key: "p", header: "P&L (Kite)", render: (h) => <span className="num">{h.pnl ?? "not reported"}</span> },
            ]} /> : <Refused what="holdings" code={a.holdings.code} />}
            {a.positions.ok ? <DataTable caption="Positions (net)" rows={a.positions.value.net} rowKey={(p) => `${p.exchange}:${p.tradingSymbol}:${p.product ?? ""}`} columns={[
              { key: "s", header: "Instrument", render: (p) => <b>{p.tradingSymbol}</b> },
              { key: "q", header: "Quantity", render: (p) => <span className="num">{p.quantity}</span> },
              { key: "a", header: "Average price", hideOnMobile: true, render: (p) => <span className="num">{p.averagePrice ?? "not reported"}</span> },
              { key: "p", header: "P&L (Kite)", render: (p) => <span className="num">{p.pnl ?? "not reported"}</span> },
            ]} /> : <Refused what="positions" code={a.positions.code} />}
            {(a.holdings.ok && a.holdings.value.rejected.length > 0) || (a.positions.ok && a.positions.value.rejected.length > 0) ? <p className="xs muted">Some rows were left out because Kite sent them in an undocumented form (counted, never guessed).</p> : null}
          </div>
        )}
      </div>
    </Section>
  );
}
