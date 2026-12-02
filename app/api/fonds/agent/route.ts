import { after } from "next/server";
import { sql } from "@/lib/db";
import { getUser } from "@/lib/auth";
import { json } from "@/lib/live-api";
import { fondsZugang, laufeDieseWoche } from "@/lib/invest/fonds";
import { eingabe, fuehreAus } from "@/lib/invest/agent";

export const dynamic = "force-dynamic";
// Websuche plus Antwort dauert oft ein bis drei Minuten. Der Lauf geht nach der Antwort im Hintergrund weiter.
export const maxDuration = 300;

/** Startet einen Agent-Lauf. Die Seite fragt danach alle paar Sekunden den Stand ab. */
export async function POST(req: Request) {
  const origin = req.headers.get("origin");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? new URL(req.url).host;
  if (origin) {
    let oh = "?"; try { oh = new URL(origin).host; } catch { /* ungültig */ }
    if (oh !== host && origin !== process.env.APP_ORIGIN) return json({ error: "Nicht erlaubt." }, 403);
  }
  const user = await getUser();
  if (!user) return json({ error: "Bitte einloggen." }, 401);
  const z = await fondsZugang(user);
  if (!z.ok) return json({ error: "Der AG-Fonds ist für deine AG nicht freigeschaltet." }, 403);
  if (!process.env.ANTHROPIC_API_KEY) return json({ error: "Der KI-Dienst ist noch nicht eingerichtet." }, 503);

  const p = eingabe.safeParse(await req.json().catch(() => null));
  if (!p.success) return json({ error: p.error.issues[0]?.message ?? "Ungültige Anfrage." }, 400);

  const [laeuft] = await sql`select 1 from invest_runs where status = 'laeuft' and created_at > now() - interval '6 minutes' limit 1`;
  if (laeuft) return json({ error: "Der Agent arbeitet gerade schon. Wartet, bis der Lauf fertig ist." }, 409);
  if (user.role !== "coach" && z.limit > 0 && (await laufeDieseWoche(user.group_id)) >= z.limit)
    return json({ error: `Eure ${z.limit} Läufe für diese Woche sind aufgebraucht. Am Montag geht es weiter.` }, 429);

  const [run] = await sql<{ id: string }[]>`
    insert into invest_runs (mode, input, user_id, group_id)
    values (${p.data.mode}, ${sql.json(p.data)}, ${user.id}, ${user.group_id})
    returning id`;
  after(() => fuehreAus(run.id, p.data));
  return json({ id: run.id }, 202);
}
