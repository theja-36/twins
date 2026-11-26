import { loadConfig } from "@/bff/config";
import { ProviderReturn } from "@/components/integrations/ProviderReturn";

export const metadata = { title: "Returning", referrer: "no-referrer" as const };
export const dynamic = "force-dynamic"; // the public origin is read from the server environment on each request, never baked into the build

/**
 * Where a provider (Kite, Upstox) sends the browser back after its own sign-in page. Deliberately OUTSIDE the signed-in shell: it needs no session, because the browser withholds the SameSite=Strict
 * session cookie on a navigation another site started. It renders nothing private and passes the browser on to the hub (see lib/providerReturn.ts).
 */
export default function ProviderReturnPage() {
  let publicOrigin: string | null = null;
  try { publicOrigin = loadConfig().publicOrigin; } catch { publicOrigin = null; }
  return <ProviderReturn publicOrigin={publicOrigin} />;
}
