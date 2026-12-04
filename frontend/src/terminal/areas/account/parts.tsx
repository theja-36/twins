"use client";
/** Account & Risk area helpers (local to this folder). */
import type { ReactNode } from "react";
import { EmptyState, ErrorState, Loading } from "@/ds/components";

interface Q<T> { isLoading: boolean; error: unknown; data: T | undefined; refetch?: () => unknown }
/** The states of one private region: a private route answers 404 (never 403) to someone it is not for, so both read "Not available to you" and nothing is shown. */
export function Region<T>({ q, what, empty, isEmpty, deniedNote, children }: { q: Q<T>; what: string; empty?: ReactNode; isEmpty?: (d: T) => boolean; deniedNote?: string; children: (d: T) => ReactNode }) {
  if (q.isLoading && q.data === undefined) return <Loading label={`Loading ${what}`} />;
  if (q.error && q.data === undefined) {
    const e = q.error as { status?: number; message?: string; code?: string };
    if (e.status === 401 || e.status === 403 || e.status === 404) return <div className="ds-state" data-tone="warn"><span className="ds-state-title">Not available to you</span><span>{deniedNote ?? `The ${what} are private to their owner.`} Nothing was loaded.</span></div>;
    return <ErrorState title={`The ${what} could not be loaded`} detail={e.code ? `Reference ${e.code}. ${e.message ?? ""}` : (e.message ?? "The service did not answer.")} onRetry={q.refetch ? () => void q.refetch?.() : undefined} />;
  }
  if (q.data === undefined) return <Loading label={`Loading ${what}`} />;
  if (isEmpty?.(q.data)) return <>{empty ?? <EmptyState title={`No ${what} yet`} />}</>;
  return <>{children(q.data)}</>;
}
