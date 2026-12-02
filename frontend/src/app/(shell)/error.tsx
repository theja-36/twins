"use client";
/** FE-10: a render error in any signed-in screen is contained INSIDE the shell (navigation stays usable). Safe message only; see ui/errorBoundary.tsx. */
import { useEffect } from "react";
import { ErrorNotice, logContained, safeDigest } from "@/ui/errorBoundary";

export default function ShellError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { logContained("screen", error); }, [error]);
  return <section className="page-block" aria-labelledby="error-title"><h1 id="error-title" className="sr">Error</h1><ErrorNotice scope="This screen" reference={safeDigest(error)} onRetry={reset} /></section>;
}
