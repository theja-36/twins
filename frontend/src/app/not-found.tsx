import Link from "next/link";
import { EmptyArt, Logo } from "@/ui/art";
export default function NotFound() {
  return (
    <main className="login" id="main">
      <div className="panel notfound">
        <div className="brand"><Logo /><div><b>TWINS</b></div></div>
        <EmptyArt kind="search" />
        <h1>Page not found</h1>
        <p className="small muted">This page does not exist, or is not available to you.</p>
        <p className="m-0"><Link className="btn primary" href="/">Back to start</Link></p>
      </div>
    </main>
  );
}
