import type { Metadata } from "next";
import Link from "next/link";
import { sql } from "@/lib/db";
import { Topbar } from "@/components/Topbar";
import { laufeDieseWoche, requireFonds } from "@/lib/invest/fonds";
import { MODI, ergebnis, type Ergebnis, type Modus } from "@/lib/invest/agent";
import { merken } from "../actions";
import { FondsKopf, Memo, Meldung } from "../ui";
import { AgentPanel } from "./AgentPanel";

export const metadata: Metadata = { title: "AG-Fonds · Research-Agent" };
export const dynamic = "force-dynamic";

type Run = {
  id: string; mode: Modus; input: Record<string, string>; status: string; text: string; result: unknown;
  sources: { url: string; title: string }[]; searches: number; error: string; when: string; by: string | null;
};

const EINSCHAETZUNG = { kaufkandidat: "Kaufkandidat", beobachten: "Beobachten", eher_nicht: "Eher nicht" } as const;
const SIGNAL = { halten: "Halten", pruefen: "Prüfen", verkauf_pruefen: "Verkauf prüfen" } as const;
const eur = (n?: number | null, w?: string | null) => n == null ? "" : `${new Intl.NumberFormat("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n)} ${(w ?? "EUR").toUpperCase() === "EUR" ? "€" : w}`;

