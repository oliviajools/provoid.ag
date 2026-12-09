import "server-only";
import { sql } from "@/lib/db";
import { wertKey } from "./fonds";

/**
 * Marktdaten für den Agenten-Rat: Kursverläufe von Alpha Vantage (kostenloser Schlüssel, 25 Abfragen pro Tag),
 * daraus Kennzahlen und eine Monte-Carlo-Simulation. Alles hier ist Rechnen, keine KI.
 * Wochenschlusskurse reichen für Trends, Schwankung und Simulation und kosten nur eine Abfrage pro Wert.
 */

const AV = process.env.ALPHAVANTAGE_BASE_URL ?? "https://www.alphavantage.co/query";
type Punkt = [string, number]; // [Datum, Schlusskurs], aufsteigend sortiert

export type Wert = { key: string; name: string; isin: string; ticker: string; imDepot: boolean };

export type Kennzahlen = {
  symbol: string; waehrung: string; stand: string; kurs: number;
  rendite: { w4: number | null; w13: number | null; w52: number | null; j3: number | null; j5: number | null; j10: number | null };
  volaJahr: number | null;          // annualisierte Schwankung in %
  maxDrawdown3J: number | null;     // größter Rückgang in den letzten 3 Jahren in %
  hoch52: number | null; tief52: number | null; abstandHoch: number | null;
  sma10: number | null; sma40: number | null; rsi14: number | null;
  trend: "aufwaerts" | "abwaerts" | "seitwaerts" | "unklar";
  wochen: number;                   // wie viele Wochenkurse vorliegen
  verlauf: Punkt[];                 // die letzten drei Jahre für das Diagramm
};

export type MonteCarlo = {
  basis: string;                    // z. B. "156 Wochenrenditen"
  pfade: number;
  h13: Verteilung; h52: Verteilung;
};
export type Verteilung = { p5: number; p25: number; median: number; p75: number; p95: number; mittel: number; verlustW: number; minus20W: number };

export type Rohstoff = { id: string; name: string; einheit: string; stand: string; wert: number; veraenderung13w: number | null };

export type WertDaten = { key: string; name: string; symbol: string | null; fehler: string; kennzahlen: Kennzahlen | null; mc: MonteCarlo | null };
export type Marktdaten = { werte: Record<string, WertDaten>; rohstoffe: Rohstoff[]; abfragen: number; hinweise: string[] };

export class LimitFehler extends Error {}

let letzterAufruf = 0;
async function av(params: Record<string, string>): Promise<Record<string, unknown>> {
  const key = process.env.ALPHAVANTAGE_API_KEY?.trim();
  if (!key) throw new Error("ALPHAVANTAGE_API_KEY fehlt.");
  for (let versuch = 0; versuch < 2; versuch++) {
    const warten = letzterAufruf + 1300 - Date.now();
    if (warten > 0) await new Promise((r) => setTimeout(r, warten));
    letzterAufruf = Date.now();
    const url = `${AV}?${new URLSearchParams({ ...params, apikey: key })}`;
    const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(25000) });
    if (!res.ok) throw new Error(`Alpha Vantage antwortet mit Status ${res.status}.`);
    const data = await res.json() as Record<string, unknown>;
    const hinweis = String(data["Note"] ?? data["Information"] ?? "");
    if (!hinweis) {
      if (data["Error Message"]) throw new Error(String(data["Error Message"]).slice(0, 200));
      return data;
    }
    // Tageslimit: nicht weiter versuchen. Zu schnell hintereinander: kurz warten, einmal neu.
    if (/per day|daily|25 requests|premium/i.test(hinweis)) throw new LimitFehler(hinweis.slice(0, 200));
    await new Promise((r) => setTimeout(r, 15000));
  }
  throw new LimitFehler("Alpha Vantage bremst gerade. Später noch einmal versuchen.");
}

const BEVORZUGT: Record<string, string[]> = {
  US: ["United States"], DE: ["XETRA", "Frankfurt"], GB: ["United Kingdom"], CA: ["Toronto"],
};

