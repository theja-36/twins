import { describe, expect, it } from "vitest";
import { checkCredentialShape, main } from "../../../scripts/ops/offhost-backup";

const R2 = "https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com";
const ID = "0123456789abcdef0123456789abcdef";
const SECRET = "0123456789abcdef".repeat(4);

describe("S3 credential shape check (a damaged copy/paste fails before any request, without revealing the value)", () => {
  it("accepts a well-formed R2 pair", () => {
    expect(() => checkCredentialShape(R2, ID, SECRET)).not.toThrow();
  });

  it("refuses an R2 secret with one trailing character, a trailing space or upper case, and never names the value", () => {
    for (const bad of [`${SECRET}.`, `${SECRET} `, SECRET.toUpperCase(), SECRET.slice(0, 63)]) {
      let message = "";
      try { checkCredentialShape(R2, ID, bad); } catch (e) { message = (e as Error).message; }
      expect(message).toMatch(/TWINS_BACKUP_S3_SECRET_ACCESS_KEY does not have the Cloudflare R2 shape/);
      expect(message).not.toContain(SECRET.slice(0, 16));
      expect(message).not.toMatch(/\b6[345]\b(?! lowercase)/); // no observed length
    }
  });

  it("refuses a malformed R2 access key id", () => {
    expect(() => checkCredentialShape(R2, `${ID}x`, SECRET)).toThrow(/ACCESS_KEY_ID does not have the Cloudflare R2 shape/);
  });

  it("other providers: rejects whitespace and quotes only", () => {
    expect(() => checkCredentialShape("https://s3.example.com", "AKIDEXAMPLE", "abc/DEF+ghi=")).not.toThrow();
    expect(() => checkCredentialShape("https://s3.example.com", "AKIDEXAMPLE", "abc ")).toThrow(/whitespace, quotes/);
    expect(() => checkCredentialShape("https://s3.example.com", "\"AKID\"", "abc")).toThrow(/whitespace, quotes/);
  });

  it("the CLI exits 2 (configuration error) on a damaged R2 secret and does not print it", async () => {
    const lines: string[] = [];
    const bad = `${SECRET}.`;
    const code = await main(["verify"], { TWINS_BACKUP_S3_ENDPOINT: R2, TWINS_BACKUP_S3_BUCKET: "b", TWINS_BACKUP_S3_ACCESS_KEY_ID: ID, TWINS_BACKUP_S3_SECRET_ACCESS_KEY: bad }, (l) => lines.push(l));
    expect(code).toBe(2);
    expect(lines.join("\n")).not.toContain(SECRET.slice(0, 16));
  });
});
