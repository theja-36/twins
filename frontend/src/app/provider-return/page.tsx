import { loadConfig } from "@/bff/config";
import { ProviderReturn } from "@/screens/auth/Recovery";

export const metadata = { title: "Returning", referrer: "no-referrer" as const };
export const dynamic = "force-dynamic"; // the public origin is read from the server environment on each request
/** Where Kite or Upstox send the browser back. Outside the signed-in frame: it needs no session and renders nothing private (lib/providerReturn.ts). */
export default function ProviderReturnPage() { let publicOrigin: string | null = null; try { publicOrigin = loadConfig().publicOrigin; } catch { publicOrigin = null; } return <ProviderReturn publicOrigin={publicOrigin} />; }
