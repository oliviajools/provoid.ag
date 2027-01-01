-- Projekt-Werkstatt: Jugendliche bauen ihr eigenes KI-Projekt (Anweisung + Bausteine), testen es
-- und veröffentlichen es nach Freigabe durch eine Coach unter ag.provoid.de/p/<adresse>.
-- Gespeichert wird nur das Projekt, nicht die Gespräche. Idempotent, steht genauso am Ende von schema.sql.
create table if not exists projekte (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references users(id) on delete cascade,
  group_id     uuid references groups(id) on delete cascade,
  slug         text not null unique,
  name         text not null,
  pitch        text not null default '',
  farbe        text not null default 'lila',
  felder       jsonb not null default '{}'::jsonb,
  bausteine    jsonb not null default '{}'::jsonb,
  prompt       text not null,
  status       text not null default 'entwurf' check (status in ('entwurf', 'beantragt', 'live')),
  freigabe_at  timestamptz,
  geaendert_nach_freigabe boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists projekte_user on projekte (user_id);
create index if not exists projekte_group on projekte (group_id);

-- Zähler für Besucher veröffentlichter Projekte (ohne Login), pro Projekt und Tag. Keine Inhalte.
create table if not exists projekt_usage (
  projekt_id uuid not null references projekte(id) on delete cascade,
  tag        date not null,
  n          int not null default 0,
  primary key (projekt_id, tag)
);
