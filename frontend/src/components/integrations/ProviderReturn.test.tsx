// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { violations } from "@/test/axe";
import { ProviderReturn, providerReturnNavigation } from "./ProviderReturn";

/** The landing page a provider returns to. It calls no API and reads no storage: it replaces itself with the hub, carrying only the one-time code and the state. */
const STATE = "3eea23a4-ee5b-448c-9a31-6db351365fb8.AbCdEfGhIjKlMnOpQrStUvWxYz012345";
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); window.history.replaceState(null, "", "/"); });
describe("provider return page", () => {
  it("replaces itself with the hub once, carrying only the code and the state; it makes no request and touches no storage", async () => {
    const nav = vi.spyOn(providerReturnNavigation, "replace").mockImplementation(() => undefined), fetchSpy = vi.fn(); vi.stubGlobal("fetch", fetchSpy);
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    window.history.replaceState(null, "", `/provider-return?action=login&type=login&status=success&request_token=synthetic0001&state=${STATE}&next=https://evil.example`);
    const { container, rerender } = render(<ProviderReturn publicOrigin={window.location.origin} />);
    await waitFor(() => expect(nav).toHaveBeenCalledTimes(1));
    expect(nav).toHaveBeenCalledWith(`/integrations?request_token=synthetic0001&state=${STATE}`);
    rerender(<ProviderReturn publicOrigin={window.location.origin} />); expect(nav).toHaveBeenCalledTimes(1);
    expect(fetchSpy).not.toHaveBeenCalled(); expect(setItem).not.toHaveBeenCalled();
    expect(screen.getByTestId("provider-return").textContent).toBe("Returning to TWINS…"); expect(container.textContent).not.toContain("synthetic0001");
    expect(await violations(container)).toEqual([]);
  });
  it("reached on another host name it moves once to the configured public origin's landing page", async () => {
    const nav = vi.spyOn(providerReturnNavigation, "replace").mockImplementation(() => undefined);
    window.history.replaceState(null, "", `/provider-return?request_token=synthetic0001&state=${STATE}`);
    render(<ProviderReturn publicOrigin="http://twins-public.test:3300" />);
    await waitFor(() => expect(nav).toHaveBeenCalledWith(`http://twins-public.test:3300/provider-return?request_token=synthetic0001&state=${STATE}&hop=1`));
  });
  it("a second arrival on the wrong origin stops, says so, removes the code from the address and goes nowhere", async () => {
    const nav = vi.spyOn(providerReturnNavigation, "replace").mockImplementation(() => undefined);
    window.history.replaceState(null, "", `/provider-return?request_token=synthetic0001&state=${STATE}&hop=1`);
    render(<ProviderReturn publicOrigin="http://twins-public.test:3300" />);
    await waitFor(() => expect(screen.getByTestId("provider-return-stopped").textContent).toContain("not the address TWINS is used on"));
    expect(nav).not.toHaveBeenCalled(); expect(window.location.search).toBe("");
  });
});
