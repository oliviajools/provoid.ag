import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getUser } from "@/lib/auth";
import { einstellungen, verbrauchtDieseWoche } from "@/lib/denkpartner";
import { darfVorschau, projektPerSlug, appUrl } from "@/lib/werkstatt";
import { farbe } from "@/lib/werkstatt-prompt";
import { ProjektChat } from "@/app/werkstatt/ProjektChat";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const p = await projektPerSlug(slug);
  return { title: p ? p.name : "KI-Projekt" };
}

/** Die veröffentlichte Seite eines Werkstatt-Projekts: ag.provoid.de/p/<adresse> */
export default async function OeffentlichesProjekt({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const p = await projektPerSlug(slug);
  if (!p) notFound();
  const user = await getUser();
  const vorschau = darfVorschau(user, p);
  if (p.status !== "live" && !vorschau) notFound();
  // Wer schon eine eigene App gebaut hat: dorthin
  if (p.app_html) redirect(p.status === "live" ? appUrl(p.slug) : `/werkstatt/${p.id}/vorschau`);
  let rest: number | null = null;
  if (vorschau && user) {
    const { limit } = await einstellungen(user);
    rest = Math.max(0, limit - await verbrauchtDieseWoche(user.id));
  }
  const akzent = farbe(p.farbe);

  return (
    <main className="ws-app" style={{ ["--ws" as string]: akzent }}>
      <div className="container ws-app-inner">
        {p.status !== "live" && (
          <div className="alert" role="status">Vorschau für deine AG. Für alle anderen ist dieses Projekt noch nicht online.
            {user && p.user_id === user.id && <> <Link href={`/werkstatt/${p.id}`}>Zurück in die Werkstatt</Link></>}</div>
        )}
        <header className="ws-app-kopf">
          <span className="ws-app-logo" aria-hidden="true">{p.name.slice(0, 1).toUpperCase()}</span>
          <div>
            <h1>{p.name}</h1>
            <p className="lead">{p.pitch}</p>
          </div>
        </header>
        <ProjektChat id={p.id} name={p.name} begruessung={p.felder.begruessung} foto={!!p.bausteine.foto} rest={rest}
          hinweis={vorschau ? undefined : "Du schreibst mit einer KI. Keine Namen oder persönlichen Daten eingeben."} />
        <p className="faint ws-app-fuss">
          Gebaut in der KI-AG von PROVOID. {p.name} ist eine KI (Claude von Anthropic) und kann Fehler machen.
          Gespräche werden nicht gespeichert. <Link href="/datenschutz">Datenschutz</Link>
        </p>
      </div>
    </main>
  );
}
