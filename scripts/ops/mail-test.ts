/**
 * T4 (5 Dec 2026): the e-mail test command. Reads the same variables the API reads (docs/ops/EMAIL_SMTP.md); prints variable NAMES and outcome codes only, never a value.
 *   mail-test --check                 validate the settings (no network): which variables are missing or invalid
 *   mail-test --send <to@address>     send ONE fixed test notice through the configured transport (SMTP: TLS + AUTH PLAIN, exactly as the API)
 * Exit 0 ok/sent, 1 send failed, 2 not configured or invalid. On the VPS: docker compose exec api node --import tsx scripts/ops/mail-test.ts --send you@example.com
 */
import { pathToFileURL } from "node:url";
import { runMailTest } from "../../apps/api/src/mail/config";

export async function main(argv: string[], env: Record<string, string | undefined>, out: (l: string) => void): Promise<number> {
  const send = argv.indexOf("--send"), to = send >= 0 ? argv[send + 1] : undefined;
  if (!argv.includes("--check") && send < 0) { out("usage: mail-test --check | --send <to@address>"); return 2; }
  if (send >= 0 && !to) { out("usage: mail-test --send <to@address>"); return 2; }
  const r = await runMailTest(env, to ? { to } : {});
  out(JSON.stringify({ transport: r.report.transport, ok: r.report.ok, leavesHost: r.report.leavesHost, accessCodeInEmail: r.report.accessCodeInEmail, missing: r.report.missing, problems: r.report.problems, outcome: r.outcome, ...(r.step ? { step: r.step, code: r.code } : {}) }));
  if (r.outcome === "SENT" || (r.outcome === "CHECK_ONLY" && r.report.ok)) return 0;
  return r.outcome === "FAILED" ? 1 : 2;
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) void main(process.argv.slice(2), process.env, (l) => console.log(l)).then((c) => process.exit(c));
