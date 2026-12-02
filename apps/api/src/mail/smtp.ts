import net from "node:net";
import tls from "node:tls";

/**
 * A minimal SMTP submission client (RFC 5321, RFC 3207 STARTTLS, RFC 4954 AUTH PLAIN), written here so no new dependency is downloaded. It sends ONE message to ONE recipient and quits.
 *  - The connection is always encrypted before credentials or content travel: implicit TLS ("tls", port 465) or STARTTLS ("starttls", 587), with certificate verification on (Node's default CA store).
 *    The only exception is `insecureLoopback`, accepted solely for 127.0.0.1 / ::1 (a local relay or a test server), and it never sends credentials.
 *  - Every step has a timeout; any unexpected reply aborts with an error that names the step and the reply code only (never the server's text, the recipient or the credentials).
 */
export interface SmtpConfig { host: string; port: number; security: "tls" | "starttls"; user: string | null; password: string | null; from: string; heloName?: string; timeoutMs?: number; /** tests and local relays only */ insecureLoopback?: boolean; /** tests only: an extra trusted CA (PEM) */ ca?: string }
export class SmtpError extends Error { constructor(readonly step: string, readonly code: number | null) { super(`smtp ${step} failed${code === null ? "" : ` (${code})`}`); this.name = "SmtpError"; } }

type Sock = net.Socket | tls.TLSSocket;
const LOOPBACK = new Set(["127.0.0.1", "::1", "localhost"]);

/** Reads complete replies ("250-..." continuation lines, ending with "250 ..."). */
function replies(sock: Sock): { next: (step: string, timeoutMs: number) => Promise<{ code: number; lines: string[] }>; rebind: (s: Sock) => void } {
  let buf = "", waiting: ((r: { code: number; lines: string[] } | Error) => void) | null = null, current = sock;
  const queue: Array<{ code: number; lines: string[] } | Error> = [], lines: string[] = [];
  const onData = (d: Buffer): void => {
    buf += d.toString("latin1");
    if (buf.length > 65_536) { push(new SmtpError("reply_too_long", null)); return; }
    let i: number;
    while ((i = buf.indexOf("\r\n")) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 2); lines.push(line);
      if (/^\d{3} /.test(line) || /^\d{3}$/.test(line)) { push({ code: Number(line.slice(0, 3)), lines: lines.splice(0) }); }
    }
  };
  const onErr = (): void => push(new SmtpError("connection", null)), onClose = (): void => push(new SmtpError("connection_closed", null));
  function push(r: { code: number; lines: string[] } | Error): void { if (waiting) { const w = waiting; waiting = null; w(r); } else queue.push(r); }
  const attach = (s: Sock): void => { s.on("data", onData); s.on("error", onErr); s.on("close", onClose); };
  attach(sock);
  return {
    /* security review 2 Dec 2026 (finding 10): anything received before the TLS upgrade is plaintext an attacker could have injected, so it is refused, never kept as a post-TLS reply */
    rebind(s) { const injected = buf.length > 0 || lines.length > 0 || queue.some((q) => !(q instanceof Error)); current.off("data", onData); current.off("error", onErr); current.off("close", onClose); current = s; buf = ""; lines.length = 0; queue.length = 0; attach(s); if (injected) push(new SmtpError("starttls_injection", null)); },
    next(step, timeoutMs) {
      const q = queue.shift();
      if (q) return q instanceof Error ? Promise.reject(q) : Promise.resolve(q);
      return new Promise((resolve, reject) => {
        const t = setTimeout(() => { waiting = null; reject(new SmtpError(`${step}_timeout`, null)); }, timeoutMs);
        waiting = (r) => { clearTimeout(t); if (r instanceof Error) reject(r); else resolve(r); };
      });
    },
  };
}

export async function smtpSend(cfg: SmtpConfig, to: string, rawMessage: string): Promise<void> {
  const timeout = cfg.timeoutMs ?? 15_000, helo = cfg.heloName ?? "twins.local", loopbackPlain = cfg.insecureLoopback === true;
  if (loopbackPlain && !LOOPBACK.has(cfg.host)) throw new SmtpError("insecure_not_loopback", null);
  if (loopbackPlain && cfg.user !== null) throw new SmtpError("credentials_need_tls", null);
  const tlsOpts = (socket?: net.Socket): tls.ConnectionOptions => ({ ...(socket ? { socket } : { host: cfg.host, port: cfg.port }), servername: net.isIP(cfg.host) ? undefined as never : cfg.host, minVersion: "TLSv1.2", ...(cfg.ca ? { ca: cfg.ca } : {}) });
  let sock: Sock = loopbackPlain || cfg.security === "starttls" ? net.connect({ host: cfg.host, port: cfg.port }) : tls.connect(tlsOpts());
  sock.setTimeout(timeout, () => sock.destroy(new Error("timeout")));
  const r = replies(sock);
  const write = (line: string): void => { sock.write(`${line}\r\n`, "latin1"); };
  const expect = async (step: string, ok: number[]): Promise<{ code: number; lines: string[] }> => { const x = await r.next(step, timeout); if (!ok.includes(x.code)) throw new SmtpError(step, x.code); return x; };
  try {
    await expect("greeting", [220]);
    write(`EHLO ${helo}`); let ehlo = await expect("ehlo", [250]);
    if (!loopbackPlain && cfg.security === "starttls") {
      if (!ehlo.lines.some((l) => /^250[ -]STARTTLS\b/i.test(l))) throw new SmtpError("starttls_unsupported", null);
      write("STARTTLS"); await expect("starttls", [220]);
      const secure = tls.connect(tlsOpts(sock as net.Socket));
      await new Promise<void>((resolve, reject) => { secure.once("secureConnect", () => resolve()); secure.once("error", () => reject(new SmtpError("tls_handshake", null))); });
      sock = secure; sock.setTimeout(timeout, () => sock.destroy(new Error("timeout"))); r.rebind(sock);
      write(`EHLO ${helo}`); ehlo = await expect("ehlo_tls", [250]);
    }
    if (cfg.user !== null && cfg.password !== null) {
      if (!ehlo.lines.some((l) => /^250[ -]AUTH\b.*\bPLAIN\b/i.test(l))) throw new SmtpError("auth_plain_unsupported", null);
      write(`AUTH PLAIN ${Buffer.from(`\0${cfg.user}\0${cfg.password}`, "utf8").toString("base64")}`); await expect("auth", [235]);
    }
    write(`MAIL FROM:<${cfg.from}>`); await expect("mail_from", [250]);
    write(`RCPT TO:<${to}>`); await expect("rcpt_to", [250, 251]);
    write("DATA"); await expect("data", [354]);
    sock.write(`${rawMessage.replace(/\r\n\./g, "\r\n..").replace(/^\./, "..")}\r\n.\r\n`, "latin1"); // dot-stuffing (RFC 5321 4.5.2)
    await expect("message", [250]);
    write("QUIT"); await r.next("quit", timeout).catch(() => undefined);
  } finally {
    sock.destroy();
  }
}
