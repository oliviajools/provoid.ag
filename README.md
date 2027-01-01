# KI-AG Plattform · ag.provoid.de

Die Plattform der PROVOID KI-AG. Stand: **Schritt 1, Login und Grundgerüst**.

- SchülerInnen legen sich mit **AG-Code + Pseudonym + Passwort** einen Zugang an. Keine E-Mail, kein Klarname.
- Nach dem Login landen sie auf ihrer Startseite mit Countdown zum AG-Start und den kommenden Bereichen (Kompass, KI-Radar, Quellen einreichen, Projekt, Skill-Baum).
- Im **Coach-Bereich** (`/coach`) legst du AGs an, siehst die Mitglieder, setzt vergessene Passwörter zurück und kannst die Anmeldung öffnen oder schließen.
- Design im Stil des Pitchdecks: Syne und Arimo (lokal eingebunden, keine Google-Anfragen), Navy und Violett.

Technik: Next.js 15, Postgres, Server Actions. Passwörter werden mit bcrypt gehasht, Sessions liegen in der Datenbank (Cookie nur als zufälliges Token), nach 8 Fehlversuchen in 15 Minuten wird ein Login kurz gesperrt.

---

## Lokal starten

```bash
npm install
cp .env.example .env.local          # DATABASE_URL auf eine lokale Postgres zeigen lassen, DATABASE_SSL=disable
npm run db:migrate
npm run coach:create -- olivia       # gibt ein Passwort aus
npm run dev                          # http://localhost:3000
```

---

## Live gehen: Variante A (empfohlen) · App auf Vercel, Datenbank auf Hetzner

### 1. Datenbank auf dem Hetzner-Server

Per SSH auf den Server (Docker muss installiert sein: `curl -fsSL https://get.docker.com | sh`).

```bash
mkdir -p /opt/kiag-db/certs && cd /opt/kiag-db
# Die Dateien deploy/docker-compose.db.yml und deploy/pg_hba.conf aus diesem Projekt hierher kopieren (z. B. per scp)

# Selbstsigniertes Zertifikat für die verschlüsselte Verbindung
openssl req -new -x509 -days 3650 -nodes -subj "/CN=ag-db" \
  -keyout certs/server.key -out certs/server.crt
chown 70:70 certs/server.key certs/server.crt && chmod 600 certs/server.key

# Starkes Passwort ohne Sonderzeichen erzeugen (passt problemlos in die URL)
echo "POSTGRES_PASSWORD=$(openssl rand -hex 24)" > .env
cat .env                              # Passwort notieren

docker compose -f docker-compose.db.yml up -d
```

Firewall: Port 5432 muss von außen erreichbar sein, weil Vercel keine festen IP-Adressen hat. Von außen sind nur verschlüsselte Verbindungen mit Passwort erlaubt (siehe `pg_hba.conf`). In der Hetzner Cloud Firewall bzw. mit `ufw allow 5432/tcp` freigeben.

### 2. Tabellen anlegen und Coach-Konto erstellen

Vom eigenen Rechner aus, im Projektordner:

```bash
export DATABASE_URL="postgres://kiag:PASSWORT@SERVER-IP:5432/kiag"
export DATABASE_SSL=require
npm run db:migrate
npm run coach:create -- olivia
```

### 3. App auf Vercel

1. Projekt in ein (privates) GitHub-Repository hochladen.
2. In Vercel: **Add New → Project → Repository importieren**. Framework wird automatisch erkannt.
3. Unter **Environment Variables** eintragen:
   - `DATABASE_URL` = `postgres://kiag:PASSWORT@SERVER-IP:5432/kiag`
   - `DATABASE_SSL` = `require`
4. Deploy. Die Region ist über `vercel.json` auf Frankfurt (`fra1`) festgelegt, damit die Server in der EU laufen.

### 4. Subdomain ag.provoid.de

1. In Vercel: **Project → Settings → Domains → `ag.provoid.de` hinzufügen**.
2. Beim Domain-Anbieter von provoid.de einen DNS-Eintrag anlegen, den Vercel anzeigt, in der Regel:
   `ag  CNAME  cname.vercel-dns.com`
3. Nach ein paar Minuten ist die Seite unter https://ag.provoid.de erreichbar (HTTPS macht Vercel automatisch).

---

## Live gehen: Variante B · alles auf Hetzner

Wenn alle Daten ausschließlich auf dem eigenen Server liegen sollen:

```bash
# auf dem Server, im Projektordner
echo "POSTGRES_PASSWORD=$(openssl rand -hex 24)" > deploy/.env
docker compose -f deploy/docker-compose.full.yml --env-file deploy/.env up -d --build
docker compose -f deploy/docker-compose.full.yml exec app node scripts/migrate.mjs
docker compose -f deploy/docker-compose.full.yml exec app node scripts/create-coach.mjs olivia
```

