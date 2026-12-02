"use client";
/**
 * FE-10: the last-resort boundary, used only when the root layout itself fails. It replaces the root layout, so it renders its own <html> and <body>
 * and imports the global styles. Safe message only (no error text, stack or data); see ui/errorBoundary.tsx.
 */
import "@/styles/globals.css";
import { useEffect } from "react";
import { ErrorNotice, logContained, safeDigest } from "@/ui/errorBoundary";

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { logContained("application", error); }, [error]);
  return (
    <html lang="en">
      <body>
        <main className="login" id="main">
          <div className="panel">
            <h1>TWINS</h1>
            <ErrorNotice scope="The application" reference={safeDigest(error)} onRetry={reset} />
          </div>
        </main>
      </body>
    </html>
  );
}
