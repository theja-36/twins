import { redirect } from "next/navigation";

export const metadata = { title: "Create account" };
/** D35/D44: invitation links were retired; an old link lands on Create account. */
export default function InvitePage() { redirect("/register"); }
