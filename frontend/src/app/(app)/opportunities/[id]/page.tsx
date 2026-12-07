import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { UUID_PATTERN } from "@twins/api-contracts";
import { serverSession } from "@/bff/handlers";
import { canViewDetail, findScreen } from "@/nav/registry";
import { Blocked } from "@/screens/shared/States";
import { CandidatePage } from "@/screens/detail/CandidatePage";

/** One item under /opportunities: the id is checked as a UUID before anything renders, and the page shares its list's gate (canViewDetail). */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID_PATTERN.test(id)) notFound();
  const s = await serverSession((await headers()).get("cookie"));
  if (!("user" in s)) redirect("/login?expired=1");
  const screen = findScreen("/opportunities");
  if (!screen) notFound();
  if (!canViewDetail(s.user.role, screen)) return <Blocked role={s.user.role} title={screen.title} />;
  return <CandidatePage id={id} user={s.user} />;
}
