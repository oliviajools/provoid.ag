import type { Metadata } from "next";
import Link from "next/link";
import { sql } from "@/lib/db";
import { ratTabellen } from "@/lib/invest/rat-schema";
import { Topbar } from "@/components/Topbar";
import { fmtZahl, requireFonds } from "@/lib/invest/fonds";
import type { Marktdaten, MonteCarlo } from "@/lib/invest/marktdaten";
import {
  AGENT_NAMEN, MAX_WERTE, RAT_LIMIT, endPosition, kandidaten, ratLaeufeDieseWoche,
  type AgentErgebnis, type Runde1, type Runde2, type Urteil, type Zusammenfassung,
} from "@/lib/invest/rat";
import { AGENTEN, EMPFEHLUNG, RICHTER, RICHTUNG, schwelle } from "@/lib/invest/rat-agenten";
import { FondsKopf, Memo, Meldung } from "../ui";
import { RatPanel } from "./RatPanel";
import { symbolSetzen } from "./actions";

export const metadata: Metadata = { title: "AG-Fonds · Agenten-Rat" };
export const dynamic = "force-dynamic";

type Lauf = {
  id: string; status: string; stufe: string; werte: { key: string; name: string; isin: string; ticker: string; imDepot: boolean }[];
  agenten: string[]; daten: Marktdaten; zusammenfassung: Zusammenfassung | null;
  runde1: Record<string, AgentErgebnis<Runde1>>; runde2: Record<string, AgentErgebnis<Runde2>>;
  urteil: (Urteil & { memo?: string }) | null; bilanz: { ausgewertet?: number };
  sources: { url: string; title: string }[]; searches: number; error: string; ausloeser: string;
  when: string; by: string | null;
};

const pct = (n: number | null | undefined) => n == null ? "–" : `${n > 0 ? "+" : ""}${fmtZahl(n, 1)} %`;
const zahl = (n: number | null | undefined, d = 2) => n == null ? "–" : fmtZahl(n, d);
const SPALTE = { steigt: "pos", faellt: "neg", seitwaerts: "" } as const;
const TREND = { aufwaerts: "aufwärts", abwaerts: "abwärts", seitwaerts: "seitwärts", unklar: "unklar" } as const;

function Verlauf({ punkte }: { punkte: [string, number][] }) {
  if (punkte.length < 3) return null;
  const w = 320, h = 70;
  const werte = punkte.map(([, c]) => c);
  const lo = Math.min(...werte), hi = Math.max(...werte), sp = hi - lo || 1;
  const d = punkte.map(([, c], i) => `${i ? "L" : "M"}${(i / (punkte.length - 1) * w).toFixed(1)} ${(h - 4 - (c - lo) / sp * (h - 8)).toFixed(1)}`).join("");
  const auf = werte.at(-1)! >= werte[0];
  return (
    <figure className="rat-verlauf">
      <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`Kursverlauf drei Jahre, von ${zahl(werte[0])} auf ${zahl(werte.at(-1))}`} preserveAspectRatio="none">
        <path d={d} fill="none" stroke={auf ? "var(--ok)" : "var(--danger)"} strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
      </svg>
      <figcaption className="faint">{punkte[0][0].slice(0, 7)} bis {punkte.at(-1)![0]} · Wochenschluss</figcaption>
    </figure>
  );
}

/** Monte-Carlo-Spanne als Balken: 90 % der Verläufe (hell), mittlere Hälfte (kräftig), Median (Strich), 0 % (gestrichelt). */
function Spanne({ mc }: { mc: MonteCarlo }) {
  const reihen = [{ t: "13 Wochen", v: mc.h13 }, { t: "52 Wochen", v: mc.h52 }];
  const lo = Math.min(-10, ...reihen.map((r) => r.v.p5)), hi = Math.max(10, ...reihen.map((r) => r.v.p95));
  const x = (n: number) => ((n - lo) / (hi - lo) * 100).toFixed(2) + "%";
  return (
    <div className="rat-spanne" aria-label="Monte-Carlo-Simulation">
      {reihen.map((r) => (
        <div key={r.t} className="zeile">
          <span className="faint">{r.t}</span>
          <div className="bahn" title={`90 % zwischen ${pct(r.v.p5)} und ${pct(r.v.p95)}, Median ${pct(r.v.median)}`}>
            <i className="null" style={{ left: x(0) }} />
            <i className="weit" style={{ left: x(r.v.p5), width: `calc(${x(r.v.p95)} - ${x(r.v.p5)})` }} />
            <i className="mitte" style={{ left: x(r.v.p25), width: `calc(${x(r.v.p75)} - ${x(r.v.p25)})` }} />
            <i className="median" style={{ left: x(r.v.median) }} />
          </div>
          <span className="zahlen">{pct(r.v.p5)} … <b>{pct(r.v.median)}</b> … {pct(r.v.p95)} · Verlust {r.v.verlustW} %</span>
        </div>
      ))}
      <p className="faint">{mc.pfade.toLocaleString("de-DE")} simulierte Verläufe aus {mc.basis}. Hell: 90 % der Verläufe, kräftig: die mittlere Hälfte, Strich: Median.</p>
    </div>
  );
}