/** Findet das Alpha-Vantage-Symbol eines Werts (zwischengespeichert, von Hand überschreibbar). */
export async function symbolFuer(w: Wert, zaehle: () => void): Promise<{ symbol: string; currency: string } | null> {
  const [s] = await sql<{ symbol: string; currency: string }[]>`select symbol, currency from invest_symbols where key = ${w.key}`;
  if (s) return s;
  const suche = (w.ticker || w.name).trim();
  if (!suche) return null;
  zaehle();
  const data = await av({ function: "SYMBOL_SEARCH", keywords: suche });
  type Treffer = Record<string, string>;
  const treffer = ((data.bestMatches as Treffer[] | undefined) ?? []).filter((t) => /equity|etf/i.test(t["3. type"] ?? ""));
  if (!treffer.length) return null;
  const land = w.isin.slice(0, 2).toUpperCase();
  const vorlieben = [...(BEVORZUGT[land] ?? []), "XETRA", "United States"];
  let wahl = treffer[0];
  for (const region of vorlieben) {
    const t = treffer.find((x) => x["4. region"] === region);
    if (t) { wahl = t; break; }
  }
  const out = { symbol: wahl["1. symbol"], currency: wahl["8. currency"] ?? "" };
  await sql`
    insert into invest_symbols (key, symbol, name, region, currency)
    values (${w.key}, ${out.symbol}, ${wahl["2. name"] ?? ""}, ${wahl["4. region"] ?? ""}, ${out.currency})
    on conflict (key) do nothing`;
  return out;
}

async function verlauf(symbol: string, currency: string, zaehle: () => void): Promise<Punkt[]> {
  const [h] = await sql<{ series: Punkt[]; frisch: boolean }[]>`
    select series, fetched_on >= (now() at time zone 'Europe/Berlin')::date as frisch from invest_history where symbol = ${symbol}`;
  if (h?.frisch) return h.series;
  try {
    zaehle();
    const data = await av({ function: "TIME_SERIES_WEEKLY", symbol });
    const ts = data["Weekly Time Series"] as Record<string, Record<string, string>> | undefined;
    if (!ts) throw new Error(`Keine Kurse für ${symbol}.`);
    const series: Punkt[] = Object.entries(ts)
      .map(([d, v]) => [d, Number(v["4. close"])] as Punkt)
      .filter(([, c]) => Number.isFinite(c) && c > 0)
      .sort((a, b) => a[0].localeCompare(b[0]));
    await sql`
      insert into invest_history (symbol, series, currency, fetched_on)
      values (${symbol}, ${sql.json(series)}, ${currency}, (now() at time zone 'Europe/Berlin')::date)
      on conflict (symbol) do update set series = excluded.series, currency = coalesce(nullif(excluded.currency, ''), invest_history.currency),
        fetched_on = excluded.fetched_on, updated_at = now()`;
    return series;
  } catch (err) {
    if (h) return h.series; // lieber ältere Kurse als gar keine
    throw err;
  }
}

/** Gespeicherten Kursverlauf lesen, ohne neue Abfrage (für die Auswertung der Aussagen). */
export async function gespeicherterVerlauf(symbol: string): Promise<Punkt[]> {
  const [h] = await sql<{ series: Punkt[] }[]>`select series from invest_history where symbol = ${symbol}`;
  return h?.series ?? [];
}

const ROHSTOFFE = [
  { id: "WTI", name: "Rohöl WTI", fn: "WTI", interval: "weekly" },
  { id: "BRENT", name: "Rohöl Brent", fn: "BRENT", interval: "weekly" },
  { id: "COPPER", name: "Kupfer", fn: "COPPER", interval: "monthly" },
] as const;

