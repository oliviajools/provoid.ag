import { z } from "zod";
import { getUser } from "@/lib/auth";
import { json } from "@/lib/live-api";
import { einstellungen, zaehle } from "@/lib/denkpartner";
import { darfVorschau, ladeProjekt, zaehleOeffentlich, TAGESLIMIT_OEFFENTLICH } from "@/lib/werkstatt";
import { websucheGesperrt } from "@/lib/invest/ki-fehler";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_VERLAUF = 24;
const BILD_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
const body = z.object({
  messages: z.array(z.object({
    role: z.enum(["user", "assistant"]),
    content: z.string().max(4000),
    bild: z.string().max(2_500_000).regex(BILD_RE).optional(),
  })).min(1).max(200),
});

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

  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: "Ungültige Anfrage. Ist das Foto vielleicht zu groß?" }, 400);
  type Block = { type: "text"; text: string } | { type: "image"; source: { type: "base64"; media_type: string; data: string } };
  const messages: { role: "user" | "assistant"; content: string | Block[] }[] = [];
  for (const m of parsed.data.messages.slice(-MAX_VERLAUF)) {
    const text = m.content.trim();
    if (m.bild && m.role === "user" && p.bausteine.foto) {
      const [kopf, data] = m.bild.split(",");
      messages.push({ role: "user", content: [
        { type: "image", source: { type: "base64", media_type: kopf.slice(5, kopf.indexOf(";")), data } },
        { type: "text", text: text || "Was siehst du auf dem Foto?" },
      ] });
    } else if (text) messages.push({ role: m.role, content: text });
  }
  while (messages.length && messages[0].role !== "user") messages.shift();
  if (!messages.length || messages[messages.length - 1].role !== "user") return json({ error: "Es fehlt eine Nachricht." }, 400);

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

  const base = process.env.ANTHROPIC_BASE_URL ?? "https://api.anthropic.com";
  const anfrage = (mitSuche: boolean) => fetch(`${base}/v1/messages`, {
    method: "POST",
    signal: AbortSignal.timeout(55000),
    headers: {
      "content-type": "application/json",
      "x-api-key": (process.env.ANTHROPIC_API_KEY ?? "").trim(),
      "anthropic-version": "2023-06-01",
      ...(process.env.ANTHROPIC_WORKSPACE_ID ? { "anthropic-workspace-id": process.env.ANTHROPIC_WORKSPACE_ID.trim() } : {}),
    },
    body: JSON.stringify({
      model: (process.env.WERKSTATT_MODEL ?? process.env.DENKPARTNER_MODEL ?? process.env.ANTHROPIC_MODEL ?? "claude-sonnet-5").trim(),
      max_tokens: 1200,
      stream: true,
      system: p.prompt,
      messages,
      ...(mitSuche ? { tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 2, user_location: { type: "approximate", country: "DE", timezone: "Europe/Berlin" } }] } : {}),
    }),
  }).catch(() => null);

  let res = await anfrage(!!p.bausteine.websuche);
  if (res && !res.ok && p.bausteine.websuche) {
    const t = await res.text();
    if (websucheGesperrt(res.status, t)) res = await anfrage(false);
    else { console.error("Werkstatt: KI-Dienst", res.status, t.slice(0, 300)); res = null; }
  }
  if (!res || !res.ok || !res.body) {
    if (res) console.error("Werkstatt: KI-Dienst", res.status, (await res.text()).slice(0, 300));
    return json({ error: "Der KI-Dienst antwortet gerade nicht. Versuch es gleich noch einmal." }, 502);
  }

  // Server-Sent Events lesen und nur den Text weiterreichen. Während einer Websuche kommt ein kurzer Hinweis.
  const upstream = res.body.getReader();
  const dec = new TextDecoder();
  const enc = new TextEncoder();
  let buf = "";
  let sucheGemeldet = false;
  const quellen = new Map<string, string>(); // url -> Titel, aus den Zitaten der Websuche
  const stream = new ReadableStream<Uint8Array>({
    async pull(ctrl) {
      while (true) {
        const { done, value } = await upstream.read();
        if (done) {
          if (quellen.size) {
            const liste = [...quellen].slice(0, 6).map(([u, t]) => `• ${t ? `${t}: ` : ""}${u}`).join("\n");
            ctrl.enqueue(enc.encode(`\n\nQuellen:\n${liste}`));
          }
          ctrl.close(); return;
        }
        buf += dec.decode(value, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop() ?? "";
        let sent = false;
        for (const line of lines) {
          if (!line.startsWith("data:")) continue;
          try {
            const ev = JSON.parse(line.slice(5).trim());
            if (ev.type === "content_block_delta" && ev.delta?.type === "text_delta" && ev.delta.text) {
              ctrl.enqueue(enc.encode(ev.delta.text)); sent = true;
            } else if (ev.type === "content_block_delta" && ev.delta?.type === "citations_delta" && ev.delta.citation?.url) {
              const c = ev.delta.citation as { url: string; title?: string };
              if (/^https?:\/\//.test(c.url) && !quellen.has(c.url)) quellen.set(c.url, (c.title ?? "").replace(/\s+/g, " ").slice(0, 80));
            } else if (ev.type === "content_block_start" && ev.content_block?.type === "server_tool_use" && !sucheGemeldet) {
              sucheGemeldet = true; ctrl.enqueue(enc.encode("\n\n(sucht im Internet …)\n\n")); sent = true;
            } else if (ev.type === "error") {
              ctrl.enqueue(enc.encode("\n[Die Antwort wurde unterbrochen. Bitte noch einmal senden.]")); ctrl.close(); return;
            }
          } catch { /* unvollständige Zeile */ }
        }
        if (sent) return;
      }
    },
    cancel() { upstream.cancel().catch(() => {}); },
  });

  return new Response(stream, {
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no", "x-remaining": rest === null ? "" : String(rest) },
  });
}
