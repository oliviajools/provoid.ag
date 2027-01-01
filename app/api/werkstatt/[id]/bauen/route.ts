import { z } from "zod";
import { getUser } from "@/lib/auth";
import { json } from "@/lib/live-api";
import { einstellungen } from "@/lib/denkpartner";
import { darfBearbeiten, ladeProjekt, speichereApp, zaehleBau, BAULIMIT, MAX_HTML } from "@/lib/werkstatt";
import { bauSystem, wendeAn } from "@/lib/app-bauer";
import { baueApp, sauberesDesign } from "@/lib/app-vorlagen";
import { mitStandard } from "@/lib/werkstatt-prompt";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const body = z.object({
  wunsch: z.string().trim().min(2).max(1500),
  verlauf: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(2000) })).max(12).default([]),
});

/**
 * App-Bauer-KI: nimmt einen Wunsch, ändert den Code der App und speichert die neue Fassung.
 * Antwort als Text-Stream: erst die Erklärung und der Code, wie er entsteht, am Ende eine Zeile
 * [[FERTIG]] mit dem neuen Code danach, oder [[FEHLER]] mit einer Meldung.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const origin = req.headers.get("origin");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? new URL(req.url).host;
  if (origin) {
    let oh = "?"; try { oh = new URL(origin).host; } catch { /* ungültig */ }
    if (oh !== host && origin !== process.env.APP_ORIGIN) return json({ error: "Nicht erlaubt." }, 403);
  }
  const user = await getUser();
  const { id } = await params;
  const p = await ladeProjekt(id);
  if (!p || !user || !darfBearbeiten(user, p) || user.must_change_password) return json({ error: "Nicht erlaubt." }, 403);
  const { enabled } = await einstellungen(user);
  if (!enabled && user.role !== "coach") return json({ error: "Die Werkstatt ist für deine AG gerade ausgeschaltet." }, 403);
  if (!process.env.ANTHROPIC_API_KEY) return json({ error: "Der KI-Dienst ist noch nicht eingerichtet." }, 503);
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: "Schreib kurz, was sich ändern soll." }, 400);
  if (await zaehleBau(user.id, user.role === "coach" ? 200 : BAULIMIT) === null) {
    return json({ error: "Für heute hast du genug gebaut. Morgen geht es weiter." }, 429);
  }

  const design = sauberesDesign(p.app_design, p.name);
  const code = p.app_html ?? baueApp(design, { pitch: p.pitch, begruessung: mitStandard(p.felder).begruessung });
  const system = bauSystem({ name: design.titel, pitch: p.pitch, websuche: !!p.bausteine.websuche });
  const base = process.env.ANTHROPIC_BASE_URL ?? "https://api.anthropic.com";
  const frage = (messages: { role: "user" | "assistant"; content: string }[]) => fetch(`${base}/v1/messages`, {
    method: "POST",
    signal: AbortSignal.timeout(280000),
    headers: {
      "content-type": "application/json",
      "x-api-key": (process.env.ANTHROPIC_API_KEY ?? "").trim(),
      "anthropic-version": "2023-06-01",
      ...(process.env.ANTHROPIC_WORKSPACE_ID ? { "anthropic-workspace-id": process.env.ANTHROPIC_WORKSPACE_ID.trim() } : {}),
    },
    body: JSON.stringify({
      model: (process.env.WERKSTATT_BAU_MODEL ?? process.env.ANTHROPIC_MODEL ?? "claude-sonnet-5").trim(),
      max_tokens: 32000, stream: true, system, messages,
    }),
  }).catch(() => null);

  const verlauf = parsed.data.verlauf.slice(-8);
  while (verlauf.length && verlauf[0].role !== "user") verlauf.shift();
  const nachrichten: { role: "user" | "assistant"; content: string }[] = [
    ...verlauf,
    { role: "user", content: `Aktueller Code der App:\n\`\`\`html\n${code}\n\`\`\`\n\nMein Wunsch: ${parsed.data.wunsch}` },
  ];
  // Der Verlauf muss abwechseln; doppelte Rollen zusammenlegen
  const msgs = nachrichten.reduce<typeof nachrichten>((a, m) => {
    if (a.length && a[a.length - 1].role === m.role) a[a.length - 1] = { role: m.role, content: `${a[a.length - 1].content}\n\n${m.content}` };
    else a.push(m);
    return a;
  }, []);

  const enc = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(ctrl) {
      const schreib = (t: string) => ctrl.enqueue(enc.encode(t));
      // Liest eine Antwort als Stream und reicht den Text weiter
      const lies = async (messages: typeof msgs) => {
        const res = await frage(messages);
        if (!res || !res.ok || !res.body) {
          if (res) console.error("Werkstatt-Bau: KI-Dienst", res.status, (await res.text()).slice(0, 300));
          return null;
        }
        const rd = res.body.getReader(); const dec = new TextDecoder(); let buf = ""; let text = "";
        while (true) {
          const { done, value } = await rd.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          const lines = buf.split("\n"); buf = lines.pop() ?? "";
          for (const line of lines) {
            if (!line.startsWith("data:")) continue;
            try {
              const ev = JSON.parse(line.slice(5).trim());
              if (ev.type === "content_block_delta" && ev.delta?.type === "text_delta") { text += ev.delta.text; schreib(ev.delta.text); }
            } catch { /* unvollständig */ }
          }
        }
        return text;
      };
      try {
        let antwort = await lies(msgs);
        if (antwort === null) { schreib("\n[[FEHLER]]\nDer KI-Dienst antwortet gerade nicht. Versuch es gleich noch einmal."); return; }
        let ergebnis = wendeAn(code, antwort);
        if ("fehler" in ergebnis) {
          // Zweiter Versuch: komplette Datei verlangen
          schreib("\n[[NEU]]\n");
          const zweit = await lies([...msgs, { role: "assistant", content: antwort },
            { role: "user", content: `Das ließ sich nicht anwenden (${ergebnis.fehler}). Gib bitte die komplette Datei in einem \`\`\`html Block aus, mit meinem Wunsch umgesetzt. Davor ein Satz.` }]);
          if (zweit === null) { schreib("\n[[FEHLER]]\nDer KI-Dienst antwortet gerade nicht. Versuch es gleich noch einmal."); return; }
          antwort = zweit; ergebnis = wendeAn(code, zweit);
        }
        if ("keinCode" in ergebnis) { schreib(`\n[[OHNE]]\n`); return; }
        if ("fehler" in ergebnis) { schreib(`\n[[FEHLER]]\n${ergebnis.fehler} Formulier den Wunsch noch einmal anders.`); return; }
        if (ergebnis.html.length > MAX_HTML) { schreib("\n[[FEHLER]]\nDie App ist zu groß geworden. Nimm lieber etwas heraus."); return; }
        await speichereApp(p, ergebnis.html, parsed.data.wunsch.slice(0, 120));
        schreib(`\n[[FERTIG]]\n${ergebnis.html}`);
      } catch (e) {
        console.error("Werkstatt-Bau", e);
        schreib("\n[[FEHLER]]\nDa ist etwas schiefgegangen. Versuch es noch einmal.");
      } finally {
        ctrl.close();
      }
    },
  });
  return new Response(stream, { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" } });
}
