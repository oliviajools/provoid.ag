import { z } from "zod";
import { sql } from "@/lib/db";
import { json } from "@/lib/live-api";
import { pruefen } from "@/lib/push-route";

export const dynamic = "force-dynamic";

const abo = z.object({
  endpoint: z.string().url().max(1000).refine((u) => u.startsWith("https://"), "Ungültiger Endpunkt."),
  keys: z.object({ p256dh: z.string().min(20).max(200), auth: z.string().min(8).max(100) }),
});

/** Gerät anmelden */
export async function POST(req: Request) {
  const r = await pruefen(req);
  if ("error" in r) return r.error;
  const p = abo.safeParse(await req.json().catch(() => null));
  if (!p.success) return json({ error: "Ungültige Anmeldung." }, 400);
  await sql`
    insert into push_subscriptions (endpoint, user_id, p256dh, auth)
    values (${p.data.endpoint}, ${r.user.id}, ${p.data.keys.p256dh}, ${p.data.keys.auth})
    on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth`;
  return json({ ok: true });
}

/** Gerät abmelden */
export async function DELETE(req: Request) {
  const r = await pruefen(req);
  if ("error" in r) return r.error;
  const b = (await req.json().catch(() => null)) as { endpoint?: unknown } | null;
  if (typeof b?.endpoint !== "string") return json({ error: "Ungültige Anfrage." }, 400);
  await sql`delete from push_subscriptions where endpoint = ${b.endpoint} and user_id = ${r.user.id}`;
  return json({ ok: true });
}
