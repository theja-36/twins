/**
 * Back-links of the terminal detail pages (FE-05): a link is rendered only when the viewer's role may open its target, using the registry's own gates
 * (`canView` for a list screen, `canViewDetail` for a detail page under a list). A TRADER therefore never sees a link to the ADMIN-audience /research or /strategies lists.
 */
import type { Role } from "@twins/api-contracts";
import { canView, canViewDetail, findScreen } from "@/nav/registry";

export interface NavLink { href: string; label: string }
const list = (role: Role, path: string): boolean => { const s = findScreen(path); return !!s && canView(role, s); };
const detail = (role: Role, listPath: string): boolean => { const s = findScreen(listPath); return !!s && canViewDetail(role, s); };

/** `/research/{id}`: the research list (administrators), else the trader's Signals (where a trader reaches a candidate's research), then the candidate's own detail page. */
export function researchLinks(role: Role, candidateId: string): NavLink[] {
  const out: NavLink[] = [];
  if (list(role, "/research")) out.push({ href: "/research", label: "← All research" });
  else if (list(role, "/signals")) out.push({ href: "/signals", label: "← Signals" });
  if (detail(role, "/opportunities")) out.push({ href: `/opportunities/${candidateId}`, label: "Candidate detail" });
  return out;
}
/** `/strategies/{id}`: the playbook list, when the role may open it. */
export function playbookLinks(role: Role): NavLink[] { return list(role, "/strategies") ? [{ href: "/strategies", label: "← All playbooks" }] : []; }
/** The research page of a newly created candidate (D22 contract choice). */
export const mayOpenResearch = (role: Role): boolean => detail(role, "/research");
