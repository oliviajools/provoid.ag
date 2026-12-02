import type { Metadata } from "next";
import { sql } from "@/lib/db";
import { Topbar } from "@/components/Topbar";
import { fmtEuro, ladeSettings, requireFonds } from "@/lib/invest/fonds";
import { wikifolioStatus } from "@/lib/invest/wikifolio";
import { merken, statutSpeichern, vergessen } from "../actions";
import { FondsKopf, Meldung } from "../ui";

export const metadata: Metadata = { title: "AG-Fonds · Statut" };
export const dynamic = "force-dynamic";

export default async function Statut({ searchParams }: { searchParams: Promise<{ ok?: string; err?: string }> }) {
  const { user } = await requireFonds();
  const sp = await searchParams;
  const s = await ladeSettings();
  const wf = wikifolioStatus(s.wikifolio_symbol);
  const liste = await sql<{ id: string; name: string; isin: string; ticker: string; note: string; by: string | null; when: string }[]>`
    select w.id, w.name, w.isin, w.ticker, w.note, u.pseudonym as by, to_char(w.created_at at time zone 'Europe/Berlin', 'DD.MM.') as when
    from invest_watchlist w left join users u on u.id = w.added_by order by w.created_at desc`;
  const coach = user.role === "coach";

  return (
    <>
      <Topbar pseudonym={user.pseudonym} home={coach ? "/coach" : "/start"} label={coach ? "Coach" : "KI-AG"} />
      <main>
        <div className="container page" style={{ gap: 44 }}>
          <FondsKopf aktiv="/fonds/statut" titel="Statut und Merkliste"
            lead={<>Das Statut sind eure Spielregeln. Der Agent bekommt sie bei jedem Lauf mit und prüft jeden Vorschlag dagegen. Das Dashboard prüft die Zahlen-Regeln selbst.</>} />
          <Meldung {...sp} />

          <form action={statutSpeichern} className="card">
            <header><h3>Statut</h3></header>
            <div className="body" style={{ gap: 16 }}>
              <div className="grid-3">
                <div className="field"><label htmlFor="s-name">Name des Fonds</label><input type="text" id="s-name" name="fund_name" defaultValue={s.fund_name} maxLength={60} required /></div>
                <div className="field"><label htmlFor="s-cap">Startkapital in Euro</label><input type="text" id="s-cap" name="start_capital" inputMode="decimal" defaultValue={String(s.start_capital).replace(".", ",")} required /><span className="hint">Wie im wikifolio, zum Beispiel {fmtEuro(100000)}</span></div>
                <div className="field"><label htmlFor="s-start">Gestartet am</label><input id="s-start" name="start_date" type="date" defaultValue={s.start_date ?? ""} /></div>
                <div className="field"><label htmlFor="s-max">Höchstens % pro Aktie</label><input type="text" id="s-max" name="max_weight_pct" inputMode="decimal" defaultValue={String(s.max_weight_pct)} required /></div>
                <div className="field"><label htmlFor="s-min">Mindestens Positionen</label><input type="text" id="s-min" name="min_positions" inputMode="numeric" defaultValue={String(s.min_positions)} required /></div>
                <div className="field"><label htmlFor="s-maxp">Höchstens Positionen</label><input type="text" id="s-maxp" name="max_positions" inputMode="numeric" defaultValue={String(s.max_positions)} required /></div>
              </div>
              <div className="field"><label htmlFor="s-strat">Strategie in zwei, drei Sätzen</label><textarea id="s-strat" name="strategie" rows={3} maxLength={800} defaultValue={s.strategie} /></div>
              <div className="field"><label htmlFor="s-regeln">Regeln, eine pro Zeile</label><textarea id="s-regeln" name="regeln" rows={8} defaultValue={s.regeln.join("\n")} /></div>

              <h3 id="wikifolio" style={{ marginTop: 8 }}>wikifolio</h3>
              <div className="grid-3">
                <div className="field" style={{ gridColumn: "span 2" }}><label htmlFor="s-wfurl">Link zum wikifolio</label><input type="text" id="s-wfurl" name="wikifolio_url" defaultValue={s.wikifolio_url} placeholder="https://www.wikifolio.com/de/de/w/wf000…" /></div>
                <div className="field"><label htmlFor="s-wfsym">Symbol</label><input type="text" id="s-wfsym" name="wikifolio_symbol" defaultValue={s.wikifolio_symbol} placeholder="WF000…" maxLength={20} /></div>
              </div>
              <p className="faint">{wf.modus === "api" ? `Schnittstelle aktiv für ${wf.symbol}. Neue Trades holt ihr auf der Depot-Seite mit „Jetzt abgleichen“.` : `${wf.grund} Sobald wikifolio einen Zugang freischaltet, kommen die Trades automatisch.`}</p>
              <div><button className="btn" type="submit">Statut speichern</button></div>
            </div>
          </form>

          <section className="section" id="merkliste" aria-labelledby="ml">
            <h2 id="ml">Merkliste</h2>
            <p className="muted" style={{ marginTop: -14 }}>Ideen aus dem Aktienfinder-Screening oder aus Agent-Memos. Von hier aus lasst ihr sie vom Agenten prüfen.</p>
            {liste.length > 0 && (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Aktie</th><th>Notiz</th><th>Von</th><th></th></tr></thead>
                  <tbody>{liste.map((w) => (
                    <tr key={w.id}>
                      <td><b>{w.name}</b><br /><span className="faint">{[w.isin, w.ticker].filter(Boolean).join(" · ")}</span></td>
                      <td style={{ maxWidth: 420 }}>{w.note}</td>
                      <td>{w.by ?? ""} · {w.when}</td>
                      <td><div className="actions"><a className="btn ghost small" href={`/fonds/agent?aktie=${encodeURIComponent(w.name)}`}>Prüfen lassen</a><form action={vergessen}><input type="hidden" name="id" value={w.id} /><button className="linkish" type="submit" aria-label={`${w.name} von der Merkliste nehmen`}>Entfernen</button></form></div></td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
            <form action={merken} className="card">
              <div className="body" style={{ gap: 12 }}>
                <div className="grid-3">
                  <div className="field"><label htmlFor="m-name">Aktie</label><input type="text" id="m-name" name="name" required maxLength={80} /></div>
                  <div className="field"><label htmlFor="m-isin">ISIN</label><input type="text" id="m-isin" name="isin" maxLength={12} /></div>
                  <div className="field"><label htmlFor="m-ticker">Kürzel</label><input type="text" id="m-ticker" name="ticker" maxLength={16} /></div>
                </div>
                <div className="field"><label htmlFor="m-note">Warum interessant? (zum Beispiel Aktienfinder-Score, Abschlag zum fairen Wert)</label><input type="text" id="m-note" name="note" maxLength={300} /></div>
                <div><button className="btn small" type="submit">Auf die Merkliste</button></div>
              </div>
            </form>
          </section>
        </div>
      </main>
    </>
  );
}
