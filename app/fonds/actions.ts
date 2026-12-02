"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { sql } from "@/lib/db";
import { berechneDepot, fmtZahl, ladeKurse, ladeSettings, ladeTrades, requireFonds, wertKey } from "@/lib/invest/fonds";
import { synchronisiere, wikifolioStatus } from "@/lib/invest/wikifolio";

const zahl = (min = 0) => z.preprocess((v) => typeof v === "string" ? Number(v.replace(/\./g, "").replace(",", ".")) : v,
  z.number({ message: "Bitte eine Zahl eintragen." }).refine((n) => Number.isFinite(n) && n >= min, `Bitte eine Zahl ab ${min} eintragen.`));
// Zahlen kommen mit Komma (12,50) oder Punkt (12.50). Ein einzelner Punkt mit bis zu 4 Nachkommastellen gilt als Dezimalpunkt.
const dezimal = (min = 0) => z.preprocess((v) => {
  if (typeof v !== "string") return v;
  const s = v.trim().replace(/\s|€/g, "");
  if (/^\d+\.\d{1,4}$/.test(s)) return Number(s);
  return Number(s.replace(/\./g, "").replace(",", "."));
}, z.number({ message: "Bitte eine Zahl eintragen." }).refine((n) => Number.isFinite(n) && n > min, "Bitte eine Zahl größer als 0 eintragen."));
const text = (max: number) => z.string().trim().max(max);
const isin = z.string().trim().toUpperCase().refine((s) => s === "" || /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/.test(s), "Die ISIN hat 12 Zeichen, zum Beispiel DE0008404005.");

