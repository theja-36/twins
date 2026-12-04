"use client";
/** Small helpers local to the Integrations area. */
import type { ReactNode } from "react";
import { Badge, Panel, type Tone } from "@/ds/components";

/**
 * A classic screen embedded unchanged as a documented interim (NOTES.md: PARTIAL). It keeps every read, write, confirmation and message of the classic screen because it IS the classic
 * screen; only its visual style differs from the terminal.
 */
export function Classic({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <Panel title={title} meta={note} actions={<Badge tone="off">Classic view</Badge>} className="int-classic">
      <div className="int-classic-body" data-testid="int-classic">{children}</div>
    </Panel>
  );
}

/** The classic badge classes (`b-ok`, `b-warn`, `b-na`, `b-neutral`, `b-fix`) as terminal tones. Text always accompanies the tone. */
export const toneOfCls = (cls: string): Tone => (cls === "b-ok" ? "ok" : cls === "b-warn" ? "warn" : cls === "b-bad" || cls === "b-alert" ? "bad" : cls === "b-neutral" ? "info" : "off");

/** An age in seconds exactly as the server computed it (no conversion in the browser). Negative = the recorded time is ahead of the database clock, which is stated. */
export const ageText = (s: number | null, suffix = ""): string => (s === null ? "none" : s < 0 ? "ahead of the database clock" : `${new Intl.NumberFormat("en-IN").format(s)} s${suffix}`);
