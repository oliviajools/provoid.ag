import "server-only";
import { sql } from "@/lib/db";
import { wertKey } from "./fonds";

/**
 * Anbindung an das wikifolio.
 *
 * wikifolio bietet keine offene Schnittstelle für Privatkonten. Bis wikifolio einen Zugang freischaltet,
 * trägt der Trading-Desk jeden ausgeführten Trade im Dashboard ein („manuell“).
 *
 * Sobald es einen Zugang gibt, werden in Vercel gesetzt:
 *   WIKIFOLIO_API_BASE   z. B. https://api.wikifolio.com (laut Doku von wikifolio)
 *   WIKIFOLIO_API_TOKEN  der Zugangsschlüssel
 * und in den Fonds-Einstellungen das wikifolio-Symbol (z. B. WF000AGFND).
 *
 * Die Pfade und Feldnamen unten sind ein begründeter Platzhalter. Sie werden an die Doku angepasst,
 * die wikifolio mit dem Zugang schickt: nur die Funktion holeTrades muss sich dann ändern.
 */

export type WikifolioStatus =
  | { modus: "manuell"; grund: string }
  | { modus: "api"; symbol: string };

export function wikifolioStatus(symbol: string): WikifolioStatus {
  if (!process.env.WIKIFOLIO_API_BASE || !process.env.WIKIFOLIO_API_TOKEN)
    return { modus: "manuell", grund: "Noch kein Zugang zur wikifolio-Schnittstelle. Trades werden von Hand eingetragen." };
  if (!symbol) return { modus: "manuell", grund: "Zugang ist da, aber in den Einstellungen fehlt das wikifolio-Symbol." };
  return { modus: "api", symbol };
}

type ApiTrade = {
  id: string; date: string; side: "kauf" | "verkauf"; name: string; isin: string; qty: number; price: number; fees: number; comment: string;
};

/** Platzhalter: Trades eines wikifolios abholen. Anpassen, sobald die Doku vorliegt. */
async function holeTrades(symbol: string): Promise<ApiTrade[]> {
  const base = process.env.WIKIFOLIO_API_BASE!.replace(/\/$/, "");
  const res = await fetch(`${base}/wikifolios/${encodeURIComponent(symbol)}/trades`, {
    headers: { authorization: `Bearer ${process.env.WIKIFOLIO_API_TOKEN}`, accept: "application/json" },
    signal: AbortSignal.timeout(20000),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`wikifolio antwortet mit Status ${res.status}`);
  const data = await res.json() as { trades?: Record<string, unknown>[] } | Record<string, unknown>[];
  const rows = Array.isArray(data) ? data : data.trades ?? [];
  return rows.map((r): ApiTrade => ({
    id: String(r.id ?? r.tradeId ?? ""),
    date: String(r.executionDate ?? r.date ?? "").slice(0, 10),
    side: /sell|verkauf/i.test(String(r.side ?? r.orderType ?? "")) ? "verkauf" : "kauf",
    name: String(r.name ?? r.instrumentName ?? ""),
    isin: String(r.isin ?? ""),
    qty: Number(r.quantity ?? r.qty ?? 0),
    price: Number(r.executionPrice ?? r.price ?? 0),
    fees: Number(r.fees ?? 0),
    comment: String(r.comment ?? ""),
  })).filter((t) => t.id && t.date && t.qty > 0 && t.price > 0);
}

/** Holt neue Trades aus dem wikifolio und trägt sie ein. Doppelte werden über die wikifolio-ID erkannt. */
export async function synchronisiere(symbol: string, userId: string): Promise<{ neu: number }> {
  const trades = await holeTrades(symbol);
  let neu = 0;
  for (const t of trades) {
    const marker = `wikifolio:${t.id}`;
    const [da] = await sql`select 1 from invest_trades where source = ${marker} limit 1`;
    if (da) continue;
    await sql`
      insert into invest_trades (trade_date, side, name, isin, qty, price, fees, comment, source, created_by)
      values (${t.date}, ${t.side}, ${t.name}, ${t.isin.toUpperCase()}, ${t.qty}, ${t.price}, ${t.fees}, ${t.comment}, ${marker}, ${userId})`;
    await sql`
      insert into invest_prices (key, name, price, currency, as_of, source)
      values (${wertKey(t)}, ${t.name}, ${t.price}, 'EUR', ${t.date.split("-").reverse().join(".")}, 'wikifolio (letzter Trade)')
      on conflict (key) do nothing`;
    neu++;
  }
  return { neu };
}
