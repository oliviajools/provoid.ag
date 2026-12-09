import "server-only";
import { z } from "zod";
import { sql } from "@/lib/db";
import { kiFehlerText, websucheGesperrt } from "./ki-fehler";
import { berechneDepot, fmtZahl, ladeKurse, ladeSettings, ladeTrades, wertKey } from "./fonds";
import { aktualisiereVerlauf, sammleMarktdaten, type Marktdaten, type Wert, type WertDaten } from "./marktdaten";
import { AGENTEN, AGENT_IDS, EMPFEHLUNG, RICHTER, agentDef, schwelle, type AgentId, type Empfehlung } from "./rat-agenten";
import { fondsAlarm } from "@/lib/push";

/**
 * Agenten-Rat des AG-Fonds. Ablauf in fünf Stufen, jede in einem eigenen Serveraufruf (Vercel-Zeitlimit):
 * daten → zusammenfassen → runde1 → runde2 → richter.
 * Die KI empfiehlt, das Komitee entscheidet. Jede Aussage wird mit Startkurs gespeichert und später ausgewertet.
 */

export const MAX_WERTE = 10;
/** Pro AG und Woche erlaubte Rat-Läufe per Knopf (Coaches ohne Grenze). */
export const RAT_LIMIT = Math.max(1, Number(process.env.FONDS_RAT_LIMIT ?? 3) || 3);

export async function ratLaeufeDieseWoche(groupId: string | null) {
  if (!groupId) return 0;
  const [{ n }] = await sql<{ n: number }[]>`
    select count(*)::int as n from invest_rat_runs
    where group_id = ${groupId} and ausloeser = 'knopf'
      and created_at >= (date_trunc('week', now() at time zone 'Europe/Berlin') at time zone 'Europe/Berlin')`;
  return n;
}
const LOCK_MIN = 5;

// ---------- Auswahl der Werte ----------

export type Kandidat = Wert & { gewicht: number | null };

/** Alle Werte, über die der Rat sprechen kann: erst das Depot (nach Gewicht), dann die Merkliste. */
export async function kandidaten(): Promise<Kandidat[]> {
  const [s, trades, kurse] = await Promise.all([ladeSettings(), ladeTrades(), ladeKurse()]);
  const d = berechneDepot(trades, kurse, s.start_capital);
  const out = new Map<string, Kandidat>();
  for (const p of d.positions) out.set(p.key, { key: p.key, name: p.name, isin: p.isin, ticker: p.ticker, imDepot: true, gewicht: p.weight });
  const merk = await sql<{ name: string; isin: string; ticker: string }[]>`select name, isin, ticker from invest_watchlist order by created_at desc`;
  for (const m of merk) {
    const key = wertKey(m);
    if (!out.has(key)) out.set(key, { key, name: m.name, isin: m.isin, ticker: m.ticker, imDepot: false, gewicht: null });
  }
  return [...out.values()];
}

export const startEingabe = z.object({
  werte: z.array(z.string().min(1).max(80)).min(1, "Wählt mindestens einen Wert.").max(MAX_WERTE, `Höchstens ${MAX_WERTE} Werte pro Lauf.`),
  agenten: z.array(z.enum(AGENT_IDS as [AgentId, ...AgentId[]])).min(2, "Wählt mindestens zwei Agenten, sonst gibt es keine Debatte."),
});

export async function laufAnlegen(opts: { werte: Kandidat[]; agenten: AgentId[]; origin: string; ausloeser: "knopf" | "woche"; userId: string | null; groupId: string | null }) {
  const werte: Wert[] = opts.werte.slice(0, MAX_WERTE).map(({ key, name, isin, ticker, imDepot }) => ({ key, name, isin, ticker, imDepot }));
  const [r] = await sql<{ id: string }[]>`
    insert into invest_rat_runs (werte, agenten, origin, ausloeser, user_id, group_id)
    values (${sql.json(werte)}, ${sql.json(opts.agenten)}, ${opts.origin}, ${opts.ausloeser}, ${opts.userId}, ${opts.groupId})
    returning id`;
  return r.id;
}

// ---------- KI-Aufruf ----------

type Block = { type: string; text?: string; citations?: { url?: string; title?: string }[] };

