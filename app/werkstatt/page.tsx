import type { Metadata } from "next";
import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { einstellungen } from "@/lib/denkpartner";
import { meineProjekte } from "@/lib/werkstatt";
import { farbe } from "@/lib/werkstatt-prompt";
import { Topbar } from "@/components/Topbar";

export const metadata: Metadata = { title: "Projekt-Werkstatt" };
export const dynamic = "force-dynamic";

const STATUS = { entwurf: "Entwurf", beantragt: "wartet auf Freigabe", live: "online" } as const;

export default async function Werkstatt() {
  const user = await requireUser();
  const { enabled } = await einstellungen(user);
  const liste = await meineProjekte(user.id);

  return (
    <>
      <Topbar pseudonym={user.pseudonym} home={user.role === "coach" ? "/coach" : "/start"} />
      <main>
        <div className="container page" style={{ gap: 40 }}>
          <section className="stack" style={{ gap: 16 }}>
            <div className="tags"><span className="tag">Werkstatt</span></div>
            <h1>Dein KI-Projekt.</h1>
            <p className="lead">
              Hier baust du deine eigene App: erst das Gehirn deiner KI, dann die App drumherum, so wie du sie dir
              vorstellst. Du testest sie sofort, zeigst sie deiner AG und holst sie nach der Freigabe aufs Handy, unter deiner eigenen Adresse auf apps.provoid.de.
            </p>
            <div className="meta-row"><span>Läuft mit Claude, geschützt für die AG.</span><span>Gespräche werden nicht gespeichert.</span></div>
          </section>

          {!enabled
            ? <div className="alert error" role="status">Die Werkstatt ist für deine AG gerade ausgeschaltet. Deine Coach schaltet sie in der Sitzung frei.</div>
            : <div><Link href="/werkstatt/neu" className="btn">+ Neues Projekt</Link></div>}

          <section className="section" aria-labelledby="ws-liste">
            <h2 id="ws-liste">Deine Projekte</h2>
            {liste.length === 0 ? (
              <p className="muted">Noch keins. Nimm dein Arbeitsblatt „Mein Projekt auf einen Blick“ und leg los.</p>
            ) : (
              <div className="tiles">
                {liste.map((p) => (
                  <Link href={`/werkstatt/${p.id}`} className="card tile live-tile" key={p.id} style={{ borderTop: `4px solid ${farbe(p.farbe)}` }}>
                    <header><h3>{p.name}</h3><span className={`chip${p.status === "live" ? " live" : ""}`}>{STATUS[p.status]}</span></header>
                    <div className="body">
                      <p>{p.pitch}</p>
                      <span className="faint">/p/{p.slug} · geändert {p.updated}</span>
                      <span className="tile-cta">Öffnen und testen</span>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </section>
        </div>
      </main>
    </>
  );
}
