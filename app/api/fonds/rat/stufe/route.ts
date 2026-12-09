import { after } from "next/server";
import { json } from "@/lib/live-api";
import { stufeAusfuehren } from "@/lib/invest/rat";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Intern: führt die nächste Stufe eines Rat-Laufs aus. Nur mit CRON_SECRET aufrufbar. */
export async function POST(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return json({ error: "nicht erlaubt" }, 401);
  const body = await req.json().catch(() => null) as { id?: string } | null;
  const id = body?.id ?? "";
  if (!/^[0-9a-f-]{36}$/.test(id)) return json({ error: "unbekannt" }, 400);
  after(() => stufeAusfuehren(id));
  return json({ ok: true }, 202);
}
