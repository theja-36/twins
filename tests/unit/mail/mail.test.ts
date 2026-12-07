/**
 * D36 e-mail delivery: message building (no header injection, one plain recipient), the transport configuration (off by default, outbox refused in production, SMTP settings validated), the
 * templates (links built only from the configured origin, secrets only in the fragment) and the hand-written SMTP client against a local fake server (plain loopback mode; the TLS modes use Node's
 * own TLS with certificate verification; they are exercised at the end of this file against a local TLS server with a throwaway certificate made by openssl).
 */
import { execFileSync } from "node:child_process";
import net from "node:net";
import tls from "node:tls";
import { mkdtempSync, readdirSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildMessage, checkMessage, loadMailTransport, MailConfigError, type MailMessage, type MailTransport } from "../../../apps/api/src/mail/transport";
import { createMailer } from "../../../apps/api/src/mail/notifier";
import { smtpSend, SmtpError } from "../../../apps/api/src/mail/smtp";

const FROM = "no-reply@twins.example";
describe("messages", () => {
  it("fixed headers, a base64 UTF-8 body, and nothing that can carry a second header or recipient", () => {
    const raw = buildMessage({ to: "a@example.com", subject: "Héllo", text: "line one\n.line two ₹" }, FROM, "TWINS");
    expect(raw).toMatch(/^From: TWINS <no-reply@twins\.example>\r\nTo: <a@example\.com>\r\nSubject: =\?UTF-8\?B\?/);
    expect(raw).toContain("Content-Transfer-Encoding: base64"); const body = raw.split("\r\n\r\n")[1]!.replace(/\r\n/g, "");
    expect(Buffer.from(body, "base64").toString("utf8")).toBe("line one\r\n.line two ₹");
    for (const m of [{ to: "a@example.com\r\nBcc: x@evil.example", subject: "s", text: "t" }, { to: "a@example.com, b@example.com", subject: "s", text: "t" }, { to: "a@example.com", subject: "s\r\nBcc: x@evil.example", text: "t" }, { to: "not-an-address", subject: "s", text: "t" }] as MailMessage[])
      expect(() => checkMessage(m, FROM)).toThrow(MailConfigError);
  });
});

describe("transport configuration", () => {
  it("is off by default; the outbox is refused in production; SMTP settings are validated; nothing falls back silently", () => {
    expect(loadMailTransport({})).toBeNull();
    expect(() => loadMailTransport({ TWINS_MAIL_TRANSPORT: "outbox", TWINS_MAIL_FROM: FROM, TWINS_MAIL_OUTBOX_DIR: "/tmp/x", APP_ENV: "production" })).toThrow(/refused in production/);
    expect(() => loadMailTransport({ TWINS_MAIL_TRANSPORT: "outbox", TWINS_MAIL_FROM: FROM, TWINS_MAIL_OUTBOX_DIR: "relative" })).toThrow(/absolute/);
    expect(() => loadMailTransport({ TWINS_MAIL_TRANSPORT: "smtp", TWINS_MAIL_FROM: FROM, TWINS_SMTP_HOST: "smtp.example.com", TWINS_SMTP_USER: "u" })).toThrow(/both/);
    expect(() => loadMailTransport({ TWINS_MAIL_TRANSPORT: "smtp", TWINS_MAIL_FROM: FROM, TWINS_SMTP_HOST: "smtp.example.com", TWINS_SMTP_SECURITY: "none" })).toThrow(/tls or starttls/);
    expect(() => loadMailTransport({ TWINS_MAIL_TRANSPORT: "carrier-pigeon", TWINS_MAIL_FROM: FROM })).toThrow(MailConfigError);
    expect(() => loadMailTransport({ TWINS_MAIL_TRANSPORT: "outbox", TWINS_MAIL_FROM: "bad", TWINS_MAIL_OUTBOX_DIR: "/tmp/x" })).toThrow(/plain e-mail/);
    expect(loadMailTransport({ TWINS_MAIL_TRANSPORT: "smtp", TWINS_MAIL_FROM: FROM, TWINS_SMTP_HOST: "smtp.example.com", TWINS_SMTP_PORT: "465" })?.kind).toBe("smtp");
  });
  it("the outbox writes one private file per message", async () => {
    const dir = join(mkdtempSync(join(tmpdir(), "twins-outbox-")), "box"), t = loadMailTransport({ TWINS_MAIL_TRANSPORT: "outbox", TWINS_MAIL_FROM: FROM, TWINS_MAIL_OUTBOX_DIR: dir })!;
    await t.send({ to: "a@example.com", subject: "One", text: "body" });
    const files = readdirSync(dir); expect(files).toHaveLength(1); expect(statSync(join(dir, files[0]!)).mode & 0o777).toBe(0o600); expect(statSync(dir).mode & 0o777).toBe(0o700);
    expect(readFileSync(join(dir, files[0]!), "utf8")).toContain("Subject: One");
  });
});

