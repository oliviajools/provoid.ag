import type { Metadata } from "next";
import { sql } from "@/lib/db";
import { Topbar } from "@/components/Topbar";
import { fmtEuro, fmtStueck, ladeTrades, requireFonds } from "@/lib/invest/fonds";
import { ticketAnlegen, ticketAusfuehren, ticketEntscheiden, ticketLoeschen, tradeEintragen, tradeLoeschen } from "../actions";
import { FondsKopf, Meldung } from "../ui";

export const metadata: Metadata = { title: "AG-Fonds · Tickets und Trades" };
export const dynamic = "force-dynamic";

type Ticket = {
  id: string; side: "kauf" | "verkauf"; name: string; isin: string; ticker: string; qty: number; limit_price: number;
  these: string; status: string; abstimmung: string; run_id: string | null; when: string; by: string | null; mine: boolean;
};

const STATUS: Record<string, string> = { entwurf: "Wartet auf Abstimmung", freigegeben: "Freigegeben", abgelehnt: "Abgelehnt", ausgefuehrt: "Ausgeführt" };

export default async function Handel({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const { user } = await requireFonds();
  const sp = await searchParams;
  const tickets = await sql<Ticket[]>`
    select t.id, t.side, t.name, t.isin, t.ticker, t.qty::float8 as qty, t.limit_price::float8 as limit_price, t.these, t.status,
           t.abstimmung, t.run_id, to_char(t.created_at at time zone 'Europe/Berlin', 'DD.MM. HH24:MI') as when,
           u.pseudonym as by, (t.created_by = ${user.id}) as mine
    from invest_tickets t left join users u on u.id = t.created_by
    order by case t.status when 'freigegeben' then 0 when 'entwurf' then 1 else 2 end, t.created_at desc
    limit 60`;
  const trades = (await ladeTrades()).reverse();
  const heute = new Date().toLocaleDateString("en-CA", { timeZone: "Europe/Berlin" });
  const offen = tickets.filter((t) => t.status === "entwurf" || t.status === "freigegeben");
  const erledigt = tickets.filter((t) => t.status === "abgelehnt" || t.status === "ausgefuehrt");
  const coach = user.role === "coach";

  return (
    <>
      <Topbar pseudonym={user.pseudonym} home={coach ? "/coach" : "/start"} label={coach ? "Coach" : "KI-AG"} />
      <main>
        <div className="container page" style={{ gap: 44 }}>
          <FondsKopf aktiv="/fonds/handel" titel="Tickets und Trades"
            lead={<>Keine Order ohne Freigabe. Ein Ticket braucht eine These, dann stimmt das Komitee ab. Der Trading-Desk setzt freigegebene Tickets im wikifolio als Limit-Order und trägt hier den Ausführungskurs ein.</>} />
          <Meldung ok={sp.ok} err={sp.err} />

          <section className="section" aria-labelledby="offen">
            <h2 id="offen">Offene Tickets</h2>
            {offen.length === 0 ? <p className="muted">Gerade nichts offen.</p> : (
              <div className="kandidaten">
                {offen.map((t) => (
                  <article key={t.id} className="card ticket">
                    <header>
                      <h3>{t.side === "kauf" ? "Kauf" : "Verkauf"}: {t.name}</h3>
                      <span className="chip live">{STATUS[t.status]}</span>
                    </header>
                    <div className="body">
                      <p><b>{fmtStueck(t.qty)} Stück</b>, Limit <b>{fmtEuro(t.limit_price)}</b>, zusammen etwa {fmtEuro(t.qty * t.limit_price)}</p>
                      <span className="faint">{[t.isin, t.ticker].filter(Boolean).join(" · ")} · von {t.by ?? "?"} am {t.when}{t.run_id ? " · aus einem Agent-Memo" : ""}</span>
                      <div className="these"><span className="faint">These</span><p>{t.these}</p></div>
                      {t.status === "entwurf" && (
                        <form action={ticketEntscheiden.bind(null, "freigegeben")} className="stack" style={{ gap: 10 }}>
                          <input type="hidden" name="id" value={t.id} />
                          <div className="field">
                            <label htmlFor={`ab-${t.id}`}>Ergebnis der Abstimmung</label>
                            <input type="text" id={`ab-${t.id}`} name="abstimmung" placeholder="zum Beispiel 7 ja, 2 nein, 1 Enthaltung" maxLength={200} required />
                          </div>
                          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                            <button className="btn small" type="submit">Freigeben</button>
                            <button className="btn ghost small" type="submit" formAction={ticketEntscheiden.bind(null, "abgelehnt")}>Ablehnen</button>
                          </div>
                        </form>
                      )}
                      {t.status === "freigegeben" && (
                        <form action={ticketAusfuehren} className="stack" style={{ gap: 10 }}>
                          <input type="hidden" name="id" value={t.id} />
                          <p className="faint">Abstimmung: {t.abstimmung}. Jetzt im wikifolio als Limit-Order setzen. Wenn sie ausgeführt ist:</p>
                          <div className="grid-3">
                            <div className="field"><label htmlFor={`d-${t.id}`}>Ausgeführt am</label><input id={`d-${t.id}`} name="date" type="date" defaultValue={heute} required /></div>
                            <div className="field"><label htmlFor={`q-${t.id}`}>Stück</label><input type="text" id={`q-${t.id}`} name="qty" inputMode="decimal" defaultValue={String(t.qty).replace(".", ",")} required /></div>
                            <div className="field"><label htmlFor={`p-${t.id}`}>Kurs in Euro</label><input type="text" id={`p-${t.id}`} name="price" inputMode="decimal" required placeholder={String(t.limit_price).replace(".", ",")} /></div>
                            <div className="field"><label htmlFor={`f-${t.id}`}>Gebühren</label><input type="text" id={`f-${t.id}`} name="fees" inputMode="decimal" defaultValue="0" /></div>
                          </div>
                          <div><button className="btn small" type="submit">Als ausgeführt eintragen</button></div>
                        </form>
                      )}
                      {t.status === "entwurf" && (t.mine || coach) && (
                        <form action={ticketLoeschen}><input type="hidden" name="id" value={t.id} /><button className="linkish" type="submit">Ticket löschen</button></form>
                      )}
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>

          <section className="card" id="neu" aria-labelledby="neu-h">
            <header><h3 id="neu-h">Neues Order-Ticket</h3></header>
            <form action={ticketAnlegen} className="body" style={{ gap: 14 }}>
              <input type="hidden" name="run_id" value={sp.run ?? ""} />
              <div className="grid-3">
                <div className="field"><label htmlFor="t-side">Art</label>
                  <select id="t-side" name="side" className="select" defaultValue={sp.side === "verkauf" ? "verkauf" : "kauf"}><option value="kauf">Kauf</option><option value="verkauf">Verkauf</option></select></div>
                <div className="field"><label htmlFor="t-name">Aktie</label><input type="text" id="t-name" name="name" required maxLength={80} defaultValue={sp.name ?? ""} /></div>
                <div className="field"><label htmlFor="t-isin">ISIN</label><input type="text" id="t-isin" name="isin" maxLength={12} defaultValue={sp.isin ?? ""} placeholder="DE0007236101" /></div>
                <div className="field"><label htmlFor="t-ticker">Kürzel (freiwillig)</label><input type="text" id="t-ticker" name="ticker" maxLength={16} defaultValue={sp.ticker ?? ""} /></div>
                <div className="field"><label htmlFor="t-qty">Stück</label><input type="text" id="t-qty" name="qty" inputMode="decimal" required defaultValue={sp.qty ?? ""} /></div>
                <div className="field"><label htmlFor="t-limit">Limit in Euro</label><input type="text" id="t-limit" name="limit_price" inputMode="decimal" required defaultValue={sp.limit ? sp.limit.replace(".", ",") : ""} /></div>
              </div>
              <div className="field">
                <label htmlFor="t-these">These: Warum kaufen oder verkaufen wir?</label>
                <textarea id="t-these" name="these" rows={3} maxLength={800} required defaultValue={sp.these ?? ""} />
                <span className="hint">Kommt der Vorschlag vom Agenten, formuliert die These in euren eigenen Worten. Sie wird später der Kommentar zum Trade.</span>
              </div>
              <div><button className="btn" type="submit">Ticket anlegen</button></div>
              <p className="faint">Das Dashboard prüft automatisch: Gewicht nach dem Kauf, Barguthaben, Stückzahl beim Verkauf.</p>
            </form>
          </section>

          <section className="section" aria-labelledby="trades">
            <h2 id="trades">Alle Trades</h2>
            {trades.length === 0 ? <p className="muted">Noch keine Trades.</p> : (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Datum</th><th>Art</th><th>Wert</th><th>Stück</th><th>Kurs</th><th>Betrag</th><th>Kommentar</th><th></th></tr></thead>
                  <tbody>{trades.map((t) => (
                    <tr key={t.id}>
                      <td>{new Date(t.trade_date).toLocaleDateString("de-DE")}</td>
                      <td>{t.side === "kauf" ? "Kauf" : "Verkauf"}</td>
                      <td><b>{t.name}</b><br /><span className="faint">{t.isin}</span></td>
                      <td>{fmtStueck(t.qty)}</td>
                      <td>{fmtEuro(t.price)}</td>
                      <td>{fmtEuro(t.qty * t.price + (t.side === "kauf" ? t.fees : -t.fees))}</td>
                      <td style={{ maxWidth: 320 }}>{t.comment}<br /><span className="faint">{t.by ? `eingetragen von ${t.by}` : ""}{t.source.startsWith("wikifolio") ? " · aus dem wikifolio" : ""}</span></td>
                      <td>{(coach || t.by === user.pseudonym) && (
                        <form action={tradeLoeschen}><input type="hidden" name="id" value={t.id} /><button className="linkish" type="submit" aria-label={`Trade ${t.name} löschen`}>Löschen</button></form>
                      )}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
          </section>

          <details className="card" id="trade">
            <summary>Trade direkt eintragen (zum Beispiel ältere Trades aus dem wikifolio nachtragen)</summary>
            <form action={tradeEintragen} className="body" style={{ gap: 14 }}>
              <div className="grid-3">
                <div className="field"><label htmlFor="r-date">Datum</label><input id="r-date" name="date" type="date" defaultValue={heute} required /></div>
                <div className="field"><label htmlFor="r-side">Art</label><select id="r-side" name="side" className="select"><option value="kauf">Kauf</option><option value="verkauf">Verkauf</option></select></div>
                <div className="field"><label htmlFor="r-name">Aktie</label><input type="text" id="r-name" name="name" required maxLength={80} /></div>
                <div className="field"><label htmlFor="r-isin">ISIN</label><input type="text" id="r-isin" name="isin" maxLength={12} /></div>
                <div className="field"><label htmlFor="r-qty">Stück</label><input type="text" id="r-qty" name="qty" inputMode="decimal" required /></div>
                <div className="field"><label htmlFor="r-price">Kurs in Euro</label><input type="text" id="r-price" name="price" inputMode="decimal" required /></div>
                <div className="field"><label htmlFor="r-fees">Gebühren</label><input type="text" id="r-fees" name="fees" inputMode="decimal" defaultValue="0" /></div>
                <div className="field"><label htmlFor="r-ticker">Kürzel (freiwillig)</label><input type="text" id="r-ticker" name="ticker" maxLength={16} /></div>
              </div>
              <div className="field"><label htmlFor="r-comment">Kommentar (wie im wikifolio)</label><textarea id="r-comment" name="comment" rows={2} maxLength={800} required /></div>
              <div><button className="btn small" type="submit">Trade eintragen</button></div>
            </form>
          </details>

          {erledigt.length > 0 && (
            <section className="section" aria-labelledby="archiv">
              <h2 id="archiv">Entschiedene Tickets</h2>
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Ticket</th><th>Status</th><th>Abstimmung</th><th>These</th></tr></thead>
                  <tbody>{erledigt.map((t) => (
                    <tr key={t.id}><td><b>{t.side === "kauf" ? "Kauf" : "Verkauf"} {t.name}</b><br /><span className="faint">{t.when}</span></td><td>{STATUS[t.status]}</td><td>{t.abstimmung}</td><td style={{ maxWidth: 380 }}>{t.these}</td></tr>
                  ))}</tbody>
                </table>
              </div>
            </section>
          )}
        </div>
      </main>
    </>
  );
}
