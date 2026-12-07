/**
 * Phase C, security audit SE-18 (finding 13 of the step-45 review): a hand-started API must listen on loopback unless HOST is set explicitly (the staging compose sets HOST=0.0.0.0 inside its
 * private network). The start-up code is not importable without connecting, so the default is pinned on the source.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("SE-18: the API binds loopback by default", () => {
  it("the listen host defaults to 127.0.0.1 and is never a wildcard by default", () => {
    const src = readFileSync("apps/api/src/index.ts", "utf8");
    expect(src).toMatch(/const host = readEnv\("HOST"\) \?\? "127\.0\.0\.1";/);
    expect(src).toMatch(/await server\.listen\(\{ port, host \}\);/);
    expect(src).not.toMatch(/readEnv\("HOST"\) \?\? "0\.0\.0\.0"/);
  });
  it("the persistent local launcher also passes HOST=127.0.0.1 to the API", () => {
    expect(readFileSync("tools/local-persistent/twins-local.sh", "utf8")).toMatch(/export PORT="\$API_PORT" HOST=127\.0\.0\.1 /);
  });
});