describe("templates", () => {
  const sent: MailMessage[] = [], memory: MailTransport = { kind: "outbox", async send(m) { sent.push(m); } };
  afterEach(() => { sent.length = 0; });
  it("links come only from the configured origin and carry their secret in the fragment", async () => {
    const m = createMailer(memory, "https://twins.example.com/ignored/path");
    await m.passwordReset("a@example.com", `twr_${"x".repeat(43)}`, { minutes: 30 });
    expect(sent[0]!.text).toContain(`https://twins.example.com/reset-password#token=twr_${"x".repeat(43)}`);
    await m.adminInvitation("new.admin@example.com", { expiresAt: new Date("2031-01-07T10:00:00Z") });
    expect(sent[1]!.text).toContain("https://twins.example.com/register#as=admin"); expect(sent[1]!.text).not.toMatch(/[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}/); // D45: a pre-authorization carries no secret: the person confirms their own e-mail with a code sent later
    await m.registrationCode("t@example.com", "042917", { minutes: 10 }); expect(sent[2]!.subject).toBe("Your TWINS verification code: 042917");
  });
  it("D43: the approval e-mail carries all three sign-in values; a reissue says the old code stopped working; a decline and a duplicate create nothing", async () => {
    const m = createMailer(memory, "https://twins.example.com");
    await m.traderCredentials("t@example.com", { name: "Asha", adminId: "ADM-7K2Q-9ZXM", traderId: "TRD-4K7Q-9ZXM", accessCode: "ABCD-EFGH-JKMN-PQRS-TVWX-YZ23", reissue: false });
    expect(sent[0]!.subject).toBe("Your TWINS trader account is approved");
    for (const v of ["Admin ID:     ADM-7K2Q-9ZXM", "Trader ID:    TRD-4K7Q-9ZXM", "Access Code:  ABCD-EFGH-JKMN-PQRS-TVWX-YZ23", "https://twins.example.com/login"]) expect(sent[0]!.text).toContain(v);
    await m.traderCredentials("t@example.com", { name: "Asha", adminId: "ADM-7K2Q-9ZXM", traderId: "TRD-4K7Q-9ZXM", accessCode: "ZZZZ-EFGH-JKMN-PQRS-TVWX-YZ23", reissue: true });
    expect(sent[1]!.subject).toBe("Your new TWINS Access Code"); expect(sent[1]!.text).toContain("The previous code no longer works");
    await m.requestDeclined("t@example.com", { kind: "TRADER" }); expect(sent[2]!.text).toContain("was not approved, so no account was created");
    await m.duplicateRequest("t@example.com"); expect(sent[3]!.text).toContain("nothing new was created");
    await m.adminAccountActive("a@example.com", { name: "", adminId: "ADM-7K2Q-9ZXM" }); expect(sent[4]!.text).toContain("Admin ID:  ADM-7K2Q-9ZXM");
    expect(m.transport).toBe("outbox"); // the caller reports a local outbox honestly: never as delivered to the inbox
    for (const x of sent) expect(x.text).toContain("No live trading is available.");
  });
});

