import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { serverSession } from "@/bff/handlers";
import { canView, findScreen, landingFor } from "@/nav/registry";
import { Blocked } from "@/screens/shared/States";
import { screenFor } from "@/screens";

/**
 * Every registered path. The role gate (`canView`) is applied BEFORE any screen renders, so a refused page requests no data; an ADMIN has no private Home, so "/" sends
 * them to their own landing page. Each path renders the destination screen that serves it (src/screens/index.ts), opened on the matching section.
 * 7 Dec 2026: the Integration Hub is the administrator's. A TRADER who opens /integrations (or anything under it) is sent to their own broker page, /brokers; nothing from the
 * address (a query, a one-time code) is carried over.
 */
export default async function Page({ params }: { params: Promise<{ slug?: string[] }> }) {
  const path = `/${((await params).slug ?? []).join("/")}`, screen = findScreen(path);
  if (!screen) notFound();
  const s = await serverSession((await headers()).get("cookie"));
  if (!("user" in s)) redirect("/login?expired=1");
  if (screen.path === "/" && s.user.role === "ADMIN") redirect(landingFor(s.user.role));
  if (s.user.role === "TRADER" && (path === "/integrations" || path.startsWith("/integrations/"))) redirect("/brokers");
  if (!canView(s.user.role, screen)) return <Blocked role={s.user.role} title={screen.title} />;
  const S = screenFor(path, s.user.role);
  if (!S) notFound();
  return <S user={s.user} path={path} />;
}
