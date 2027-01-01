import "server-only";
import { z } from "zod";
import { json } from "./live-api";
import { websucheGesperrt } from "./invest/ki-fehler";
import type { Projekt } from "./werkstatt";
import { APP_HINWEIS, FOTO } from "./werkstatt-prompt";

/* Gemeinsamer KI-Teil der Werkstatt: Chat auf ag.provoid.de und die KI der fertigen Apps auf apps.provoid.de. */

const MAX_VERLAUF = 24;
const BILD_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
export const kiBody = z.object({
  messages: z.array(z.object({
    role: z.enum(["user", "assistant"]),
    content: z.string().max(4000),
    bild: z.string().max(2_500_000).regex(BILD_RE).optional(),
  })).min(1).max(200),
});


type Block = { type: "text"; text: string } | { type: "image"; source: { type: "base64"; media_type: string; data: string } };
export type KiNachricht = { role: "user" | "assistant"; content: string | Block[] };

/** Liest die Anfrage und baut die Nachrichten. Gibt eine Fehler-Response zurück, wenn etwas nicht passt. */
export async function leseNachrichten(req: Request): Promise<KiNachricht[] | Response> {
  const parsed = kiBody.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: "Ungültige Anfrage. Ist das Foto vielleicht zu groß?" }, 400);
  const messages: KiNachricht[] = [];
  for (const m of parsed.data.messages.slice(-MAX_VERLAUF)) {
    const text = m.content.trim();
    if (m.bild && m.role === "user") {
      const [kopf, data] = m.bild.split(",");
      messages.push({ role: "user", content: [
        { type: "image", source: { type: "base64", media_type: kopf.slice(5, kopf.indexOf(";")), data } },
        { type: "text", text: text || "Was siehst du auf dem Foto?" },
      ] });
    } else if (text) messages.push({ role: m.role, content: text });
  }
  while (messages.length && messages[0].role !== "user") messages.shift();
  if (!messages.length || messages[messages.length - 1].role !== "user") return json({ error: "Es fehlt eine Nachricht." }, 400);

  return messages;
}

/** Fragt Claude mit der Anweisung des Projekts und streamt nur den Text zurück (plus Quellen der Websuche). */
export async function streamKi(p: Projekt, messages: KiNachricht[], rest: number | null): Promise<Response> {
  // App-Hinweis (und Fotos für ältere Projekte) vor den Rahmen der AG setzen, damit der Rahmen am Ende steht
  const extra = [APP_HINWEIS, p.prompt.includes("Fotos:") ? "" : FOTO].filter(Boolean).join("\n\n") + "\n\n";
  const r = p.prompt.indexOf("Rahmen der KI-AG");
  const system = r > 0 ? p.prompt.slice(0, r) + extra + p.prompt.slice(r) : `${p.prompt}\n\n${extra}`;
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
      system,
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
