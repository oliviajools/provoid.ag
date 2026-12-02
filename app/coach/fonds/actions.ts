"use server";

import { revalidatePath } from "next/cache";
import { sql } from "@/lib/db";
import { requireCoach } from "@/lib/auth";

export async function fondsFreischalten(form: FormData) {
  await requireCoach();
  const id = String(form.get("group_id") ?? "");
  const enabled = form.get("enabled") === "on";
  const limit = Math.max(0, Math.min(200, Math.round(Number(form.get("limit") ?? 15)) || 0));
  await sql`update groups set inv_enabled = ${enabled}, inv_limit = ${limit} where id = ${id}`;
  revalidatePath("/coach/fonds");
}
