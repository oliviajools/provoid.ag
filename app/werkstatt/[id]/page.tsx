import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { einstellungen, verbrauchtDieseWoche } from "@/lib/denkpartner";
import { darfBearbeiten, ladeProjekt, versionen, bauHeute, BAULIMIT, appUrl, APPS_HOST } from "@/lib/werkstatt";
import { sauberesDesign } from "@/lib/app-vorlagen";
import { mitStandard } from "@/lib/werkstatt-prompt";
import { AppStudio } from "../AppStudio";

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
            {enabled ? <Editor host={APPS_HOST} /> : <div className="alert error">Die Werkstatt ist für deine AG gerade ausgeschaltet.</div>}
          </div>
        </main>
      </>
    );
  }

  const p = await ladeProjekt(id);
  if (!p) notFound();
  if (!darfBearbeiten(user, p)) redirect(user.role === "coach" ? "/coach/werkstatt" : `/p/${p.slug}`);
  const design = sauberesDesign(p.app_design, p.name);
  const felder = mitStandard(p.felder);
  const [vers, gebaut] = await Promise.all([versionen(p.id), bauHeute(user.id)]);
  const bauLimit = user.role === "coach" ? 200 : BAULIMIT;
  const url = appUrl(p.slug);
  const rest = Math.max(0, limit - used);

  return (
    <>
      <Topbar pseudonym={user.pseudonym} home={home} />
      <main>
        <div className="container page ws-seite" style={{ gap: 36 }}>
          <section className="stack" style={{ gap: 12 }}>
            <Link href="/werkstatt" className="faint">← Deine Projekte</Link>
            <div className="tags">
              <span className="tag" style={{ background: design.farbe, color: "#fff" }}>{p.status === "live" ? "online" : p.status === "beantragt" ? "wartet auf Freigabe" : "Entwurf"}</span>
              {p.bausteine.websuche && <span className="tag outline">Websuche</span>}
            </div>
            <h1><span aria-hidden="true">{design.icon}</span> {design.titel}</h1>
            <p className="lead">{p.pitch}</p>
            <nav className="ws-schritte" aria-label="Schritte">
              <a href="#gehirn"><b>1</b> Das Gehirn</a>
              <a href="#app"><b>2</b> Deine App</a>
              <a href="#handy"><b>3</b> Aufs Handy</a>
            </nav>
          </section>

          {neu && <div className="alert ok" role="status">Gespeichert. Teste kurz das Gehirn deiner KI und bau dann unten deine App.</div>}
          {!enabled && <div className="alert error">Die Werkstatt ist für deine AG gerade ausgeschaltet.</div>}

          <section id="gehirn" className="section ws-schritt" aria-labelledby="gehirn-h">
            <div className="stack" style={{ gap: 6 }}>
              <h2 id="gehirn-h"><b className="ws-nr">1</b> Das Gehirn</h2>
              <p className="muted">So denkt und spricht die KI in deiner App. Teste sie hier und versuch auch, sie auszutricksen. Wenn sie Unsinn macht, verbesser die Bausteine.</p>
            </div>
            <div id="testen" style={{ scrollMarginTop: 20 }}>
              {enabled && <ProjektChat id={p.id} name={p.name} begruessung={felder.begruessung} foto rest={rest} />}
            </div>
            <Editor p={{ id: p.id, name: p.name, pitch: p.pitch, slug: p.slug, farbe: p.farbe, felder: p.felder, bausteine: p.bausteine }} host={APPS_HOST} offen={false} />
          </section>

          <section id="app" className="section ws-schritt" aria-labelledby="app-h">
            <div className="stack" style={{ gap: 6 }}>
              <h2 id="app-h"><b className="ws-nr">2</b> Deine App</h2>
              <p className="muted">Jetzt baust du die App drumherum: Aussehen, Bildschirme, Knöpfe. Starte mit dem Baukasten und bau dann mit der App-Bauer-KI oder im Code weiter, so frei du willst.</p>
            </div>
            {enabled && (
              <AppStudio id={p.id} slug={p.slug} html={p.app_html} design={design} info={{ pitch: p.pitch, begruessung: felder.begruessung }}
                versionen={vers} bauRest={Math.max(0, bauLimit - gebaut)} rest={rest} />
            )}
          </section>

          <section id="handy" className="section ws-schritt" aria-labelledby="handy-h">
            <div className="stack" style={{ gap: 6 }}>
              <h2 id="handy-h"><b className="ws-nr">3</b> Aufs Handy</h2>
            </div>
            <div className="card ws-live">
              <div className="body stack" style={{ gap: 14 }}>
                <p className="ws-url">{url.replace(/^https:\/\//, "").replace(/\/$/, "")}</p>
                {!p.app_html && <p className="muted">Erstell zuerst deine App im Schritt 2.</p>}
                {p.app_html && p.status === "entwurf" && (<>
                  <p className="muted">Bis zur Freigabe können du, deine AG und deine Coach die App in der <Link href={`/werkstatt/${p.id}/vorschau`}>Vollbild-Vorschau</Link> testen, auch auf dem Handy (eingeloggt). Sobald deine Coach sie freigibt, läuft sie unter dieser Adresse für alle.</p>
                  <form action={veroeffentlichen}><input type="hidden" name="id" value={p.id} /><input type="hidden" name="was" value="beantragen" />
                    <button className="btn" type="submit">Veröffentlichen beantragen</button></form>
                </>)}
                {p.status === "beantragt" && (<>
                  <p className="muted">Deine Coach schaut sich deine App an. Du kannst in der Zeit weiterbauen. Testen geht in der <Link href={`/werkstatt/${p.id}/vorschau`}>Vollbild-Vorschau</Link>.</p>
                  <form action={veroeffentlichen}><input type="hidden" name="id" value={p.id} /><input type="hidden" name="was" value="zurueck" />
                    <button className="btn ghost small" type="submit">Antrag zurückziehen</button></form>
                </>)}
                {p.status === "live" && p.app_html && (<>
                  <p><a className="btn" href={url} target="_blank" rel="noreferrer">App öffnen</a></p>
                  <div className="ws-anleitung">
                    <p><b>iPhone:</b> Link in Safari öffnen, unten auf Teilen tippen, dann „Zum Home-Bildschirm“.</p>
                    <p><b>Android:</b> Link in Chrome öffnen, oben rechts auf ⋮ tippen, dann „App installieren“ oder „Zum Startbildschirm hinzufügen“.</p>
                  </div>
                  <p className="muted">Jeder mit dem Link kann deine App benutzen, ohne Anmeldung. Änderungen, die du speicherst, sind sofort drin.</p>
                  <form action={veroeffentlichen}><input type="hidden" name="id" value={p.id} /><input type="hidden" name="was" value="zurueck" />
                    <button className="btn ghost small" type="submit">Offline nehmen</button></form>
                </>)}
              </div>
            </div>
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