export default async function Agent({ searchParams }: { searchParams: Promise<{ run?: string; ok?: string; err?: string; aktie?: string }> }) {
  const { user, limit } = await requireFonds();
  const sp = await searchParams;
  const runs = await sql<Run[]>`
    select r.id, r.mode, r.input, r.status, r.text, r.result, r.sources, r.searches, r.error,
           to_char(r.created_at at time zone 'Europe/Berlin', 'DD.MM.YYYY HH24:MI') as when, u.pseudonym as by
    from invest_runs r left join users u on u.id = r.user_id
    order by r.created_at desc limit 30`;
  const laufend = runs.find((r) => r.status === "laeuft")?.id ?? null;
  const gewaehlt = runs.find((r) => r.id === sp.run) ?? runs.find((r) => r.status !== "laeuft");
  const erg: Ergebnis | null = gewaehlt?.result ? ergebnis.safeParse(gewaehlt.result).data ?? null : null;
  const rest = user.role === "coach" || limit <= 0 ? null : Math.max(0, limit - await laufeDieseWoche(user.group_id));

  return (
    <>
      <Topbar pseudonym={user.pseudonym} home={user.role === "coach" ? "/coach" : "/start"} label={user.role === "coach" ? "Coach" : "KI-AG"} />
      <main>
        <div className="container page" style={{ gap: 44 }}>
          <FondsKopf aktiv="/fonds/agent" titel="Research-Agent"
            lead={<>Ein Sprachmodell mit Websuche, das euer Depot und euer Statut kennt. Es recherchiert und schreibt ein Memo mit Quellen. Entscheiden tut das Komitee.</>} />
          <Meldung ok={sp.ok} err={sp.err} />

          <AgentPanel laufend={laufend} rest={rest} vorAktie={(sp.aktie ?? "").slice(0, 80)} />

          {gewaehlt && (
            <section className="section" aria-labelledby="memo">
              <div className="stack" style={{ gap: 8 }}>
                <div className="tags"><span className="tag outline">{MODI[gewaehlt.mode].titel}</span>{gewaehlt.status === "fehler" && <span className="tag outline">Fehler</span>}</div>
                <h2 id="memo">Memo vom {gewaehlt.when}</h2>
                <div className="meta-row">
                  {gewaehlt.by && <span>gestartet von {gewaehlt.by}</span>}
                  <span>{gewaehlt.searches} Websuchen</span>
                  {gewaehlt.mode === "suche" && <span>Suche: „{gewaehlt.input.frage}“</span>}
                  {gewaehlt.mode === "aktie" && <span>{gewaehlt.input.aktie}</span>}
                </div>
              </div>
              {gewaehlt.mode === "aktie" && gewaehlt.input.these && (
                <div className="these"><span className="faint">Eure These vorher</span><p>{gewaehlt.input.these}</p></div>
              )}
              {gewaehlt.error && <div className="alert error" role="status">{gewaehlt.error}</div>}
              {erg?.zusammenfassung && <p className="lead" style={{ color: "var(--text)" }}>{erg.zusammenfassung}</p>}

              {erg && erg.kandidaten.length > 0 && (
                <div className="kandidaten">
                  {erg.kandidaten.map((k, i) => {
                    const q = new URLSearchParams({ side: "kauf", name: k.name, isin: k.isin ?? "", ticker: k.ticker ?? "", limit: k.limit_vorschlag ? String(k.limit_vorschlag) : k.kurs ? String(k.kurs) : "", these: k.these, run: gewaehlt.id });
                    return (
                      <article key={i} className={`card kandidat ${k.einschaetzung}`}>
                        <header>
                          <h3>{k.name}</h3>
                          <span className="chip live">{EINSCHAETZUNG[k.einschaetzung]}</span>
                        </header>
                        <div className="body">
                          <span className="faint">{[k.isin, k.ticker].filter(Boolean).join(" · ")}{k.kurs ? ` · Kurs ${eur(k.kurs, k.waehrung)}` : ""}{k.limit_vorschlag ? ` · Limit-Vorschlag ${eur(k.limit_vorschlag, k.waehrung)}` : ""}</span>
                          {k.these && <p>{k.these}</p>}
                          {k.gegenargumente.length > 0 && (<><b className="small-h">Dagegen spricht</b><ul className="plain-list">{k.gegenargumente.map((g, j) => <li key={j}>{g}</li>)}</ul></>)}
                          {k.kennzahlen.length > 0 && (
                            <table className="mini">
                              <tbody>{k.kennzahlen.map((z, j) => (
                                <tr key={j}><td>{z.name}</td><td><b>{z.wert}</b></td><td className="faint">{z.stand}{z.quelle?.startsWith("http") ? <> · <a href={z.quelle} target="_blank" rel="noreferrer">Quelle</a></> : z.quelle ? ` · ${z.quelle}` : ""}</td></tr>
                              ))}</tbody>
                            </table>
                          )}
                          <p className={k.statut.passt === false ? "neg" : "faint"}>
                            Statut: {k.statut.passt === true ? "passt" : k.statut.passt === false ? "passt nicht" : "nicht sicher"}{k.statut.hinweis ? `. ${k.statut.hinweis}` : ""}
                          </p>
                          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                            {k.einschaetzung !== "eher_nicht" && <Link href={`/fonds/handel?${q.toString()}#neu`} className="btn small">Order-Ticket vorbereiten</Link>}
                            <form action={merken}>
                              <input type="hidden" name="name" value={k.name} /><input type="hidden" name="isin" value={k.isin ?? ""} />
                              <input type="hidden" name="ticker" value={k.ticker ?? ""} /><input type="hidden" name="note" value={k.these.slice(0, 300)} />
                              <input type="hidden" name="back" value={`/fonds/agent?run=${gewaehlt.id}`} />
                              <button className="btn ghost small" type="submit">Auf die Merkliste</button>
                            </form>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}

              {erg && erg.positionen.length > 0 && (
                <div className="table-wrap">
                  <table>
                    <thead><tr><th>Position</th><th>Kurs</th><th>Diese Woche</th><th>Signal</th></tr></thead>
                    <tbody>{erg.positionen.map((p, i) => (
                      <tr key={i}>
                        <td><b>{p.name}</b></td>
                        <td>{p.kurs ? eur(p.kurs, p.waehrung) : "nicht gefunden"}<br /><span className="faint">{p.stand}{p.quelle?.startsWith("http") ? <> · <a href={p.quelle} target="_blank" rel="noreferrer">Quelle</a></> : ""}</span></td>
                        <td>{p.news}</td>
                        <td><span className={`chip ${p.signal === "halten" ? "" : "live"}`}>{SIGNAL[p.signal]}</span></td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              )}

              {erg && erg.hinweise.length > 0 && (
                <div className="card"><header><h3>Hinweise fürs Team</h3></header><div className="body"><ul className="plain-list">{erg.hinweise.map((h, i) => <li key={i}>{h}</li>)}</ul></div></div>
              )}

              {gewaehlt.text && (
                <details className="card memo-card" open={!erg}>
                  <summary>Ganzes Memo lesen</summary>
                  <div className="body"><Memo text={gewaehlt.text} /></div>
                </details>
              )}

              {gewaehlt.sources.length > 0 && (
                <div className="stack" style={{ gap: 8 }}>
                  <h3>Quellen</h3>
                  <ol className="plain-list quellen">{gewaehlt.sources.map((q) => <li key={q.url}><a href={q.url} target="_blank" rel="noreferrer">{q.title || q.url}</a></li>)}</ol>
                </div>
              )}
              <p className="faint">Keine Anlageberatung. Das Memo kann Fehler enthalten: Jede Zahl, die in eine Entscheidung geht, einmal selbst nachprüfen, am besten im Aktienfinder.</p>
            </section>
          )}

          {runs.length > 1 && (
            <section className="section" aria-labelledby="verlauf">
              <h2 id="verlauf">Frühere Läufe</h2>
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Wann</th><th>Art</th><th>Worum</th><th>Von</th><th></th></tr></thead>
                  <tbody>{runs.map((r) => (
                    <tr key={r.id}>
                      <td>{r.when}</td><td>{MODI[r.mode].titel}</td>
                      <td>{r.mode === "aktie" ? r.input.aktie : r.input.frage || "Depot"}</td>
                      <td>{r.by ?? ""}</td>
                      <td>{r.status === "laeuft" ? "läuft" : <Link href={`/fonds/agent?run=${r.id}`} className="btn ghost small">{r.status === "fehler" ? "Fehler ansehen" : "Öffnen"}</Link>}</td>
                    </tr>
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
