import "server-only";
import { sql } from "./db";
import type { User } from "./auth";
import type { Bausteine, Felder } from "./werkstatt-prompt";
import type { AppDesign } from "./app-vorlagen";

export const MAX_PROJEKTE = 5;
/** Nachrichten pro veröffentlichtem Projekt und Tag für Besucher ohne Login */
export const TAGESLIMIT_OEFFENTLICH = Number(process.env.WERKSTATT_TAGESLIMIT ?? 100) || 100;

export type Projekt = {
  id: string; user_id: string; group_id: string | null; slug: string; name: string; pitch: string; farbe: string;
  felder: Partial<Felder>; bausteine: Partial<Bausteine>; prompt: string;
  status: "entwurf" | "beantragt" | "live"; geaendert_nach_freigabe: boolean; updated: string;
  app_html: string | null; app_design: Partial<AppDesign>;
};

const SPALTEN = sql`id, user_id, group_id, slug, name, pitch, farbe, felder, bausteine, prompt, status, geaendert_nach_freigabe, app_html, app_design,
  to_char(updated_at at time zone 'Europe/Berlin', 'DD.MM. HH24:MI') as updated`;

export async function meineProjekte(userId: string) {
  return sql<Projekt[]>`select ${SPALTEN} from projekte where user_id = ${userId} order by updated_at desc`;
}

export async function ladeProjekt(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return undefined;
  const [p] = await sql<Projekt[]>`select ${SPALTEN} from projekte where id = ${id}`;
  return p;
}

export async function projektPerSlug(slug: string) {
  if (!/^[a-z0-9-]{3,30}$/.test(slug)) return undefined;
  const [p] = await sql<Projekt[]>`select ${SPALTEN} from projekte where slug = ${slug}`;
  return p;
}

export const darfBearbeiten = (user: User | null, p: Projekt) => !!user && p.user_id === user.id;
/** Vorschau (auch vor der Freigabe): Besitzer, Mitglieder derselben AG und Coaches */
export const darfVorschau = (user: User | null, p: Projekt) =>
  !!user && (p.user_id === user.id || user.role === "coach" || (!!user.group_id && user.group_id === p.group_id));

/** Zählt eine Besucher-Nachricht eines veröffentlichten Projekts. Gibt die neue Zahl zurück oder null. */
export async function zaehleOeffentlich(projektId: string) {
  const rows = await sql<{ n: number }[]>`
    insert into projekt_usage (projekt_id, tag, n) values (${projektId}, (now() at time zone 'Europe/Berlin')::date, 1)
    on conflict (projekt_id, tag) do update set n = projekt_usage.n + 1 where projekt_usage.n < ${TAGESLIMIT_OEFFENTLICH}
    returning n`;
  return rows[0]?.n ?? null;
}

/** Adresse, unter der die fertigen Apps laufen (eigene Herkunft, getrennt von der Plattform) */
export const APPS_HOST = (process.env.APPS_HOST ?? "apps.provoid.de").trim();
export const appUrl = (slug: string) => `https://${APPS_HOST}/${slug}/`;

/** Aufrufe der App-Bauer-KI pro Person und Tag */
export const BAULIMIT = Number(process.env.WERKSTATT_BAULIMIT ?? 40) || 40;
export const MAX_HTML = 150_000;

export async function zaehleBau(userId: string, limit = BAULIMIT) {
  const rows = await sql<{ n: number }[]>`
    insert into werkstatt_bau_usage (user_id, tag, n) values (${userId}, (now() at time zone 'Europe/Berlin')::date, 1)
    on conflict (user_id, tag) do update set n = werkstatt_bau_usage.n + 1 where werkstatt_bau_usage.n < ${limit}
    returning n`;
  return rows[0]?.n ?? null;
}

export async function bauHeute(userId: string) {
  const [r] = await sql<{ n: number }[]>`select n from werkstatt_bau_usage where user_id = ${userId} and tag = (now() at time zone 'Europe/Berlin')::date`;
  return r?.n ?? 0;
}

/** Neue Fassung der App speichern (alte Fassung kommt in die Versionen, höchstens 20 bleiben). */
export async function speichereApp(p: Projekt, html: string, notiz: string, design?: Partial<AppDesign>) {
  if (p.app_html && p.app_html !== html) {
    await sql`insert into projekt_versionen (projekt_id, html, notiz) values (${p.id}, ${p.app_html}, ${notiz.slice(0, 120)})`;
    await sql`delete from projekt_versionen where projekt_id = ${p.id} and id not in (
      select id from projekt_versionen where projekt_id = ${p.id} order by id desc limit 20)`;
  }
  const live = p.status === "live" && p.app_html !== html;
  if (design) {
    await sql`update projekte set app_html = ${html}, app_design = ${sql.json(design as never)}, updated_at = now(),
      geaendert_nach_freigabe = geaendert_nach_freigabe or ${live} where id = ${p.id}`;
  } else {
    await sql`update projekte set app_html = ${html}, updated_at = now(),
      geaendert_nach_freigabe = geaendert_nach_freigabe or ${live} where id = ${p.id}`;
  }
}

export async function versionen(projektId: string) {
  return sql<{ id: number; notiz: string; zeit: string }[]>`
    select id, notiz, to_char(created_at at time zone 'Europe/Berlin', 'DD.MM. HH24:MI') as zeit
    from projekt_versionen where projekt_id = ${projektId} order by id desc limit 20`;
}
