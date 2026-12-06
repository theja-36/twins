"use client";
import { AlertTriangle } from "lucide-react";

/** An unexpected error while showing a page. Nothing was changed; the person can try again. No detail of the error is shown (it may carry internals). */
export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return <main className="auth-main" id="main"><div className="auth-card"><div className="state" data-tone="bad"><span className="state-icon" aria-hidden><AlertTriangle /></span><h1 className="page-title">Something went wrong</h1><p>This page could not be shown. Nothing was changed.</p><button type="button" className="btn" data-variant="primary" onClick={reset}>Try again</button></div></div></main>;
}
