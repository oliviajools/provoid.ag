"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { sql } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { einstellungen } from "@/lib/denkpartner";
import { MAX_PROJEKTE, darfBearbeiten, ladeProjekt } from "@/lib/werkstatt";
import { FARBEN, FELDER, SLUG_RE, bauePrompt, mitStandard, type Felder } from "@/lib/werkstatt-prompt";

export type SaveState = { ok?: string; error?: string } | undefined;

export async function speichern(_: SaveState, form: FormData): Promise<SaveState> {
  const user = await requireUser();
  const { enabled } = await einstellungen(user);
  if (!enabled) return { error: "Die Werkstatt ist für deine AG gerade ausgeschaltet." };

  const meta = z.object({
    name: z.string().trim().min(2, "Gib deinem Projekt einen Namen.").max(40, "Der Name ist zu lang."),
    pitch: z.string().trim().min(10, "Schreib in einem Satz, wem dein Projekt wobei hilft.").max(240, "Der Satz ist zu lang."),
    slug: z.string().trim().toLowerCase().regex(SLUG_RE, "Die Adresse darf nur kleine Buchstaben, Zahlen und Bindestriche haben (3 bis 30 Zeichen)."),
    farbe: z.enum(FARBEN.map((f) => f.id) as [string, ...string[]]).catch("lila"),
  }).safeParse({ name: form.get("name") ?? "", pitch: form.get("pitch") ?? "", slug: form.get("slug") ?? "", farbe: form.get("farbe") ?? "lila" });
  if (!meta.success) return { error: meta.error.issues[0].message };

  const roh: Partial<Felder> = {};
  for (const f of FELDER) roh[f.id] = String(form.get(f.id) ?? "").replace(/\r\n/g, "\n").trim().slice(0, f.max);
  if ((roh.rolle ?? "").length < 10) return { error: "Beschreib in Baustein 01, wer deine KI ist und wie sie spricht." };
  const felder = mitStandard(roh);
  const bausteine = { websuche: form.get("websuche") === "on", foto: form.get("foto") === "on" };
  const prompt = bauePrompt(felder, meta.data, bausteine);

  const [belegt] = await sql<{ id: string }[]>`select id from projekte where slug = ${meta.data.slug}`;
  const id = String(form.get("id") ?? "");
  if (belegt && belegt.id !== id) return { error: `Die Adresse „${meta.data.slug}“ ist schon vergeben. Nimm eine andere.` };

  if (id) {
    const p = await ladeProjekt(id);
    if (!p || !darfBearbeiten(user, p)) return { error: "Dieses Projekt gibt es nicht mehr." };
    await sql`
      update projekte set name = ${meta.data.name}, pitch = ${meta.data.pitch}, slug = ${meta.data.slug}, farbe = ${meta.data.farbe},
        felder = ${sql.json(felder)}, bausteine = ${sql.json(bausteine)}, prompt = ${prompt}, updated_at = now(),
        geaendert_nach_freigabe = (status = 'live' and prompt <> ${prompt}) or geaendert_nach_freigabe
      where id = ${id}`;
    revalidatePath(`/werkstatt/${id}`);
    revalidatePath(`/p/${meta.data.slug}`);
    revalidatePath("/werkstatt");
    return { ok: "Gespeichert. Teste es gleich im Chat." };
  }

  const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from projekte where user_id = ${user.id}`;
  if (n >= MAX_PROJEKTE) return { error: `Du kannst höchstens ${MAX_PROJEKTE} Projekte anlegen. Lösch zuerst ein altes.` };
  const [neu] = await sql<{ id: string }[]>`
    insert into projekte (user_id, group_id, slug, name, pitch, farbe, felder, bausteine, prompt)
    values (${user.id}, ${user.group_id}, ${meta.data.slug}, ${meta.data.name}, ${meta.data.pitch}, ${meta.data.farbe},
            ${sql.json(felder)}, ${sql.json(bausteine)}, ${prompt})
    returning id`;
  revalidatePath("/werkstatt");
  redirect(`/werkstatt/${neu.id}?neu=1#testen`);
}

/** Veröffentlichen beantragen oder zurückziehen. Live geht ein Projekt erst nach Freigabe durch eine Coach. */
export async function veroeffentlichen(form: FormData) {
  const user = await requireUser();
  const id = String(form.get("id") ?? "");
  const was = String(form.get("was") ?? "");
  const p = await ladeProjekt(id);
  if (!p || !darfBearbeiten(user, p)) return;
  if (was === "beantragen" && p.status === "entwurf") await sql`update projekte set status = 'beantragt' where id = ${id}`;
  if (was === "zurueck") await sql`update projekte set status = 'entwurf', freigabe_at = null where id = ${id}`;
  revalidatePath(`/werkstatt/${id}`);
  revalidatePath(`/p/${p.slug}`);
}

export async function loeschen(form: FormData) {
  const user = await requireUser();
  await sql`delete from projekte where id = ${String(form.get("id"))} and user_id = ${user.id}`;
  revalidatePath("/werkstatt");
  redirect("/werkstatt");
}
