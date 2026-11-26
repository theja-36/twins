import { redirect } from "next/navigation";

export const metadata = { title: "Create account" };
/** D35/D44: the D30 invitation LINKS were retired (they created accounts without confirming the e-mail). An old link lands on Create account, which explains what is needed now. */
export default function InvitePage() { redirect("/register"); }
