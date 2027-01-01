"use server";

import { revalidatePath } from "next/cache";
import { sql } from "@/lib/db";
import { requireCoach } from "@/lib/auth";

/** Freigeben (online stellen), offline nehmen oder „Änderung gesehen“ markieren */
export async function freigabe(form: FormData) {
  await requireCoach();
  const id = String(form.get("id") ?? "");
  const was = String(form.get("was") ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(id)) return;
  if (was === "freigeben") await sql`update projekte set status = 'live', freigabe_at = now(), geaendert_nach_freigabe = false where id = ${id}`;
  if (was === "offline") await sql`update projekte set status = 'entwurf', freigabe_at = null where id = ${id}`;
  if (was === "gesehen") await sql`update projekte set geaendert_nach_freigabe = false where id = ${id}`;
  revalidatePath("/coach/werkstatt");
}
