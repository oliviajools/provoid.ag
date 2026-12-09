-- Push-Benachrichtigungen (Web Push). Idempotent: kann gefahrlos mehrfach laufen. Steht genauso am Ende von schema.sql.

-- Ein Eintrag pro Gerät, das Benachrichtigungen erlaubt hat
create table if not exists push_subscriptions (
  endpoint   text primary key,
  user_id    uuid not null references users(id) on delete cascade,
  p256dh     text not null,
  auth       text not null,
  created_at timestamptz not null default now(),
  last_ok    timestamptz
);
create index if not exists push_subscriptions_user on push_subscriptions (user_id);

-- Was der AG-Fonds gemeldet hat (auch als Verlauf im Depot sichtbar)
create table if not exists invest_alarme (
  id         uuid primary key default gen_random_uuid(),
  titel      text not null,
  text       text not null,
  url        text not null default '/fonds',
  quelle     text not null default '',
  gesendet   int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists invest_alarme_created on invest_alarme (created_at desc);
