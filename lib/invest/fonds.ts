import "server-only";
import { redirect } from "next/navigation";
import { sql } from "@/lib/db";
import { requireUser, type User } from "@/lib/auth";

/** Wer den AG-Fonds sehen und bearbeiten darf: Coaches und alle AGs, für die er freigeschaltet ist. */
export async function fondsZugang(user: User): Promise<{ ok: boolean; limit: number }> {
  if (user.role === "coach") return { ok: true, limit: 0 };
  if (!user.group_id) return { ok: false, limit: 0 };
  const [g] = await sql<{ inv_enabled: boolean; inv_limit: number }[]>`select inv_enabled, inv_limit from groups where id = ${user.group_id}`;
  return { ok: !!g?.inv_enabled, limit: g?.inv_limit ?? 0 };
}

export async function requireFonds() {
  const user = await requireUser();
  const z = await fondsZugang(user);
  if (!z.ok) redirect(user.role === "coach" ? "/coach" : "/start");
  return { user, limit: z.limit };
}

export type Settings = {
  fund_name: string; start_capital: number; start_date: string | null;
  wikifolio_url: string; wikifolio_symbol: string;
  max_weight_pct: number; min_positions: number; max_positions: number;
  regeln: string[]; strategie: string;
};

export async function ladeSettings(): Promise<Settings> {
  const [s] = await sql<Settings[]>`
    select fund_name, start_capital::float8 as start_capital, to_char(start_date, 'YYYY-MM-DD') as start_date,
           wikifolio_url, wikifolio_symbol, max_weight_pct::float8 as max_weight_pct, min_positions, max_positions, regeln, strategie
    from invest_settings where id = 1`;
  return s ?? {
    fund_name: "AG-Fonds", start_capital: 100000, start_date: null, wikifolio_url: "", wikifolio_symbol: "",
    max_weight_pct: 10, min_positions: 10, max_positions: 15, regeln: [], strategie: "",
  };
}

export type Trade = {
  id: string; trade_date: string; side: "kauf" | "verkauf"; name: string; isin: string; ticker: string;
  qty: number; price: number; fees: number; comment: string; source: string; by: string | null;
};

export async function ladeTrades(): Promise<Trade[]> {
  return sql<Trade[]>`
    select t.id, to_char(t.trade_date, 'YYYY-MM-DD') as trade_date, t.side, t.name, t.isin, t.ticker,
           t.qty::float8 as qty, t.price::float8 as price, t.fees::float8 as fees, t.comment, t.source, u.pseudonym as by
    from invest_trades t left join users u on u.id = t.created_by
    order by t.trade_date asc, t.created_at asc`;
}

export type Price = { key: string; name: string; price: number; currency: string; as_of: string; source: string; updated: string };

export async function ladeKurse(): Promise<Map<string, Price>> {
  const rows = await sql<Price[]>`
    select key, name, price::float8 as price, currency, as_of, source,
           to_char(updated_at at time zone 'Europe/Berlin', 'DD.MM.YYYY HH24:MI') as updated
    from invest_prices`;
  return new Map(rows.map((r) => [r.key, r]));
}

/** Einheitlicher Schlüssel für einen Wert: ISIN vor Ticker vor Name. */
export function wertKey(w: { isin?: string | null; ticker?: string | null; name?: string | null }) {
  const isin = (w.isin ?? "").trim().toUpperCase();
  if (isin) return isin;
  const t = (w.ticker ?? "").trim().toUpperCase();
  if (t) return `T:${t}`;
  return `N:${(w.name ?? "").trim().toLowerCase()}`;
}

export type Position = {
  key: string; name: string; isin: string; ticker: string;
  qty: number; cost: number; avg: number;
  price: number; priceFrom: "kurs" | "letzter_trade"; priceInfo: string; currency: string;
  value: number; pl: number; plPct: number; weight: number;
};

export type Depot = {
  positions: Position[]; cash: number; invested: number; total: number;
  realized: number; perfPct: number; fees: number; tradeCount: number;
};

