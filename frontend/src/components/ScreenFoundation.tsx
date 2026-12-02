// Phase C (FE-16): the old ScreenFoundation placeholder ("built in Stage …") was removed: every registry screen has its real component, and an unmapped path is a 404.
import type { Role } from "@twins/api-contracts";
import type { Screen } from "@/nav/registry";
import { Banner, PageHead, Panel } from "@/ui/primitives";
import { EmptyArt } from "@/ui/art";

/** Shown when the role may not view a screen. For an ADMIN on a private screen this mirrors the backend, which answers 404 to an administrator. */
export function BlockedPanel({ role, screen }: { role: Role; screen: Screen }) {
  return (
    <>
      <PageHead title={role === "ADMIN" ? "Not available to administrators" : "Not available to you"} />
      <Panel className="blocked">
        <EmptyArt kind="shield" />
        <p className="m-0">{role === "ADMIN" ? "Trader areas belong to each trader and are not available to administrators. This is by design: the backend answers “not found” to an administrator." : "This area is for administrators."}</p>
        <p className="small muted m-0 mt-2.5">{screen.title}</p>
      </Panel>
      <div className="mt-3.5"><Banner tone="info" label="Why">Access is decided by the backend on every request; this page only explains it.</Banner></div>
    </>
  );
}
