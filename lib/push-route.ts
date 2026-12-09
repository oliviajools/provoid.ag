import "server-only";
import { getUser, type User } from "@/lib/auth";
import { json } from "@/lib/live-api";
import { fondsZugang } from "@/lib/invest/fonds";
import { pushTabellen, vapidPublic } from "@/lib/push";

/** Gemeinsame Prüfung: gleiche Herkunft, eingeloggt, AG-Fonds freigeschaltet. */
export async function pruefen(req: Request): Promise<{ user: User } | { error: Response }> {
  const origin = req.headers.get("origin");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? new URL(req.url).host;
  if (origin) {
    let oh = "?"; try { oh = new URL(origin).host; } catch { /* ungültig */ }
    if (oh !== host && origin !== process.env.APP_ORIGIN) return { error: json({ error: "Nicht erlaubt." }, 403) };
  }
  const user = await getUser();
  if (!user) return { error: json({ error: "Bitte einloggen." }, 401) };
  if (!(await fondsZugang(user)).ok) return { error: json({ error: "Der AG-Fonds ist für deine AG nicht freigeschaltet." }, 403) };
  if (!vapidPublic() || !process.env.VAPID_PRIVATE_KEY) return { error: json({ error: "Benachrichtigungen sind noch nicht eingerichtet." }, 503) };
  await pushTabellen();
  return { user };
}

