"use client";
/** FE-10: a render error on a public page (sign-in, setup, recovery) shows a safe message with Try again and Reload. See ui/errorBoundary.tsx. */
import Link from "next/link";
import { useEffect } from "react";
import { ErrorNotice, logContained, safeDigest } from "@/ui/errorBoundary";

export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { logContained("page", error); }, [error]);
  return (
    <main className="login" id="main">
      <div className="panel">
        <h1>TWINS</h1>
        <ErrorNotice scope="This page" reference={safeDigest(error)} onRetry={reset} />
        <p className="small muted"><Link href="/">Back to start</Link></p>
      </div>
    </main>
  );
}
