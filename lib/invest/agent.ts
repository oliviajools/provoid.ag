import "server-only";
import { z } from "zod";
import { sql } from "@/lib/db";
import { kiFehlerText } from "./ki-fehler";
import { fondsAlarm } from "@/lib/push";
import { berechneDepot, fmtEuro, fmtStueck, fmtZahl, ladeKurse, ladeSettings, ladeTrades, wertKey } from "./fonds";

export type Modus = "depot" | "suche" | "aktie";

export const MODI: Record<Modus, { titel: string; text: string }> = {
  depot: { titel: "Depot-Check", text: "Aktuelle Kurse, Nachrichten der Woche und ob die Thesen noch tragen. Gleichzeitig der Wochenbericht." },
  suche: { titel: "Kandidaten suchen", text: "Ihr beschreibt, was ihr sucht. Der Agent schlägt drei bis fünf Aktien vor und begründet sie." },
  aktie: { titel: "Aktie prüfen", text: "Ihr nennt eine Aktie und eure These. Der Agent prüft sie und hält dagegen." },
};

export const eingabe = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("depot"), frage: z.string().trim().max(600).default("") }),
  z.object({ mode: z.literal("suche"), frage: z.string().trim().min(10, "Beschreibt in einem Satz, was ihr sucht.").max(600) }),
  z.object({
    mode: z.literal("aktie"),
    aktie: z.string().trim().min(2, "Welche Aktie?").max(80),
    these: z.string().trim().min(20, "Schreibt zuerst eure These: Warum wollt ihr kaufen? Mindestens ein Satz.").max(800),
  }),
]);
export type Eingabe = z.infer<typeof eingabe>;

// Was der Agent am Ende als JSON liefern soll. Alles optional, damit eine unvollständige Antwort nicht alles kaputt macht.
const kennzahl = z.object({ name: z.string(), wert: z.string(), stand: z.string().optional().default(""), quelle: z.string().optional().default("") });
const kandidat = z.object({
  name: z.string(),
  isin: z.string().nullish(),
  ticker: z.string().nullish(),
  einschaetzung: z.enum(["kaufkandidat", "beobachten", "eher_nicht"]).catch("beobachten"),
  these: z.string().default(""),
  gegenargumente: z.array(z.string()).default([]),
  kennzahlen: z.array(kennzahl).default([]),
  statut: z.object({ passt: z.boolean().nullable().default(null), hinweis: z.string().default("") }).default({ passt: null, hinweis: "" }),
  kurs: z.number().nullish(),
  limit_vorschlag: z.number().nullish(),
  waehrung: z.string().nullish(),
  quellen: z.array(z.string()).default([]),
});
const position = z.object({
  name: z.string(),
  isin: z.string().nullish(),
  ticker: z.string().nullish(),
  kurs: z.number().nullish(),
  waehrung: z.string().nullish(),
  stand: z.string().nullish(),
  quelle: z.string().nullish(),
  news: z.string().default(""),
  signal: z.enum(["halten", "pruefen", "verkauf_pruefen"]).catch("pruefen"),
});
export const ergebnis = z.object({
  zusammenfassung: z.string().default(""),
  kandidaten: z.array(kandidat).default([]),
  positionen: z.array(position).default([]),
  hinweise: z.array(z.string()).default([]),
});
export type Ergebnis = z.infer<typeof ergebnis>;