DNS: `ag  A  <IP des Hetzner-Servers>`. Caddy holt das HTTPS-Zertifikat automatisch.

---

## Erste Session: so kommen die SchülerInnen rein

1. Im Coach-Bereich die AG anlegen (Name, Schule, Datum der ersten Session). Der AG-Code wird erzeugt oder selbst gewählt.
2. Den **Direktlink** aus dem Coach-Bereich als QR-Code an die Wand werfen (`https://ag.provoid.de/registrieren?code=…`), dann ist der Code schon eingetragen.
3. Wenn alle drin sind: **Anmeldung schließen**, damit sich niemand Fremdes registriert.
4. Passwort vergessen? Im Coach-Bereich zurücksetzen. Es erscheint ein vorläufiges Passwort, das beim nächsten Login geändert werden muss.

## Vor dem Start erledigen

- [ ] Datenschutzseite (`app/datenschutz/page.tsx`) rechtlich prüfen und die Angaben in [eckigen Klammern] ergänzen
- [ ] Auftragsverarbeitungsverträge mit Hetzner und Vercel abschließen
- [ ] Einverständniserklärung für Eltern (unter 16 Jahren) vorbereiten
- [ ] Impressum-Link im Footer prüfen (`https://provoid.de/impressum`)

## KI-Radar

- **Ablauf:** Kids reichen Links ein (`/radar/einreichen`), aktive Quellen werden täglich um 5 Uhr (UTC) abgerufen. Alles landet in deiner Warteschlange unter `/coach/radar`. „Freigeben“ holt den Artikeltext, lässt die KI eine jugendgerechte Karte schreiben und stellt sie sofort ins Radar. Danach kannst du jede Karte bearbeiten oder ausblenden.
- **Automatisch veröffentlichen:** pro Quelle einschaltbar. Beim täglichen Abruf schreibt die KI die Karten und bewertet sie (1 bis 5). Bis zu `AUTO_PUBLISH_MAX` (Standard 5) Meldungen mit mindestens 3 Punkten gehen direkt ins Radar, der Rest wartet mit fertiger Karte in der Warteschlange.
- **Aufräumen:** Das Radar zeigt nur Karten der letzten `RADAR_DAYS` Tage (Standard 14). Ältere wandern ins Archiv (`/radar?archiv`). Ungeprüfte Feed-Meldungen werden nach 21 Tagen gelöscht, verworfene nach 30 Tagen.
- **Quellen:** Neue Quellen sind inaktiv. Erst „Testen“, dann „Aktivieren“. Der KI-Filter lässt bei gemischten Nachrichtenseiten nur Artikel über KI durch.
- **Umgebungsvariablen in Vercel:**
  - `ANTHROPIC_API_KEY`: API-Schlüssel von console.anthropic.com. Ohne ihn schreibst du Karten selbst.
  - `ANTHROPIC_WORKSPACE_ID` (nur falls nötig): Wenn der Schlüssel keinem Workspace zugeordnet ist, die Workspace-ID aus der Anthropic Console (beginnt mit `wrkspc_`).
  - `ANTHROPIC_MODEL` (optional): Standard ist `claude-sonnet-5`.
  - `CRON_SECRET`: beliebige lange Zufallszeichenkette. Vercel schickt sie beim täglichen Abruf mit.

## Sitzungen und Material

- Coach: `/coach/sitzungen`. Sitzungen einzeln oder als Serie anlegen, Titel, Datum, Phase und Beschreibung pflegen, Dateien (bis 50 MB, PDF, Office, Bilder, Audio, Video), Links und Texte anhängen. Erst nach „Veröffentlichen“ sehen die Teilnehmenden die Sitzung.
- Dateien werden in Stücken von 3 MB hochgeladen und in der Postgres-Datenbank auf dem Hetzner-Server gespeichert. Downloads prüfen, ob die Person zur AG gehört und die Sitzung veröffentlicht ist.
- Teilnehmende: `/sitzungen` mit Material und privaten Notizen pro Sitzung (automatisches Speichern), Übersicht aller Notizen unter `/notizen`. Die Coach sieht nur, wie viele Personen Notizen haben, nicht den Inhalt.

## Themenwünsche und Gäste

- `/themen`: Teilnehmende tragen Themen ein (auf Wunsch anonym) und stimmen mit „will ich auch“ ab. Die Coach setzt den Status (offen, eingeplant, besprochen, ausgeblendet), schreibt eine Notiz für alle dazu oder löscht Einträge. Die Coach sieht auch bei anonymen Wünschen das Pseudonym.
- `/coach/gaeste`: Gäste mit Name, Rolle, Thema, Vorstellung, Datum, Uhrzeit, Sitzung und Link anlegen. Erst nach „Ankündigen“ sichtbar. Teilnehmende schicken unter `/gaeste` bis zu drei Fragen pro Gast, die nur die Coach sieht. Der nächste Gast erscheint als Hinweis auf der Startseite.

