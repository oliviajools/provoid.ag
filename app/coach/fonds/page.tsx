import type { Metadata } from "next";
import Link from "next/link";
import { sql } from "@/lib/db";
import { requireCoach } from "@/lib/auth";
import { listGroups } from "@/lib/groups";
import { Topbar } from "@/components/Topbar";
import { fondsFreischalten } from "./actions";

export const metadata: Metadata = { title: "AG-Fonds freischalten" };
export const dynamic = "force-dynamic";

export default async function CoachFonds() {
  const coach = await requireCoach();
  const groups = await listGroups();
  const cfg = await sql<{ id: string; inv_enabled: boolean; inv_limit: number; laeufe: number }[]>`
    select g.id, g.inv_enabled, g.inv_limit,
      (select count(*)::int from invest_runs r where r.group_id = g.id
         and r.created_at >= (date_trunc('week', now() at time zone 'Europe/Berlin') at time zone 'Europe/Berlin')) as laeufe
    from groups g`;
  const [kosten] = await sql<{ n: number; s: number }[]>`
    select count(*)::int as n, coalesce(sum(searches), 0)::int as s from invest_runs where created_at > now() - interval '30 days'`;

  return (
    <>
      <Topbar pseudonym={coach.pseudonym} home="/coach" label="Coach" />
      <main>
        <div className="container page" style={{ gap: 40 }}>
          <section className="stack" style={{ gap: 14 }}>
            <div className="tags"><span className="tag outline">Coach-Bereich</span></div>
            <h1>AG-Fonds.</h1>
            <p className="lead">Das Depot-Dashboard mit Research-Agent für das Investment-Team. Schalte es für die AGs frei, die mitarbeiten: das Investment-Team und die KI-AG, die es mit aufbaut.</p>
            <div className="meta-row">
              <span>Letzte 30 Tage: <b style={{ color: "var(--text)" }}>{kosten.n}</b> Agent-Läufe mit <b style={{ color: "var(--text)" }}>{kosten.s}</b> Websuchen</span>
              <span>Jede Websuche kostet 1 Cent, dazu das Modell. Ein Lauf liegt meist bei 10 bis 40 Cent.</span>
            </div>
            <div><Link href="/fonds" className="btn">Zum Dashboard</Link></div>
          </section>
          <section className="section" aria-labelledby="frei">
            <h2 id="frei">Freischaltung pro AG</h2>
            <div className="groups">
              {groups.map((g) => {
                const c = cfg.find((x) => x.id === g.id);
                return (
                  <form key={g.id} action={fondsFreischalten} className="card">
                    <header><h3>{g.label}</h3>{c?.inv_enabled && <span className="chip live">freigeschaltet</span>}</header>
                    <div className="body">
                      <input type="hidden" name="group_id" value={g.id} />
                      <label className="check"><input type="checkbox" name="enabled" defaultChecked={!!c?.inv_enabled} />
                        <span>Diese AG sieht den AG-Fonds und kann Tickets, Trades und Agent-Läufe anlegen.</span></label>
                      <div className="field" style={{ maxWidth: 280 }}>
                        <label htmlFor={`l-${g.id}`}>Agent-Läufe pro Woche</label>
                        <input id={`l-${g.id}`} name="limit" type="number" min={0} max={200} defaultValue={c?.inv_limit ?? 15} />
                        <span className="hint">Diese Woche: {c?.laeufe ?? 0}. 0 heißt ohne Grenze.</span>
                      </div>
                      <div><button className="btn small" type="submit">Speichern</button></div>
                    </div>
                  </form>
                );
              })}
            </div>
          </section>
        </div>
      </main>
    </>
  );
}
