import "server-only";
import webpush from "web-push";
import { sql } from "@/lib/db";

/**
 * Push-Benachrichtigungen für den AG-Fonds (Web Push, ohne E-Mail oder Telefonnummer).
 *
 * In Vercel setzen (einmal erzeugen mit: npx web-push generate-vapid-keys):
 *   VAPID_PUBLIC_KEY   öffentlicher Schlüssel
 *   VAPID_PRIVATE_KEY  privater Schlüssel (geheim)
 *   VAPID_SUBJECT      Kontakt, z. B. mailto:hallo@provoid.de
 *
 * Auf dem iPhone kommen Benachrichtigungen nur an, wenn die Seite zum Home-Bildschirm hinzugefügt wurde.
 */

const SCHEMA = `
create table if not exists push_subscriptions (
  endpoint text primary key, user_id uuid not null references users(id) on delete cascade,
  p256dh text not null, auth text not null, created_at timestamptz not null default now(), last_ok timestamptz);
create index if not exists push_subscriptions_user on push_subscriptions (user_id);
create table if not exists invest_alarme (
  id uuid primary key default gen_random_uuid(), titel text not null, text text not null,
  url text not null default '/fonds', quelle text not null default '', gesendet int not null default 0,
  created_at timestamptz not null default now());
create index if not exists invest_alarme_created on invest_alarme (created_at desc);`;

let bereit: Promise<void> | null = null;
export function pushTabellen(): Promise<void> {
  if (!bereit) bereit = sql.unsafe(SCHEMA).then(() => undefined).catch((e) => { bereit = null; throw e; });
  return bereit;
}

export const vapidPublic = () => process.env.VAPID_PUBLIC_KEY ?? "";

let konfiguriert = false;
function konfigurieren(): boolean {
  const pub = process.env.VAPID_PUBLIC_KEY, priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) return false;
  if (!konfiguriert) {
    webpush.setVapidDetails(process.env.VAPID_SUBJECT || "mailto:hallo@provoid.de", pub, priv);
    konfiguriert = true;
  }
  return true;
}

type Abo = { endpoint: string; p256dh: string; auth: string };
export type Nachricht = { titel: string; text: string; url: string };

async function senden(abos: Abo[], n: Nachricht): Promise<number> {
  if (!konfigurieren() || abos.length === 0) return 0;
  const payload = JSON.stringify({ title: n.titel, body: n.text, url: n.url });
  const ergebnisse = await Promise.allSettled(abos.map(async (a) => {
    try {
      await webpush.sendNotification({ endpoint: a.endpoint, keys: { p256dh: a.p256dh, auth: a.auth } }, payload, { TTL: 60 * 60 * 24, urgency: "normal" });
      await sql`update push_subscriptions set last_ok = now() where endpoint = ${a.endpoint}`;
      return true;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      // Gerät hat die Erlaubnis entzogen oder das Abo ist abgelaufen: aufräumen
      if (code === 404 || code === 410) await sql`delete from push_subscriptions where endpoint = ${a.endpoint}`;
      else console.error("Push:", code, (e as Error).message);
      return false;
    }
  }));
  return ergebnisse.filter((r) => r.status === "fulfilled" && r.value).length;
}

/** Meldung an alle, die den AG-Fonds sehen dürfen (freigeschaltete AGs und Coaches). Fehler brechen nie den Aufrufer ab. */
export async function fondsAlarm(n: Nachricht & { quelle: string }): Promise<void> {
  try {
    await pushTabellen();
    const [a] = await sql<{ id: string }[]>`
      insert into invest_alarme (titel, text, url, quelle) values (${n.titel.slice(0, 120)}, ${n.text.slice(0, 400)}, ${n.url}, ${n.quelle}) returning id`;
    const abos = await sql<Abo[]>`
      select s.endpoint, s.p256dh, s.auth
      from push_subscriptions s
      join users u on u.id = s.user_id
      left join groups g on g.id = u.group_id
      where not u.disabled and (u.role = 'coach' or g.inv_enabled)`;
    const n2 = await senden(abos, n);
    await sql`update invest_alarme set gesendet = ${n2} where id = ${a.id}`;
  } catch (e) {
    console.error("Push: fondsAlarm", e);
  }
}

/** Testnachricht nur an die eigenen Geräte. */
export async function testAnNutzer(userId: string): Promise<number> {
  await pushTabellen();
  const abos = await sql<Abo[]>`select endpoint, p256dh, auth from push_subscriptions where user_id = ${userId}`;
  return senden(abos, { titel: "AG-Fonds", text: "Benachrichtigungen funktionieren auf diesem Gerät.", url: "/fonds" });
}

export async function letzteAlarme(n = 5) {
  await pushTabellen();
  return sql<{ id: string; titel: string; text: string; url: string; wann: string }[]>`
    select id, titel, text, url, to_char(created_at at time zone 'Europe/Berlin', 'DD.MM. HH24:MI') as wann
    from invest_alarme order by created_at desc limit ${n}`;
}