async function frage(opts: { system: string; user: string; maxTokens?: number; suchen?: number }) {
  const key = process.env.ANTHROPIC_API_KEY?.trim();
  if (!key) throw new Error("ANTHROPIC_API_KEY fehlt.");
  const base = process.env.ANTHROPIC_BASE_URL ?? "https://api.anthropic.com";
  const model = (process.env.FONDS_MODEL ?? process.env.ANTHROPIC_MODEL ?? "claude-sonnet-5-5").trim();
  const messages: { role: "user" | "assistant"; content: unknown }[] = [{ role: "user", content: opts.user }];
  const blocks: Block[] = [];
  let searches = 0;
  for (let runde = 0; runde < 5; runde++) {
    const res = await fetch(`${base}/v1/messages`, {
      method: "POST",
      signal: AbortSignal.timeout(240000),
      headers: {
        "content-type": "application/json",
        "x-api-key": key,
        "anthropic-version": "2023-06-01",
        ...(process.env.ANTHROPIC_WORKSPACE_ID ? { "anthropic-workspace-id": process.env.ANTHROPIC_WORKSPACE_ID.trim() } : {}),
      },
      body: JSON.stringify({
        model, max_tokens: opts.maxTokens ?? 6000, system: opts.system, messages,
        ...(opts.suchen ? { tools: [{
          type: "web_search_20250305", name: "web_search", max_uses: opts.suchen,
          user_location: { type: "approximate", city: "Hamburg", country: "DE", timezone: "Europe/Berlin" },
        }] } : {}),
      }),
    });
    if (!res.ok) {
      const body = await res.text();
      console.error("Agenten-Rat: KI-Dienst", res.status, body.slice(0, 500));
      // Websuche im Konto nicht erlaubt: einmal ohne Suche weitermachen statt abzubrechen
      if (opts.suchen && runde === 0 && websucheGesperrt(res.status, body)) return frage({ ...opts, suchen: 0 });
      throw new Error(kiFehlerText(res.status, body));
    }
    const data = await res.json() as { content: Block[]; stop_reason: string; usage?: { server_tool_use?: { web_search_requests?: number } } };
    blocks.push(...data.content);
    searches += data.usage?.server_tool_use?.web_search_requests ?? 0;
    if (data.stop_reason !== "pause_turn") break;
    messages.push({ role: "assistant", content: data.content });
  }
  const text = blocks.filter((b) => b.type === "text").map((b) => b.text ?? "").join("");
  const quellen = new Map<string, string>();
  for (const b of blocks) for (const c of b.citations ?? []) if (c.url && !quellen.has(c.url)) quellen.set(c.url, c.title ?? c.url);
  return { text, quellen, searches };
}

function json<T>(text: string, schema: z.ZodType<T>): T {
  const m = text.match(/<ergebnis>([\s\S]*?)<\/ergebnis>/);
  let roh = m?.[1] ?? "";
  if (!roh) {
    const a = text.indexOf("{"), b = text.lastIndexOf("}");
    if (a >= 0 && b > a) roh = text.slice(a, b + 1);
  }
  roh = roh.trim().replace(/^```(json)?/, "").replace(/```$/, "").trim();
  return schema.parse(JSON.parse(roh));
}

// ---------- Schemas der Antworten ----------

const richtung = z.enum(["steigt", "faellt", "seitwaerts"]).catch("seitwaerts");
const konfidenz = z.coerce.number().int().min(1).max(5).catch(3);

const zusammenfassungSchema = z.object({
  markt: z.string().default(""),
  werte: z.array(z.object({
    key: z.string(),
    lage: z.string().default(""),
    news: z.array(z.object({ datum: z.string().default(""), titel: z.string().default(""), kern: z.string().default(""), quelle: z.string().default("") })).default([]),
    ankuendigungen: z.array(z.object({ datum: z.string().default(""), text: z.string().default(""), quelle: z.string().default("") })).default([]),
    auffaellig: z.array(z.string()).default([]),
    gefiltert: z.coerce.number().int().catch(0),
  })).default([]),
});
export type Zusammenfassung = z.infer<typeof zusammenfassungSchema>;

const runde1Schema = z.object({
  lektion: z.string().default(""),
  werte: z.array(z.object({
    key: z.string(), richtung, konfidenz,
    kernargument: z.string().default(""),
    argumente: z.array(z.string()).default([]),
  })).default([]),
});
export type Runde1 = z.infer<typeof runde1Schema>;

const runde2Schema = z.object({
  werte: z.array(z.object({
    key: z.string(), richtung, konfidenz,
    reaktion: z.string().default(""),
    geaendert: z.boolean().catch(false),
  })).default([]),
});
export type Runde2 = z.infer<typeof runde2Schema>;

const urteilSchema = z.object({
  gesamt: z.string().default(""),
  werte: z.array(z.object({
    key: z.string(),
    empfehlung: z.enum(["kaufen", "nachkaufen", "halten", "beobachten", "reduzieren", "verkaufen", "meiden"]).catch("beobachten"),
    richtung, konfidenz,
    begruendung: z.string().default(""),
    pro: z.string().default(""),
    contra: z.string().default(""),
    ausschlag: z.string().default(""),
    risiko: z.string().default(""),
    limit_vorschlag: z.coerce.number().positive().nullish().catch(null),
    statut: z.enum(["ok", "pruefen", "verstoss"]).catch("pruefen"),
    statut_hinweis: z.string().default(""),
  })).default([]),
  hinweise: z.array(z.string()).default([]),
});
export type Urteil = z.infer<typeof urteilSchema>;

export type AgentErgebnis<T> = { ok: true; daten: T } | { ok: false; fehler: string };

// ---------- Texte für die Prompts ----------

