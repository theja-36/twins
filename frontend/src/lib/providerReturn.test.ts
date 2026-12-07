import { describe, expect, it } from "vitest";
import { forwardQuery, providerReturnTarget } from "./providerReturn";

/** The provider-return landing page's only decisions: what it carries forward and where it goes. It must never carry anything but the one-time code and the state, and never go anywhere the request names. */
const STATE = "3eea23a4-ee5b-448c-9a31-6db351365fb8.AbCdEfGhIjKlMnOpQrStUvWxYz012345", PUB = "http://localhost:3300";
describe("forwardQuery", () => {
  it("carries the code and the state, and drops everything else the provider or anyone else added", () => {
    expect(forwardQuery(`?action=login&type=login&status=success&request_token=synthetic0001&state=${STATE}`)).toBe(`?request_token=synthetic0001&state=${STATE}`);
    expect(forwardQuery(`?code=synthetic0002&state=${STATE}&next=https://evil.example&signin=done&connection=x&reason=y&hop=1`)).toBe(`?code=synthetic0002&state=${STATE}`);
  });
  it("a code without a state is carried alone (the hub then refuses it as 'no state'); a malformed state is dropped", () => {
    expect(forwardQuery("?request_token=synthetic0001")).toBe("?request_token=synthetic0001");
    expect(forwardQuery("?request_token=synthetic0001&state=has%20space%3Cscript%3E")).toBe("?request_token=synthetic0001");
  });
  it("no code, or a malformed one, carries nothing at all", () => {
    for (const s of ["", "?", "?state=" + STATE, "?request_token=", "?request_token=abc", "?request_token=has%20space", "?request_token=%3Cscript%3E", `?request_token=${"a".repeat(129)}`, "?status=success", "?signin=done&connection=x"]) expect(forwardQuery(s), s).toBe("");
  });
});
describe("providerReturnTarget", () => {
  const q = `?status=success&request_token=synthetic0001&state=${STATE}`, fwd = `?request_token=synthetic0001&state=${STATE}`;
  it("on the public origin (or with none pinned) it goes to the hub's fixed path on the same origin, as a relative address", () => {
    expect(providerReturnTarget({ search: q, origin: PUB, publicOrigin: PUB })).toEqual({ kind: "hub", url: `/integrations${fwd}` });
    expect(providerReturnTarget({ search: q, origin: "http://127.0.0.1:3170", publicOrigin: null })).toEqual({ kind: "hub", url: `/integrations${fwd}` });
    expect(providerReturnTarget({ search: "", origin: PUB, publicOrigin: PUB })).toEqual({ kind: "hub", url: "/integrations" });
  });
  it("reached on another host name of the machine, it moves ONCE to the same landing path on the configured public origin", () => {
    expect(providerReturnTarget({ search: q, origin: "http://127.0.0.1:3300", publicOrigin: PUB })).toEqual({ kind: "public-origin", url: `${PUB}/provider-return${fwd}&hop=1` });
    expect(providerReturnTarget({ search: "", origin: "http://127.0.0.1:3300", publicOrigin: PUB })).toEqual({ kind: "public-origin", url: `${PUB}/provider-return?hop=1` });
  });
  it("never loops: a second arrival that is still not on the public origin stops", () => {
    expect(providerReturnTarget({ search: `${q}&hop=1`, origin: "http://127.0.0.1:3300", publicOrigin: PUB })).toEqual({ kind: "stop" });
    expect(providerReturnTarget({ search: `${fwd}&hop=1`, origin: PUB, publicOrigin: PUB })).toEqual({ kind: "hub", url: `/integrations${fwd}` }); // arrived: the marker is not carried on
  });
  it("is not an open redirect: no parameter can name the destination, and a malformed configured origin is ignored", () => {
    for (const evil of ["?next=https://evil.example", "?redirect=//evil.example", "?url=https%3A%2F%2Fevil.example&request_token=synthetic0001", "?publicOrigin=https://evil.example"]) {
      const t = providerReturnTarget({ search: evil, origin: PUB, publicOrigin: PUB }); expect(t.kind).toBe("hub"); expect((t as { url: string }).url.startsWith("/integrations")).toBe(true); expect((t as { url: string }).url).not.toContain("evil");
    }
    for (const bad of ["javascript:alert(1)", "https://evil.example/path", "//evil.example", "ftp://x.example", ""]) expect(providerReturnTarget({ search: q, origin: PUB, publicOrigin: bad }), bad).toEqual({ kind: "hub", url: `/integrations${fwd}` });
  });
});
