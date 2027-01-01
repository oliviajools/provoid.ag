import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { einstellungen, verbrauchtDieseWoche } from "@/lib/denkpartner";
import { darfBearbeiten, ladeProjekt } from "@/lib/werkstatt";
import { farbe } from "@/lib/werkstatt-prompt";
import { Topbar } from "@/components/Topbar";
import { Editor } from "../Editor";
import { ProjektChat } from "../ProjektChat";
import { loeschen, veroeffentlichen } from "../actions";

export const metadata: Metadata = { title: "Projekt-Werkstatt" };
export const dynamic = "force-dynamic";

export default async function ProjektSeite({ params, searchParams }:
  { params: Promise<{ id: string }>; searchParams: Promise<{ neu?: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const { neu } = await searchParams;
  const { enabled, limit } = await einstellungen(user);
  const used = await verbrauchtDieseWoche(user.id);
  const home = user.role === "coach" ? "/coach" : "/start";
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "ag.provoid.de";

  if (id === "neu") {
    return (
      <>
        <Topbar pseudonym={user.pseudonym} home={home} />
        <main>
          <div className="container page" style={{ gap: 32 }}>
            <section className="stack" style={{ gap: 12 }}>
              <Link href="/werkstatt" className="faint">← Deine Projekte</Link>
              <h1>Neues Projekt.</h1>
              <p className="lead">Übertrag dein Arbeitsblatt. Du kannst alles später ändern, speichern und gleich testen.</p>
            </section>
            {enabled ? <Editor host={host} /> : <div className="alert error">Die Werkstatt ist für deine AG gerade ausgeschaltet.</div>}
          </div>
        </main>
      </>
    );
  }

  const p = await ladeProjekt(id);
  if (!p) notFound();
  if (!darfBearbeiten(user, p)) redirect(user.role === "coach" ? "/coach/werkstatt" : `/p/${p.slug}`);
  const url = `https://${host}/p/${p.slug}`;

  return (
    <>
      <Topbar pseudonym={user.pseudonym} home={home} />
      <main>
        <div className="container page" style={{ gap: 32 }}>
          <section className="stack" style={{ gap: 12 }}>
            <Link href="/werkstatt" className="faint">← Deine Projekte</Link>
            <div className="tags">
              <span className="tag" style={{ background: farbe(p.farbe), color: "var(--accent-ink)" }}>{p.status === "live" ? "online" : p.status === "beantragt" ? "wartet auf Freigabe" : "Entwurf"}</span>
              {p.bausteine.websuche && <span className="tag outline">Websuche</span>}
              {p.bausteine.foto && <span className="tag outline">Fotos</span>}
            </div>
            <h1>{p.name}</h1>
            <p className="lead">{p.pitch}</p>
          </section>

          {neu && <div className="alert ok" role="status">Gespeichert. Jetzt testen: Schreib so, wie echte Nutzer schreiben würden.</div>}

          <section id="testen" className="section" aria-labelledby="test-h" style={{ gap: 16, scrollMarginTop: 20 }}>
            <div className="stack" style={{ gap: 6 }}>
              <h2 id="test-h">Testen</h2>
              <p className="muted">Versuch auch, deine KI auszutricksen. Wenn sie Unsinn macht, verbesser die Bausteine unten.</p>
            </div>
            {enabled
              ? <ProjektChat id={p.id} name={p.name} begruessung={p.felder.begruessung} foto={!!p.bausteine.foto} rest={Math.max(0, limit - used)} />
              : <div className="alert error">Die Werkstatt ist für deine AG gerade ausgeschaltet.</div>}
          </section>

          <section className="card ws-live" aria-labelledby="live-h">
            <header><h3 id="live-h">Online stellen</h3></header>
            <div className="body stack" style={{ gap: 14 }}>
              <p className="ws-url"><a href={`/p/${p.slug}`} target="_blank" rel="noreferrer">{url.replace(/^https:\/\//, "")}</a></p>
              {p.status === "entwurf" && (<>
                <p className="muted">Unter dieser Adresse können deine AG und deine Coach dein Projekt schon ausprobieren. Für alle anderen geht es online, sobald deine Coach es freigibt.</p>
                <form action={veroeffentlichen}><input type="hidden" name="id" value={p.id} /><input type="hidden" name="was" value="beantragen" />
                  <button className="btn" type="submit">Veröffentlichen beantragen</button></form>
              </>)}
              {p.status === "beantragt" && (<>
                <p className="muted">Deine Coach schaut sich dein Projekt an. Bis dahin kann es deine AG unter der Adresse schon testen.</p>
                <form action={veroeffentlichen}><input type="hidden" name="id" value={p.id} /><input type="hidden" name="was" value="zurueck" />
                  <button className="btn ghost small" type="submit">Antrag zurückziehen</button></form>
              </>)}
              {p.status === "live" && (<>
                <p className="muted">Dein Projekt ist online. Jeder mit dem Link kann es benutzen, ohne Anmeldung. Änderungen, die du speicherst, sind sofort live.</p>
                <form action={veroeffentlichen}><input type="hidden" name="id" value={p.id} /><input type="hidden" name="was" value="zurueck" />
                  <button className="btn ghost small" type="submit">Offline nehmen</button></form>
              </>)}
            </div>
          </section>

          <section className="section" aria-labelledby="bau-h" style={{ gap: 16 }}>
            <h2 id="bau-h">Bausteine bearbeiten</h2>
            <Editor p={{ id: p.id, name: p.name, pitch: p.pitch, slug: p.slug, farbe: p.farbe, felder: p.felder, bausteine: p.bausteine }} host={host} offen={false} />
            <form action={loeschen}>
              <input type="hidden" name="id" value={p.id} />
              <button className="linkish" type="submit" style={{ padding: 0 }}>Dieses Projekt löschen</button>
            </form>
          </section>
        </div>
      </main>
    </>
  );
}
