import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { UUID_PATTERN } from "@twins/api-contracts";
import { serverSession } from "@/bff/handlers";
import { BlockedPanel } from "@/components/ScreenFoundation";
import { DecisionDetail } from "@/components/decisions/DecisionDetail";
import { canViewDetail, findScreen } from "@/nav/registry";
import { UI_COOKIE, parseUiMode } from "@/lib/uiMode";
import { DecisionDetail as TerminalDecisionDetail } from "@/terminal/areas/detail/DecisionDetail";

/** One decision (private to its owner; an ADMIN is blocked by the Decision History gate). It shares the list screen's gate; the id is checked as a UUID before anything renders. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID_PATTERN.test(id)) notFound();
  const s = await serverSession((await headers()).get("cookie"));
  if (!("user" in s)) redirect("/login?expired=1");
  const screen = findScreen("/decisions");
  if (!screen) notFound();
  if (!canViewDetail(s.user.role, screen)) return <BlockedPanel role={s.user.role} screen={screen} />;
  // Final rebuild (Dec 2026): the terminal version when this browser uses the terminal interface, after the same checks; otherwise the classic page, unchanged.
  if (parseUiMode((await cookies()).get(UI_COOKIE)?.value) === "terminal") return <TerminalDecisionDetail id={id} role={s.user.role} />;
  return <DecisionDetail id={id} />;
}
