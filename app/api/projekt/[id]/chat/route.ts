import { getUser } from "@/lib/auth";
import { json } from "@/lib/live-api";
import { einstellungen, zaehle } from "@/lib/denkpartner";
import { darfVorschau, ladeProjekt, zaehleOeffentlich, TAGESLIMIT_OEFFENTLICH } from "@/lib/werkstatt";
import { leseNachrichten, streamKi } from "@/lib/werkstatt-ki";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Chat mit einem Werkstatt-Projekt. Vor der Freigabe nur für Besitzer, die eigene AG und Coaches (gezählt über das
 * Wochenlimit der Person), nach der Freigabe für alle mit Link (gezählt pro Projekt und Tag). Gespeichert wird nichts.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const origin = req.headers.get("origin");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? new URL(req.url).host;
  if (origin) {
    let oh = "?"; try { oh = new URL(origin).host; } catch { /* ungültig */ }
    if (oh !== host && origin !== process.env.APP_ORIGIN) return json({ error: "Nicht erlaubt." }, 403);
  }
  const { id } = await params;
  const p = await ladeProjekt(id);
  if (!p) return json({ error: "Dieses Projekt gibt es nicht mehr." }, 404);
  const user = await getUser();
  const vorschau = darfVorschau(user, p) && !user?.must_change_password;
  if (!vorschau && p.status !== "live") return json({ error: "Dieses Projekt ist noch nicht veröffentlicht." }, 403);
  if (!process.env.ANTHROPIC_API_KEY) return json({ error: "Der KI-Dienst ist noch nicht eingerichtet." }, 503);

  const messages = await leseNachrichten(req);
  if (messages instanceof Response) return messages;

  // Zählen: Wer in der AG testet, verbraucht sein Wochenlimit. Besucher verbrauchen das Tageslimit des Projekts.
  let rest: number | null = null;
  if (vorschau && user) {
    const { enabled, limit } = await einstellungen(user);
    if (!enabled && user.role !== "coach") return json({ error: "Die Werkstatt ist für deine AG gerade ausgeschaltet." }, 403);
    const n = limit > 0 ? await zaehle(user.id, limit) : null;
    if (n === null) return json({ error: "Deine Nachrichten für diese Woche sind aufgebraucht. Am Montag geht es weiter." }, 429);
    rest = Math.max(0, limit - n);
  } else {
    const n = await zaehleOeffentlich(p.id);
    if (n === null) return json({ error: `${p.name} hat für heute genug geredet. Morgen geht es weiter.` }, 429);
    rest = Math.max(0, TAGESLIMIT_OEFFENTLICH - n);
  }

  return streamKi(p, messages, rest);
}
