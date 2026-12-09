import { after } from "next/server";
import { sql } from "@/lib/db";
import { ratTabellen } from "@/lib/invest/rat-schema";
import { getUser } from "@/lib/auth";
import { json } from "@/lib/live-api";
import { fondsZugang } from "@/lib/invest/fonds";
import { anstossen } from "@/lib/invest/rat";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Stand eines Rat-Laufs. Hängt eine Stufe, wird sie neu angestoßen; nach 25 Minuten gilt der Lauf als abgebrochen. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  await ratTabellen();
  const user = await getUser();
  if (!user) return json({ error: "Bitte einloggen." }, 401);
  if (!(await fondsZugang(user)).ok) return json({ error: "Nicht freigeschaltet." }, 403);
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return json({ error: "Unbekannt." }, 404);
  await sql`
    update invest_rat_runs set status = 'fehler', error = 'Der Lauf hat zu lange gedauert und wurde abgebrochen.', finished_at = now()
    where id = ${id} and status = 'laeuft' and created_at < now() - interval '25 minutes'`;
  const [r] = await sql<{ status: string; stufe: string; error: string; sekunden: number; haengt: boolean; origin: string }[]>`
    select status, stufe, error, extract(epoch from (coalesce(finished_at, now()) - created_at))::int as sekunden,
           (status = 'laeuft' and (lock_until is null or lock_until < now()) and updated_at < now() - interval '90 seconds') as haengt, origin
    from invest_rat_runs where id = ${id}`;
  if (!r) return json({ error: "Unbekannt." }, 404);
  if (r.haengt) after(() => anstossen(id, r.origin || new URL(req.url).origin));
  return json({ status: r.status, stufe: r.stufe, error: r.error, sekunden: r.sekunden });
}
