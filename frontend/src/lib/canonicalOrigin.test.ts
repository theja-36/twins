import { describe, expect, it } from "vitest";
import { canonicalLoopbackUrl } from "./canonicalOrigin";

describe("canonicalLoopbackUrl (sign-in incident 22 Nov 2026: the right server at the wrong loopback name)", () => {
  const pinned = "http://localhost:3300";
  it("sends 127.0.0.1 and [::1] to the pinned localhost origin, keeping path and query", () => {
    expect(canonicalLoopbackUrl("/login?as=admin", "127.0.0.1:3300", pinned)).toBe("http://localhost:3300/login?as=admin");
    expect(canonicalLoopbackUrl("/admin/traders", "[::1]:3300", pinned)).toBe("http://localhost:3300/admin/traders");
    expect(canonicalLoopbackUrl("/", "127.0.0.1:3300", `${pinned}/`)).toBe("http://localhost:3300/");
  });
  it("changes nothing when the host already matches", () => {
    expect(canonicalLoopbackUrl("/login", "localhost:3300", pinned)).toBeNull();
    expect(canonicalLoopbackUrl("/login", "127.0.0.1:3100", "http://127.0.0.1:3100")).toBeNull();
  });
  it("never targets an origin pinned to 127.0.0.1 (Next rewrites a loopback redirect to localhost, so it would loop): the e2e harness is left alone", () => {
    expect(canonicalLoopbackUrl("/login", "localhost:3100", "http://127.0.0.1:3100")).toBeNull();
    expect(canonicalLoopbackUrl("/login", "[::1]:3100", "http://127.0.0.1:3100")).toBeNull();
  });
  it("never redirects a non-loopback host, another port, or a deployment's real name", () => {
    expect(canonicalLoopbackUrl("/login", "evil.example:3300", pinned)).toBeNull();
    expect(canonicalLoopbackUrl("/login", "127.0.0.1:3301", pinned)).toBeNull();
    expect(canonicalLoopbackUrl("/login", "127.0.0.1", pinned)).toBeNull();
    expect(canonicalLoopbackUrl("/login", "twins.example.com", "https://twins.example.com")).toBeNull();
    expect(canonicalLoopbackUrl("/login", "127.0.0.1:443", "https://twins.example.com")).toBeNull();
  });
  it("is inert without a usable origin, host or path (never an open redirect)", () => {
    expect(canonicalLoopbackUrl("/login", "127.0.0.1:3300", undefined)).toBeNull();
    expect(canonicalLoopbackUrl("/login", "127.0.0.1:3300", null)).toBeNull();
    expect(canonicalLoopbackUrl("/login", null, pinned)).toBeNull();
    expect(canonicalLoopbackUrl("//evil.example/x", "127.0.0.1:3300", pinned)).toBeNull();
    expect(canonicalLoopbackUrl("login", "127.0.0.1:3300", pinned)).toBeNull();
    expect(canonicalLoopbackUrl("/login", "127.0.0.1:3300", "not an origin")).toBeNull();
    expect(canonicalLoopbackUrl("/login", "127.0.0.1:3300", "http://localhost:3300/app")).toBeNull();
    expect(canonicalLoopbackUrl("/login", "127.0.0.1:3300 evil", pinned)).toBeNull();
    expect(canonicalLoopbackUrl("/login", "127.0.0.1:3300/x", pinned)).toBeNull();
    expect(canonicalLoopbackUrl("/login", "user@127.0.0.1:3300", pinned)).toBeNull();
  });
});