async function rohstoffe(zaehle: () => void): Promise<Rohstoff[]> {
  const out: Rohstoff[] = [];
  for (const r of ROHSTOFFE) {
    const key = `ROHSTOFF:${r.id}`;
    const [h] = await sql<{ series: Punkt[]; currency: string; frisch: boolean }[]>`
      select series, currency, fetched_on >= (now() at time zone 'Europe/Berlin')::date as frisch from invest_history where symbol = ${key}`;
    let series = h?.series ?? [];
    let einheit = h?.currency ?? "";
    if (!h?.frisch) {
      try {
        zaehle();
        const data = await av({ function: r.fn, interval: r.interval });
        series = ((data.data as { date: string; value: string }[] | undefined) ?? [])
          .map((d) => [d.date, Number(d.value)] as Punkt)
          .filter(([, v]) => Number.isFinite(v) && v > 0)
          .sort((a, b) => a[0].localeCompare(b[0]))
          .slice(-260);
        einheit = String(data.unit ?? "");
        if (series.length) await sql`
          insert into invest_history (symbol, series, currency, fetched_on)
          values (${key}, ${sql.json(series)}, ${einheit}, (now() at time zone 'Europe/Berlin')::date)
          on conflict (symbol) do update set series = excluded.series, currency = excluded.currency, fetched_on = excluded.fetched_on, updated_at = now()`;
      } catch (err) {
        if (err instanceof LimitFehler) throw err;
        console.error("AG-Fonds: Rohstoff", r.id, err);
      }
    }
    if (!series.length) continue;
    const [stand, wert] = series.at(-1)!;
    const vorher = r.interval === "monthly" ? series.at(-4) : series.at(-14);
    out.push({ id: r.id, name: r.name, einheit, stand, wert, veraenderung13w: vorher ? (wert / vorher[1] - 1) * 100 : null });
  }
  return out;
}

// ---------- Rechnen ----------

const runde = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

function rendite(s: Punkt[], wochen: number): number | null {
  if (s.length <= wochen) return null;
  return runde((s.at(-1)![1] / s.at(-1 - wochen)![1] - 1) * 100, 1);
}
function sma(s: Punkt[], n: number): number | null {
  if (s.length < n) return null;
  return runde(s.slice(-n).reduce((a, [, c]) => a + c, 0) / n);
}
function rsi(s: Punkt[], n = 14): number | null {
  if (s.length < n + 1) return null;
  let auf = 0, ab = 0;
  for (let i = s.length - n; i < s.length; i++) {
    const d = s[i][1] - s[i - 1][1];
    if (d > 0) auf += d; else ab -= d;
  }
  if (ab === 0) return 100;
  return runde(100 - 100 / (1 + auf / ab), 0);
}
function logRenditen(s: Punkt[], n: number): number[] {
  const t = s.slice(-(n + 1));
  const out: number[] = [];
  for (let i = 1; i < t.length; i++) out.push(Math.log(t[i][1] / t[i - 1][1]));
  return out;
}

export function kennzahlen(symbol: string, waehrung: string, s: Punkt[]): Kennzahlen {
  const [stand, kurs] = s.at(-1)!;
  const r = logRenditen(s, 156);
  const m = r.reduce((a, b) => a + b, 0) / (r.length || 1);
  const sd = Math.sqrt(r.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, r.length - 1));
  const j3 = s.slice(-157);
  let spitze = 0, mdd = 0;
  for (const [, c] of j3) { spitze = Math.max(spitze, c); mdd = Math.min(mdd, c / spitze - 1); }
  const j1 = s.slice(-52).map(([, c]) => c);
  const hoch = j1.length ? Math.max(...j1) : null, tief = j1.length ? Math.min(...j1) : null;
  const s10 = sma(s, 10), s40 = sma(s, 40);
  let trend: Kennzahlen["trend"] = "unklar";
  if (s10 && s40) trend = kurs > s40 && s10 > s40 * 1.01 ? "aufwaerts" : kurs < s40 && s10 < s40 * 0.99 ? "abwaerts" : "seitwaerts";
  const schritt = Math.max(1, Math.ceil(j3.length / 156));
  return {
    symbol, waehrung, stand, kurs,
    rendite: { w4: rendite(s, 4), w13: rendite(s, 13), w52: rendite(s, 52), j3: rendite(s, 156), j5: rendite(s, 260), j10: rendite(s, 520) },
    volaJahr: r.length > 20 ? runde(sd * Math.sqrt(52) * 100, 1) : null,
    maxDrawdown3J: j3.length > 20 ? runde(mdd * 100, 1) : null,
    hoch52: hoch, tief52: tief, abstandHoch: hoch ? runde((kurs / hoch - 1) * 100, 1) : null,
    sma10: s10, sma40: s40, rsi14: rsi(s), trend, wochen: s.length,
    verlauf: j3.filter((_, i) => i % schritt === 0 || i === j3.length - 1),
  };
}