## Anmeldeformular für Eltern

- Öffentlich unter `/anmeldung/<slug>`, zum Beispiel `/anmeldung/johanneum` oder `/anmeldung/gymepp`. Kein Login nötig.
- Gruppen stehen in der Tabelle `signup_forms` (Feld `options`). Es gibt keine Teilnehmerbegrenzung.
- Coach: `/coach/anmeldungen` mit Übersicht, Löschen, Anmeldung öffnen oder schließen und CSV-Export (öffnet in Excel).
- Schutz: verstecktes Feld gegen Bots, Begrenzung pro Anschluss, keine doppelten Anmeldungen. Es wird keine Bestätigungsmail verschickt.

## Nächste Schritte

Kompass-Befragung → KI-Radar → Quellen einreichen → Projekte → Skill-Baum. Jede Funktion bekommt eine eigene Seite unter `app/` und eigene Tabellen in `db/schema.sql`.

## Live-Interaktionen während der Sitzung

- Coach: unter Sitzung → "Live während der Sitzung" den Foliensatz als HTML hochladen (Export aus Claude Slides, höchstens 4 MB) und Interaktionen anlegen oder eine Vorlage einfügen (`lib/live.ts`, `TEMPLATES`).
- "Präsentation starten" öffnet `/coach/sitzungen/<id>/praesentation`. Der Foliensatz läuft dort abgeschottet in einem iframe (sandbox ohne Zugriff auf die Plattform) und meldet die aktuelle Folie. Tasten: Pfeile oder Klick zum Blättern, E für Ergebnisse, F für Vollbild.
- Arten: Abstimmung (auch mehrere Aussagen, optional mit Lösung und Auflösungsfolie), Pinnwand (freie Zettel, mehrere Spalten), Fragen mit Textantwort (optional privat oder als Hausaufgabe).
- Teilnehmende sehen die passende Aufgabe automatisch auf der Sitzungsseite (Abfrage alle 2,5 Sekunden), auf der Startseite erscheint ein Hinweis, solange die Sitzung live ist. Live endet nach drei Stunden ohne Lebenszeichen oder mit "Live beenden".
- Auf der Tafel erscheinen alle Antworten ohne Namen. Mit Namen sieht sie nur der Coach unter "Antworten mit Namen ansehen".

## Denkpartner-Baukasten

- **Für die Teilnehmenden:** `/denkpartner`. Sechs Bausteine (Rolle, Kontext, Ziel, Verhalten im Fach, Grenzen, Abschluss) wie in der Fortbildung „KI in Bildung“. Die Grundregeln gegen Tricks und ein Rahmen für Jugendliche kommen automatisch dazu (`lib/denkpartner-prompt.ts`). Speichern, dann direkt im Chat testen. „Anweisung kopieren“ für Gemini oder ChatGPT.
- **Datenschutz:** Gespeichert wird nur die Anweisung. Gespräche werden nicht gespeichert, nur ein Zähler pro Person und Woche (`denkpartner_usage`).
- **Coach:** `/coach/denkpartner`. Baukasten pro AG ein- und ausschalten, Wochenlimit setzen (Standard 60), alle Anweisungen der AG ansehen und selbst testen.
- **Datenbank:** `db/denkpartner.sql` einmal ausführen (steht auch am Ende von `schema.sql`).
- **Umgebungsvariablen:** nutzt `ANTHROPIC_API_KEY` wie das Radar. Optional `DENKPARTNER_MODEL`, sonst `ANTHROPIC_MODEL`.

## AG-Fonds: Agenten-Rat

Unter `/fonds/rat` tagt der Agenten-Rat, den die Investment-AG entworfen hat. Ein Lauf hat fünf Stufen, jede in einem eigenen Serveraufruf:

1. **Daten:** Kursverläufe (Wochenschlusskurse) von Alpha Vantage, daraus Kennzahlen (Renditen, Schwankung, Trend, RSI) und eine Monte-Carlo-Simulation (4.000 Verläufe aus echten Wochenrenditen der letzten drei Jahre). Dazu Öl und Kupfer. Fällige Aussagen früherer Läufe werden hier mit dem echten Kurs ausgewertet.
2. **Zusammenfasser:** liest mit Websuche News und Firmen-Ankündigungen, sortiert Werbung aus, markiert Auffälliges.
3. **Runde 1:** bis zu acht Agenten (Bull, Bear, Risiko, Chartanalyse, Kurzfrist, Langfrist, Vorsichtig, Mutig) argumentieren pro Wert. Jeder sieht sein Gedächtnis: frühere Aussagen mit Ergebnis und seine Lektionen.
4. **Runde 2:** die Agenten antworten auf die stärksten Gegenargumente und dürfen ihre Meinung ändern.
5. **Richter:** wägt ab und schreibt pro Wert eine Empfehlung. Alle Aussagen werden mit Startkurs und Fälligkeit gespeichert (`invest_claims`).