function zurueck(path: string, msg: { ok?: string; err?: string }): never {
  const q = new URLSearchParams(msg as Record<string, string>).toString();
  const [pfad, anker] = path.split("#");
  redirect(`${pfad}${pfad.includes("?") ? "&" : "?"}${q}${anker ? `#${anker}` : ""}`);
}
const alles = () => { for (const p of ["/fonds", "/fonds/handel", "/fonds/agent", "/fonds/statut"]) revalidatePath(p); };
const f = (form: FormData, k: string) => String(form.get(k) ?? "");

/** Gewicht, das eine Position nach einem Kauf hätte. */
async function gewichtNachKauf(w: { name: string; isin: string; ticker: string }, qty: number, price: number) {
  const [s, trades, kurse] = await Promise.all([ladeSettings(), ladeTrades(), ladeKurse()]);
  const d = berechneDepot(trades, kurse, s.start_capital);
  const p = d.positions.find((x) => x.key === wertKey(w));
  const neu = (p?.value ?? 0) + qty * price;
  return { weight: d.total > 0 ? neu / d.total * 100 : 100, max: s.max_weight_pct, cash: d.cash, held: p?.qty ?? 0 };
}

// ---------- Order-Tickets ----------

export async function ticketAnlegen(form: FormData) {
  const { user } = await requireFonds();
  // Bei einem Fehler bleibt das Formular ausgefüllt
  const back = `/fonds/handel?${new URLSearchParams({
    side: f(form, "side"), name: f(form, "name"), isin: f(form, "isin"), ticker: f(form, "ticker"),
    qty: f(form, "qty"), limit: f(form, "limit_price"), these: f(form, "these"), run: f(form, "run_id"),
  }).toString()}#neu`;
  const p = z.object({
    side: z.enum(["kauf", "verkauf"]),
    name: text(80).min(2, "Name der Aktie fehlt."),
    isin, ticker: text(16),
    qty: dezimal(), limit_price: dezimal(),
    these: text(800).min(20, "Ohne These keine Order: Schreibt in einem Satz, warum."),
    run_id: z.string().uuid().optional().or(z.literal("")),
  }).safeParse({
    side: f(form, "side"), name: f(form, "name"), isin: f(form, "isin"), ticker: f(form, "ticker"),
    qty: f(form, "qty"), limit_price: f(form, "limit_price"), these: f(form, "these"), run_id: f(form, "run_id"),
  });
  if (!p.success) zurueck(back, { err: p.error.issues[0].message });
  const t = p.data;
  const g = await gewichtNachKauf(t, t.qty, t.limit_price);
  if (t.side === "kauf") {
    if (g.weight > g.max + 0.05) zurueck(back, { err: `Nach dem Kauf hätte ${t.name} ${fmtZahl(g.weight, 1)} % am Depot. Das Statut erlaubt ${fmtZahl(g.max)} %. Weniger Stück nehmen.` });
    if (t.qty * t.limit_price > g.cash) zurueck(back, { err: "Dafür reicht das Barguthaben nicht." });
  } else if (t.qty > g.held + 1e-9) {
    zurueck(back, { err: `Im Depot liegen nur ${fmtZahl(g.held, 2)} Stück ${t.name}.` });
  }
  await sql`
    insert into invest_tickets (side, name, isin, ticker, qty, limit_price, these, run_id, created_by)
    values (${t.side}, ${t.name}, ${t.isin}, ${t.ticker.toUpperCase()}, ${t.qty}, ${t.limit_price}, ${t.these}, ${t.run_id || null}, ${user.id})`;
  alles();
  zurueck("/fonds/handel", { ok: "Ticket angelegt. Jetzt stimmt das Komitee ab." });
}

export async function ticketEntscheiden(status: "freigegeben" | "abgelehnt", form: FormData) {
  const { user } = await requireFonds();
  const abstimmung = f(form, "abstimmung").trim().slice(0, 200);
  if (!["freigegeben", "abgelehnt"].includes(status)) zurueck("/fonds/handel", { err: "Ungültige Entscheidung." });
  if (abstimmung.length < 3) zurueck("/fonds/handel", { err: "Tragt das Ergebnis der Abstimmung ein, zum Beispiel „7 ja, 2 nein“." });
  await sql`
    update invest_tickets set status = ${status}, abstimmung = ${abstimmung}, decided_by = ${user.id}, decided_at = now()
    where id = ${f(form, "id")} and status = 'entwurf'`;
  alles();
  zurueck("/fonds/handel", { ok: status === "freigegeben" ? "Freigegeben. Der Trading-Desk kann die Order im wikifolio setzen." : "Abgelehnt und abgelegt." });
}

export async function ticketAusfuehren(form: FormData) {
  const { user } = await requireFonds();
  const p = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Datum fehlt."), qty: dezimal(), price: dezimal(), fees: zahl(0) })
    .safeParse({ date: f(form, "date"), qty: f(form, "qty"), price: f(form, "price"), fees: f(form, "fees") || "0" });
  if (!p.success) zurueck("/fonds/handel", { err: p.error.issues[0].message });
  const [t] = await sql<{ id: string; side: string; name: string; isin: string; ticker: string; these: string }[]>`
    select id, side, name, isin, ticker, these from invest_tickets where id = ${f(form, "id")} and status = 'freigegeben'`;
  if (!t) zurueck("/fonds/handel", { err: "Dieses Ticket ist nicht freigegeben." });
  await sql.begin(async (tx) => {
    await tx`
      insert into invest_trades (trade_date, side, name, isin, ticker, qty, price, fees, comment, ticket_id, created_by)
      values (${p.data.date}, ${t.side}, ${t.name}, ${t.isin}, ${t.ticker}, ${p.data.qty}, ${p.data.price}, ${p.data.fees}, ${t.these}, ${t.id}, ${user.id})`;
    await tx`update invest_tickets set status = 'ausgefuehrt' where id = ${t.id}`;
    await tx`
      insert into invest_prices (key, name, price, currency, as_of, source)
      values (${wertKey(t)}, ${t.name}, ${p.data.price}, 'EUR', ${p.data.date.split("-").reverse().join(".")}, 'Ausführungskurs im wikifolio')
      on conflict (key) do update set price = excluded.price, as_of = excluded.as_of, source = excluded.source, updated_at = now()`;
  });
  alles();
  zurueck("/fonds/handel", { ok: "Eingetragen. Das Depot ist aktualisiert." });
}

export async function ticketLoeschen(form: FormData) {
  const { user } = await requireFonds();
  await sql`delete from invest_tickets where id = ${f(form, "id")} and status in ('entwurf', 'abgelehnt')
    and (created_by = ${user.id} or ${user.role === "coach"})`;
  alles();
  zurueck("/fonds/handel", { ok: "Ticket gelöscht." });
}

// ---------- Trades und Kurse ----------

export async function tradeEintragen(form: FormData) {
  const { user } = await requireFonds();
  const p = z.object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Datum fehlt."),
    side: z.enum(["kauf", "verkauf"]),
    name: text(80).min(2, "Name der Aktie fehlt."), isin, ticker: text(16),
    qty: dezimal(), price: dezimal(), fees: zahl(0),
    comment: text(800).min(10, "Jeder Trade braucht einen Kommentar, so steht es im Statut."),
  }).safeParse({
    date: f(form, "date"), side: f(form, "side"), name: f(form, "name"), isin: f(form, "isin"), ticker: f(form, "ticker"),
    qty: f(form, "qty"), price: f(form, "price"), fees: f(form, "fees") || "0", comment: f(form, "comment"),
  });
  if (!p.success) zurueck("/fonds/handel#trade", { err: p.error.issues[0].message });
  const t = p.data;
  if (t.side === "verkauf") {
    const g = await gewichtNachKauf(t, 0, 1);
    if (t.qty > g.held + 1e-9) zurueck("/fonds/handel#trade", { err: `Im Depot liegen nur ${fmtZahl(g.held, 2)} Stück ${t.name}. Stimmen Name oder ISIN?` });
  }
  await sql`
    insert into invest_trades (trade_date, side, name, isin, ticker, qty, price, fees, comment, created_by)
    values (${t.date}, ${t.side}, ${t.name}, ${t.isin}, ${t.ticker.toUpperCase()}, ${t.qty}, ${t.price}, ${t.fees}, ${t.comment}, ${user.id})`;
  alles();
  zurueck("/fonds/handel", { ok: "Trade eingetragen." });
}

