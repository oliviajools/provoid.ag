import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { darfVorschau, ladeProjekt } from "@/lib/werkstatt";
import { baueApp, sauberesDesign } from "@/lib/app-vorlagen";
import { mitStandard } from "@/lib/werkstatt-prompt";
import { AppVorschau } from "../../AppVorschau";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "App-Vorschau" };

/** Die App im Vollbild, auch auf dem Handy: für die Person selbst, ihre AG und Coaches, schon vor der Freigabe. */
export default async function Vorschau({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const p = await ladeProjekt(id);
  if (!p || !darfVorschau(user, p)) notFound();
  const d = sauberesDesign(p.app_design, p.name);
  const code = p.app_html ?? baueApp(d, { pitch: p.pitch, begruessung: mitStandard(p.felder).begruessung });
  return <AppVorschau id={p.id} code={code} slug={p.slug} titel={d.titel} farbe={d.farbe} vollbild />;
}