/** Rechnet das Depot aus allen Trades nach (Durchschnittskosten-Methode). */
export function berechneDepot(trades: Trade[], kurse: Map<string, Price>, startCapital: number): Depot {
  const pos = new Map<string, { name: string; isin: string; ticker: string; qty: number; cost: number; last: number; lastDate: string }>();
  let cash = startCapital;
  let realized = 0;
  let fees = 0;
  for (const t of trades) {
    const k = wertKey(t);
    const p = pos.get(k) ?? { name: t.name, isin: t.isin, ticker: t.ticker, qty: 0, cost: 0, last: t.price, lastDate: t.trade_date };
    p.name = t.name || p.name; p.isin = t.isin || p.isin; p.ticker = t.ticker || p.ticker;
    p.last = t.price; p.lastDate = t.trade_date;
    fees += t.fees;
    if (t.side === "kauf") {
      p.qty += t.qty;
      p.cost += t.qty * t.price + t.fees;
      cash -= t.qty * t.price + t.fees;
    } else {
      const q = Math.min(t.qty, p.qty);
      const avg = p.qty > 0 ? p.cost / p.qty : 0;
      realized += q * t.price - t.fees - q * avg;
      p.cost -= q * avg;
      p.qty -= q;
      cash += q * t.price - t.fees;
    }
    pos.set(k, p);
  }

  const positions: Position[] = [];
  for (const [key, p] of pos) {
    if (p.qty <= 1e-9) continue;
    const k = kurse.get(key);
    const price = k?.price ?? p.last;
    const value = p.qty * price;
    positions.push({
      key, name: p.name, isin: p.isin, ticker: p.ticker, qty: p.qty, cost: p.cost, avg: p.cost / p.qty,
      price, priceFrom: k ? "kurs" : "letzter_trade",
      priceInfo: k ? [k.as_of || k.updated, k.source].filter(Boolean).join(" · ") : `letzter Trade am ${p.lastDate}`,
      currency: k?.currency ?? "EUR",
      value, pl: value - p.cost, plPct: p.cost > 0 ? (value - p.cost) / p.cost * 100 : 0, weight: 0,
    });
  }
  const invested = positions.reduce((s, p) => s + p.value, 0);
  const total = cash + invested;
  for (const p of positions) p.weight = total > 0 ? p.value / total * 100 : 0;
  positions.sort((a, b) => b.value - a.value);
  return {
    positions, cash, invested, total, realized, fees, tradeCount: trades.length,
    perfPct: startCapital > 0 ? (total - startCapital) / startCapital * 100 : 0,
  };
}

export type Pruefung = { ok: boolean; text: string };

/** Die Regeln, die sich automatisch prüfen lassen. Der Rest bleibt Aufgabe des Risiko-Teams. */
export function pruefeStatut(d: Depot, s: Settings): Pruefung[] {
  const out: Pruefung[] = [];
  const zuSchwer = d.positions.filter((p) => p.weight > s.max_weight_pct + 0.05);
  out.push(zuSchwer.length
    ? { ok: false, text: `Über ${fmtZahl(s.max_weight_pct)} %: ${zuSchwer.map((p) => `${p.name} (${fmtZahl(p.weight, 1)} %)`).join(", ")}` }
    : { ok: true, text: `Keine Position über ${fmtZahl(s.max_weight_pct)} %` });
  const n = d.positions.length;
  out.push(n >= s.min_positions && n <= s.max_positions
    ? { ok: true, text: `${n} Positionen, Ziel ${s.min_positions} bis ${s.max_positions}` }
    : { ok: false, text: `${n} Positionen, Ziel ${s.min_positions} bis ${s.max_positions}` });
  out.push(d.cash >= 0
    ? { ok: true, text: "Kein negatives Barguthaben" }
    : { ok: false, text: `Barguthaben negativ: ${fmtEuro(d.cash)}. Fehlt ein Verkauf, oder stimmt das Startkapital?` });
  const alt = d.positions.filter((p) => p.priceFrom === "letzter_trade");
  out.push(alt.length
    ? { ok: false, text: `Ohne aktuellen Kurs: ${alt.map((p) => p.name).join(", ")}. Depot-Check laufen lassen oder Kurs eintragen.` }
    : { ok: true, text: "Alle Positionen haben einen Kurs" });
  return out;
}

export async function laufeDieseWoche(groupId: string | null): Promise<number> {
  if (!groupId) return 0;
  const [{ n }] = await sql<{ n: number }[]>`
    select count(*)::int as n from invest_runs
    where group_id = ${groupId}
      and created_at >= (date_trunc('week', now() at time zone 'Europe/Berlin') at time zone 'Europe/Berlin')`;
  return n;
}

const nf = (d: number) => new Intl.NumberFormat("de-DE", { minimumFractionDigits: d, maximumFractionDigits: d });
export const fmtEuro = (n: number) => `${nf(2).format(n)} €`;
export const fmtZahl = (n: number, d = 0) => nf(d).format(n);
export const fmtPct = (n: number) => `${n > 0 ? "+" : ""}${nf(1).format(n)} %`;
export const fmtStueck = (n: number) => new Intl.NumberFormat("de-DE", { maximumFractionDigits: 4 }).format(n);
