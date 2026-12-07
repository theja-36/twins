/**
 * Stage 10.10 D-03 regression (automated in Stage 10.11): the marketplace runner must never exit silently. A missing REDIS_URL (required by the shared configuration loader) or DATABASE_URL is reported
 * in plain text with exit code 1; an invalid runner id or lease is refused with exit code 2. No database or container runtime is touched (the configuration fails before any connection).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runRunner } from "../../../scripts/ops/marketplace-runner";

let saved: string | undefined;
beforeEach(() => { saved = process.env["REDIS_URL"]; });
afterEach(() => { if (saved === undefined) delete process.env["REDIS_URL"]; else process.env["REDIS_URL"] = saved; });

describe("marketplace runner start-up errors are reported, never silent", () => {
  it("missing REDIS_URL: exit 1 with the reason", async () => {
    delete process.env["REDIS_URL"]; const lines: string[] = [];
    const code = await runRunner(["--preflight"], { DATABASE_URL: "postgresql://nobody@127.0.0.1:1/none", LIVE_TRADING: "false" }, (l) => lines.push(l));
    expect(code).toBe(1); expect(lines.join("\n")).toMatch(/runner failed to start: REDIS_URL is required/);
  });
  it("missing DATABASE_URL: exit 1 with the reason", async () => {
    const lines: string[] = []; expect(await runRunner([], {}, (l) => lines.push(l))).toBe(1); expect(lines).toEqual(["DATABASE_URL is not set"]);
  });
  it("invalid runner id or lease: exit 2 with the reason", async () => {
    const l1: string[] = [], l2: string[] = [];
    expect(await runRunner([], { DATABASE_URL: "postgresql://x@127.0.0.1:1/none", TWINS_MARKETPLACE_RUNNER_ID: "bad id; rm -rf" }, (l) => l1.push(l))).toBe(2); expect(l1[0]).toMatch(/invalid TWINS_MARKETPLACE_RUNNER_ID/);
    expect(await runRunner([], { DATABASE_URL: "postgresql://x@127.0.0.1:1/none", TWINS_MARKETPLACE_LEASE_SECONDS: "5" }, (l) => l2.push(l))).toBe(2); expect(l2[0]).toMatch(/LEASE_SECONDS/);
  });
});