export async function tradeLoeschen(form: FormData) {
  const { user } = await requireFonds();
  await sql`delete from invest_trades where id = ${f(form, "id")}
    and (${user.role === "coach"} or (created_by = ${user.id} and created_at > now() - interval '1 day'))`;
  alles();
  zurueck("/fonds/handel", { ok: "Trade gelöscht." });
}

export async function kursSetzen(form: FormData) {
  await requireFonds();
  const p = dezimal().safeParse(f(form, "price"));
  if (!p.success) zurueck("/fonds", { err: "Bitte einen Kurs in Euro eintragen." });
  const heute = new Date().toLocaleDateString("de-DE", { timeZone: "Europe/Berlin" });
  await sql`
    insert into invest_prices (key, name, price, currency, as_of, source)
    values (${f(form, "key")}, ${f(form, "name")}, ${p.data}, 'EUR', ${heute}, 'von Hand eingetragen')
    on conflict (key) do update set price = excluded.price, as_of = excluded.as_of, source = excluded.source, updated_at = now()`;
  alles();
  zurueck("/fonds", { ok: "Kurs gespeichert." });
}

// ---------- Merkliste ----------

export async function merken(form: FormData) {
  const { user } = await requireFonds();
  const p = z.object({ name: text(80).min(2, "Name fehlt."), isin, ticker: text(16), note: text(300) })
    .safeParse({ name: f(form, "name"), isin: f(form, "isin"), ticker: f(form, "ticker"), note: f(form, "note") });
  if (!p.success) zurueck(f(form, "back") || "/fonds/statut", { err: p.error.issues[0].message });
  await sql`insert into invest_watchlist (name, isin, ticker, note, added_by)
    values (${p.data.name}, ${p.data.isin}, ${p.data.ticker.toUpperCase()}, ${p.data.note}, ${user.id})`;
  alles();
  zurueck(f(form, "back") || "/fonds/statut", { ok: `${p.data.name} steht auf der Merkliste.` });
}

export async function vergessen(form: FormData) {
  await requireFonds();
  await sql`delete from invest_watchlist where id = ${f(form, "id")}`;
  alles();
  zurueck("/fonds/statut", { ok: "Von der Merkliste genommen." });
}

// ---------- Statut und Einstellungen ----------

export async function statutSpeichern(form: FormData) {
  await requireFonds();
  const p = z.object({
    fund_name: text(60).min(2, "Der Fonds braucht einen Namen."),
    strategie: text(800),
    regeln: z.array(text(160)).max(20),
    max_weight_pct: zahl(1), min_positions: zahl(1), max_positions: zahl(1),
    start_capital: dezimal(), start_date: z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/),
    wikifolio_url: text(200).refine((s) => s === "" || /^https:\/\/(www\.)?wikifolio\.com\//.test(s), "Der Link muss mit https://www.wikifolio.com/ beginnen."),
    wikifolio_symbol: text(20),
  }).safeParse({
    fund_name: f(form, "fund_name"), strategie: f(form, "strategie"),
    regeln: f(form, "regeln").split("\n").map((s) => s.trim()).filter(Boolean),
    max_weight_pct: f(form, "max_weight_pct"), min_positions: f(form, "min_positions"), max_positions: f(form, "max_positions"),
    start_capital: f(form, "start_capital"), start_date: f(form, "start_date"),
    wikifolio_url: f(form, "wikifolio_url"), wikifolio_symbol: f(form, "wikifolio_symbol").toUpperCase(),
  });
  if (!p.success) zurueck("/fonds/statut", { err: p.error.issues[0].message });
  const s = p.data;
  if (s.min_positions > s.max_positions) zurueck("/fonds/statut", { err: "Die Mindestzahl an Positionen ist größer als die Höchstzahl." });
  await sql`
    update invest_settings set fund_name = ${s.fund_name}, strategie = ${s.strategie}, regeln = ${sql.json(s.regeln)},
      max_weight_pct = ${s.max_weight_pct}, min_positions = ${Math.round(s.min_positions)}, max_positions = ${Math.round(s.max_positions)},
      start_capital = ${s.start_capital}, start_date = ${s.start_date || null},
      wikifolio_url = ${s.wikifolio_url}, wikifolio_symbol = ${s.wikifolio_symbol}, updated_at = now()
    where id = 1`;
  alles();
  zurueck("/fonds/statut", { ok: "Statut gespeichert. Der Agent prüft ab jetzt gegen diese Regeln." });
}

export async function wikifolioAbgleichen() {
  const { user } = await requireFonds();
  const s = await ladeSettings();
  const st = wikifolioStatus(s.wikifolio_symbol);
  if (st.modus !== "api") zurueck("/fonds", { err: st.grund });
  try {
    const { neu } = await synchronisiere(st.symbol, user.id);
    alles();
    zurueck("/fonds", { ok: neu ? `${neu} neue Trades aus dem wikifolio übernommen.` : "Alles auf dem neuesten Stand." });
  } catch (e) {
    if (e && typeof e === "object" && "digest" in e) throw e; // redirect durchreichen
    console.error("wikifolio", e);
    zurueck("/fonds", { err: "Das wikifolio hat nicht geantwortet. Später noch einmal versuchen." });
  }
}
