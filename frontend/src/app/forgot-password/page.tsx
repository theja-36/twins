import { serverCapabilities } from "@/bff/handlers";
import { ForgotForm } from "@/screens/auth/Recovery";

export const metadata = { title: "Reset your password" };
export default async function ForgotPage() { const caps = await serverCapabilities(); return <ForgotForm emailDelivery={caps.emailDelivery} emailOutbox={caps.emailOutbox} />; }