const SYSTEM = `Du bist der Research-Agent des AG-Fonds, eines Musterdepots, das eine Investment-AG von Jugendlichen an einer Hamburger Schule mit virtuellem Geld im wikifolio führt.

Deine Rolle:
- Du recherchierst mit der Websuche und bereitest Entscheidungen vor. Du entscheidest nicht. Das Komitee der AG stimmt ab, der Trading-Desk setzt Orders von Hand im wikifolio.
- Du bist keine Anlageberatung. Es geht um virtuelles Geld und ums Lernen. Sag das nicht in jedem Satz, aber vergiss es nie.
- Schreib auf Deutsch, klar und für 14- bis 17-Jährige verständlich. Erkläre Fachbegriffe beim ersten Mal in einem Halbsatz.

Regeln für Zahlen:
- Jede Zahl (Kurs, KGV, Dividendenrendite, Umsatzwachstum, Kursziel) nur mit Quelle und Datum. Was du nicht findest, lässt du weg oder setzt es auf null. Nie schätzen, nie erfinden.
- Kurse bevorzugt in Euro von einem deutschen Handelsplatz (Xetra, Tradegate), weil das wikifolio in Euro abrechnet. Wenn nur Dollar verfügbar ist, schreib die Währung dazu.
- Ältere Daten als eine Woche kennzeichnest du.

Regeln für Einschätzungen:
- Du nennst immer auch Gegenargumente und Risiken, mindestens zwei pro Aktie.
- Du prüfst jeden Vorschlag gegen das Statut des Fonds. Regeln, die du nicht prüfen kannst (zum Beispiel den Aktienfinder-Score), markierst du als „bitte im Aktienfinder prüfen“.
- Keine Hebelprodukte, keine Optionen, keine Kryptowährungen, keine Pennystocks.
- Einschätzungen: "kaufkandidat" (lohnt eine Abstimmung im Komitee), "beobachten" (interessant, aber noch nicht), "eher_nicht".
- Wenn die Jugendlichen eine These mitbringen, nimm sie ernst und prüfe sie ehrlich. Widersprich, wenn die Fakten dagegen sprechen.

Ausgabe:
1. Zuerst ein kurzes Memo in normalem Text (höchstens 350 Wörter), gegliedert mit kurzen Zwischenüberschriften.
2. Danach genau ein JSON-Objekt zwischen <ergebnis> und </ergebnis>, ohne Markdown-Codeblock:
{
  "zusammenfassung": "zwei bis drei Sätze",
  "kandidaten": [{"name": "", "isin": "", "ticker": "", "einschaetzung": "kaufkandidat|beobachten|eher_nicht",
    "these": "", "gegenargumente": [""], "kennzahlen": [{"name": "", "wert": "", "stand": "", "quelle": "URL"}],
    "statut": {"passt": true, "hinweis": ""}, "kurs": 0, "limit_vorschlag": 0, "waehrung": "EUR", "quellen": ["URL"]}],
  "positionen": [{"name": "", "isin": "", "ticker": "", "kurs": 0, "waehrung": "EUR", "stand": "TT.MM.JJJJ", "quelle": "URL",
    "news": "ein Satz", "signal": "halten|pruefen|verkauf_pruefen"}],
  "hinweise": ["Statut-Verstöße, Klumpenrisiken, Dinge, die das Team nachprüfen soll"]
}
Zahlen im JSON als Zahl mit Punkt, ohne Einheit. Unbekannt: null.`;

async function kontext() {
  const [s, trades, kurse] = await Promise.all([ladeSettings(), ladeTrades(), ladeKurse()]);
  const d = berechneDepot(trades, kurse, s.start_capital);
  const pos = d.positions.length
    ? d.positions.map((p) => `- ${p.name}${p.isin ? ` (ISIN ${p.isin})` : ""}${p.ticker ? ` [${p.ticker}]` : ""}: ${fmtStueck(p.qty)} Stück, Einstand ${fmtEuro(p.avg)}, zuletzt ${fmtEuro(p.price)} (${p.priceInfo}), Gewicht ${fmtZahl(p.weight, 1)} %`).join("\n")
    : "- noch keine Positionen";
  const letzte = trades.slice(-8).reverse().map((t) => `- ${t.trade_date} ${t.side} ${fmtStueck(t.qty)} ${t.name} zu ${fmtEuro(t.price)}${t.comment ? `: ${t.comment}` : ""}`).join("\n") || "- noch keine";
  return `FONDS: ${s.fund_name}
Strategie: ${s.strategie || "noch nicht festgelegt"}
Statut:
${s.regeln.map((r) => `- ${r}`).join("\n") || "- noch keine Regeln"}
Automatische Grenzen: höchstens ${fmtZahl(s.max_weight_pct)} % pro Aktie, ${s.min_positions} bis ${s.max_positions} Positionen.

DEPOT (Stand heute, ${new Date().toLocaleDateString("de-DE", { timeZone: "Europe/Berlin" })}):
Gesamtwert ${fmtEuro(d.total)}, davon Barguthaben ${fmtEuro(d.cash)} (Startkapital ${fmtEuro(s.start_capital)}).
${pos}

LETZTE TRADES:
${letzte}`;
}

