/**
 * Account commands for the persistent local instance. Interactive only: the person types their own e-mail and password at the terminal.
 * Nothing is taken from an argument or an environment variable, nothing typed is echoed, logged or printed, and a non-interactive run is refused.
 *
 *   admin-init   The FIRST administrator. Uses the auth service's own owner-run path (AuthService.bootstrapAdmin -> the twins_create_user door of
 *                migration 0040, as the least-privilege authentication role). The database refuses it once an active administrator exists.
 *   user-add     An existing administrator signs in to the local API and creates a TRADER or another ADMIN (POST /admin/users: session-protected,
 *                re-checked in the database, audited). The administrator's session is closed afterwards.
 *
 * Started by tools/local-persistent/twins-local.sh, which supplies the connection details from the Keychain.
 */
import { AuthService, passwordProblems, sqlAuditSink, sqlAuthStore } from "../../../packages/auth/src/index";
import { createDb } from "../../../packages/database/src/index";
import { enforceLiveTradingGuard } from "../../../packages/config/src/index";

enforceLiveTradingGuard("local-account"); // like every TWINS process: refuses to run in a live-trading configuration

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
const fail = (m: string): never => { process.stderr.write(`\n${m}\n`); process.exit(1); };

/** One line from the terminal in raw mode. `hidden` shows nothing at all while typing. */
function prompt(question: string, hidden: boolean): Promise<string> {
  return new Promise((resolve) => {
    const input = process.stdin; let buf = "";
    process.stdout.write(question);
    input.setRawMode(true); input.resume(); input.setEncoding("utf8");
    const onData = (chunk: string): void => {
      for (const c of chunk) {
        if (c === "\r" || c === "\n") { input.removeListener("data", onData); input.setRawMode(false); input.pause(); process.stdout.write("\n"); resolve(buf); return; }
        if (c === "\u0003" || c === "\u0004") { input.setRawMode(false); fail("cancelled: nothing was created"); }
        if (c === "\u007f" || c === "\b") { if (buf.length > 0) { buf = buf.slice(0, -1); if (!hidden) process.stdout.write("\b \b"); } continue; }
        if (c < " ") continue;
        buf += c; if (!hidden) process.stdout.write(c);
      }
    };
    input.on("data", onData);
  });
}
async function askEmail(label: string): Promise<string> {
  for (;;) { const e = (await prompt(`${label}: `, false)).trim().toLowerCase(); if (EMAIL.test(e)) return e; process.stdout.write("  that is not an e-mail address\n"); }
}
async function askNewPassword(email: string): Promise<string> {
  process.stdout.write("  Password rules: 15 to 256 characters, not a common password, not your e-mail name. Nothing is shown while you type.\n");
  for (;;) {
    const a = await prompt("  New password: ", true), problems = passwordProblems(a, email);
    if (problems.length) { process.stdout.write(`  not accepted: ${problems.join("; ")}\n`); continue; }
    if ((await prompt("  Repeat it: ", true)) !== a) { process.stdout.write("  the two entries differ\n"); continue; }
    return a;
  }
}

async function adminInit(): Promise<void> {
  const url = process.env["TWINS_AUTH_DATABASE_URL"]; if (!url) return fail("start this through twins-local.sh admin-init");
  const db = createDb(url, { max: 2 });
  const auth = new AuthService({ store: sqlAuthStore(db), audit: sqlAuditSink(db) });
  if ((await sqlAuthStore(db).countActiveAdmins()) > 0) return fail("An administrator already exists. Sign in, or add accounts with: twins-local.sh user-add");
  process.stdout.write("TWINS first-run setup: create the first administrator of this local instance.\n");
  const email = await askEmail("  Your e-mail (it is your sign-in name)");
  const name = (await prompt("  Display name (optional): ", false)).trim();
  const password = await askNewPassword(email);
  try { const u = await auth.bootstrapAdmin({ email, password, displayName: name || null }); process.stdout.write(`\nAdministrator created: ${u.email}. Sign in with the password you just chose.\n`); }
  catch (e) { fail(`not created: ${(e as { code?: string; message?: string }).code ?? "ERROR"}: ${(e as Error).message}`); }
}

async function call(base: string, path: string, body: unknown, token?: string): Promise<{ status: number; json: Record<string, unknown> }> {
  const r = await fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
  const text = await r.text(); let json: Record<string, unknown> = {}; try { json = text ? (JSON.parse(text) as Record<string, unknown>) : {}; } catch { /* a fixed, non-JSON answer */ }
  return { status: r.status, json };
}
const reason = (j: Record<string, unknown>): string => { const e = (j["error"] ?? j) as Record<string, unknown>; return [e["code"], e["message"], Array.isArray(e["details"]) ? (e["details"] as unknown[]).join("; ") : ""].filter((x) => typeof x === "string" && x).join(": "); };

async function userAdd(): Promise<void> {
  const base = process.env["TWINS_LOCAL_API_URL"] ?? "";
  if (!/^http:\/\/127\.0\.0\.1:\d{2,5}$/.test(base)) return fail("start this through twins-local.sh user-add (the API must be the local one)");
  process.stdout.write("Add an account. First sign in as an administrator.\n");
  const adminEmail = await askEmail("  Administrator e-mail"), adminPassword = await prompt("  Administrator password: ", true);
  const login = await call(base, "/auth/login", { email: adminEmail, password: adminPassword });
  const token = login.json["token"]; if (login.status !== 200 || typeof token !== "string") return fail(`sign-in refused (${login.status})`);
  let problem: string | null = null;   // decided inside, reported after the administrator's session is closed
  try {
    process.stdout.write("The new account.\n");
    const email = await askEmail("  E-mail of the new account");
    const name = (await prompt("  Display name (optional): ", false)).trim();
    let role = ""; while (role !== "TRADER" && role !== "ADMIN") role = (await prompt("  Role (TRADER or ADMIN): ", false)).trim().toUpperCase();
    const password = await askNewPassword(email);
    const made = await call(base, "/admin/users", { email, password, role, ...(name ? { displayName: name } : {}) }, token);
    if (made.status !== 201) problem = `not created (${made.status}): ${reason(made.json)}`;
    else process.stdout.write(`\n${role === "ADMIN" ? "Administrator" : "Trader"} account created: ${email}.\n`);
  } finally { await call(base, "/auth/logout", {}, token).catch(() => undefined); }
  if (problem) fail(problem);
}

if (!process.stdin.isTTY || !process.stdout.isTTY) fail("This command is interactive: run it yourself in a terminal. A password is never accepted from an argument, a pipe or an environment variable.");
const cmd = process.argv[2];
(cmd === "admin-init" ? adminInit() : cmd === "user-add" ? userAdd() : Promise.reject(new Error("usage: account.ts admin-init | user-add")))
  .then(() => process.exit(0), (e: unknown) => fail(`failed: ${e instanceof Error ? e.name : "error"}`));
