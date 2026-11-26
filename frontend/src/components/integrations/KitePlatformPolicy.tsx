"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { IntegrationInstanceT, IntegrationManifestT } from "@/api/integrationTypes";
import { PROVIDER_RETURN_PATH } from "@/lib/providerReturn";
import { Banner } from "@/ui/primitives";
import { Section } from "@/components/desk/parts";

/**
 * KITE PLATFORM POLICY (26 Nov 2026, admin/trader integration correction). What an ADMINISTRATOR configures and checks for Zerodha Kite, kept apart from every trader's "My Zerodha account".
 * Kite Connect apps are single-user (one app per Zerodha client), so TWINS does not hold one app for everyone: each trader registers their own app, stores their own key, secret and daily token
 * in their own connection (owner-only row-level security), and nobody else, an administrator included, can read it. This view shows only the platform's fixed policy and the facts the
 * catalogue publishes; it holds no credential and reads no trader's account.
 */
/**
 * The redirect address is the SERVER's (the same rule as the sign-in help on every Kite connection): when this installation runs its own callback receiver, the API names that address
 * (`login.returnUrl`, e.g. the loopback receiver); otherwise it is this hub's own return page. It is read from the administrator's own Kite connection (the setting is installation-wide);
 * without one, the view points to where each trader sees the exact address instead of guessing it.
 */
export function KitePlatformPolicy({ manifest, kiteLogin }: { manifest: IntegrationManifestT | null; kiteLogin: IntegrationInstanceT["login"] | undefined }) {
  const [origin, setOrigin] = useState("");
  useEffect(() => { setOrigin(window.location.origin); }, []);
  const cutoff = manifest?.tokenExpiry?.dailyCutoffIst ?? "06:00";
  return (
    <Section id="ih-kite" title="Kite platform policy (administrator)">
      <div className="grid" data-testid="kite-policy">
        <Banner tone="info" label="PER-TRADER">Kite Connect apps are single-user: one app serves one Zerodha client. Each trader connects their own app and account in their own Integration Hub; their key, secret and daily token are theirs alone. An administrator never sees a trader&rsquo;s token, profile, funds, holdings or positions, and cannot sign in on their behalf.</Banner>
        <dl className="kv stack">
          <dt>Mode</dt><dd data-testid="kite-policy-mode">Read-only. TWINS has no order, modify or cancel call to Kite anywhere; live trading stays off. A repository test fails if an order path appears in the Kite client.</dd>
          <dt>Redirect address</dt><dd>{kiteLogin
            ? <>Each trader registers this in their own Kite app: <code data-testid="kite-policy-redirect">{kiteLogin.returnUrl ?? (origin ? `${origin}${PROVIDER_RETURN_PATH}` : "this hub's address")}</code></>
            : <span data-testid="kite-policy-redirect-unknown">Each trader sees the exact address in their own Kite connection, under &ldquo;How to set up your Zerodha Kite Connect app&rdquo;. Connect your own Kite feed to see it here too.</span>}</dd>
          <dt>Daily token</dt><dd>Kite&rsquo;s access token stops working at {cutoff} IST every day. TWINS marks it expired at that time and refuses reads until the trader signs in again; it never renews a token by itself.</dd>
          <dt>Rate limits</dt><dd>Each person&rsquo;s tests and account reads share a per-person limit (12 a minute); a rate-limit answer from Kite is reported as such and never worked around.</dd>
          <dt>What a trader can read</dt><dd>Their own profile reference (no name or e-mail), funds and margins, holdings and positions, on request only. Nothing feeds paper trading.</dd>
          <dt>Platform market data</dt><dd>The platform&rsquo;s own option and quote feed is the administrator&rsquo;s own Kite connection (the feed owner), configured in their own Integration Hub like any other.</dd>
          <dt>Diagnostics and audit</dt><dd>Feed freshness: <Link href="/admin/data-sources">Data Sources</Link>. Every connection, sign-in, test and account read is in the <Link href="/admin/audit">Audit Trail</Link> (event names, never values).</dd>
        </dl>
        {manifest?.docUrl && <p className="xs muted">Provider documentation: <a href={manifest.docUrl} target="_blank" rel="noreferrer">{manifest.docUrl}</a>. Whether Zerodha allows one app for several clients of a platform is Zerodha&rsquo;s decision; TWINS assumes it does not until Zerodha says otherwise in writing.</p>}
      </div>
    </Section>
  );
}
