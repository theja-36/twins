import type { Metadata, Viewport } from "next";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import { cookies, headers } from "next/headers";
import { Providers } from "@/shell/Providers";
import "@/styles/globals.css";
import { THEME_COOKIE, parseTheme } from "@/lib/theme";

// Rebuilt interface (5 Dec 2026): Geist for the interface, headings and figures (tabular numerals), Geist Mono only for identifiers, codes and provenance tags. Both are bundled by the
// `geist` package (SIL Open Font License 1.1) and self-hosted through next/font/local at build time: no request leaves the browser for a font.
export const metadata: Metadata = { title: { default: "TWINS", template: "%s · TWINS" }, description: "TWINS Research Desk: private paper-trading research platform.", robots: { index: false, follow: false } };
// the browser chrome colour follows the theme kept in the `twins_theme` cookie (lib/theme.ts)
export async function generateViewport(): Promise<Viewport> {
  const theme = parseTheme((await cookies()).get(THEME_COOKIE)?.value);
  return { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: theme === "dark" ? "#0b0b0c" : "#f7f7f8" };
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // reading the request headers keeps every page rendered per request, so Next applies the per-request CSP nonce (middleware) to its own scripts
  await headers();
  // the theme is chosen on the server from the cookie, so the first paint is already in it (no flash of the other theme on refresh)
  const theme = parseTheme((await cookies()).get(THEME_COOKIE)?.value);
  return (
    <html lang="en" data-theme={theme} className={`${GeistSans.variable} ${GeistMono.variable}`}>
      <body><Providers>{children}</Providers></body>
    </html>
  );
}
