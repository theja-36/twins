import { serverCapabilities } from "@/bff/handlers";
import { RegisterForm } from "./RegisterForm";

export const metadata = { title: "Create account" };
/** D44/D45: account requests. A trader asks their administrator (Admin ID, name, e-mail); an administrator asks the platform owner (name, e-mail, password, e-mail code). Nothing is active until approved. */
export default async function RegisterPage() {
  const caps = await serverCapabilities();
  return <RegisterForm emailDelivery={caps.emailDelivery} emailOutbox={caps.emailOutbox} />;
}