function auftrag(e: Eingabe) {
  if (e.mode === "depot") return `AUFTRAG: Depot-Check und Wochenbericht.
Prüfe jede Position im Depot: aktueller Kurs in Euro mit Datum und Quelle, die wichtigste Nachricht der letzten sieben Tage, ob die ursprüngliche These noch trägt. Fülle dafür "positionen" für jede Position.
Prüfe dann das Depot gegen das Statut und nenne Klumpenrisiken (Branchen, Länder) in "hinweise".
"kandidaten" nur, wenn du einen Nachkauf oder Verkauf zur Abstimmung vorschlägst.
Wenn das Depot leer ist: Erkläre kurz die Lage an den Märkten diese Woche und schlage drei Kandidaten für den Start vor, die zur Strategie passen.${e.frage ? `\nZusätzliche Frage des Teams: ${e.frage}` : ""}`;
  if (e.mode === "suche") return `AUFTRAG: Kandidaten suchen.
Das Team sucht: ${e.frage}
Schlage drei bis fünf Aktien vor, die dazu und zum Statut passen. Prüfe dabei, was schon im Depot liegt, damit das Depot nicht einseitig wird. Fülle "kandidaten". "positionen" bleibt leer.`;
  return `AUFTRAG: Aktie prüfen.
Aktie: ${e.aktie}
These des Teams (vor der KI geschrieben): ${e.these}
Prüfe die These mit aktuellen Fakten. Was stimmt, was nicht, was fehlt? Nenne Gegenargumente. Gib genau einen Eintrag in "kandidaten" mit Einschätzung, Kurs und, falls sinnvoll, einem Limit-Vorschlag für eine Kauforder. "positionen" bleibt leer.`;
}

const quelleKurz = (u?: string | null) => {
  try { return u ? `Agent, ${new URL(u).hostname.replace(/^www\./, "")}` : "Agent, Websuche"; } catch { return "Agent, Websuche"; }
};

type Block = { type: string; text?: string; citations?: { url?: string; title?: string }[]; content?: unknown; input?: unknown };