describe("SMTP client (plain loopback test server)", () => {
  /** A minimal RFC 5321 server: records the transcript, can refuse one command. */
  async function server(o: { refuse?: string; tls?: boolean } = {}): Promise<{ port: number; lines: string[]; data: string[]; close: () => Promise<void> }> {
    const lines: string[] = [], data: string[] = [];
    const srv = net.createServer((s) => {
      let inData = false, buf = "", body = "";
      s.write("220 test ESMTP\r\n");
      s.on("data", (d) => {
        buf += d.toString("latin1"); let i: number;
        while ((i = buf.indexOf("\r\n")) >= 0) {
          const line = buf.slice(0, i); buf = buf.slice(i + 2);
          if (inData) { if (line === ".") { inData = false; data.push(body); body = ""; s.write("250 queued\r\n"); } else body += `${line}\r\n`; continue; }
          lines.push(line); const verb = line.split(/[ :]/)[0]!.toUpperCase();
          if (o.refuse && verb === o.refuse) { s.write("550 no\r\n"); continue; }
          if (verb === "EHLO") s.write(`250-test\r\n${o.tls ? "250-STARTTLS\r\n" : ""}250 8BITMIME\r\n`);
          else if (verb === "MAIL" || verb === "RCPT") s.write("250 ok\r\n");
          else if (verb === "DATA") { inData = true; s.write("354 go\r\n"); }
          else if (verb === "QUIT") { s.write("221 bye\r\n"); s.end(); }
          else s.write("502 no\r\n");
        }
      });
    });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
    return { port: (srv.address() as net.AddressInfo).port, lines, data, close: () => new Promise((r) => srv.close(() => r())) };
  }
  const cfg = (port: number, extra: Partial<Parameters<typeof smtpSend>[0]> = {}) => ({ host: "127.0.0.1", port, security: "starttls" as const, user: null, password: null, from: FROM, insecureLoopback: true, timeoutMs: 2000, ...extra });
  it("delivers one message to one recipient, dot-stuffed, and quits", async () => {
    const s = await server(); const raw = "Subject: x\r\n\r\n.starts with a dot\r\nend";
    await smtpSend(cfg(s.port), "a@example.com", raw); await s.close();
    expect(s.lines).toEqual(["EHLO twins.local", `MAIL FROM:<${FROM}>`, "RCPT TO:<a@example.com>", "DATA", "QUIT"]);
    expect(s.data[0]).toBe("Subject: x\r\n\r\n..starts with a dot\r\nend\r\n".replace("\r\n\r\n..", "\r\n\r\n.."));
  });
  it("names the refused step and code only; never sends credentials without TLS; plain mode only on loopback", async () => {
    const s = await server({ refuse: "RCPT" });
    await expect(smtpSend(cfg(s.port), "a@example.com", "x")).rejects.toMatchObject({ name: "SmtpError", step: "rcpt_to", code: 550 }); await s.close();
    await expect(smtpSend(cfg(1, { user: "u", password: "p" }), "a@example.com", "x")).rejects.toMatchObject({ step: "credentials_need_tls" });
    await expect(smtpSend(cfg(1, { host: "smtp.example.com" }), "a@example.com", "x")).rejects.toMatchObject({ step: "insecure_not_loopback" });
    const t = await server(); await expect(smtpSend(cfg(t.port, { insecureLoopback: false }), "a@example.com", "x")).rejects.toBeInstanceOf(SmtpError); await t.close(); // STARTTLS required but not offered
  });
});

