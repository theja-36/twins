import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { loadConfig } from "@/bff/config";
import { serverCapabilities, serverSession } from "@/bff/handlers";
import { landingFor } from "@/nav/registry";
import { LoginForm } from "./LoginForm";

export const metadata = { title: "Sign in" };

/** `?as=admin` opens the e-mail and password form (administrators, and traders from before Access Codes); otherwise the trader form. Nothing secret is ever in the query. */
export default async function LoginPage({ searchParams }: { searchParams: Promise<{ expired?: string; reset?: string; registered?: string; as?: string }> }) {
  const s = await serverSession((await headers()).get("cookie"));
  if ("user" in s) redirect(landingFor(s.user.role));
  const sp = await searchParams, caps = await serverCapabilities();
  const admin = sp.as === "admin" || sp.reset === "1" || sp.registered === "1" || caps.setupOpen;
  let signInAddress: string | null = null; try { signInAddress = loadConfig().publicOrigin; } catch { /* no configured origin: the form names none */ } // the site's own public address, not a secret
  return <LoginForm expired={sp.expired === "1"} notice={sp.reset === "1" ? "reset" : sp.registered === "1" ? "registered" : null} setupOpen={caps.setupOpen} emailDelivery={caps.emailDelivery} initialMode={admin ? "ADMIN" : "TRADER"} signInAddress={signInAddress} />;
}
