import { ResetForm } from "@/screens/auth/Recovery";

export const metadata = { title: "Choose a new password" };
/** D38: the link from the reset e-mail. The token is in the FRAGMENT (never sent to a server or a referrer); the page is served no-store with no-referrer (middleware). */
export default function ResetPage() { return <ResetForm />; }