const GRUNDREGELN = `Du bist Teil des Agenten-Rats des AG-Fonds. Das ist ein Musterdepot mit virtuellem Geld im wikifolio, geführt von einer Investment-AG mit Jugendlichen (Klasse 9 bis 12) an einer Hamburger Schule. Die Jugendlichen haben diesen Rat selbst entworfen.

Für alle Agenten gilt:
- Ihr empfehlt, das Komitee der AG entscheidet. Keine Anlageberatung, es geht um virtuelles Geld und ums Lernen.
- Schreib auf Deutsch, klar und für 14- bis 17-Jährige verständlich. Kurze Sätze. Fachbegriffe beim ersten Mal in einem Halbsatz erklären.
- Zahlen nur aus den mitgegebenen Daten oder aus der Zusammenfassung mit Quelle. Nie schätzen, nie erfinden. Fehlt etwas, sag das.
- Gute Argumentation ist das Wichtigste: Jedes Argument nennt den Grund und, wenn möglich, die Zahl dahinter.
- "richtung" ist deine Erwartung für den Kurs im genannten Zeitraum: "steigt" (deutlich hoch), "faellt" (deutlich runter) oder "seitwaerts". Deine Aussage wird später mit dem echten Kurs verglichen.
- "konfidenz" von 1 (reine Vermutung) bis 5 (sehr sicher). Sei ehrlich, hohe Konfidenz nur mit starken Gründen.`;

function eur(n: number | null | undefined, d = 2) { return n == null ? "–" : fmtZahl(n, d); }
function pct(n: number | null | undefined) { return n == null ? "–" : `${n > 0 ? "+" : ""}${fmtZahl(n, 1)} %`; }

function datenText(w: Wert, d: WertDaten | undefined, gewicht: number | null, z?: Zusammenfassung["werte"][number]) {
  const kopf = `### ${w.name} [key: ${w.key}]${w.isin ? ` ISIN ${w.isin}` : ""} · ${w.imDepot ? `im Depot${gewicht != null ? `, Gewicht ${fmtZahl(gewicht, 1)} %` : ""}` : "auf der Merkliste, nicht im Depot"}`;
  const zeilen = [kopf];
  const k = d?.kennzahlen;
  if (k) {
    zeilen.push(
      `Kurs ${eur(k.kurs)} ${k.waehrung} (Wochenschluss ${k.stand}, Alpha Vantage ${k.symbol})`,
      `Rendite: 4 Wochen ${pct(k.rendite.w4)}, 13 Wochen ${pct(k.rendite.w13)}, 1 Jahr ${pct(k.rendite.w52)}, 3 Jahre ${pct(k.rendite.j3)}, 5 Jahre ${pct(k.rendite.j5)}, 10 Jahre ${pct(k.rendite.j10)}`,
      `Schwankung pro Jahr ${pct(k.volaJahr)}, größter Rückgang in 3 Jahren ${pct(k.maxDrawdown3J)}, 52-Wochen-Hoch ${eur(k.hoch52)}, -Tief ${eur(k.tief52)}, Abstand zum Hoch ${pct(k.abstandHoch)}`,
      `Trend ${k.trend}: 10-Wochen-Schnitt ${eur(k.sma10)}, 40-Wochen-Schnitt ${eur(k.sma40)}, RSI (14 Wochen) ${k.rsi14 ?? "–"}`,
    );
  } else {
    zeilen.push(`Keine Kursdaten: ${d?.fehler || "unbekannt"}`);
  }
  const mc = d?.mc;
  if (mc) {
    zeilen.push(
      `Monte-Carlo (${mc.pfade} simulierte Verläufe aus ${mc.basis}): in 13 Wochen Median ${pct(mc.h13.median)}, 90 % der Verläufe zwischen ${pct(mc.h13.p5)} und ${pct(mc.h13.p95)}, Verlust-Wahrscheinlichkeit ${mc.h13.verlustW} %; in 52 Wochen Median ${pct(mc.h52.median)}, 90 % zwischen ${pct(mc.h52.p5)} und ${pct(mc.h52.p95)}, Verlust ${mc.h52.verlustW} %, minus 20 % oder schlechter ${mc.h52.minus20W} %`,
    );
  }
  if (z) {
    if (z.lage) zeilen.push(`Lage (Zusammenfasser): ${z.lage}`);
    for (const n of z.news) zeilen.push(`News ${n.datum}: ${n.titel}${n.kern ? `. ${n.kern}` : ""}${n.quelle ? ` (${n.quelle})` : ""}`);
    for (const a of z.ankuendigungen) zeilen.push(`Ankündigung ${a.datum}: ${a.text}${a.quelle ? ` (${a.quelle})` : ""}`);
    if (z.auffaellig.length) zeilen.push(`Auffällig: ${z.auffaellig.join("; ")}`);
  }
  return zeilen.join("\n");
}

async function fondsText() {
  const s = await ladeSettings();
  return `FONDS: ${s.fund_name}
Strategie: ${s.strategie || "noch nicht festgelegt"}
Statut:
${s.regeln.map((r) => `- ${r}`).join("\n") || "- noch keine Regeln"}
Heute: ${new Date().toLocaleDateString("de-DE", { timeZone: "Europe/Berlin" })}`;
}

