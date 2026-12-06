"use client";
/**
 * A new password typed twice, with the rules shown as they are met (D46: at least 12 characters, no composition rules; the server also refuses common and predictable passwords
 * and anything containing the e-mail's name). The server is the authority; its reasons are shown by the form that owns this field.
 */
import { Check, Circle } from "lucide-react";
import { useState } from "react";
import { TextField } from "@/design/ui";

export const MIN_PASSWORD = 12;
export function passwordReady(pw: string, again: string): boolean { return [...pw].length >= MIN_PASSWORD && pw.length <= 256 && pw === again; }
export function NewPassword({ idPrefix, email, onChange }: { idPrefix: string; email: string; onChange: (pw: string, again: string) => void }) {
  const [pw, setPw] = useState(""), [again, setAgain] = useState(""), local = email.split("@")[0]?.toLowerCase() ?? "";
  const rules: Array<[string, boolean]> = [
    [`At least ${MIN_PASSWORD} characters (a few unrelated words work well)`, [...pw].length >= MIN_PASSWORD],
    ["Not your e-mail name", pw.length > 0 && !(local.length >= 4 && pw.toLowerCase().includes(local))],
    ["Both entries match", pw.length > 0 && pw === again],
  ];
  return (
    <>
      <TextField id={`${idPrefix}-pw`} name="password" label="New password" type="password" autoComplete="new-password" value={pw} aria-describedby={`${idPrefix}-rules`} onChange={(e) => { setPw(e.target.value); onChange(e.target.value, again); }} />
      <TextField id={`${idPrefix}-again`} name="again" label="Confirm new password" type="password" autoComplete="new-password" value={again} onChange={(e) => { setAgain(e.target.value); onChange(pw, e.target.value); }} />
      <ul className="pw-rules" id={`${idPrefix}-rules`} aria-live="polite">{rules.map(([t, ok]) => <li key={t} data-ok={ok ? "" : undefined}>{ok ? <Check aria-hidden /> : <Circle aria-hidden />}{t}<span className="sr-only">{ok ? " (met)" : " (not met yet)"}</span></li>)}</ul>
    </>
  );
}
