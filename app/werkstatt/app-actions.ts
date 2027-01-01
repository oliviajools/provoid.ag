"use server";

import { revalidatePath } from "next/cache";
import { sql } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { darfBearbeiten, ladeProjekt, speichereApp, MAX_HTML } from "@/lib/werkstatt";
import { sauberesDesign, type AppDesign } from "@/lib/app-vorlagen";

type Antwort = { ok: true } | { ok: false; fehler: string };

/** Code der App speichern (aus dem Baukasten mit Design, oder aus dem Code-Editor ohne) */
export async function appSpeichern(id: string, html: string, notiz: string, design?: Partial<AppDesign>): Promise<Antwort> {
  const user = await requireUser();
  const p = await ladeProjekt(id);
  if (!p || !darfBearbeiten(user, p)) return { ok: false, fehler: "Nicht erlaubt." };
  if (typeof html !== "string" || html.trim().length < 20) return { ok: false, fehler: "Der Code ist leer." };
  if (html.length > MAX_HTML) return { ok: false, fehler: "Die App ist zu groß. Nimm lieber etwas heraus." };
  await speichereApp(p, html, String(notiz ?? "").slice(0, 120), design ? sauberesDesign(design, p.name) : undefined);
  revalidatePath(`/werkstatt/${id}`);
  return { ok: true };
}

/** Eine frühere Fassung zurückholen (die aktuelle kommt dabei selbst in die Versionen) */
export async function versionHolen(id: string, versionId: number): Promise<Antwort> {
  const user = await requireUser();
  const p = await ladeProjekt(id);
  if (!p || !darfBearbeiten(user, p)) return { ok: false, fehler: "Nicht erlaubt." };
  const [v] = await sql<{ html: string; zeit: string }[]>`
    select html, to_char(created_at at time zone 'Europe/Berlin', 'DD.MM. HH24:MI') as zeit
    from projekt_versionen where id = ${Number(versionId)} and projekt_id = ${p.id}`;
  if (!v) return { ok: false, fehler: "Diese Fassung gibt es nicht mehr." };
  await speichereApp(p, v.html, `Zurückgeholt: Fassung vom ${v.zeit}`);
  revalidatePath(`/werkstatt/${id}`);
  return { ok: true };
}
