import { after } from "next/server";
import { sql } from "@/lib/db";
import { ratTabellen } from "@/lib/invest/rat-schema";
import { getUser } from "@/lib/auth";
import { json } from "@/lib/live-api";
import { fondsZugang } from "@/lib/invest/fonds";
import { anstossen, kandidaten, laufAnlegen, RAT_LIMIT as LIMIT, ratLaeufeDieseWoche, startEingabe } from "@/lib/invest/rat";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Startet den Agenten-Rat. Die Stufen laufen danach im Hintergrund, die Seite fragt den Stand ab. */
export async function POST(req: Request) {
  await ratTabellen();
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

  const p = startEingabe.safeParse(await req.json().catch(() => null));
  if (!p.success) return json({ error: p.error.issues[0]?.message ?? "Ungültige Anfrage." }, 400);

  const [laeuft] = await sql`select 1 from invest_rat_runs where status = 'laeuft' and updated_at > now() - interval '12 minutes' limit 1`;
  if (laeuft) return json({ error: "Der Rat tagt gerade schon. Wartet, bis der Lauf fertig ist." }, 409);
  if (user.role !== "coach" && (await ratLaeufeDieseWoche(user.group_id)) >= LIMIT)
    return json({ error: `Eure ${LIMIT} Rat-Läufe für diese Woche sind aufgebraucht. Am Montag geht es weiter.` }, 429);

  const alle = await kandidaten();
  const werte = p.data.werte.map((k) => alle.find((c) => c.key === k)).filter((c): c is NonNullable<typeof c> => !!c);
  if (!werte.length) return json({ error: "Die gewählten Werte stehen weder im Depot noch auf der Merkliste." }, 400);

  const proto = req.headers.get("x-forwarded-proto") ?? new URL(req.url).protocol.replace(":", "");
  const id = await laufAnlegen({
    werte, agenten: p.data.agenten, origin: `${proto}://${host}`, ausloeser: "knopf", userId: user.id, groupId: user.group_id,
  });
  after(() => anstossen(id, `${proto}://${host}`));
  return json({ id }, 202);
}
