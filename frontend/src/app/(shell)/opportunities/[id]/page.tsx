import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { serverSession } from "@/bff/handlers";
import { OpportunityDetail } from "@/components/desk/OpportunityDetail";
import { BlockedPanel } from "@/components/ScreenFoundation";
import { canViewDetail, findScreen } from "@/nav/registry";
import { UUID_PATTERN } from "@twins/api-contracts";
import { UI_COOKIE, parseUiMode } from "@/lib/uiMode";
import { OpportunityDetail as TerminalOpportunityDetail } from "@/terminal/areas/detail/OpportunityDetail";

/** Screen 4, Opportunity Detail. It shares the Opportunities gate (shared intelligence: TRADER and ADMIN). The id is checked as a UUID before anything renders. */
export default async function OpportunityPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID_PATTERN.test(id)) notFound();
  const s = await serverSession((await headers()).get("cookie"));
  if (!("user" in s)) redirect("/login?expired=1");
  const screen = findScreen("/opportunities");
  if (!screen) notFound();
  if (!canViewDetail(s.user.role, screen)) return <BlockedPanel role={s.user.role} screen={screen} />;
  // Final rebuild (Dec 2026): the terminal version when this browser uses the terminal interface, after the same checks; otherwise the classic page, unchanged.
  if (parseUiMode((await cookies()).get(UI_COOKIE)?.value) === "terminal") return <TerminalOpportunityDetail id={id} role={s.user.role} />;
  return <OpportunityDetail id={id} role={s.user.role} />;
}
