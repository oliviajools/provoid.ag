"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { sql } from "@/lib/db";
import { requireFonds } from "@/lib/invest/fonds";

/** Kurssymbol eines Werts von Hand setzen, wenn die automatische Suche danebenliegt (z. B. SAP.DEX statt SAP). */
export async function symbolSetzen(form: FormData) {
  await requireFonds();
  const key = String(form.get("key") ?? "").trim().slice(0, 80);
  const name = String(form.get("name") ?? "").trim().slice(0, 120);
  const symbol = String(form.get("symbol") ?? "").trim().toUpperCase();
  const back = "/fonds/rat#symbole";
  if (!key) redirect(`${back.split("#")[0]}?err=${encodeURIComponent("Unbekannter Wert.")}#symbole`);
  if (!symbol) {
    await sql`delete from invest_symbols where key = ${key}`;
  } else {
    if (!/^[A-Z0-9][A-Z0-9.\-]{0,19}$/.test(symbol)) redirect(`/fonds/rat?err=${encodeURIComponent("Das Symbol sieht ungültig aus. Beispiele: SAP.DEX, AAPL, ALV.DEX")}#symbole`);
    await sql`
      insert into invest_symbols (key, symbol, name, manual) values (${key}, ${symbol}, ${name}, true)
      on conflict (key) do update set symbol = excluded.symbol, manual = true, updated_at = now()`;
  }
  revalidatePath("/fonds/rat");
  redirect(`/fonds/rat?ok=${encodeURIComponent(symbol ? `Symbol für ${name || key} ist jetzt ${symbol}.` : `Symbol für ${name || key} wird beim nächsten Lauf neu gesucht.`)}#symbole`);
}
