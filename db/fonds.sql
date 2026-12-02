-- AG-Fonds: Depot-Dashboard mit Research-Agent für das Investment-Team.
-- Virtuelles Geld im wikifolio. Die KI analysiert, das Komitee entscheidet, der Trading-Desk ordert von Hand.
-- Idempotent: kann gefahrlos mehrfach laufen. Steht genauso am Ende von schema.sql.

-- Pro AG freischaltbar, mit Wochenlimit für Agent-Läufe
alter table groups add column if not exists inv_enabled boolean not null default false;
alter table groups add column if not exists inv_limit   int     not null default 15;

-- Eine Zeile: Einstellungen und Statut des Fonds
create table if not exists invest_settings (
  id               int primary key default 1 check (id = 1),
  fund_name        text not null default 'AG-Fonds',
  start_capital    numeric not null default 100000,
  start_date       date,
  wikifolio_url    text not null default '',
  wikifolio_symbol text not null default '',
  max_weight_pct   numeric not null default 10,
  min_positions    int not null default 10,
  max_positions    int not null default 15,
  regeln           jsonb not null default '[]'::jsonb,
  strategie        text not null default '',
  updated_at       timestamptz not null default now()
);
insert into invest_settings (id, regeln, strategie) values (1,
  '["Nur Aktien mit Aktienfinder-Score ab 7", "Höchstens 10 % pro Aktie", "10 bis 15 Positionen", "Nur Limit-Orders", "Keine Hebelprodukte, keine Derivate", "Jeder Trade mit Kommentar", "Keine Order ohne Freigabe durch das Komitee"]'::jsonb,
  'Langfristig investieren in Qualitätsunternehmen aus Deutschland, Europa und den USA, die stabil wachsen und vernünftig bewertet sind.')
on conflict (id) do nothing;

-- Ausgeführte Trades (so, wie sie im wikifolio gesetzt wurden)
create table if not exists invest_trades (
  id          uuid primary key default gen_random_uuid(),
  trade_date  date not null,
  side        text not null check (side in ('kauf', 'verkauf')),
  name        text not null,
  isin        text not null default '',
  ticker      text not null default '',
  qty         numeric not null check (qty > 0),
  price       numeric not null check (price > 0),
  fees        numeric not null default 0,
  comment     text not null default '',
  ticket_id   uuid,
  source      text not null default 'manuell',   -- manuell | wikifolio
  created_by  uuid references users(id) on delete set null,
  created_at  timestamptz not null default now()
);
create index if not exists invest_trades_date on invest_trades (trade_date);

-- Letzter bekannter Kurs je Wert (Schlüssel: ISIN, sonst Ticker, sonst Name)
create table if not exists invest_prices (
  key        text primary key,
  name       text not null default '',
  price      numeric not null,
  currency   text not null default 'EUR',
  as_of      text not null default '',
  source     text not null default '',
  updated_at timestamptz not null default now()
);

-- Order-Tickets: Entwurf → Komitee → im wikifolio ausgeführt
create table if not exists invest_tickets (
  id           uuid primary key default gen_random_uuid(),
  side         text not null check (side in ('kauf', 'verkauf')),
  name         text not null,
  isin         text not null default '',
  ticker       text not null default '',
  qty          numeric not null check (qty > 0),
  limit_price  numeric not null check (limit_price > 0),
  these        text not null,
  status       text not null default 'entwurf' check (status in ('entwurf', 'freigegeben', 'abgelehnt', 'ausgefuehrt')),
  abstimmung   text not null default '',
  run_id       uuid,
  created_by   uuid references users(id) on delete set null,
  created_at   timestamptz not null default now(),
  decided_by   uuid references users(id) on delete set null,
  decided_at   timestamptz
);

-- Merkliste: Ideen, die das Team im Blick behält
create table if not exists invest_watchlist (
  id         uuid primary key default gen_random_uuid(),
  name       text not null,
  isin       text not null default '',
  ticker     text not null default '',
  note       text not null default '',
  added_by   uuid references users(id) on delete set null,
  created_at timestamptz not null default now()
);

-- Läufe des Research-Agenten
create table if not exists invest_runs (
  id          uuid primary key default gen_random_uuid(),
  mode        text not null check (mode in ('depot', 'suche', 'aktie')),
  input       jsonb not null default '{}'::jsonb,
  status      text not null default 'laeuft' check (status in ('laeuft', 'fertig', 'fehler')),
  text        text not null default '',
  result      jsonb,
  sources     jsonb not null default '[]'::jsonb,
  searches    int not null default 0,
  error       text not null default '',
  user_id     uuid references users(id) on delete set null,
  group_id    uuid references groups(id) on delete set null,
  created_at  timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists invest_runs_created on invest_runs (created_at desc);