function rohstoffText(m: Marktdaten) {
  if (!m.rohstoffe.length) return "Rohstoffe: keine Daten.";
  return `Rohstoffe (Alpha Vantage): ${m.rohstoffe.map((r) => `${r.name} ${eur(r.wert)} ${r.einheit} (Stand ${r.stand}, 13 Wochen ${pct(r.veraenderung13w)})`).join("; ")}`;
}

async function gedaechtnis(agent: string) {
  const aussagen = await sql<{ name: string; richtung: string; konfidenz: number; start_datum: string; veraenderung: number | null; ergebnis: string; begruendung: string }[]>`
    select name, richtung, konfidenz, to_char(start_datum, 'YYYY-MM-DD') as start_datum, veraenderung::float8 as veraenderung, ergebnis, begruendung
    from invest_claims where agent = ${agent} and ergebnis <> 'offen'
    order by end_datum desc nulls last limit 8`;
  const [bilanz] = await sql<{ richtig: number; falsch: number }[]>`
    select count(*) filter (where ergebnis = 'richtig')::int as richtig, count(*) filter (where ergebnis = 'falsch')::int as falsch
    from invest_claims where agent = ${agent}`;
  const lektionen = await sql<{ text: string }[]>`select text from invest_lessons where agent = ${agent} order by created_at desc limit 3`;
  if (!aussagen.length && !lektionen.length) return "DEIN GEDÄCHTNIS: Noch keine ausgewerteten Aussagen. Das ist dein erster Lauf oder deine Aussagen sind noch nicht fällig.";
  return `DEIN GEDÄCHTNIS: Bisher ${bilanz.richtig} richtig, ${bilanz.falsch} falsch.
Deine zuletzt ausgewerteten Aussagen:
${aussagen.map((a) => `- ${a.start_datum} ${a.name}: du sagtest "${a.richtung}" (Konfidenz ${a.konfidenz}), tatsächlich ${pct(a.veraenderung)} → ${a.ergebnis}. Begründung damals: ${a.begruendung.slice(0, 160)}`).join("\n")}
${lektionen.length ? `Deine bisherigen Lektionen:\n${lektionen.map((l) => `- ${l.text}`).join("\n")}` : ""}`;
}

// ---------- Stufen ----------

type Lauf = {
  id: string; stufe: string; status: string; werte: Wert[]; agenten: AgentId[];
  daten: Marktdaten; zusammenfassung: Zusammenfassung | null;
  runde1: Record<string, AgentErgebnis<Runde1>>; runde2: Record<string, AgentErgebnis<Runde2>>;
  origin: string;
};

async function ladeLauf(id: string): Promise<Lauf | null> {
  const [r] = await sql<Lauf[]>`
    select id, stufe, status, werte, agenten, daten, zusammenfassung, runde1, runde2, origin from invest_rat_runs where id = ${id}`;
  return r ?? null;
}

async function gewichte(): Promise<Map<string, number>> {
  const [s, trades, kurse] = await Promise.all([ladeSettings(), ladeTrades(), ladeKurse()]);
  const d = berechneDepot(trades, kurse, s.start_capital);
  return new Map(d.positions.map((p) => [p.key, p.weight]));
}

/** Fällige Aussagen mit dem echten Kurs vergleichen. */
export async function aussagenAuswerten() {
  const faellig = await sql<{ id: string; symbol: string; richtung: string; horizont_wochen: number; start_kurs: number; faellig: string }[]>`
    select id, symbol, richtung, horizont_wochen, start_kurs::float8 as start_kurs, to_char(faellig, 'YYYY-MM-DD') as faellig
    from invest_claims where ergebnis = 'offen' and faellig <= (now() at time zone 'Europe/Berlin')::date`;
  const verlaeufe = new Map<string, [string, number][]>();
  const neu: { id: string; ergebnis: string; veraenderung: number }[] = [];
  for (const c of faellig) {
    if (!verlaeufe.has(c.symbol)) verlaeufe.set(c.symbol, await aktualisiereVerlauf(c.symbol));
    const s = verlaeufe.get(c.symbol)!;
    const p = s.find(([d]) => d >= c.faellig);
    if (!p) continue;
    const v = (p[1] / c.start_kurs - 1) * 100;
    const t = schwelle(c.horizont_wochen);
    const tat = v > t ? "steigt" : v < -t ? "faellt" : "seitwaerts";
    const ergebnis = tat === c.richtung ? "richtig" : "falsch";
    await sql`update invest_claims set end_datum = ${p[0]}, end_kurs = ${p[1]}, veraenderung = ${v}, ergebnis = ${ergebnis} where id = ${c.id}`;
    neu.push({ id: c.id, ergebnis, veraenderung: Math.round(v * 10) / 10 });
  }
  return neu;
}

async function stufeDaten(l: Lauf) {
  const ausgewertet = await aussagenAuswerten();
  const daten = await sammleMarktdaten(l.werte);
  await sql`
    update invest_rat_runs set daten = ${sql.json(daten)}, bilanz = ${sql.json({ ausgewertet: ausgewertet.length })},
      stufe = 'zusammenfassen', updated_at = now(), lock_until = null
    where id = ${l.id}`;
}

