import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { serverSession } from "@/bff/handlers";
import { AppShell } from "@/shell/AppShell";
import { ServiceDown } from "@/screens/shared/States";

/**
 * Every signed-in page. The session is verified WITH THE BACKEND here (the middleware only checks that a cookie exists); a missing or rejected session goes to sign-in.
 * If the backend is unreachable the page says so instead of guessing who the user is.
 */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const s = await serverSession((await headers()).get("cookie"));
  if ("error" in s) { if (s.error === "UNAUTHENTICATED") redirect("/login?expired=1"); return <ServiceDown />; }
  return <AppShell initialUser={s.user}>{children}</AppShell>;
}
