import { serverCapabilities } from "@/bff/handlers";
import { ForgotForm } from "./ForgotForm";

export const metadata = { title: "Forgot password" };
export default async function ForgotPage() { const caps = await serverCapabilities(); return <ForgotForm emailDelivery={caps.emailDelivery} emailOutbox={caps.emailOutbox} />; }