async function stufeZusammenfassen(l: Lauf) {
  const g = await gewichte();
  const system = `${GRUNDREGELN}

Du bist der Zusammenfasser. Du arbeitest als Erster und bereitest für die anderen Agenten alles auf.
Deine Aufgaben pro Wert:
1. Suche mit der Websuche die wichtigsten Nachrichten der letzten 14 Tage (höchstens drei) und die neuesten Ankündigungen des Unternehmens selbst (Investor-Relations-Seite, Quartalszahlen, Prognosen, Pläne für die Zukunft).
2. KI-Filter gegen Werbung: Ignoriere bezahlte Inhalte, Börsenbriefe, "Diese Aktie explodiert"-Artikel, Kursziel-Clickbait und Seiten, die etwas verkaufen wollen. Zähle, wie viele du aussortiert hast ("gefiltert").
3. Markiere auffällige Indikatoren aus den mitgegebenen Kennzahlen (zum Beispiel ein RSI über 70, ein großer Abstand zum Hoch, ein Trendwechsel) und erkläre in einem Halbsatz, warum sie auffallen.
4. Schreib zur Marktlage zwei bis drei Sätze, auch zu den Rohstoffpreisen, wenn sie für die Werte wichtig sind.
Jede Nachricht mit Datum und URL. Keine Meinung, ob man kaufen soll, das machen die anderen.

Ausgabe: zuerst höchstens drei Sätze Text, dann genau ein JSON-Objekt zwischen <ergebnis> und </ergebnis>:
{"markt": "", "werte": [{"key": "genau der key aus den Daten", "lage": "zwei Sätze", "news": [{"datum": "TT.MM.JJJJ", "titel": "", "kern": "ein Satz", "quelle": "URL"}], "ankuendigungen": [{"datum": "", "text": "", "quelle": "URL"}], "auffaellig": [""], "gefiltert": 0}]}`;
  const user = `${await fondsText()}

${rohstoffText(l.daten)}

WERTE:
${l.werte.map((w) => datenText(w, l.daten.werte?.[w.key], g.get(w.key) ?? null)).join("\n\n")}`;
  const r = await frage({ system, user, maxTokens: 8000, suchen: Math.min(20, 3 + l.werte.length * 2) });
  let z: Zusammenfassung;
  try { z = json(r.text, zusammenfassungSchema); } catch { z = { markt: r.text.slice(0, 1200), werte: [] }; }
  await sql`
    update invest_rat_runs set zusammenfassung = ${sql.json(z)},
      sources = ${sql.json([...r.quellen].map(([url, title]) => ({ url, title })))}, searches = ${r.searches},
      stufe = 'runde1', updated_at = now(), lock_until = null
    where id = ${l.id}`;
}

function alleDaten(l: Lauf, g: Map<string, number>) {
  const zw = new Map((l.zusammenfassung?.werte ?? []).map((z) => [z.key, z]));
  return l.werte.map((w) => datenText(w, l.daten.werte?.[w.key], g.get(w.key) ?? null, zw.get(w.key))).join("\n\n");
}

async function stufeRunde1(l: Lauf) {
  const g = await gewichte();
  const basis = `${await fondsText()}

Marktlage: ${l.zusammenfassung?.markt ?? "–"}
${rohstoffText(l.daten)}

WERTE:
${alleDaten(l, g)}`;
  const ergebnisse = await Promise.all(l.agenten.map(async (id): Promise<[string, AgentErgebnis<Runde1>]> => {
    const a = agentDef(id)!;
    const system = `${GRUNDREGELN}

${a.rolle}
Dein Zeitraum für "richtung": ${a.horizont} Wochen.

Ausgabe: genau ein JSON-Objekt zwischen <ergebnis> und </ergebnis>, davor kein Text:
{"lektion": "nur wenn du ausgewertete Aussagen hast: was du daraus lernst, ein Satz, sonst leer",
 "werte": [{"key": "genau der key aus den Daten", "richtung": "steigt|faellt|seitwaerts", "konfidenz": 1, "kernargument": "dein stärkstes Argument in einem Satz", "argumente": ["zwei bis vier kurze Argumente mit Zahl oder Quelle"]}]}
Für jeden Wert genau ein Eintrag.`;
    try {
      const r = await frage({ system, user: `${basis}\n\n${await gedaechtnis(id)}`, maxTokens: 6000 });
      return [id, { ok: true, daten: json(r.text, runde1Schema) }];
    } catch (err) {
      return [id, { ok: false, fehler: err instanceof Error ? err.message.slice(0, 200) : "Fehler" }];
    }
  }));
  const runde1 = Object.fromEntries(ergebnisse);
  if (ergebnisse.filter(([, e]) => e.ok).length < 2) throw new Error("Weniger als zwei Agenten haben geantwortet. Bitte später noch einmal versuchen.");
  await sql`update invest_rat_runs set runde1 = ${sql.json(runde1)}, stufe = 'runde2', updated_at = now(), lock_until = null where id = ${l.id}`;
}

