import { redirect } from "next/navigation";
import { serverCapabilities } from "@/bff/handlers";
import { SetupForm } from "./SetupForm";

export const metadata = { title: "Set up TWINS" };
/** D37: the ONE-TIME first-administrator setup. Reachable only while the server says it is open; afterwards it sends everyone to sign in. */
export default async function SetupPage() {
  const caps = await serverCapabilities();
  if (!caps.setupOpen) redirect("/login");
  return <SetupForm />;
}
