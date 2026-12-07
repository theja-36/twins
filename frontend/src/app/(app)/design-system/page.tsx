import { notFound } from "next/navigation";
import { loadConfig } from "@/bff/config";
import { Gallery } from "@/screens/shared/Gallery";

/** The component gallery: development and CI only. It is OFF unless TWINS_ENABLE_DESIGN_GALLERY=true (then 404). It requests no data. */
export const dynamic = "force-dynamic";
export default function DesignSystemPage() {
  let on = false;
  try { on = loadConfig().gallery; } catch { on = false; }
  if (!on) notFound();
  return <Gallery />;
}