function positionenText(l: Lauf, ohne?: string) {
  return l.werte.map((w) => {
    const zeilen = Object.entries(l.runde1).filter(([id, e]) => id !== ohne && e.ok).map(([id, e]) => {
      const p = (e as { ok: true; daten: Runde1 }).daten.werte.find((x) => x.key === w.key);
      if (!p) return null;
      return `- ${agentDef(id)?.name ?? id}: ${p.richtung}, Konfidenz ${p.konfidenz}. ${p.kernargument}${p.argumente.length ? ` (${p.argumente.slice(0, 3).join("; ")})` : ""}`;
    }).filter(Boolean);
    return `### ${w.name} [key: ${w.key}]\n${zeilen.join("\n") || "- keine Beiträge"}`;
  }).join("\n\n");
}

async function stufeRunde2(l: Lauf) {
  const g = await gewichte();
  const aktiv = l.agenten.filter((id) => l.runde1[id]?.ok);
  const ergebnisse = await Promise.all(aktiv.map(async (id): Promise<[string, AgentErgebnis<Runde2>]> => {
    const a = agentDef(id)!;
    const eigene = (l.runde1[id] as { ok: true; daten: Runde1 }).daten;
    const system = `${GRUNDREGELN}

${a.rolle}
Dein Zeitraum für "richtung": ${a.horizont} Wochen.

Das ist Runde 2 der Debatte. Du siehst, was die anderen Agenten in Runde 1 gesagt haben.
Antworte pro Wert auf das stärkste Gegenargument zu deiner Position, in ein bis zwei Sätzen ("reaktion").
Bleib bei deiner Meinung, wenn deine Gründe besser sind. Ändere sie, wenn ein Argument dich überzeugt, und setz dann "geaendert" auf true.

Ausgabe: genau ein JSON-Objekt zwischen <ergebnis> und </ergebnis>, davor kein Text:
{"werte": [{"key": "", "richtung": "steigt|faellt|seitwaerts", "konfidenz": 1, "reaktion": "", "geaendert": false}]}`;
    const user = `${await fondsText()}

WERTE (Daten):
${alleDaten(l, g)}

DEINE POSITION AUS RUNDE 1:
${eigene.werte.map((w) => `- [key: ${w.key}] ${w.richtung}, Konfidenz ${w.konfidenz}: ${w.kernargument}`).join("\n")}

DIE ANDEREN AGENTEN IN RUNDE 1:
${positionenText(l, id)}`;
    try {
      const r = await frage({ system, user, maxTokens: 4000 });
      return [id, { ok: true, daten: json(r.text, runde2Schema) }];
    } catch (err) {
      return [id, { ok: false, fehler: err instanceof Error ? err.message.slice(0, 200) : "Fehler" }];
    }
  }));
  await sql`update invest_rat_runs set runde2 = ${sql.json(Object.fromEntries(ergebnisse))}, stufe = 'richter', updated_at = now(), lock_until = null where id = ${l.id}`;
}

/** Endgültige Position eines Agenten zu einem Wert: Runde 2, sonst Runde 1. */
export function endPosition(l: Pick<Lauf, "runde1" | "runde2">, agent: string, key: string) {
  const r1 = l.runde1[agent]?.ok ? (l.runde1[agent] as { ok: true; daten: Runde1 }).daten.werte.find((w) => w.key === key) : undefined;
  const r2 = l.runde2[agent]?.ok ? (l.runde2[agent] as { ok: true; daten: Runde2 }).daten.werte.find((w) => w.key === key) : undefined;
  if (!r1 && !r2) return null;
  return { richtung1: r1?.richtung ?? null, richtung: r2?.richtung ?? r1!.richtung, konfidenz: r2?.konfidenz ?? r1?.konfidenz ?? 3, kern: r1?.kernargument ?? "", argumente: r1?.argumente ?? [], reaktion: r2?.reaktion ?? "", geaendert: r2?.geaendert ?? false };
}