describe("SMTP client over TLS (a local server with a throwaway certificate made by openssl)", () => {
  /** A minimal SMTP server: plain with STARTTLS, or implicit TLS. Records what it saw AFTER encryption began, and whether AUTH ever arrived in the clear. */
  let key = "", cert = "", other = "";
  const mk = (cn: string): { key: string; cert: string } => { const d = mkdtempSync(join(tmpdir(), "twins-smtp-tls-")); execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", join(d, "k.pem"), "-out", join(d, "c.pem"), "-subj", `/CN=${cn}`, "-days", "1", "-addext", `subjectAltName=DNS:${cn}`], { stdio: "ignore" }); return { key: readFileSync(join(d, "k.pem"), "utf8"), cert: readFileSync(join(d, "c.pem"), "utf8") }; };
  ({ key, cert } = mk("localhost")); other = mk("localhost").cert; // a second, untrusted certificate for the same name
  async function server(mode: "starttls" | "implicit", inject = false): Promise<{ port: number; secureLines: string[]; plainAuth: boolean; data: string[]; close: () => Promise<void> }> {
    const st = { secureLines: [] as string[], plainAuth: false, data: [] as string[] };
    const speak = (s: net.Socket, secure: boolean): void => {
      let buf = "", inData = false, body = "";
      const onData = (d: Buffer): void => {
        buf += d.toString("latin1"); let i: number;
        while ((i = buf.indexOf("\r\n")) >= 0) {
          const line = buf.slice(0, i); buf = buf.slice(i + 2);
          if (inData) { if (line === ".") { inData = false; st.data.push(body); body = ""; s.write("250 queued\r\n"); } else body += `${line}\r\n`; continue; }
          const verb = line.split(/[ :]/)[0]!.toUpperCase(); if (secure) st.secureLines.push(line); else if (verb === "AUTH") st.plainAuth = true;
          if (verb === "EHLO") s.write(secure ? "250-test\r\n250 AUTH PLAIN\r\n" : "250-test\r\n250 STARTTLS\r\n");
          else if (verb === "STARTTLS" && !secure) { s.off("data", onData); s.write(inject ? "220 go ahead\r\n250-test\r\n250 AUTH PLAIN\r\n235 ok\r\n" : "220 go ahead\r\n", () => { const t = new tls.TLSSocket(s, { isServer: true, key, cert }); speak(t as unknown as net.Socket, true); }); return; }
          else if (verb === "AUTH") s.write(secure ? "235 ok\r\n" : "530 tls first\r\n");
          else if (verb === "MAIL" || verb === "RCPT") s.write("250 ok\r\n");
          else if (verb === "DATA") { inData = true; s.write("354 go\r\n"); }
          else if (verb === "QUIT") { s.write("221 bye\r\n"); s.end(); }
          else s.write("502 no\r\n");
        }
      };
      s.on("data", onData); s.on("error", () => undefined);
    };
    const srv = mode === "implicit" ? tls.createServer({ key, cert }, (s) => { s.write("220 test ESMTP\r\n"); speak(s as unknown as net.Socket, true); }) : net.createServer((s) => { s.write("220 test ESMTP\r\n"); speak(s, false); });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
    return { port: (srv.address() as net.AddressInfo).port, ...st, get secureLines() { return st.secureLines; }, get plainAuth() { return st.plainAuth; }, get data() { return st.data; }, close: () => new Promise((r) => srv.close(() => r())) };
  }
  const tcfg = (port: number, security: "tls" | "starttls", ca: string) => ({ host: "localhost", port, security, user: "relay-user", password: "relay-pass", from: FROM, timeoutMs: 4000, ca });
  it("STARTTLS: upgrades with certificate verification BEFORE authenticating; credentials and the message travel only encrypted", async () => {
    const s = await server("starttls"); await smtpSend(tcfg(s.port, "starttls", cert), "a@example.com", "Subject: x\r\n\r\nhello"); await s.close();
    expect(s.plainAuth).toBe(false);
    expect(s.secureLines).toEqual(["EHLO twins.local", `AUTH PLAIN ${Buffer.from("\0relay-user\0relay-pass").toString("base64")}`, `MAIL FROM:<${FROM}>`, "RCPT TO:<a@example.com>", "DATA", "QUIT"]);
    expect(s.data[0]).toContain("hello");
  });
  it("implicit TLS (port 465 style) delivers; an untrusted certificate is refused before anything is sent", async () => {
    const s = await server("implicit"); await smtpSend(tcfg(s.port, "tls", cert), "a@example.com", "Subject: y\r\n\r\nworld"); expect(s.data[0]).toContain("world");
    const before = s.secureLines.length;
    await expect(smtpSend(tcfg(s.port, "tls", other), "a@example.com", "Subject: z\r\n\r\nno")).rejects.toBeInstanceOf(SmtpError); await s.close();
    expect(s.secureLines.length).toBe(before); // nothing reached the server over the unverified connection
    const t = await server("starttls"); await expect(smtpSend(tcfg(t.port, "starttls", other), "a@example.com", "x")).rejects.toMatchObject({ step: "tls_handshake" }); await t.close();
    expect(t.plainAuth).toBe(false);
  });
  it("STARTTLS reply injection: plaintext replies sent after the 220 are refused, never read as the encrypted session's replies (security review finding 10)", async () => {
    const s = await server("starttls", true);
    await expect(smtpSend(tcfg(s.port, "starttls", cert), "a@example.com", "Subject: x\r\n\r\ninjected")).rejects.toMatchObject({ step: "starttls_injection" }); await s.close();
    expect(s.plainAuth).toBe(false); expect(s.secureLines.some((l) => l.startsWith("AUTH"))).toBe(false); expect(s.data).toEqual([]);
  });
});
