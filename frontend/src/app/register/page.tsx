import { serverCapabilities } from "@/bff/handlers";
import { RegisterForm } from "@/screens/auth/RegisterForm";

export const metadata = { title: "Create account" };
/** D44/D45: account requests. Nothing is active until approved. */
export default async function RegisterPage() { const caps = await serverCapabilities(); return <RegisterForm emailDelivery={caps.emailDelivery} emailOutbox={caps.emailOutbox} />; }
