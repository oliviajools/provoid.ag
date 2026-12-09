import { json } from "@/lib/live-api";
import { testAnNutzer } from "@/lib/push";
import { pruefen } from "@/lib/push-route";

export const dynamic = "force-dynamic";

/** Testnachricht an die eigenen Geräte */
export async function POST(req: Request) {
  const r = await pruefen(req);
  if ("error" in r) return r.error;
  const n = await testAnNutzer(r.user.id);
  if (n === 0) return json({ error: "Kein Gerät erreicht. Schalte die Benachrichtigungen aus und wieder ein." }, 404);
  return json({ ok: true, geraete: n });
}