async function stufeRichter(l: Lauf) {
  const g = await gewichte();
  const s = await ladeSettings();
  const debatte = l.werte.map((w) => {
    const zeilen = l.agenten.map((id) => {
      const p = endPosition(l, id, w.key);
      if (!p) return null;
      return `- ${agentDef(id)?.name}: ${p.richtung}, Konfidenz ${p.konfidenz}${p.geaendert ? " (Meinung in Runde 2 geändert)" : ""}. ${p.kern}${p.argumente.length ? ` Argumente: ${p.argumente.join("; ")}` : ""}${p.reaktion ? ` Antwort in Runde 2: ${p.reaktion}` : ""}`;
    }).filter(Boolean);
    return `### ${w.name} [key: ${w.key}] (${w.imDepot ? "im Depot" : "nicht im Depot"})\n${zeilen.join("\n")}`;
  }).join("\n\n");
  const system = `${GRUNDREGELN}

Du bist der Richter. Du hörst dir die Debatte an und schreibst für jeden Wert eine Empfehlung an das Komitee.
- Zähl nicht einfach Stimmen. Wäge die Argumente: Welche sind mit Zahlen belegt, welche nur Meinung?
- Nenne das stärkste Pro- und das stärkste Contra-Argument und was für dich den Ausschlag gab.
- Erkläre das Risiko mit der Monte-Carlo-Spanne in einfachen Worten ("In 9 von 10 simulierten Verläufen lag die Aktie nach 13 Wochen zwischen ... und ...").
- Empfehlung für Werte im Depot: "nachkaufen", "halten", "reduzieren" oder "verkaufen". Für Werte nicht im Depot: "kaufen", "beobachten" oder "meiden".
- Prüfe gegen das Statut: höchstens ${fmtZahl(s.max_weight_pct)} % pro Aktie, ${s.min_positions} bis ${s.max_positions} Positionen, die übrigen Regeln. "statut": "ok", "pruefen" (zum Beispiel Aktienfinder-Score selbst prüfen) oder "verstoss".
- "limit_vorschlag" nur bei "kaufen" oder "nachkaufen": ein Limit knapp unter dem letzten Kurs, in der Währung des Kurses. Sonst null.
- Dein Zeitraum für "richtung": 13 Wochen.

Ausgabe: zuerst ein kurzes Memo (höchstens 200 Wörter), dann genau ein JSON-Objekt zwischen <ergebnis> und </ergebnis>:
{"gesamt": "zwei bis drei Sätze", "werte": [{"key": "", "empfehlung": "", "richtung": "steigt|faellt|seitwaerts", "konfidenz": 1, "begruendung": "drei bis vier Sätze", "pro": "", "contra": "", "ausschlag": "", "risiko": "", "limit_vorschlag": null, "statut": "ok|pruefen|verstoss", "statut_hinweis": ""}], "hinweise": ["Dinge, die das Komitee nachprüfen soll"]}`;
  const user = `${await fondsText()}

Marktlage: ${l.zusammenfassung?.markt ?? "–"}
${rohstoffText(l.daten)}

WERTE (Daten):
${alleDaten(l, g)}

DEBATTE (Endstand nach Runde 2):
${debatte}

${await gedaechtnis(RICHTER.id)}`;
  const r = await frage({ system, user, maxTokens: 8000 });
  const urteil = json(r.text, urteilSchema);
  const memo = r.text.replace(/<ergebnis>[\s\S]*?(<\/ergebnis>|$)/, "").trim();

  // Prüfbare Aussagen speichern: jeder Agent und der Richter, je Wert mit Kursdaten
  const heute = new Date().toISOString().slice(0, 10);
  const faellig = (wochen: number) => new Date(Date.now() + wochen * 7 * 864e5).toISOString().slice(0, 10);
  for (const w of l.werte) {
    const k = l.daten.werte?.[w.key]?.kennzahlen;
    if (!k) continue;
    const zeilen: { agent: string; richtung: string; konfidenz: number; horizont: number; begruendung: string }[] = [];
    for (const id of l.agenten) {
      const p = endPosition(l, id, w.key);
      if (p) zeilen.push({ agent: id, richtung: p.richtung, konfidenz: p.konfidenz, horizont: agentDef(id)!.horizont, begruendung: p.kern });
    }
    const u = urteil.werte.find((x) => x.key === w.key);
    if (u) zeilen.push({ agent: RICHTER.id, richtung: u.richtung, konfidenz: u.konfidenz, horizont: RICHTER.horizont, begruendung: u.begruendung });
    for (const z of zeilen) {
      await sql`
        insert into invest_claims (run_id, agent, wert_key, name, symbol, richtung, konfidenz, horizont_wochen, begruendung, start_datum, start_kurs, faellig)
        values (${l.id}, ${z.agent}, ${w.key}, ${w.name}, ${k.symbol}, ${z.richtung}, ${z.konfidenz}, ${z.horizont}, ${z.begruendung.slice(0, 600)},
                ${k.stand || heute}, ${k.kurs}, ${faellig(z.horizont)})`;
    }
  }
  // Lektionen aus Runde 1
  for (const id of l.agenten) {
    const e = l.runde1[id];
    const t = e?.ok ? (e as { ok: true; daten: Runde1 }).daten.lektion.trim() : "";
    if (t) await sql`insert into invest_lessons (agent, text, run_id) values (${id}, ${t.slice(0, 400)}, ${l.id})`;
  }
  await sql`
    update invest_rat_runs set urteil = ${sql.json({ ...urteil, memo })}, stufe = 'fertig', status = 'fertig',
      updated_at = now(), finished_at = now(), lock_until = null
    where id = ${l.id}`;
  await ratMelden(l, urteil).catch((e) => console.error("Agenten-Rat: Meldung", e));
}

// Push-Meldung nach dem Rat: neue oder geänderte Empfehlungen und große Kurssprünge seit dem letzten Rat
const WICHTIG = new Set<string>(["kaufen", "nachkaufen", "reduzieren", "verkaufen", "meiden"]);
const KURS_SCHWELLE = 8; // Prozent

