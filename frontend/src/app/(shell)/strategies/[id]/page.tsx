import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { UUID_PATTERN } from "@twins/api-contracts";
import { serverSession } from "@/bff/handlers";
import { BlockedPanel } from "@/components/ScreenFoundation";
import { PlaybookDetail } from "@/components/strategies/PlaybookDetail";
import { canView, findScreen } from "@/nav/registry";

/** One playbook. It takes the LIST screen's gate (administrators): the API serves a playbook to an administrator only (D33: shared intelligence is the administrator's; only candidate-scoped
 * paths are trader-readable). It used `canViewDetail`, which let a trader open a page the API then refused (D-5, 27 Nov 2026 acceptance audit). The id is checked as a UUID before anything renders. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID_PATTERN.test(id)) notFound();
  const s = await serverSession((await headers()).get("cookie"));
  if (!("user" in s)) redirect("/login?expired=1");
  const screen = findScreen("/strategies");
  if (!screen) notFound();
  if (!canView(s.user.role, screen)) return <BlockedPanel role={s.user.role} screen={screen} />;
  return <PlaybookDetail id={id} />;
}
