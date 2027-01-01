import type { Metadata } from "next";
import Link from "next/link";
import { sql } from "@/lib/db";
import { requireCoach } from "@/lib/auth";
import { listGroups, pickGroup } from "@/lib/groups";
import { AgPicker, AgTag } from "@/components/AgPicker";
import { Topbar } from "@/components/Topbar";
import { freigabe } from "./actions";

export const metadata: Metadata = { title: "Projekt-Werkstatt" };
export const dynamic = "force-dynamic";

type Row = { id: string; app: boolean; pseudonym: string; name: string; pitch: string; slug: string; status: "entwurf" | "beantragt" | "live";
  geaendert_nach_freigabe: boolean; websuche: boolean; foto: boolean; prompt: string; updated: string; heute: number };
const STATUS = { entwurf: "Entwurf", beantragt: "wartet auf Freigabe", live: "online" } as const;

export default async function CoachWerkstatt({ searchParams }: { searchParams: Promise<{ ag?: string }> }) {
  const coach = await requireCoach();
  const { ag } = await searchParams;
  const groups = await listGroups();
  const group = await pickGroup(groups, ag);
  const rows = group ? await sql<Row[]>`
    select p.id, u.pseudonym, (p.app_html is not null) as app, p.name, p.pitch, p.slug, p.status, p.geaendert_nach_freigabe, p.prompt,
           coalesce((p.bausteine->>'websuche')::boolean, false) as websuche, coalesce((p.bausteine->>'foto')::boolean, false) as foto,
           to_char(p.updated_at at time zone 'Europe/Berlin', 'DD.MM. HH24:MI') as updated,
           coalesce((select n from projekt_usage x where x.projekt_id = p.id and x.tag = (now() at time zone 'Europe/Berlin')::date), 0)::int as heute
    from projekte p join users u on u.id = p.user_id
    where p.group_id = ${group.id}
    order by (p.status = 'beantragt') desc, p.geaendert_nach_freigabe desc, u.pseudonym_lower, p.updated_at desc` : [];
  const offen = rows.filter((r) => r.status === "beantragt" || r.geaendert_nach_freigabe).length;

  return (
    <>
      <Topbar pseudonym={coach.pseudonym} home="/coach" label="Coach" />
      <main>
        <div className="container page" style={{ gap: 40 }}>
          <section className="stack" style={{ gap: 14 }}>
            <div className="tags"><span className="tag outline">Coach-Bereich</span><AgTag g={group} /></div>
            <h1>Projekt-Werkstatt.</h1>
            <p className="lead">
              {rows.length} {rows.length === 1 ? "Projekt" : "Projekte"} in dieser AG{offen ? `, ${offen} warten auf dich` : ""}.
              Online für alle geht ein Projekt erst, wenn du es freigibst. Die eigene AG kann es vorher schon testen.
            </p>
            <AgPicker groups={groups} current={group} next="/coach/werkstatt" />
            <p className="faint">Ein- und ausschalten sowie das Wochenlimit pro Person gelten gemeinsam mit dem Denkpartner: <Link href="/coach/denkpartner">Einstellungen</Link>.</p>
          </section>

          <section className="section" aria-labelledby="ws-alle">
            <h2 id="ws-alle">Alle Projekte der AG</h2>
            {rows.length === 0 ? <p className="muted">Noch keine.</p> : (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Pseudonym</th><th>Projekt</th><th>Status</th><th>Extras</th><th>Besucher heute</th><th></th></tr></thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.id}>
                        <td>{r.pseudonym}</td>
                        <td>
                          <details><summary><b>{r.name}</b> · apps.provoid.de/{r.slug}</summary>
                            <p className="muted" style={{ marginTop: 8 }}>{r.pitch}</p>
                            <pre className="dp-prompt" style={{ marginTop: 10 }}>{r.prompt}</pre>{!r.app && <p className="faint">Noch keine App gebaut.</p>}</details>
                        </td>
                        <td>{STATUS[r.status]}{r.geaendert_nach_freigabe && <><br /><span className="chip live">nach Freigabe geändert</span></>}</td>
                        <td>{[r.websuche && "Websuche", r.foto && "Fotos"].filter(Boolean).join(", ") || "keine"}</td>
                        <td>{r.heute}</td>
                        <td>
                          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                            <Link href={`/werkstatt/${r.id}/vorschau`} className="btn ghost small" target="_blank">App testen</Link>
                            <form action={freigabe}><input type="hidden" name="id" value={r.id} />
                              {r.status !== "live"
                                ? <button className="btn small" name="was" value="freigeben" type="submit">Freigeben</button>
                                : <button className="btn ghost small" name="was" value="offline" type="submit">Offline nehmen</button>}
                              {r.geaendert_nach_freigabe && <button className="btn ghost small" name="was" value="gesehen" type="submit">Änderung ok</button>}
                            </form>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      </main>
    </>
  );
}
