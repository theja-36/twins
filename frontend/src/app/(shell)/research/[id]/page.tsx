import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { UUID_PATTERN } from "@twins/api-contracts";
import { serverSession } from "@/bff/handlers";
import { BlockedPanel } from "@/components/ScreenFoundation";
import { ResearchWorkspace } from "@/components/research/ResearchWorkspace";
import { canViewDetail, findScreen } from "@/nav/registry";
import { UI_COOKIE, parseUiMode } from "@/lib/uiMode";
import { ResearchDetail } from "@/terminal/areas/detail2/ResearchDetail";

/** The Research Workspace for one candidate. It shares the Research gate (shared intelligence: TRADER and ADMIN, both holding research:read). The id is checked as a UUID before anything renders. */
export default async function ResearchWorkspacePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID_PATTERN.test(id)) notFound();
  const s = await serverSession((await headers()).get("cookie"));
  if (!("user" in s)) redirect("/login?expired=1");
  const screen = findScreen("/research");
  if (!screen) notFound();
  if (!canViewDetail(s.user.role, screen)) return <BlockedPanel role={s.user.role} screen={screen} />;
  // Final rebuild (Dec 2026): the terminal version when this browser uses the terminal interface; the classic one otherwise, unchanged.
  if (parseUiMode((await cookies()).get(UI_COOKIE)?.value) === "terminal") return <ResearchDetail id={id} role={s.user.role} canChooseContract={s.user.role === "ADMIN"} />;
  return <ResearchWorkspace id={id} canChooseContract={s.user.role === "ADMIN"} />; // D25: contract choice is an administrator's discovery tool
}