Einrichten: `db/rat.sql` (steht auch am Ende von `schema.sql`) mit `npm run db:migrate` einspielen und in Vercel `ALPHAVANTAGE_API_KEY`, `CRON_SECRET` und `APP_ORIGIN` setzen (siehe `.env.example`). Der Rat läuft per Knopf (Standard: 3 Läufe pro AG und Woche) und automatisch jeden Montag um 6 Uhr (`vercel.json`, `/api/cron/rat`). Falsche Kurssymbole lassen sich auf der Seite korrigieren (deutsche Börse: `SAP.DEX`).

## AG-Fonds: Push-Benachrichtigungen

Wer den AG-Fonds sehen darf, kann im Depot unter „Benachrichtigungen“ Push-Meldungen fürs eigene Gerät einschalten. Gespeichert wird nur der Push-Endpunkt des Geräts (`push_subscriptions`), keine E-Mail-Adresse oder Telefonnummer.

- **Wann gemeldet wird:** nach dem Agenten-Rat bei geänderter oder neuer Kauf-/Verkaufsempfehlung des Richters oder bei einem Kurssprung ab 8 % seit dem letzten Rat (der Wochen-Rat meldet sich immer); nach dem Research-Agent bei Kaufkandidaten und nach jedem Depot-Check. Alle Meldungen stehen zusätzlich im Depot unter „Letzte Meldungen“ (`invest_alarme`).
- **iPhone:** nur, wenn die Plattform zum Home-Bildschirm hinzugefügt wurde (iOS 16.4 oder neuer).
- **Einrichten:** `npx web-push generate-vapid-keys` ausführen und in Vercel `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` und `VAPID_SUBJECT` setzen. Die Tabellen legt die App beim ersten Aufruf selbst an.

## Projekt-Werkstatt

Teilnehmende bauen unter `/werkstatt` eigene KI-Projekte aus den Bausteinen des Arbeitsblatts (Rolle, Wissen, gutes Gespräch, Regeln, Begrüßung) und den Extras Websuche und Foto. Jedes Projekt hat eine eigene Adresse `ag.provoid.de/p/<adresse>`.

* Entwurf: nur die Person selbst, ihre AG und die Coaches können es unter der Adresse testen (Wochenlimit wie beim Denkpartner).
* Veröffentlichen beantragen: die Coach gibt es unter `/coach/werkstatt` frei. Dann ist die Seite ohne Anmeldung erreichbar, mit 100 Nachrichten pro Projekt und Tag (`WERKSTATT_TAGESLIMIT`).
* Änderungen nach der Freigabe bleiben live, werden der Coach aber markiert.
* Jede Projekt-KI bekommt feste Schutzregeln für Minderjährige vorangestellt (`lib/werkstatt-prompt.ts`, `RAHMEN`).
* Datenbank: `db/werkstatt.sql` einmal ausführen. Modell optional über `WERKSTATT_MODEL`.

### Eigene Apps (apps.provoid.de)

Im Schritt „Deine App“ baut jede Person eine eigene Web-App um ihre KI herum:

* **Baukasten** (`lib/app-vorlagen.ts`): Name, Icon, Farbe, Stil und Bildschirme (Chat, News, Plan, Notizen, Foto, Info). Daraus entsteht der Code einer kompletten App.
* **App-Bauer-KI** (`app/api/werkstatt/[id]/bauen`, `lib/app-bauer.ts`): ändert den Code nach Wünschen, speichert jede Fassung (`projekt_versionen`). Tageslimit `WERKSTATT_BAULIMIT` (40), Modell `WERKSTATT_BAU_MODEL`.
* **Code**: der echte HTML-Code zum Selbstbearbeiten.
* In jeder App steckt `provoid.js` (`lib/app-sdk.ts`): `provoid.ki()`, `provoid.foto()`, `provoid.speichern()/laden()`, `provoid.zeige()`. Kein API-Schlüssel im Browser.
* Vorschau in der Werkstatt: abgeschottetes iframe ohne eigene Herkunft; die KI läuft über die Seite drumherum (Login, Wochenlimit).
* Fertige Apps: `apps.provoid.de/<adresse>/` (Middleware leitet auf `app/app-host`), nur nach Freigabe, mit Manifest, Icons und Service Worker zum Installieren. Eigene Herkunft, damit der Code der Teilnehmenden nie an die Cookies von ag.provoid.de kommt.
* Einrichtung: `db/werkstatt-apps.sql` ausführen, in Vercel die Domain `apps.provoid.de` zum Projekt hinzufügen, beim Domain-Anbieter einen CNAME `apps` auf `cname.vercel-dns.com`.
