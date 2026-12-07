import { gunzipSync } from "node:zlib";

/**
 * Minimal, defensive ustar reader/writer (Stage 10.8). The READER is the archive INSPECTOR: it never extracts anything; it only reports entries so policy can refuse an archive before it reaches a runtime.
 * The WRITER produces deterministic archives (fixed mtime, owner 0, sorted entries) for first-party reference modules and hostile test fixtures.
 */
export interface TarEntry { name: string; type: "file" | "dir" | "symlink" | "hardlink" | "char" | "block" | "fifo" | "other"; mode: number; size: number; linkName: string; data: Buffer }
const TYPES: Record<string, TarEntry["type"]> = { "0": "file", "\0": "file", "5": "dir", "2": "symlink", "1": "hardlink", "3": "char", "4": "block", "6": "fifo" };
const str = (b: Buffer, o: number, n: number): string => { const s = b.subarray(o, o + n); const z = s.indexOf(0); return s.subarray(0, z < 0 ? n : z).toString("utf8"); };
const oct = (b: Buffer, o: number, n: number): number => { const s = str(b, o, n).trim(); return s === "" ? 0 : parseInt(s, 8); };
export class ArchiveError extends Error { constructor(readonly code: string) { super(code); this.name = "ArchiveError"; } }

/** Parses a .tar or .tar.gz buffer. Bounded: entries, total size and header sanity are checked while reading. */
export function readTar(input: Buffer, limits: { maxEntries: number; maxTotalBytes: number }): TarEntry[] {
  let buf = input;
  if (buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b) { try { buf = gunzipSync(buf, { maxOutputLength: limits.maxTotalBytes + 1_048_576 }); } catch { throw new ArchiveError("ARCHIVE_DECOMPRESS_FAILED"); } }
  const out: TarEntry[] = []; let off = 0, total = 0, longName: string | null = null, ended = false;
  while (off + 512 <= buf.length) {
    const h = buf.subarray(off, off + 512);
    if (h.every((x) => x === 0)) { ended = true; break; }
    let sum = 0; for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : (h[i] as number);
    if (sum !== oct(h, 148, 8)) throw new ArchiveError("ARCHIVE_BAD_CHECKSUM");
    const size = oct(h, 124, 12), flag = String.fromCharCode(h[156] as number); if (!Number.isSafeInteger(size) || size < 0) throw new ArchiveError("ARCHIVE_BAD_SIZE");
    const data = buf.subarray(off + 512, off + 512 + size); if (data.length !== size) throw new ArchiveError("ARCHIVE_TRUNCATED");
    off += 512 + Math.ceil(size / 512) * 512; total += size; if (total > limits.maxTotalBytes) throw new ArchiveError("ARCHIVE_TOO_LARGE");
    if (flag === "L") { longName = data.toString("utf8").replace(/\0+$/, ""); continue; } // GNU long name
    if (flag === "x" || flag === "g") { const m = /(?:^|\n)\d+ path=([^\n]*)\n/.exec(data.toString("utf8")); if (m) longName = m[1] as string; continue; } // pax path
    const prefix = str(h, 345, 155), name = longName ?? (prefix ? `${prefix}/${str(h, 0, 100)}` : str(h, 0, 100)); longName = null;
    out.push({ name, type: TYPES[flag] ?? "other", mode: oct(h, 100, 8), size, linkName: str(h, 157, 100), data: Buffer.from(data) });
    if (out.length > limits.maxEntries) throw new ArchiveError("ARCHIVE_TOO_MANY_ENTRIES");
  }
  if (!ended) throw new ArchiveError("ARCHIVE_TRUNCATED"); // no end-of-archive marker: the archive was cut short
  return out;
}

/** Deterministic ustar writer (regular files and directories only unless a test asks for a hostile entry type). */
export function writeTar(entries: Array<{ name: string; data?: Buffer | string; mode?: number; type?: "0" | "5" | "2" | "1" | "3"; linkName?: string }>): Buffer {
  const blocks: Buffer[] = [];
  for (const e of [...entries].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    const data = Buffer.from(e.data ?? ""), h = Buffer.alloc(512), type = e.type ?? (e.name.endsWith("/") ? "5" : "0");
    const nameBuf = Buffer.from(e.name); if (nameBuf.length > 100) throw new Error("name too long for the reference writer");
    nameBuf.copy(h, 0); h.write(((e.mode ?? (type === "5" ? 0o755 : 0o644)) & 0o7777).toString(8).padStart(7, "0") + "\0", 100, "ascii");
    h.write("0000000\0", 108, "ascii"); h.write("0000000\0", 116, "ascii"); h.write((type === "0" ? data.length : 0).toString(8).padStart(11, "0") + "\0", 124, "ascii"); h.write("00000000000\0", 136, "ascii");
    h.write("        ", 148, "ascii"); h.write(type, 156, "ascii"); if (e.linkName) Buffer.from(e.linkName).copy(h, 157); h.write("ustar\0", 257, "ascii"); h.write("00", 263, "ascii");
    let sum = 0; for (const x of h) sum += x; h.write(sum.toString(8).padStart(6, "0") + "\0 ", 148, "ascii");
    blocks.push(h); if (type === "0" && data.length) { blocks.push(data); blocks.push(Buffer.alloc((512 - (data.length % 512)) % 512)); }
  }
  blocks.push(Buffer.alloc(1024)); return Buffer.concat(blocks);
}
