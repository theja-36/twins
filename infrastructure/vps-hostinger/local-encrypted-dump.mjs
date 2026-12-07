// TWINS VPS: the LOCAL nightly copy, run by backup-vps.sh inside the `backup` container (node --import tsx /opt/twins/local-encrypted-dump.mjs).
// pg_dump -Fc of the `twins` database ONLY (as twins_owner; the connection goes to pg_dump through PG* environment variables, never an argument), proved readable with
// pg_restore --list, then ENCRYPTED to the PUBLIC age recipient (packages/backup encryptFile; `age -d -i key.txt` decrypts it) and the plaintext deleted.
// Output: /backup/local/twins-vps-<UTC stamp>.dump.age + .sha256 (0600). Prints one JSON line {ok, file, bytes} (no secret). Exit 0 ok, 1 failed, 2 configuration.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, mkdirSync, renameSync, rmSync, statSync, writeFileSync, chmodSync } from "node:fs";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { encryptFile, isAgeRecipient } from "/app/packages/backup/src/crypto.ts";

const out = (o) => console.log(JSON.stringify({ ts: new Date().toISOString(), service: "vps-local-backup", ...o }));
const env = process.env;
const recipient = env.TWINS_BACKUP_AGE_RECIPIENT ?? "";
if (!isAgeRecipient(recipient)) { out({ ok: false, step: "config", reason: "TWINS_BACKUP_AGE_RECIPIENT must be a PUBLIC age key (age1...)" }); process.exit(2); }
if (/AGE-SECRET-KEY/.test(JSON.stringify(env))) { out({ ok: false, step: "config", reason: "a private age key is in the environment; refusing" }); process.exit(2); }
let u;
try { u = new URL(env.DATABASE_URL ?? ""); } catch { out({ ok: false, step: "config", reason: "DATABASE_URL unreadable" }); process.exit(2); }
if (u.pathname.replace(/^\//, "") !== "twins") { out({ ok: false, step: "config", reason: "only the database named twins is backed up" }); process.exit(2); }
const pgEnv = { ...env, PGHOST: u.hostname, PGPORT: u.port || "5432", PGUSER: decodeURIComponent(u.username), PGPASSWORD: decodeURIComponent(u.password), PGDATABASE: "twins", PGCONNECT_TIMEOUT: "15" };
delete pgEnv.DATABASE_URL; delete pgEnv.TWINS_BACKUP_DATABASE_URL;

const run = (bin, args, outPath) => new Promise((resolve, reject) => {
  const p = spawn(bin, args, { env: pgEnv, stdio: ["ignore", outPath ? "pipe" : "ignore", "pipe"] });
  let err = ""; p.stderr.on("data", (d) => { err = (err + d).slice(-400); });
  const done = outPath ? pipeline(p.stdout, createWriteStream(outPath, { mode: 0o600 })) : Promise.resolve();
  p.on("close", (code) => done.then(() => (code === 0 ? resolve() : reject(new Error(`${bin} exit ${code}`))), reject));
});

const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
const dir = "/backup/local", spool = "/backup/spool";
mkdirSync(dir, { recursive: true, mode: 0o700 }); mkdirSync(spool, { recursive: true, mode: 0o700 });
const plain = join(spool, `twins-vps-${stamp}.dump.partial`), name = `twins-vps-${stamp}.dump.age`, enc = join(dir, `${name}.partial`);
let step = "dump";
try {
  await run("pg_dump", ["-Fc", "--no-password"], plain);
  if (statSync(plain).size === 0) throw new Error("empty dump");
  step = "readable_check"; await run("pg_restore", ["--list", plain]);
  step = "encrypt"; await encryptFile(plain, enc, recipient);
  rmSync(plain, { force: true });
  step = "checksum";
  const h = createHash("sha256"); await pipeline(createReadStream(enc), h);
  renameSync(enc, join(dir, name));
  writeFileSync(join(dir, `${name}.sha256`), `${h.digest("hex")}  ${name}\n`, { mode: 0o600 }); chmodSync(join(dir, `${name}.sha256`), 0o600);
  out({ ok: true, file: name, bytes: statSync(join(dir, name)).size });
} catch (e) {
  rmSync(plain, { force: true }); rmSync(enc, { force: true });
  out({ ok: false, step, reason: e instanceof Error ? e.message.slice(0, 120) : "failed" });
  process.exit(1);
}
