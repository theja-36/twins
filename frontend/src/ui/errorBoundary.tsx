"use client";
/**
 * FE-10: contained render failures. A render exception in a screen or panel shows a fixed, safe message ("Something went wrong") with Try again and
 * Reload page, instead of blanking the page. The message NEVER includes the error's message, stack, component stack or any data: an exception text
 * can carry values from the screen (a trader's figures, an identifier), so it stays in the browser console only, by name. The opaque Next.js `digest`
 * (a hash the server logs against) is shown as a reference when it has the expected short form, so an operator can find the server log line.
 *
 * Used by app/error.tsx (public pages), app/(shell)/error.tsx (every signed-in screen, inside the shell), app/global-error.tsx (the root layout)
 * and by <ErrorBoundary> for one panel.
 */
import { Component, type ReactNode } from "react";

const SAFE_DIGEST = /^[A-Za-z0-9_-]{1,64}$/;
/** The reference to show, or null: only a short opaque token passes, never free text. */
export function safeDigest(error: unknown): string | null {
  const d = error && typeof error === "object" && "digest" in error ? (error as { digest?: unknown }).digest : undefined;
  return typeof d === "string" && SAFE_DIGEST.test(d) ? d : null;
}

export function ErrorNotice({ scope = "This screen", onRetry, reference, headingLevel = 2 }: { scope?: string; onRetry?: () => void; reference?: string | null; headingLevel?: 1 | 2 | 3 }) {
  const H = `h${headingLevel}` as "h1" | "h2" | "h3";
  return (
    <div className="state err" role="alert" data-testid="error-boundary">
      <span className="ic" aria-hidden="true">!</span>
      <div>
        <H>Something went wrong</H>
        <div className="sp">
          <p className="m-0">{scope} could not be shown. This is a display error: showing it sends nothing and changes nothing.</p>
          {reference && <p className="m-0 small muted">Reference <code>{reference}</code></p>}
          <p className="m-0 cluster">
            {onRetry && <button type="button" className="btn primary" onClick={onRetry}>Try again</button>}
            <button type="button" className="btn" onClick={() => window.location.reload()}>Reload page</button>
          </p>
        </div>
      </div>
    </div>
  );
}

/** Logs the failure by name only (never the message or stack: they can contain screen data). */
export function logContained(where: string, error: unknown): void {
  const name = error instanceof Error ? error.name : typeof error;
  console.error(`[twins] ${where}: a render error was contained (${name})`);
}

interface Props { children: ReactNode; scope?: string; headingLevel?: 1 | 2 | 3 }
/** Next.js signals notFound(), redirect() and the HTTP fallbacks by throwing an error whose digest starts with NEXT_; those are navigation, not failures, and are re-thrown to Next. */
export function isNavigationSignal(error: unknown): boolean {
  const d = error && typeof error === "object" && "digest" in error ? (error as { digest?: unknown }).digest : undefined;
  return typeof d === "string" && d.startsWith("NEXT_");
}
interface State { failed: boolean; reference: string | null; signal?: unknown }
/** One panel's boundary: a throwing child shows <ErrorNotice>; Try again renders the children again. */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { failed: false, reference: null };
  static getDerivedStateFromError(error: unknown): State { return isNavigationSignal(error) ? { failed: false, reference: null, signal: error } : { failed: true, reference: safeDigest(error) }; }
  override componentDidCatch(error: unknown): void { if (!isNavigationSignal(error)) logContained(this.props.scope ?? "panel", error); }
  private readonly retry = (): void => this.setState({ failed: false, reference: null });
  override render(): ReactNode {
    if (this.state.signal !== undefined) throw this.state.signal; // let Next handle its own navigation signal
    return this.state.failed ? <ErrorNotice scope={this.props.scope ?? "This part of the screen"} reference={this.state.reference} onRetry={this.retry} headingLevel={this.props.headingLevel ?? 2} /> : this.props.children;
  }
}