function Punkte({ n }: { n: number }) {
  return <span className="rat-punkte" aria-label={`Konfidenz ${n} von 5`}>{[1, 2, 3, 4, 5].map((i) => <i key={i} className={i <= n ? "an" : ""} />)}</span>;
}

export default async function Rat({ searchParams }: { searchParams: Promise<{ run?: string; ok?: string; err?: string }> }) {
  await ratTabellen();
  const { user } = await requireFonds();
  const sp = await searchParams;
  const kand = await kandidaten();
  const laeufe = await sql<Lauf[]>`
    select r.id, r.status, r.stufe, r.werte, r.agenten, r.daten, r.zusammenfassung, r.runde1, r.runde2, r.urteil, r.bilanz,
           r.sources, r.searches, r.error, r.ausloeser,
           to_char(r.created_at at time zone 'Europe/Berlin', 'DD.MM.YYYY HH24:MI') as when, u.pseudonym as by
    from invest_rat_runs r left join users u on u.id = r.user_id
    order by r.created_at desc limit 20`;
  const laufend = laeufe.find((l) => l.status === "laeuft");
  const l = laeufe.find((x) => x.id === sp.run) ?? laeufe.find((x) => x.status !== "laeuft");
  const rest = user.role === "coach" ? null : Math.max(0, RAT_LIMIT - await ratLaeufeDieseWoche(user.group_id));

  const bilanz = await sql<{ agent: string; richtig: number; falsch: number; offen: number }[]>`
    select agent, count(*) filter (where ergebnis = 'richtig')::int as richtig, count(*) filter (where ergebnis = 'falsch')::int as falsch,
           count(*) filter (where ergebnis = 'offen')::int as offen
    from invest_claims group by agent`;
  const lektionen = await sql<{ agent: string; text: string; when: string }[]>`
    select distinct on (agent) agent, text, to_char(created_at at time zone 'Europe/Berlin', 'DD.MM.YYYY') as when
    from invest_lessons order by agent, created_at desc`;
  const faellig = await sql<{ agent: string; name: string; richtung: keyof typeof RICHTUNG; faellig: string; start_kurs: number }[]>`
    select agent, name, richtung, to_char(faellig, 'DD.MM.YYYY') as faellig, start_kurs::float8 as start_kurs
    from invest_claims where ergebnis = 'offen' order by faellig asc, agent limit 12`;
  const symbole = await sql<{ key: string; symbol: string; name: string; manual: boolean }[]>`select key, symbol, name, manual from invest_symbols`;
  const symMap = new Map(symbole.map((s) => [s.key, s]));

  const zw = new Map((l?.zusammenfassung?.werte ?? []).map((z) => [z.key, z]));
  const uw = new Map((l?.urteil?.werte ?? []).map((u) => [u.key, u]));
  const reihenfolge = ["richter", ...AGENTEN.map((a) => a.id)];

  return (
    <>
      <Topbar pseudonym={user.pseudonym} home={user.role === "coach" ? "/coach" : "/start"} label={user.role === "coach" ? "Coach" : "KI-AG"} />
      <main>
        <div className="container page" style={{ gap: 44 }}>
          <FondsKopf aktiv="/fonds/rat" titel="Agenten-Rat"
            lead={<>Euer Entwurf aus der AG: Ein Zusammenfasser liest Kurse und News, mehrere Agenten mit verschiedenen Persönlichkeiten debattieren in zwei Runden, ein Richter wägt ab. Jede Aussage wird später mit dem echten Kurs verglichen. Entscheiden tut weiter das Komitee.</>} />
          <Meldung ok={sp.ok} err={sp.err} />

          <RatPanel kandidaten={kand.map(({ key, name, imDepot, gewicht }) => ({ key, name, imDepot, gewicht }))}
            laufend={laufend ? { id: laufend.id, stufe: laufend.stufe } : null} rest={rest} max={MAX_WERTE} />

          {l && (
            <section className="section" aria-labelledby="ergebnis">
              <div className="stack" style={{ gap: 8 }}>
                <div className="tags">
                  <span className="tag outline">{l.ausloeser === "woche" ? "Wöchentlicher Lauf" : "Per Knopf"}</span>
                  {l.status === "fehler" && <span className="tag outline">Fehler</span>}
                </div>
                <h2 id="ergebnis">Rat vom {l.when}</h2>
                <div className="meta-row">
                  {l.by && <span>gestartet von {l.by}</span>}
                  <span>{l.werte.length} Werte</span>
                  <span>Agenten: {l.agenten.map((a) => AGENT_NAMEN[a] ?? a).join(", ")} + Richter</span>
                  <span>{l.searches} Websuchen</span>
                  {l.daten?.abfragen != null && <span>{l.daten.abfragen} neue Kursabfragen</span>}
                  {!!l.bilanz?.ausgewertet && <span>{l.bilanz.ausgewertet} alte Aussagen ausgewertet</span>}
                </div>
              </div>
              {l.error && <div className="alert error" role="status">{l.error}</div>}
              {(l.daten?.hinweise ?? []).map((h, i) => <div key={i} className="alert" role="status">{h}</div>)}

              {l.urteil?.gesamt && <p className="lead" style={{ color: "var(--text)" }}>{l.urteil.gesamt}</p>}
              {(l.zusammenfassung?.markt || (l.daten?.rohstoffe ?? []).length > 0) && (
                <div className="card"><div className="body">
                  <b className="small-h">Marktlage (Zusammenfasser)</b>
                  {l.zusammenfassung?.markt && <p>{l.zusammenfassung.markt}</p>}
                  {(l.daten?.rohstoffe ?? []).length > 0 && (
                    <div className="meta-row">{l.daten.rohstoffe.map((r) => <span key={r.id}>{r.name}: <b>{zahl(r.wert)}</b> {r.einheit} ({pct(r.veraenderung13w)} in 13 W.)</span>)}</div>
                  )}
                </div></div>
              )}

              <div className="rat-werte">
                {l.werte.map((w) => {
                  const d = l.daten?.werte?.[w.key];
                  const k = d?.kennzahlen;
                  const u = uw.get(w.key);
                  const z = zw.get(w.key);
                  const ticket = u && ["kaufen", "nachkaufen", "reduzieren", "verkaufen"].includes(u.empfehlung)
                    ? new URLSearchParams({
                        side: ["kaufen", "nachkaufen"].includes(u.empfehlung) ? "kauf" : "verkauf", name: w.name, isin: w.isin, ticker: w.ticker,
                        limit: u.limit_vorschlag ? String(u.limit_vorschlag) : k ? String(k.kurs) : "", these: u.begruendung, run: l.id,
                      }) : null;
                  return (
                    <article key={w.key} className={`card rat-wert ${u?.empfehlung ?? ""}`}>
                      <header>
                        <div>
                          <h3>{w.name}</h3>
                          <span className="faint">{[w.isin, d?.symbol, w.imDepot ? "im Depot" : "Merkliste"].filter(Boolean).join(" · ")}</span>
                        </div>
                        {u && <span className="chip live">{EMPFEHLUNG[u.empfehlung]}</span>}
                      </header>
                      <div className="body">
                        {u && (
                          <div className="rat-urteil">
                            <p className="meta-row">
                              <span>Richter: <b className={SPALTE[u.richtung]}>{RICHTUNG[u.richtung]}</b> in 13 Wochen</span>
                              <span>Konfidenz <Punkte n={u.konfidenz} /></span>
                              <span className={u.statut === "verstoss" ? "neg" : ""}>Statut: {u.statut === "ok" ? "passt" : u.statut === "verstoss" ? "Verstoß" : "prüfen"}{u.statut_hinweis ? ` (${u.statut_hinweis})` : ""}</span>
                            </p>
                            <p>{u.begruendung}</p>
                            <div className="rat-procontra">
                              {u.pro && <p><b className="pos">Pro</b> {u.pro}</p>}
                              {u.contra && <p><b className="neg">Contra</b> {u.contra}</p>}
                            </div>
                            {u.ausschlag && <p className="faint">Ausschlag gab: {u.ausschlag}</p>}
                          </div>
                        )}

                        {k ? (
                          <>
                            <div className="rat-zahlen">
                              <span>Kurs <b>{zahl(k.kurs)} {k.waehrung}</b><small>{k.stand}</small></span>
                              <span>1 Jahr <b className={(k.rendite.w52 ?? 0) >= 0 ? "pos" : "neg"}>{pct(k.rendite.w52)}</b><small>5 J. {pct(k.rendite.j5)}</small></span>
                              <span>Schwankung <b>{pct(k.volaJahr)}</b><small>pro Jahr</small></span>
                              <span>Trend <b>{TREND[k.trend]}</b><small>RSI {k.rsi14 ?? "–"}</small></span>
                            </div>
                            <Verlauf punkte={k.verlauf} />
                          </>
                        ) : (
                          <p className="faint">{d?.fehler || "Keine Kursdaten."} <a href="#symbole">Kurssymbol eintragen</a></p>
                        )}
                        {d?.mc && <Spanne mc={d.mc} />}
                        {u?.risiko && <p className="faint">{u.risiko}</p>}

                        <details className="rat-debatte">
                          <summary>Debatte ansehen ({l.agenten.length} Agenten, 2 Runden)</summary>
                          <div className="table-wrap">
                            <table className="mini">
                              <thead><tr><th>Agent</th><th>Runde 1</th><th>Runde 2</th></tr></thead>
                              <tbody>{l.agenten.map((a) => {
                                const p = endPosition(l, a, w.key);
                                const r1 = l.runde1[a];
                                if (!p) return <tr key={a}><td><b>{AGENT_NAMEN[a]}</b></td><td colSpan={2} className="faint">{r1 && !r1.ok ? r1.fehler : "kein Beitrag"}</td></tr>;
                                return (
                                  <tr key={a}>
                                    <td><b>{AGENT_NAMEN[a]}</b><br /><span className={SPALTE[p.richtung]}>{RICHTUNG[p.richtung]}</span> <Punkte n={p.konfidenz} /></td>
                                    <td>{p.geaendert && p.richtung1 && p.richtung1 !== p.richtung && <span className="faint">erst {RICHTUNG[p.richtung1]}. </span>}{p.kern}{p.argumente.length > 0 && <ul className="plain-list">{p.argumente.map((x, i) => <li key={i}>{x}</li>)}</ul>}</td>
                                    <td>{p.reaktion || <span className="faint">–</span>}{p.geaendert && <><br /><span className="chip live">Meinung geändert</span></>}</td>
                                  </tr>
                                );
                              })}</tbody>
                            </table>
                          </div>
                        </details>

                        {z && (z.news.length > 0 || z.ankuendigungen.length > 0 || z.auffaellig.length > 0) && (
                          <details className="rat-debatte">
                            <summary>News und Auffälliges ({z.news.length + z.ankuendigungen.length}{z.gefiltert ? `, ${z.gefiltert} Werbeartikel aussortiert` : ""})</summary>
                            {z.lage && <p>{z.lage}</p>}
                            <ul className="plain-list">
                              {z.news.map((n, i) => <li key={`n${i}`}><b>{n.datum}</b> {n.titel}{n.kern ? `: ${n.kern}` : ""}{n.quelle.startsWith("http") && <> · <a href={n.quelle} target="_blank" rel="noreferrer">Quelle</a></>}</li>)}
                              {z.ankuendigungen.map((a, i) => <li key={`a${i}`}><b>Firma {a.datum}</b> {a.text}{a.quelle.startsWith("http") && <> · <a href={a.quelle} target="_blank" rel="noreferrer">Quelle</a></>}</li>)}
                              {z.auffaellig.map((a, i) => <li key={`x${i}`}><b>Auffällig</b> {a}</li>)}
                            </ul>
                          </details>
                        )}

                        {ticket && (
                          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                            <Link href={`/fonds/handel?${ticket.toString()}#neu`} className="btn small">Order-Ticket fürs Komitee</Link>
                          </div>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>

              {(l.urteil?.hinweise ?? []).length > 0 && (
                <div className="card"><header><h3>Hinweise des Richters</h3></header><div className="body"><ul className="plain-list">{l.urteil!.hinweise.map((h, i) => <li key={i}>{h}</li>)}</ul></div></div>
              )}
              {l.urteil?.memo && (
                <details className="card memo-card"><summary>Memo des Richters lesen</summary><div className="body"><Memo text={l.urteil.memo} /></div></details>
              )}
              {l.sources.length > 0 && (
                <details className="stack" style={{ gap: 8 }}>
                  <summary><b>Quellen des Zusammenfassers ({l.sources.length})</b></summary>
                  <ol className="plain-list quellen">{l.sources.map((q) => <li key={q.url}><a href={q.url} target="_blank" rel="noreferrer">{q.title || q.url}</a></li>)}</ol>
                </details>
              )}
              <p className="faint">Keine Anlageberatung. Die Agenten können sich irren: Zahlen, die in eine Entscheidung gehen, selbst nachprüfen, am besten im Aktienfinder.</p>
            </section>
          )}

          <section className="section" aria-labelledby="bilanz">
            <h2 id="bilanz">Wer liegt richtig?</h2>
            <p className="muted">Jede Aussage wird nach ihrem Zeitraum mit dem echten Kurs verglichen. „Steigt“ zählt als richtig, wenn der Kurs um mehr als {schwelle(4)} % (4 Wochen), {schwelle(13)} % (13 Wochen) oder {schwelle(52)} % (52 Wochen) gestiegen ist; „fällt“ entsprechend, „seitwärts“ dazwischen. Zum Vergleich: Wer zufällig rät, liegt bei drei Möglichkeiten etwa jedes dritte Mal richtig.</p>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Agent</th><th>Richtig</th><th>Falsch</th><th>Trefferquote</th><th>Noch offen</th><th>Letzte Lektion</th></tr></thead>
                <tbody>{reihenfolge.map((a) => {
                  const b = bilanz.find((x) => x.agent === a);
                  const lk = lektionen.find((x) => x.agent === a);
                  const n = (b?.richtig ?? 0) + (b?.falsch ?? 0);
                  return (
                    <tr key={a}>
                      <td><b>{a === "richter" ? RICHTER.name : AGENT_NAMEN[a]}</b></td>
                      <td>{b?.richtig ?? 0}</td><td>{b?.falsch ?? 0}</td>
                      <td>{n ? <b>{fmtZahl((b!.richtig / n) * 100, 0)} %</b> : <span className="faint">noch keine</span>}</td>
                      <td>{b?.offen ?? 0}</td>
                      <td>{lk ? <>{lk.text} <span className="faint">({lk.when})</span></> : <span className="faint">–</span>}</td>
                    </tr>
                  );
                })}</tbody>
              </table>
            </div>
            {faellig.length > 0 && (
              <details>
                <summary>Als Nächstes fällig</summary>
                <ul className="plain-list">{faellig.map((f, i) => <li key={i}>{f.faellig}: {AGENT_NAMEN[f.agent]} sagte zu {f.name} „{RICHTUNG[f.richtung]}“ (Startkurs {zahl(f.start_kurs)})</li>)}</ul>
              </details>
            )}
          </section>

          <section className="section" id="symbole" aria-labelledby="sym">
            <h2 id="sym">Kurssymbole</h2>
            <p className="muted">Die Kurse kommen von Alpha Vantage. Das passende Symbol wird automatisch gesucht. Liegt es daneben, tragt es hier ein: deutsche Börse mit „.DEX“ (zum Beispiel SAP.DEX), US-Aktien ohne Zusatz (AAPL). Leer lassen und speichern = neu suchen.</p>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Wert</th><th>Symbol</th><th></th></tr></thead>
                <tbody>{kand.map((c) => {
                  const s = symMap.get(c.key);
                  return (
                    <tr key={c.key}>
                      <td><b>{c.name}</b><br /><span className="faint">{c.isin || c.ticker}</span></td>
                      <td colSpan={2}>
                        <form action={symbolSetzen} style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                          <input type="hidden" name="key" value={c.key} /><input type="hidden" name="name" value={c.name} />
                          <input type="text" name="symbol" defaultValue={s?.symbol ?? ""} placeholder="noch nicht gesucht" maxLength={20} style={{ maxWidth: 160 }} aria-label={`Symbol für ${c.name}`} />
                          <button className="btn ghost small" type="submit">Speichern</button>
                          {s && <span className="faint">{s.manual ? "von Hand" : "automatisch"}</span>}
                        </form>
                      </td>
                    </tr>
                  );
                })}</tbody>
              </table>
            </div>
          </section>

          {laeufe.length > 1 && (
            <section className="section" aria-labelledby="frueher">
              <h2 id="frueher">Frühere Läufe</h2>
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Wann</th><th>Art</th><th>Werte</th><th>Von</th><th></th></tr></thead>
                  <tbody>{laeufe.map((r) => (
                    <tr key={r.id}>
                      <td>{r.when}</td><td>{r.ausloeser === "woche" ? "wöchentlich" : "Knopf"}</td>
                      <td>{r.werte.map((w) => w.name).join(", ")}</td><td>{r.by ?? ""}</td>
                      <td>{r.status === "laeuft" ? "läuft" : <Link href={`/fonds/rat?run=${r.id}`} className="btn ghost small">{r.status === "fehler" ? "Fehler ansehen" : "Öffnen"}</Link>}</td>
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