async function ratMelden(l: Lauf, urteil: z.infer<typeof urteilSchema>) {
  const [vor] = await sql<{ urteil: { werte?: { key: string; empfehlung: string }[] } | null; daten: Marktdaten | null }[]>`
    select urteil, daten from invest_rat_runs
    where status = 'fertig' and id <> ${l.id} order by finished_at desc nulls last limit 1`;
  const [{ ausloeser }] = await sql<{ ausloeser: string }[]>`select ausloeser from invest_rat_runs where id = ${l.id}`;
  const name = (e: string) => EMPFEHLUNG[e as Empfehlung] ?? e;
  const punkte: string[] = [];
  for (const w of l.werte) {
    const teile: string[] = [];
    const u = urteil.werte.find((x) => x.key === w.key);
    const alt = vor?.urteil?.werte?.find((x) => x.key === w.key)?.empfehlung;
    if (u && alt && alt !== u.empfehlung) teile.push(`Richter jetzt „${name(u.empfehlung)}“ (vorher ${name(alt)})`);
    else if (u && !alt && WICHTIG.has(u.empfehlung)) teile.push(`Richter empfiehlt „${name(u.empfehlung)}“`);
    const k = l.daten.werte?.[w.key]?.kennzahlen, kAlt = vor?.daten?.werte?.[w.key]?.kennzahlen;
    if (k?.kurs && kAlt?.kurs && k.symbol === kAlt.symbol) {
      const d = (k.kurs / kAlt.kurs - 1) * 100;
      if (Math.abs(d) >= KURS_SCHWELLE) teile.push(`Kurs ${d > 0 ? "+" : "−"}${Math.abs(d).toFixed(0)} % seit dem letzten Rat`);
    }
    if (teile.length) punkte.push(`${w.name}: ${teile.join(", ")}`);
  }
  const url = `/fonds/rat?run=${l.id}`;
  if (punkte.length) {
    const rest = punkte.length > 3 ? ` · und ${punkte.length - 3} weitere` : "";
    await fondsAlarm({
      titel: `Agenten-Rat: ${punkte.length === 1 ? "eine Aktie" : `${punkte.length} Aktien`} auffällig`,
      text: punkte.slice(0, 3).join(" · ") + rest, url, quelle: "rat",
    });
  } else if (ausloeser === "woche") {
    await fondsAlarm({ titel: "Der Wochen-Rat ist fertig", text: "Nichts Auffälliges: keine neue Empfehlung und keine großen Kurssprünge.", url, quelle: "rat" });
  }
}

const STUFE_FN: Record<string, (l: Lauf) => Promise<void>> = {
  daten: stufeDaten, zusammenfassen: stufeZusammenfassen, runde1: stufeRunde1, runde2: stufeRunde2, richter: stufeRichter,
};

/** Führt die aktuelle Stufe aus (wenn niemand anderes gerade daran arbeitet) und stößt danach die nächste an. */
export async function stufeAusfuehren(id: string, kette = true) {
  const [frei] = await sql<{ stufe: string }[]>`
    update invest_rat_runs set lock_until = now() + make_interval(mins => ${LOCK_MIN}), updated_at = now()
    where id = ${id} and status = 'laeuft' and (lock_until is null or lock_until < now())
    returning stufe`;
  if (!frei) return;
  const l = await ladeLauf(id);
  if (!l) return;
  const fn = STUFE_FN[l.stufe];
  if (!fn) return;
  try {
    await fn(l);
  } catch (err) {
    console.error("AG-Fonds Rat:", l.stufe, err);
    const msg = err instanceof Error ? err.message.slice(0, 300) : "Unbekannter Fehler";
    await sql`update invest_rat_runs set status = 'fehler', error = ${`Stufe ${l.stufe}: ${msg}`}, finished_at = now(), lock_until = null where id = ${id}`;
    return;
  }
  if (kette) await anstossen(id, l.origin);
}

/**
 * Nächste Stufe in einem neuen Serveraufruf starten, damit jede Stufe ihr eigenes Zeitlimit hat.
 * Ohne CRON_SECRET oder Adresse läuft der Rest direkt weiter (kann bei vielen Werten zu lang werden).
 */
export async function anstossen(id: string, origin: string) {
  const [l] = await sql<{ status: string }[]>`select status from invest_rat_runs where id = ${id}`;
  if (l?.status !== "laeuft") return;
  const secret = process.env.CRON_SECRET;
  const basis = (process.env.APP_ORIGIN || origin || "").replace(/\/$/, "");
  if (secret && basis) {
    const ok = await fetch(`${basis}/api/fonds/rat/stufe`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${secret}` },
      body: JSON.stringify({ id }),
      signal: AbortSignal.timeout(15000),
    }).then((r) => r.ok).catch(() => false);
    if (ok) return;
  }
  await stufeAusfuehren(id, true);
}

export const AGENT_NAMEN: Record<string, string> = Object.fromEntries([...AGENTEN.map((a) => [a.id, a.name]), [RICHTER.id, RICHTER.name]]);
