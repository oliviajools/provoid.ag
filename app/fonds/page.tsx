import type { Metadata } from "next";
import Link from "next/link";
import { sql } from "@/lib/db";
import { Topbar } from "@/components/Topbar";
import {
  berechneDepot, fmtEuro, fmtPct, fmtStueck, fmtZahl, ladeKurse, ladeSettings, ladeTrades, pruefeStatut, requireFonds,
} from "@/lib/invest/fonds";
import { wikifolioStatus } from "@/lib/invest/wikifolio";
import { kursSetzen, wikifolioAbgleichen } from "./actions";
import { FondsKopf, Kreislauf, Meldung } from "./ui";
import { PushSchalter } from "./PushSchalter";
import { letzteAlarme, vapidPublic } from "@/lib/push";

export const metadata: Metadata = { title: "AG-Fonds" };
export const dynamic = "force-dynamic";

export default async function Fonds({ searchParams }: { searchParams: Promise<{ ok?: string; err?: string }> }) {
  const { user } = await requireFonds();
  const msg = await searchParams;
  const [s, trades, kurse, alarme] = await Promise.all([ladeSettings(), ladeTrades(), ladeKurse(), letzteAlarme(5).catch(() => [])]);
  const d = berechneDepot(trades, kurse, s.start_capital);
  const checks = pruefeStatut(d, s);
  const wf = wikifolioStatus(s.wikifolio_symbol);
  const [offen] = await sql<{ entwurf: number; frei: number }[]>`
    select count(*) filter (where status = 'entwurf')::int as entwurf, count(*) filter (where status = 'freigegeben')::int as frei
    from invest_tickets`;
  const [lauf] = await sql<{ id: string; mode: string; when: string; zusammenfassung: string | null }[]>`
    select id, mode, to_char(created_at at time zone 'Europe/Berlin', 'DD.MM. HH24:MI') as when, result->>'zusammenfassung' as zusammenfassung
    from invest_runs where status = 'fertig' order by created_at desc limit 1`;
  const home = user.role === "coach" ? "/coach" : "/start";

  return (
    <>
      <Topbar pseudonym={user.pseudonym} home={home} label={user.role === "coach" ? "Coach" : "KI-AG"} />
      <main>
        <div className="container page" style={{ gap: 44 }}>
          <FondsKopf aktiv="/fonds" titel={s.fund_name}
            lead={<>Euer Musterdepot mit virtuellem Geld. Die KI recherchiert und bereitet vor, das Komitee entscheidet, der Trading-Desk setzt die Order im wikifolio.</>}
            extra={
              <div className="meta-row">
                {s.wikifolio_url ? <a href={s.wikifolio_url} target="_blank" rel="noreferrer">wikifolio öffnen ↗</a> : <Link href="/fonds/statut#wikifolio">wikifolio-Link eintragen</Link>}
                <span>{wf.modus === "api" ? `Verbunden mit ${wf.symbol}` : "Trades werden von Hand eingetragen"}</span>
                {wf.modus === "api" && <form action={wikifolioAbgleichen}><button className="btn ghost small">Jetzt abgleichen</button></form>}
                {s.start_date && <span>Start {new Date(s.start_date).toLocaleDateString("de-DE")}</span>}
              </div>
            } />
          <Meldung {...msg} />

          <section className="kpis" aria-label="Kennzahlen">
            <div className="kpi"><span>Depotwert</span><b>{fmtEuro(d.total)}</b><small>Startkapital {fmtEuro(s.start_capital)}</small></div>
            <div className="kpi"><span>Seit Start</span><b className={d.perfPct >= 0 ? "pos" : "neg"}>{fmtPct(d.perfPct)}</b><small>{fmtEuro(d.total - s.start_capital)}</small></div>
            <div className="kpi"><span>Barguthaben</span><b>{fmtEuro(d.cash)}</b><small>{d.total > 0 ? fmtZahl(d.cash / d.total * 100, 1) : "0"} % des Depots</small></div>
            <div className="kpi"><span>Positionen</span><b>{d.positions.length}</b><small>Ziel {s.min_positions} bis {s.max_positions}</small></div>
          </section>

          <Kreislauf />

          <section className="section" aria-labelledby="pos">
            <h2 id="pos">Positionen</h2>
            {d.positions.length === 0 ? (
              <div className="card"><div className="body">
                <p className="muted">Noch keine Positionen. So startet ihr: Lasst den Agenten Kandidaten suchen, stimmt im Komitee ab und tragt den ersten Kauf ein.</p>
                <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                  <Link href="/fonds/agent" className="btn small">Kandidaten suchen</Link>
                  <Link href="/fonds/handel#trade" className="btn ghost small">Bestehende Trades eintragen</Link>
                </div>
              </div></div>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Wert</th><th>Stück</th><th>Einstand</th><th>Kurs</th><th>Wert</th><th>Gewinn / Verlust</th><th>Gewicht</th><th><span className="sr-only">Kurs ändern</span></th></tr></thead>
                  <tbody>
                    {d.positions.map((p) => (
                      <tr key={p.key}>
                        <td><b>{p.name}</b><br /><span className="faint">{[p.isin, p.ticker].filter(Boolean).join(" · ")}</span></td>
                        <td>{fmtStueck(p.qty)}</td>
                        <td>{fmtEuro(p.avg)}</td>
                        <td><b>{fmtEuro(p.price)}</b><br /><span className={p.priceFrom === "kurs" ? "faint" : "warn-text"}>{p.priceInfo}</span></td>
                        <td>{fmtEuro(p.value)}</td>
                        <td className={p.pl >= 0 ? "pos" : "neg"}>{fmtEuro(p.pl)}<br />{fmtPct(p.plPct)}</td>
                        <td>
                          <div className="weight"><div className={p.weight > s.max_weight_pct + 0.05 ? "over" : ""} style={{ width: `${Math.min(100, p.weight / Math.max(s.max_weight_pct, 1) * 100)}%` }} /></div>
                          <span className={p.weight > s.max_weight_pct + 0.05 ? "neg" : "faint"}>{fmtZahl(p.weight, 1)} %{p.weight > s.max_weight_pct + 0.05 ? ", über dem Limit" : ""}</span>
                        </td>
                        <td>
                          <details className="kurs-edit"><summary className="linkish">Kurs</summary>
                            <form action={kursSetzen} className="inline-form">
                              <input type="hidden" name="key" value={p.key} /><input type="hidden" name="name" value={p.name} />
                              <label className="sr-only" htmlFor={`k-${p.key}`}>Kurs in Euro für {p.name}</label>
                              <input type="text" id={`k-${p.key}`} name="price" inputMode="decimal" placeholder="Euro" required />
                              <button className="btn small" type="submit">Speichern</button>
                            </form>
                          </details>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <div className="two-col">
            <section className="card" aria-labelledby="statut">
              <header><h3 id="statut">Statut-Check</h3></header>
              <div className="body">
                <ul className="checks">
                  {checks.map((c) => <li key={c.text} className={c.ok ? "ok" : "bad"}><span aria-hidden>{c.ok ? "✓" : "!"}</span><span><span className="sr-only">{c.ok ? "In Ordnung: " : "Achtung: "}</span>{c.text}</span></li>)}
                </ul>
                <p className="faint">Den Aktienfinder-Score und die Limit-Orders prüft das Risiko-Team selbst.</p>
              </div>
            </section>
            <section className="card" aria-labelledby="todo">
              <header><h3 id="todo">Was jetzt ansteht</h3></header>
              <div className="body">
                <p><b>{offen.entwurf}</b> {offen.entwurf === 1 ? "Ticket wartet" : "Tickets warten"} auf die Abstimmung, <b>{offen.frei}</b> {offen.frei === 1 ? "ist" : "sind"} freigegeben und {offen.frei === 1 ? "muss" : "müssen"} im wikifolio gesetzt werden.</p>
                <Link href="/fonds/handel" className="btn ghost small" style={{ alignSelf: "flex-start" }}>Zu den Tickets</Link>
                {lauf ? (
                  <>
                    <p className="faint" style={{ marginTop: 8 }}>Letzter Agent-Lauf am {lauf.when}</p>
                    {lauf.zusammenfassung && <p>{lauf.zusammenfassung}</p>}
                    <Link href={`/fonds/agent?run=${lauf.id}`} className="btn ghost small" style={{ alignSelf: "flex-start" }}>Memo lesen</Link>
                  </>
                ) : <p className="faint" style={{ marginTop: 8 }}>Der Agent ist noch nicht gelaufen.</p>}
              </div>
            </section>
          </div>

          <div className="two-col">
            <section className="card" aria-labelledby="push">
              <header><h3 id="push">Benachrichtigungen</h3></header>
              <div className="body"><PushSchalter publicKey={vapidPublic()} /></div>
            </section>
            <section className="card" aria-labelledby="meldungen">
              <header><h3 id="meldungen">Letzte Meldungen</h3></header>
              <div className="body">
                {alarme.length === 0 ? <p className="faint">Noch keine Meldungen. Sie kommen, wenn der Agenten-Rat oder der Research-Agent etwas Auffälliges findet.</p> : (
                  <ul className="plain-list" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                    {alarme.map((m) => (
                      <li key={m.id}>
                        <Link href={m.url}><b>{m.titel}</b></Link>
                        <p>{m.text}</p>
                        <p className="faint">{m.wann}</p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </section>
          </div>

          <p className="faint">Keine Anlageberatung. Alle Werte beziehen sich auf ein Musterdepot mit virtuellem Geld. Kurse stammen aus Trades, vom Agenten aus der Websuche oder wurden von Hand eingetragen; Quelle und Stand stehen jeweils dabei.</p>
        </div>
      </main>
    </>
  );
}
