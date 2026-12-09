import Link from "next/link";
import type { ReactNode } from "react";

const TABS = [
  { href: "/fonds", label: "Depot" },
  { href: "/fonds/agent", label: "Research-Agent" },
  { href: "/fonds/rat", label: "Agenten-Rat" },
  { href: "/fonds/handel", label: "Tickets und Trades" },
  { href: "/fonds/statut", label: "Statut und Merkliste" },
];

export function FondsKopf({ aktiv, titel, lead, extra }: { aktiv: string; titel: string; lead: ReactNode; extra?: ReactNode }) {
  return (
    <section className="stack" style={{ gap: 18 }}>
      <div className="tags"><span className="tag">AG-Fonds</span><span className="tag outline">Virtuelles Geld · wikifolio</span></div>
      <h1>{titel}</h1>
      <p className="lead">{lead}</p>
      {extra}
      <nav className="fonds-tabs" aria-label="Bereiche des AG-Fonds">
        {TABS.map((t) => (
          <Link key={t.href} href={t.href} className={t.href === aktiv ? "on" : ""} aria-current={t.href === aktiv ? "page" : undefined}>{t.label}</Link>
        ))}
      </nav>
    </section>
  );
}

export function Meldung({ ok, err }: { ok?: string; err?: string }) {
  if (err) return <div className="alert error" role="alert">{err}</div>;
  if (ok) return <div className="alert ok" role="status">{ok}</div>;
  return null;
}

export function Kreislauf({ schritt }: { schritt?: number }) {
  const s = [
    { n: 1, t: "Screenen", d: "Aktienfinder, Merkliste", href: "/fonds/statut#merkliste" },
    { n: 2, t: "Analysieren", d: "Research-Agent", href: "/fonds/agent" },
    { n: 3, t: "Entscheiden", d: "Komitee stimmt ab", href: "/fonds/handel" },
    { n: 4, t: "Ausführen", d: "Trading-Desk im wikifolio", href: "/fonds/handel" },
    { n: 5, t: "Review", d: "Depot-Check jede Woche", href: "/fonds/agent" },
  ];
  return (
    <ol className="kreislauf" aria-label="Der Kreislauf des AG-Fonds">
      {s.map((x) => (
        <li key={x.n} className={schritt === x.n ? "on" : ""}>
          <Link href={x.href}><b>{x.n} · {x.t}</b><span>{x.d}</span></Link>
        </li>
      ))}
    </ol>
  );
}

/** Sehr kleines Rendering für das Memo des Agenten: Überschriften, Aufzählungen, fett. */
export function Memo({ text }: { text: string }) {
  const zeilen = text.replace(/\r/g, "").split("\n");
  const out: ReactNode[] = [];
  let liste: string[] = [];
  const fett = (s: string, k: string) => s.split(/(\*\*[^*]+\*\*)/g).map((p, i) =>
    p.startsWith("**") && p.endsWith("**") ? <b key={`${k}-${i}`}>{p.slice(2, -2)}</b> : <span key={`${k}-${i}`}>{p}</span>);
  const flush = (k: number) => {
    if (liste.length) out.push(<ul key={`l${k}`} className="plain-list">{liste.map((l, i) => <li key={i}>{fett(l, `${k}-${i}`)}</li>)}</ul>);
    liste = [];
  };
  zeilen.forEach((z, i) => {
    const t = z.trim();
    if (/^[-*•]\s+/.test(t)) { liste.push(t.replace(/^[-*•]\s+/, "")); return; }
    flush(i);
    if (!t) return;
    if (/^#{1,6}\s/.test(t)) out.push(<h3 key={i} className="memo-h">{t.replace(/^#+\s*/, "")}</h3>);
    else out.push(<p key={i}>{fett(t, `p${i}`)}</p>);
  });
  flush(zeilen.length);
  return <div className="memo">{out}</div>;
}
