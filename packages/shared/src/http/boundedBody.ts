/**
 * R4 (security, response-size limits): reads a response body with a HARD byte cap. The previous adapters read the whole body and only then compared its length, so an oversized or endless
 * response was fully buffered before being refused. This refuses on a declared Content-Length above the cap before reading, and otherwise streams the body and cancels it as soon as the
 * running total passes the cap. The bytes are decoded as UTF-8 only after the cap holds.
 */
export type BoundedText = { ok: true; text: string; bytes: number } | { ok: false; reason: "too_large" | "read_failed" };

export async function readBoundedText(res: Response, maxBytes: number): Promise<BoundedText> {
  if (!Number.isInteger(maxBytes) || maxBytes < 1) throw new RangeError("maxBytes must be a positive integer");
  const declared = Number(res.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) { try { await res.body?.cancel(); } catch { /* already closed */ } return { ok: false, reason: "too_large" }; }
  if (!res.body) return { ok: true, text: "", bytes: 0 };
  const reader = res.body.getReader(), chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) { try { await reader.cancel(); } catch { /* ignore */ } return { ok: false, reason: "too_large" }; }
      chunks.push(value);
    }
  } catch { return { ok: false, reason: "read_failed" }; }
  const all = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.byteLength; }
  return { ok: true, text: new TextDecoder("utf-8").decode(all), bytes: total };
}
