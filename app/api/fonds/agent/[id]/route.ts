import { sql } from "@/lib/db";
import { getUser } from "@/lib/auth";
import { json } from "@/lib/live-api";
import { fondsZugang } from "@/lib/invest/fonds";

export const dynamic = "force-dynamic";

/** Stand eines Agent-Laufs. Hängt ein Lauf länger als sechs Minuten, gilt er als abgebrochen. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getUser();
  if (!user) return json({ error: "Bitte einloggen." }, 401);
  if (!(await fondsZugang(user)).ok) return json({ error: "Nicht freigeschaltet." }, 403);
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return json({ error: "Unbekannt." }, 404);
  await sql`
    update invest_runs set status = 'fehler', error = 'Der Lauf hat zu lange gedauert und wurde abgebrochen.', finished_at = now()
    where id = ${id} and status = 'laeuft' and created_at < now() - interval '6 minutes'`;
  const [r] = await sql<{ status: string; error: string; sekunden: number }[]>`
    select status, error, extract(epoch from (coalesce(finished_at, now()) - created_at))::int as sekunden
    from invest_runs where id = ${id}`;
  if (!r) return json({ error: "Unbekannt." }, 404);
  return json(r);
}
