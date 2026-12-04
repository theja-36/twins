import { NextResponse, type NextRequest } from "next/server";
import { UI_COOKIE } from "@/lib/uiMode";

/** GET /ui-mode?to=terminal|classic : switches this browser's interface and returns to the page it came from (same-origin paths only). A display preference only. */
export function GET(req: NextRequest): NextResponse {
  const to = req.nextUrl.searchParams.get("to");
  const back = req.nextUrl.searchParams.get("back") ?? "/";
  const safeBack = /^\/(?!\/)[A-Za-z0-9/_-]*$/.test(back) ? back : "/";
  // the configured public origin, never the framework's request URL (Next reports "localhost" for 127.0.0.1, and the session cookie belongs to the origin the browser used)
  const res = NextResponse.redirect(new URL(safeBack, process.env["TWINS_PUBLIC_ORIGIN"] || req.nextUrl.origin), 303);
  if (to === "terminal" || to === "classic") res.cookies.set(UI_COOKIE, to, { path: "/", sameSite: "lax", maxAge: 60 * 60 * 24 * 365, httpOnly: false });
  return res;
}
