import "server-only";
import { sql } from "./db";
import type { User } from "./auth";
import type { Bausteine, Felder } from "./werkstatt-prompt";

export const MAX_PROJEKTE = 5;
/** Nachrichten pro veröffentlichtem Projekt und Tag für Besucher ohne Login */
export const TAGESLIMIT_OEFFENTLICH = Number(process.env.WERKSTATT_TAGESLIMIT ?? 100) || 100;

export type Projekt = {
  id: string; user_id: string; group_id: string | null; slug: string; name: string; pitch: string; farbe: string;
  felder: Partial<Felder>; bausteine: Partial<Bausteine>; prompt: string;
  status: "entwurf" | "beantragt" | "live"; geaendert_nach_freigabe: boolean; updated: string;
};

const SPALTEN = sql`id, user_id, group_id, slug, name, pitch, farbe, felder, bausteine, prompt, status, geaendert_nach_freigabe,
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