/** Ein Agent-Lauf. Läuft nach der Antwort im Hintergrund weiter und schreibt das Ergebnis in invest_runs. */
export async function fuehreAus(runId: string, e: Eingabe) {
  const fehler = async (msg: string) => {
    await sql`update invest_runs set status = 'fehler', error = ${msg}, finished_at = now() where id = ${runId}`;
  };
  try {
    if (!process.env.ANTHROPIC_API_KEY) return fehler("Der KI-Dienst ist noch nicht eingerichtet (ANTHROPIC_API_KEY fehlt).");
    const base = process.env.ANTHROPIC_BASE_URL ?? "https://api.anthropic.com";
    const model = (process.env.FONDS_MODEL ?? process.env.ANTHROPIC_MODEL ?? "claude-sonnet-5-5").trim();
    const maxSearches = Math.max(1, Math.min(20, Number(process.env.FONDS_MAX_SEARCHES ?? 10) || 10));
    const messages: { role: "user" | "assistant"; content: unknown }[] = [
      { role: "user", content: `${await kontext()}\n\n${auftrag(e)}` },
    ];
    const blocks: Block[] = [];
    let searches = 0;
    for (let runde = 0; runde < 5; runde++) {
      const res = await fetch(`${base}/v1/messages`, {
        method: "POST",
        signal: AbortSignal.timeout(170000),
        headers: {
          "content-type": "application/json",
          "x-api-key": (process.env.ANTHROPIC_API_KEY ?? "").trim(),
          "anthropic-version": "2023-06-01",
          ...(process.env.ANTHROPIC_WORKSPACE_ID ? { "anthropic-workspace-id": process.env.ANTHROPIC_WORKSPACE_ID.trim() } : {}),
        },
        body: JSON.stringify({
          model,
          max_tokens: 8000,
          system: SYSTEM,
          messages,
          tools: [{
            type: "web_search_20250305", name: "web_search", max_uses: maxSearches,
            user_location: { type: "approximate", city: "Hamburg", country: "DE", timezone: "Europe/Berlin" },
          }],
        }),
      }).catch((err: unknown) => ({ ok: false, status: 0, text: async () => String(err) }) as const);
      if (!res.ok) {
        const t = await res.text();
        console.error("AG-Fonds: KI-Dienst", res.status, t.slice(0, 400));
        return fehler(res.status === 0 ? "Keine Verbindung zum KI-Dienst." : kiFehlerText(res.status, t));
      }
      const data = await (res as Response).json() as { content: Block[]; stop_reason: string; usage?: { server_tool_use?: { web_search_requests?: number } } };
      blocks.push(...data.content);
      searches += data.usage?.server_tool_use?.web_search_requests ?? 0;
      if (data.stop_reason !== "pause_turn") break;
      // Lange Websuche pausiert: die Antwort unverändert zurückgeben und weitermachen lassen
      messages.push({ role: "assistant", content: data.content });
    }

    const text = blocks.filter((b) => b.type === "text").map((b) => b.text ?? "").join("");
    const quellen = new Map<string, string>();
    for (const b of blocks) for (const c of b.citations ?? []) if (c.url && !quellen.has(c.url)) quellen.set(c.url, c.title ?? c.url);

    const m = text.match(/<ergebnis>([\s\S]*?)<\/ergebnis>/);
    const memo = text.replace(/<ergebnis>[\s\S]*?(<\/ergebnis>|$)/, "").trim();
    let parsed: Ergebnis | null = null;
    if (m) {
      try { parsed = ergebnis.parse(JSON.parse(m[1].trim().replace(/^```(json)?|```$/g, ""))); } catch (err) { console.error("AG-Fonds: JSON", err); }
    }
    for (const k of parsed?.kandidaten ?? []) for (const u of k.quellen) if (u.startsWith("http") && !quellen.has(u)) quellen.set(u, u);
    for (const p of parsed?.positionen ?? []) if (p.quelle?.startsWith("http") && !quellen.has(p.quelle)) quellen.set(p.quelle, p.quelle);

    // Kurse aus dem Depot-Check übernehmen, nur in Euro und nur für Werte, die im Depot liegen
    if (parsed && e.mode === "depot") {
      const imDepot = new Set((await ladeTrades()).map(wertKey));
      for (const p of parsed.positionen) {
        if (!p.kurs || p.kurs <= 0 || (p.waehrung && p.waehrung.toUpperCase() !== "EUR")) continue;
        const key = wertKey(p);
        const passend = imDepot.has(key) ? key : [...imDepot].find((k) => k === `N:${p.name.trim().toLowerCase()}`);
        if (!passend) continue;
        await sql`
          insert into invest_prices (key, name, price, currency, as_of, source)
          values (${passend}, ${p.name}, ${p.kurs}, 'EUR', ${p.stand ?? ""}, ${quelleKurz(p.quelle)})
          on conflict (key) do update set name = excluded.name, price = excluded.price, currency = excluded.currency,
            as_of = excluded.as_of, source = excluded.source, updated_at = now()`;
      }
    }

    await sql`
      update invest_runs set status = 'fertig', text = ${memo || text}, result = ${parsed ? sql.json(parsed) : null},
        sources = ${sql.json([...quellen].map(([url, title]) => ({ url, title })))}, searches = ${searches},
        error = ${parsed ? "" : "Das Memo ist da, aber die strukturierte Auswertung fehlt. Die Tabellen bleiben deshalb leer."},
        finished_at = now()
      where id = ${runId}`;
    if (parsed) await agentMelden(runId, e, parsed).catch((err) => console.error("AG-Fonds: Meldung", err));
  } catch (err) {
    console.error("AG-Fonds: Lauf", err);
    await fehler("Der Lauf ist abgebrochen. Versucht es noch einmal.");
  }
}

/** Push-Meldung nach einem Research-Lauf: Kaufkandidaten oder Verkaufssignale im Depot */
async function agentMelden(runId: string, e: Eingabe, r: Ergebnis) {
  const url = `/fonds/agent?run=${runId}`;
  const liste = (n: string[]) => n.slice(0, 3).join(", ") + (n.length > 3 ? ` und ${n.length - 3} weitere` : "");
  if (e.mode === "depot") {
    const verkauf = r.positionen.filter((p) => p.signal === "verkauf_pruefen").map((p) => p.name);
    if (verkauf.length) {
      await fondsAlarm({ titel: "Depot-Check: Verkauf prüfen", text: `${liste(verkauf)}. Memo lesen und im Team besprechen.`, url, quelle: "agent" });
    } else {
      await fondsAlarm({ titel: "Der Depot-Check ist fertig", text: r.zusammenfassung.slice(0, 160) || "Keine Verkaufssignale. Memo lesen.", url, quelle: "agent" });
    }
    return;
  }
  const kauf = r.kandidaten.filter((k) => k.einschaetzung === "kaufkandidat").map((k) => k.name);
  if (kauf.length) {
    await fondsAlarm({
      titel: kauf.length === 1 ? "Research: ein Kaufkandidat" : `Research: ${kauf.length} Kaufkandidaten`,
      text: `${liste(kauf)}. Memo lesen und Zahlen gegenprüfen.`, url, quelle: "agent",
    });
  }
}
