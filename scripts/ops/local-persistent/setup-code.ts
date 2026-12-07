/**
 * D37: the operator's one-time SETUP CODE for the first-administrator page (/setup). Run by tools/local-persistent/twins-local.sh setup-code, as the database owner.
 * The code is printed ONCE to this terminal and stored only as a hash; it is valid 30 minutes and allows 5 tries. A new run replaces the previous code. Refused once the platform has an administrator
 * (the setup is one time and never reopens). Nothing is logged.
 */
import pg from "pg";
import { hashSetupCode, newSetupCode, normaliseOneTimeCode } from "../../../packages/auth/src/tokens";
import { enforceLiveTradingGuard } from "../../../packages/config/src/index";

enforceLiveTradingGuard("setup-code");
async function main(): Promise<void> {
  const url = process.env["V_OWNER"]; if (!url) { process.stderr.write("start this through twins-local.sh setup-code\n"); process.exit(1); }
  const c = new pg.Client({ connectionString: url }); await c.connect();
  try {
    const open = (await c.query("select twins_setup_open() as o")).rows[0]?.o === true;
    if (!open) { process.stderr.write("The setup is closed: this platform already has an administrator. Sign in, or invite people from Trader Management.\n"); process.exit(1); }
    const code = newSetupCode(), ok = (await c.query("select twins_setup_issue_code($1, now() + interval '30 minutes') as ok", [hashSetupCode(normaliseOneTimeCode(code) as string)])).rows[0]?.ok === true;
    if (!ok) { process.stderr.write("The code could not be issued (the setup closed meanwhile).\n"); process.exit(1); }
    process.stdout.write(`\nSetup code (valid 30 minutes, 5 tries, shown once):\n\n    ${code}\n\nOpen the sign-in page, choose "Set up TWINS", and enter it with your e-mail and a new password.\n`);
  } finally { await c.end(); }
}
void main();