/** Kleiner Zufallsgenerator mit Startwert: dieselben Daten ergeben dieselbe Simulation. */
function zufall(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Monte-Carlo-Simulation durch Ziehen echter Wochenrenditen der letzten drei Jahre (Bootstrap).
 * So bleiben auch heftige Wochen erhalten. Ergebnis: Verteilung möglicher Renditen in 13 und 52 Wochen.
 */
export function monteCarlo(symbol: string, s: Punkt[], pfade = 4000): MonteCarlo | null {
  const r = logRenditen(s, 156);
  if (r.length < 52) return null;
  let seed = 7;
  for (const ch of symbol + s.at(-1)![0]) seed = Math.imul(seed ^ ch.charCodeAt(0), 16777619);
  const rnd = zufall(seed);
  const sim = (wochen: number): Verteilung => {
    const out = new Float64Array(pfade);
    for (let p = 0; p < pfade; p++) {
      let sum = 0;
      for (let w = 0; w < wochen; w++) sum += r[Math.floor(rnd() * r.length)];
      out[p] = (Math.exp(sum) - 1) * 100;
    }
    out.sort();
    const q = (x: number) => runde(out[Math.min(pfade - 1, Math.floor(x * pfade))], 1);
    const mittel = out.reduce((a, b) => a + b, 0) / pfade;
    return {
      p5: q(0.05), p25: q(0.25), median: q(0.5), p75: q(0.75), p95: q(0.95), mittel: runde(mittel, 1),
      verlustW: runde(out.filter((x) => x < 0).length / pfade * 100, 0),
      minus20W: runde(out.filter((x) => x <= -20).length / pfade * 100, 0),
    };
  };
  return { basis: `${r.length} Wochenrenditen`, pfade, h13: sim(13), h52: sim(52) };
}

/** Holt alles, was der Rat an Zahlen braucht. Bricht bei erreichtem Tageslimit nicht ab, sondern nimmt, was da ist. */
export async function sammleMarktdaten(werte: Wert[]): Promise<Marktdaten> {
  let abfragen = 0;
  const zaehle = () => { abfragen++; };
  const hinweise: string[] = [];
  const out: Record<string, WertDaten> = {};
  let limit = false;
  for (const w of werte) {
    const d: WertDaten = { key: w.key, name: w.name, symbol: null, fehler: "", kennzahlen: null, mc: null };
    out[w.key] = d;
    try {
      const sym = await symbolFuer(w, zaehle);
      if (!sym) { d.fehler = "Kein Kurssymbol gefunden. Im Agenten-Rat von Hand eintragen."; continue; }
      d.symbol = sym.symbol;
      const s = limit ? await gespeicherterVerlauf(sym.symbol) : await verlauf(sym.symbol, sym.currency, zaehle);
      if (s.length < 30) { d.fehler = "Zu wenige Kurse für Kennzahlen."; continue; }
      d.kennzahlen = kennzahlen(sym.symbol, sym.currency, s);
      d.mc = monteCarlo(sym.symbol, s);
    } catch (err) {
      if (err instanceof LimitFehler) {
        limit = true;
        d.fehler = "Tageslimit von Alpha Vantage erreicht.";
        if (d.symbol) {
          const s = await gespeicherterVerlauf(d.symbol);
          if (s.length >= 30) { d.kennzahlen = kennzahlen(d.symbol, "", s); d.mc = monteCarlo(d.symbol, s); d.fehler = "Ältere gespeicherte Kurse, Tageslimit erreicht."; }
        }
      } else {
        d.fehler = err instanceof Error ? err.message.slice(0, 200) : "Kurse nicht abrufbar.";
      }
    }
  }
  let roh: Rohstoff[] = [];
  if (!limit) {
    try { roh = await rohstoffe(zaehle); } catch { limit = true; }
  }
  if (limit) hinweise.push("Das Tageslimit von Alpha Vantage (25 Abfragen) war erreicht. Für einige Werte fehlen frische Kurse.");
  return { werte: out, rohstoffe: roh, abfragen, hinweise };
}

export { wertKey };

/** Kursverlauf eines Symbols auffrischen (für fällige Aussagen). Gibt bei Limit oder Fehler die gespeicherten Kurse zurück. */
export async function aktualisiereVerlauf(symbol: string): Promise<Punkt[]> {
  try { return await verlauf(symbol, "", () => {}); } catch { return gespeicherterVerlauf(symbol); }
}
