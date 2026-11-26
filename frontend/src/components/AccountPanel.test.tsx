// @vitest-environment jsdom
/**
 * The Account page says when its profile read fails (Trader ID, Admin ID and e-mail status absent) and offers a retry, instead of silently leaving them out; while loading it says so.
 * Hooks are mocked: nothing here reaches a server.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { USER } from "@/test/helpers";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }), usePathname: () => "/account" }));
const refetch = vi.fn();
let profile: { data?: unknown; isLoading: boolean; isError: boolean; refetch: () => void } = { isLoading: false, isError: false, refetch };
vi.mock("@/api/hooks", () => ({ useAccountProfile: () => profile, useSignOutOthers: () => ({ mutate: vi.fn(), isPending: false, isSuccess: false }), signOut: vi.fn(), useChangePassword: () => ({ mutate: vi.fn(), isPending: false }) }));
import { AccountPanel } from "./AccountPanel";

afterEach(cleanup);
const view = () => render(<QueryClientProvider client={new QueryClient()}><AccountPanel user={USER} /></QueryClientProvider>);

describe("Account page: the profile read", () => {
  it("while loading, says so", () => {
    profile = { isLoading: true, isError: false, refetch }; view();
    expect(screen.getByRole("status").textContent).toContain("Loading your Trader ID");
  });
  it("when it fails, says what is missing and offers a retry", () => {
    profile = { isLoading: false, isError: true, refetch }; view();
    expect(screen.getByTestId("account-profile-error").textContent).toContain("could not be loaded"); expect(screen.queryByTestId("account-trader-id")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" })); expect(refetch).toHaveBeenCalledTimes(1);
  });
  it("when it succeeds, shows the Trader ID and no failure note", () => {
    profile = { isLoading: false, isError: false, refetch, data: { traderId: "TRD-ABCD-EFGH", traderAdminId: "ADM-ABCD-EFGH", emailVerified: true, signIn: "ACCESS_CODE", superAdmin: false, adminId: null } }; view();
    expect(screen.getByTestId("account-trader-id").textContent).toBe("TRD-ABCD-EFGH"); expect(screen.queryByTestId("account-profile-error")).toBeNull();
  });
});
