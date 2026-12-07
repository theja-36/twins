import { redirect } from "next/navigation";
import { serverCapabilities } from "@/bff/handlers";
import { SetupForm } from "@/screens/auth/Recovery";

export const metadata = { title: "Set up TWINS" };
/** D37: the ONE-TIME first-administrator setup, reachable only while the server says it is open. */
export default async function SetupPage() { const caps = await serverCapabilities(); if (!caps.setupOpen) redirect("/login"); return <SetupForm />; }
