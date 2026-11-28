/**
 * Phase 9 step 17 (GR-12): the worker's OPTION-QUOTE SNAPSHOT cycle. PROVIDER-FREE: it reads the owner feed's local snapshot file (`owner-feed.option-quotes.json`, written by the feed, never by
 * TWINS), and stores its compact record once per data time in `market_option_snapshots` (append-only). It calls no provider, never writes or moves the file, and changes nothing else.
 * Off by default: TWINS_OPTION_SNAPSHOTS_ENABLED = "true" | "false" (strict), with TWINS_OPTION_SNAPSHOT_FILE (the file's absolute path) and TWINS_OPTION_SNAPSHOTS_INTERVAL_MS (60 000 to
 * 3 600 000; default 300 000). A missing, oversized, symbolic-link or unreadable file, or a document without a data time, is reported and stores nothing.
 */
import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { basename, isAbsolute } from "node:path";
import { recordOptionSnapshot, type Db } from "@twins/database";
import { optionSnapshotOf } from "@twins/shared";

export const OPTION_SNAPSHOT_MAX_BYTES = 16_000_000;
export interface OptionSnapshotConfig { enabled: boolean; file: string | null; intervalMs: number }
export function loadOptionSnapshotConfig(env: Record<string, string | undefined> = process.env): OptionSnapshotConfig {
  const e = env["TWINS_OPTION_SNAPSHOTS_ENABLED"]; if (e !== undefined && e !== "" && e !== "true" && e !== "false") throw new Error('TWINS_OPTION_SNAPSHOTS_ENABLED must be exactly "true" or "false"');
  const f = env["TWINS_OPTION_SNAPSHOT_FILE"] || null; if (f !== null && (!isAbsolute(f) || !/^owner-feed\.[a-z-]{2,40}\.json$/.test(basename(f)))) throw new Error("TWINS_OPTION_SNAPSHOT_FILE must be an absolute path to an owner-feed.<kind>.json file");
  const v = env["TWINS_OPTION_SNAPSHOTS_INTERVAL_MS"], ms = v === undefined || v === "" ? 300_000 : Number(v); if (!Number.isInteger(ms) || ms < 60_000 || ms > 3_600_000) throw new Error("TWINS_OPTION_SNAPSHOTS_INTERVAL_MS must be an integer between 60000 and 3600000");
  if (e === "true" && !f) throw new Error("TWINS_OPTION_SNAPSHOTS_ENABLED=true needs TWINS_OPTION_SNAPSHOT_FILE");
  return { enabled: e === "true", file: f, intervalMs: ms };
}
export type OptionSnapshotOutcome = { status: "STORED" | "DUPLICATE"; dataAsOf: string; contracts: number } | { status: "DISABLED" | "NO_FILE" | "UNREADABLE" | "INVALID"; reason: string };
export async function runOptionSnapshotCycle(d: { db: Pick<Db, "execute">; config: OptionSnapshotConfig }): Promise<OptionSnapshotOutcome> {
  if (!d.config.enabled || !d.config.file) return { status: "DISABLED", reason: "TWINS_OPTION_SNAPSHOTS_ENABLED is not true" };
  let buf: Buffer;
  try { const st = lstatSync(d.config.file); if (!st.isFile() || st.isSymbolicLink()) return { status: "UNREADABLE", reason: "not a regular file" }; if (st.size > OPTION_SNAPSHOT_MAX_BYTES) return { status: "UNREADABLE", reason: `larger than ${OPTION_SNAPSHOT_MAX_BYTES} bytes` }; buf = readFileSync(d.config.file); }
  catch { return { status: "NO_FILE", reason: "the snapshot file is not there" }; }
  let doc: unknown; try { doc = JSON.parse(buf.toString("utf8")); } catch { return { status: "INVALID", reason: "not valid JSON" }; }
  const s = optionSnapshotOf(doc); if (!s.ok) return { status: "INVALID", reason: s.reason };
  const r = await recordOptionSnapshot(d.db, { feedFile: basename(d.config.file), version: s.snapshot.version, provider: s.snapshot.provider, dataAsOf: s.snapshot.dataAsOf, contentSha256: createHash("sha256").update(buf).digest("hex"), contracts: s.snapshot.contracts, rows: s.snapshot.rows, chainIv: s.snapshot.chainIv });
  return { status: r.status, dataAsOf: s.snapshot.dataAsOf, contracts: s.snapshot.contracts };
}
