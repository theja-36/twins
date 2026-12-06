import Link from "next/link";
import { Compass } from "lucide-react";

export const metadata = { title: "Not found" };
export default function NotFound() {
  return <main className="auth-main" id="main"><div className="auth-card"><div className="state"><span className="state-icon" aria-hidden><Compass /></span><h1 className="page-title">Page not found</h1><p>This address does not exist in TWINS.</p><Link className="btn" href="/">Go home</Link></div></div></main>;
}
