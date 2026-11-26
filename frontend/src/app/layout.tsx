import type { Metadata, Viewport } from "next";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import { headers } from "next/headers";
import { Providers } from "@/components/Providers";
import "@/styles/globals.css";

// Design system v5: Geist for the interface, headings and figures (tabular numerals), Geist Mono only for identifiers, codes and provenance tags. Both are bundled by the
// `geist` package (SIL Open Font License 1.1) and self-hosted through next/font/local at build time: no request leaves the browser for a font.
export const metadata: Metadata = { title: { default: "TWINS", template: "%s · TWINS" }, description: "TWINS Research Desk: private paper-trading research platform.", robots: { index: false, follow: false } };
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#ffffff" };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // reading the request headers keeps every page rendered per request, so Next applies the per-request CSP nonce (middleware) to its own scripts
  await headers();
  return (
    <html lang="en" className={`${GeistSans.variable} ${GeistMono.variable}`}>
      <body><Providers>{children}</Providers></body>
    </html>
  );
}
