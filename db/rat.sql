-- AG-Fonds: Agenten-Rat. Mehrere KI-Agenten debattieren über die Werte aus Depot und Merkliste,
-- ein Richter-Agent fasst zusammen, das Komitee entscheidet. Jede Aussage wird später mit dem echten Kurs verglichen.
-- Idempotent: kann gefahrlos mehrfach laufen. Steht genauso am Ende von schema.sql.

-- Zuordnung Wert -> Alpha-Vantage-Symbol (z. B. SAP.DEX, AAPL). Automatisch gesucht, von Hand korrigierbar.
create table if not exists invest_symbols (
  key        text primary key,          -- wertKey: ISIN, T:Ticker oder N:Name
  symbol     text not null,
  name       text not null default '',
  region     text not null default '',
  currency   text not null default '',
  manual     boolean not null default false,
  updated_at timestamptz not null default now()
);

-- Kursverläufe (Wochenschlusskurse) als Zwischenspeicher, damit das Tageslimit von Alpha Vantage reicht
create table if not exists invest_history (
  symbol     text primary key,          -- Alpha-Vantage-Symbol oder COMMODITY:WTI usw.
  series     jsonb not null,            -- [["2026-01-02", 123.4], ...] aufsteigend
  currency   text not null default '',
  fetched_on date not null default current_date,
  updated_at timestamptz not null default now()
);

-- Ein Lauf des Agenten-Rats. Läuft in Stufen, jede Stufe in einem eigenen Serveraufruf.
create table if not exists invest_rat_runs (
  id          uuid primary key default gen_random_uuid(),
  status      text not null default 'laeuft' check (status in ('laeuft', 'fertig', 'fehler')),
  stufe       text not null default 'daten' check (stufe in ('daten', 'zusammenfassen', 'runde1', 'runde2', 'richter', 'fertig')),
  werte       jsonb not null default '[]'::jsonb,   -- [{key, name, isin, ticker, imDepot}]
  agenten     jsonb not null default '[]'::jsonb,   -- ["bull", "bear", ...]
  daten       jsonb not null default '{}'::jsonb,   -- Kennzahlen, Monte-Carlo, Rohstoffe
  zusammenfassung jsonb,
  runde1      jsonb not null default '{}'::jsonb,   -- {agent: {...}}
  runde2      jsonb not null default '{}'::jsonb,
  urteil      jsonb,
  bilanz      jsonb not null default '{}'::jsonb,   -- ausgewertete Aussagen zum Start des Laufs
  sources     jsonb not null default '[]'::jsonb,
  searches    int not null default 0,
  error       text not null default '',
  origin      text not null default '',
  ausloeser   text not null default 'knopf' check (ausloeser in ('knopf', 'woche')),
  user_id     uuid references users(id) on delete set null,
  group_id    uuid references groups(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  lock_until  timestamptz,
  finished_at timestamptz
);
create index if not exists invest_rat_runs_created on invest_rat_runs (created_at desc);

-- Prüfbare Aussagen der Agenten: Richtung, Zeitraum, Startkurs. Werden später mit dem echten Kurs verglichen.
create table if not exists invest_claims (
  id            uuid primary key default gen_random_uuid(),
  run_id        uuid references invest_rat_runs(id) on delete cascade,
  agent         text not null,
  wert_key      text not null,
  name          text not null,
  symbol        text not null,
  richtung      text not null check (richtung in ('steigt', 'faellt', 'seitwaerts')),
  konfidenz     int not null default 3 check (konfidenz between 1 and 5),
  horizont_wochen int not null default 13,
  begruendung   text not null default '',
  start_datum   date not null,
  start_kurs    numeric not null,
  faellig       date not null,
  end_datum     date,
  end_kurs      numeric,
  veraenderung  numeric,
  ergebnis      text not null default 'offen' check (ergebnis in ('offen', 'richtig', 'falsch')),
  created_at    timestamptz not null default now()
);
create index if not exists invest_claims_agent on invest_claims (agent, ergebnis);
create index if not exists invest_claims_faellig on invest_claims (faellig) where ergebnis = 'offen';

-- Was die Agenten aus ihren Fehlern gelernt haben. Die letzten Lektionen fließen in den nächsten Lauf.
create table if not exists invest_lessons (
  id         uuid primary key default gen_random_uuid(),
  agent      text not null,
  text       text not null,
  run_id     uuid references invest_rat_runs(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index if not exists invest_lessons_agent on invest_lessons (agent, created_at desc);
