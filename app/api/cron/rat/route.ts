import { after, NextResponse } from "next/server";
import { sql } from "@/lib/db";
import { ratTabellen } from "@/lib/invest/rat-schema";
import { anstossen, kandidaten, laufAnlegen, MAX_WERTE } from "@/lib/invest/rat";
import { AGENT_IDS } from "@/lib/invest/rat-agenten";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// Wird von Vercel Cron einmal pro Woche aufgerufen (siehe vercel.json): der Rat tagt vor dem Team-Treffen
// über das ganze Depot und die Merkliste, mit allen Agenten.
export async function GET(req: Request) {
  await ratTabellen();
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "nicht erlaubt" }, { status: 401 });
  }
  if (!process.env.ANTHROPIC_API_KEY) return NextResponse.json({ ok: false, grund: "ANTHROPIC_API_KEY fehlt" });
  const [aktiv] = await sql`select 1 from groups where inv_enabled limit 1`;
  if (!aktiv) return NextResponse.json({ ok: false, grund: "AG-Fonds bei keiner AG freigeschaltet" });
  const werte = (await kandidaten()).slice(0, MAX_WERTE);
  if (!werte.length) return NextResponse.json({ ok: false, grund: "Depot und Merkliste sind leer" });
  const origin = process.env.APP_ORIGIN || new URL(req.url).origin;
  const id = await laufAnlegen({ werte, agenten: [...AGENT_IDS], origin, ausloeser: "woche", userId: null, groupId: null });
  after(() => anstossen(id, origin));
  return NextResponse.json({ ok: true, id, werte: werte.length });
}
