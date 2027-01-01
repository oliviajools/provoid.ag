"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { APP_FARBEN, SCHRIFTEN, SCREENS, baueApp, type AppDesign, type ScreenId } from "@/lib/app-vorlagen";
import { appSpeichern, versionHolen } from "./app-actions";
import { AppVorschau } from "./AppVorschau";

type Version = { id: number; notiz: string; zeit: string };
type Tab = "baukasten" | "ki" | "code" | "versionen";
type BauNachricht = { role: "user" | "assistant"; content: string; status?: "laeuft" | "ok" | "fehler" };

const ICONS = ["✨", "📰", "📚", "🧠", "🚀", "⚽", "🎵", "🌱", "🐾", "💡", "🎨", "🗓️", "🤖", "🔍", "❤️", "⭐"];
const IDEEN = [
  "Mach den Hintergrund zu einem Farbverlauf von Dunkelblau zu Lila",
  "Füg einen Knopf hinzu, der die letzte Antwort vorliest",
  "Zeig oben eine Begrüßung je nach Tageszeit",
  "Mach die Chat-Blasen runder und füg kleine Emojis hinzu",
];

export function AppStudio({ id, slug, html, design, info, versionen, bauRest, rest: restStart }: {
  id: string; slug: string; html: string | null; design: AppDesign;
  info: { pitch: string; begruessung: string }; versionen: Version[]; bauRest: number; rest: number;
}) {
  const router = useRouter();
  const startCode = html ?? baueApp(design, info);
  const [tab, setTab] = useState<Tab>(html ? "ki" : "baukasten");
  const [d, setD] = useState<AppDesign>(design);
  const [code, setCode] = useState(startCode);        // gespeicherter Stand
  const [entwurf, setEntwurf] = useState(startCode);  // Text im Code-Editor
  const [vorschau, setVorschau] = useState(startCode);
  const [meldung, setMeldung] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [bau, setBau] = useState<BauNachricht[]>([]);
  const [wunsch, setWunsch] = useState("");
  const [rest, setRest] = useState(restStart);
  const [bauUebrig, setBauUebrig] = useState(bauRest);
  const ende = useRef<HTMLDivElement>(null);

  // Neuer Stand vom Server (zum Beispiel nach „Fassung zurückholen“)
  useEffect(() => {
    if (html && html !== code) { setCode(html); setEntwurf(html); setVorschau(html); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [html]);
  useEffect(() => { ende.current?.scrollIntoView({ block: "nearest" }); }, [bau]);

  const gespeichertesDesign = useMemo(() => baueApp(design, info), [design, info]);
  const angepasst = !!html && html !== gespeichertesDesign;
  const baukastenCode = useMemo(() => baueApp(d, info), [d, info]);
  const baukastenGeaendert = JSON.stringify(d) !== JSON.stringify(design) || !html;

  // Im Baukasten zeigt die Vorschau sofort, wie es aussehen wird
  useEffect(() => { if (tab === "baukasten") setVorschau(baukastenGeaendert ? baukastenCode : code); }, [tab, baukastenCode, baukastenGeaendert, code]);
  useEffect(() => { if (tab !== "baukasten" && tab !== "code") setVorschau(code); }, [tab, code]);

  function zeige(ok: boolean, text: string) { setMeldung({ ok, text }); }

  async function baukastenUebernehmen() {
    setBusy(true); setMeldung(null);
    const r = await appSpeichern(id, baukastenCode, "Baukasten", d);
    setBusy(false);
    if (!r.ok) return zeige(false, r.fehler);
    setCode(baukastenCode); setEntwurf(baukastenCode); setVorschau(baukastenCode);
    zeige(true, "Gespeichert. Jetzt kannst du mit der App-Bauer-KI weiterbauen.");
    router.refresh();
  }

  async function codeSpeichern() {
    setBusy(true); setMeldung(null);
    const r = await appSpeichern(id, entwurf, "Code geändert");
    setBusy(false);
    if (!r.ok) return zeige(false, r.fehler);
    setCode(entwurf); setVorschau(entwurf);
    zeige(true, "Code gespeichert.");
    router.refresh();
  }

  async function zurueck(v: Version) {
    setBusy(true); setMeldung(null);
    const r = await versionHolen(id, v.id);
    setBusy(false);
    if (!r.ok) return zeige(false, r.fehler);
    zeige(true, `Fassung vom ${v.zeit} ist zurück.`);
    router.refresh();
  }

  async function bauen(e?: React.FormEvent) {
    e?.preventDefault();
    const text = wunsch.trim();
    if (!text || busy) return;
    setBusy(true); setMeldung(null); setWunsch("");
    const verlauf = bau.filter((m) => m.status !== "fehler").map(({ role, content }) => ({ role, content })).slice(-8);
    setBau((b) => [...b, { role: "user", content: text }, { role: "assistant", content: "", status: "laeuft" }]);
    const setzeLetzte = (m: Partial<BauNachricht>) => setBau((b) => { const n = [...b]; n[n.length - 1] = { ...n[n.length - 1], ...m }; return n; });
    try {
      const res = await fetch(`/api/werkstatt/${id}/bauen`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wunsch: text, verlauf }),
      });
      if (!res.ok || !res.body) {
        const j = await res.json().catch(() => ({}));
        setzeLetzte({ content: j.error ?? "Das hat nicht geklappt.", status: "fehler" });
        return;
      }
      setBauUebrig((n) => Math.max(0, n - 1));
      const rd = res.body.getReader(); const dec = new TextDecoder(); let t = "";
      while (true) {
        const { done, value } = await rd.read();
        if (done) break;
        t += dec.decode(value, { stream: true });
        const sichtbar = t.split("\n[[NEU]]\n").pop()!.split("\n[[")[0];
        const erklaerung = sichtbar.split("```")[0].trim();
        const zeilen = sichtbar.includes("```") ? sichtbar.split("```").slice(1).join("").split("\n").length : 0;
        setzeLetzte({ content: erklaerung + (zeilen && !t.includes("\n[[FERTIG]]") ? `\n\n(baut … ${zeilen} Zeilen)` : "") });
      }
      const sichtbar = t.split("\n[[NEU]]\n").pop()!;
      const erklaerung = sichtbar.split("```")[0].split("\n[[")[0].trim();
      if (t.includes("\n[[FERTIG]]\n")) {
        const neu = t.split("\n[[FERTIG]]\n")[1];
        setCode(neu); setEntwurf(neu); setVorschau(neu);
        setzeLetzte({ content: erklaerung || "Fertig.", status: "ok" });
        router.refresh();
      } else if (t.includes("\n[[OHNE]]")) {
        setzeLetzte({ content: erklaerung || "Dazu habe ich nichts geändert.", status: "ok" });
      } else {
        const f = t.includes("\n[[FEHLER]]\n") ? t.split("\n[[FEHLER]]\n")[1] : "Die Verbindung ist abgebrochen. Versuch es noch einmal.";
        setzeLetzte({ content: f, status: "fehler" });
      }
    } catch {
      setzeLetzte({ content: "Keine Verbindung. Versuch es noch einmal.", status: "fehler" });
    } finally {
      setBusy(false);
    }
  }

  const tabs: { id: Tab; label: string }[] = [
    { id: "baukasten", label: "Baukasten" }, { id: "ki", label: "App-Bauer-KI" }, { id: "code", label: "Code" }, { id: "versionen", label: "Versionen" },
  ];
  const setScreen = (s: ScreenId, an: boolean) =>
    setD({ ...d, screens: an ? SCREENS.map((x) => x.id).filter((x) => x === s || d.screens.includes(x)) : d.screens.filter((x) => x !== s) });

  return (
    <div className="ws-studio">
      <div className="ws-werkzeuge">
        <div className="ws-tabs" role="tablist">
          {tabs.map((t) => (
            <button key={t.id} role="tab" type="button" aria-selected={tab === t.id} className={tab === t.id ? "an" : ""}
              onClick={() => { setTab(t.id); setMeldung(null); if (t.id === "code") setEntwurf(code); }}>{t.label}</button>
          ))}
        </div>
        {meldung && <div className={`alert ${meldung.ok ? "ok" : "error"}`} role="status">{meldung.text}</div>}

        {tab === "baukasten" && (
          <div className="stack" style={{ gap: 18 }}>
            <p className="muted">Stell dir hier die Grundform deiner App zusammen. Die Vorschau zeigt sofort, wie es aussieht.</p>
            <div className="field">
              <label htmlFor="bk-titel">Name auf dem Handy</label>
              <input type="text" id="bk-titel" maxLength={30} value={d.titel} onChange={(e) => setD({ ...d, titel: e.target.value })} />
            </div>
            <fieldset className="ws-wahl">
              <legend>Icon</legend>
              {ICONS.map((i) => (
                <button key={i} type="button" className={d.icon === i ? "an" : ""} onClick={() => setD({ ...d, icon: i })} aria-label={`Icon ${i}`}>{i}</button>
              ))}
              <input type="text" aria-label="Eigenes Emoji" className="ws-emoji" maxLength={4} value={d.icon} onChange={(e) => setD({ ...d, icon: e.target.value })} />
            </fieldset>
            <fieldset className="ws-wahl">
              <legend>Farbe</legend>
              {APP_FARBEN.map((f) => (
                <button key={f} type="button" className={`ws-punkt ${d.farbe.toLowerCase() === f.toLowerCase() ? "an" : ""}`} style={{ background: f }}
                  onClick={() => setD({ ...d, farbe: f })} aria-label={`Farbe ${f}`} />
              ))}
              <input type="color" aria-label="Eigene Farbe" value={d.farbe} onChange={(e) => setD({ ...d, farbe: e.target.value })} />
            </fieldset>
            <div className="ws-zweier">
              <fieldset className="ws-wahl">
                <legend>Hintergrund</legend>
                {(["dunkel", "hell"] as const).map((m) => (
                  <button key={m} type="button" className={`ws-text ${d.modus === m ? "an" : ""}`} onClick={() => setD({ ...d, modus: m })}>{m === "dunkel" ? "Dunkel" : "Hell"}</button>
                ))}
              </fieldset>
              <fieldset className="ws-wahl">
                <legend>Ecken</legend>
                {(["rund", "eckig"] as const).map((m) => (
                  <button key={m} type="button" className={`ws-text ${d.ecken === m ? "an" : ""}`} onClick={() => setD({ ...d, ecken: m })}>{m === "rund" ? "Rund" : "Eckig"}</button>
                ))}
              </fieldset>
            </div>
            <fieldset className="ws-wahl">
              <legend>Schrift</legend>
              {SCHRIFTEN.map((s) => (
                <button key={s.id} type="button" className={`ws-text ${d.schrift === s.id ? "an" : ""}`} style={{ fontFamily: s.css }} onClick={() => setD({ ...d, schrift: s.id })}>{s.label}</button>
              ))}
            </fieldset>
            <fieldset className="ws-bausteine">
              <legend>Bildschirme deiner App</legend>
              {SCREENS.map((s) => (
                <label key={s.id} className="check">
                  <input type="checkbox" checked={d.screens.includes(s.id)} onChange={(e) => setScreen(s.id, e.target.checked)} />
                  <span><b>{s.icon} {s.label}:</b> {s.text}</span>
                </label>
              ))}
            </fieldset>
            {angepasst && baukastenGeaendert && (
              <div className="alert" role="note">Achtung: Der Baukasten baut die App neu und ersetzt, was du mit der KI oder im Code geändert hast. Die alte Fassung bleibt unter Versionen.</div>
            )}
            <div><button type="button" className="btn" disabled={busy || !baukastenGeaendert} onClick={baukastenUebernehmen}>{html ? "Baukasten übernehmen" : "App erstellen"}</button></div>
          </div>
        )}

        {tab === "ki" && (
          <div className="stack" style={{ gap: 14 }}>
            <p className="muted">Sag der App-Bauer-KI, was sich ändern soll: Aussehen, neue Knöpfe, neue Bildschirme, Spiele, was du willst. Jede Änderung wird gespeichert, unter Versionen kannst du zurück.</p>
            <div className="ws-bau-verlauf">
              {bau.length === 0 && (
                <div className="stack" style={{ gap: 8 }}>
                  <span className="faint">Ideen zum Ausprobieren:</span>
                  {IDEEN.map((i) => <button key={i} type="button" className="ws-idee" onClick={() => setWunsch(i)}>{i}</button>)}
                </div>
              )}
              {bau.map((m, i) => (
                <div key={i} className={`dp-msg ${m.role === "user" ? "ich" : "ki"} ${m.status === "fehler" ? "ws-fehler" : ""}`}>
                  {m.content || (m.status === "laeuft" ? <span className="faint">denkt nach …</span> : "")}
                </div>
              ))}
              <div ref={ende} />
            </div>
            <form onSubmit={bauen} className="stack" style={{ gap: 10 }}>
              <textarea value={wunsch} onChange={(e) => setWunsch(e.target.value)} rows={3} maxLength={1500} aria-label="Dein Wunsch an die App-Bauer-KI"
                placeholder="z. B. Mach oben einen großen Knopf „Heute lernen“, der meine Aufgaben für heute zeigt."
                onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); bauen(); } }} />
              <div className="dp-eingabe-fuss">
                <span className="faint">Heute noch {bauUebrig} Bau-Aufträge</span>
                <button className="btn" type="submit" disabled={busy || !wunsch.trim()}>{busy ? "baut …" : "Bauen"}</button>
              </div>
            </form>
          </div>
        )}

        {tab === "code" && (
          <div className="stack" style={{ gap: 12 }}>
            <p className="muted">Das ist der echte Code deiner App: HTML für den Aufbau, CSS für das Aussehen, JavaScript für das Verhalten. Änder, was du willst, und schau es dir in der Vorschau an.</p>
            <textarea className="ws-code" value={entwurf} onChange={(e) => setEntwurf(e.target.value)} spellCheck={false} aria-label="Code der App" />
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              <button type="button" className="btn ghost" onClick={() => setVorschau(entwurf)}>Vorschau aktualisieren</button>
              <button type="button" className="btn" disabled={busy || entwurf === code} onClick={codeSpeichern}>Speichern</button>
              {entwurf !== code && <button type="button" className="linkish" onClick={() => { setEntwurf(code); setVorschau(code); }}>Änderungen verwerfen</button>}
            </div>
          </div>
        )}

        {tab === "versionen" && (
          <div className="stack" style={{ gap: 12 }}>
            <p className="muted">Bei jeder Änderung wird die vorherige Fassung hier aufgehoben (die letzten 20).</p>
            {versionen.length === 0 ? <p className="faint">Noch keine früheren Fassungen.</p> : (
              <ul className="ws-versionen">
                {versionen.map((v) => (
                  <li key={v.id}>
                    <span><b>{v.zeit}</b> vor: {v.notiz || "Änderung"}</span>
                    <button type="button" className="btn ghost small" disabled={busy} onClick={() => zurueck(v)}>Zurückholen</button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      <div className="ws-vorschau-spalte">
        <AppVorschau id={id} code={vorschau} slug={slug} titel={d.titel} farbe={d.farbe} onRest={setRest} />
        <p className="faint" style={{ textAlign: "center" }}>
          Vorschau zum Ausprobieren · noch {rest} KI-Nachrichten diese Woche · <a href={`/werkstatt/${id}/vorschau`} target="_blank" rel="noreferrer">im Vollbild öffnen</a>
        </p>
      </div>
    </div>
  );
}
