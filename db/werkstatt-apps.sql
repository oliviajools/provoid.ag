-- Projekt-Werkstatt, Teil 2: Jede Person gestaltet ihre eigene Web-App (Baukasten + App-Bauer-KI + Code).
-- Die fertige App läuft nach Freigabe unter apps.provoid.de/<adresse> und lässt sich aufs Handy holen. Idempotent.
alter table projekte add column if not exists app_html text;
alter table projekte add column if not exists app_design jsonb not null default '{}'::jsonb;

-- Die letzten Fassungen einer App, damit man zurückspringen kann
create table if not exists projekt_versionen (
  id         bigserial primary key,
  projekt_id uuid not null references projekte(id) on delete cascade,
  html       text not null,
  notiz      text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists projekt_versionen_projekt on projekt_versionen (projekt_id, id desc);

-- Wie oft jemand pro Tag die App-Bauer-KI fragt (kostet mehr als eine Chat-Nachricht)
create table if not exists werkstatt_bau_usage (
  user_id uuid not null references users(id) on delete cascade,
  tag     date not null,
  n       int not null default 0,
  primary key (user_id, tag)
);
