"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

type Modus = "depot" | "suche" | "aktie";
const MODI: { id: Modus; titel: string; text: string }[] = [
  { id: "depot", titel: "Depot-Check", text: "Aktuelle Kurse, Nachrichten der Woche, tragen die Thesen noch? Gleichzeitig der Wochenbericht." },
  { id: "suche", titel: "Kandidaten suchen", text: "Ihr beschreibt, was ihr sucht. Der Agent schlägt drei bis fünf Aktien vor und begründet sie." },
  { id: "aktie", titel: "Aktie prüfen", text: "Erst eure These, dann die KI. Der Agent prüft sie und hält dagegen." },
];

export function AgentPanel({ laufend, rest, vorAktie = "" }: { laufend: string | null; rest: number | null; vorAktie?: string }) {
  const router = useRouter();
  const [modus, setModus] = useState<Modus>(vorAktie ? "aktie" : "depot");
  const [frage, setFrage] = useState("");
  const [aktie, setAktie] = useState(vorAktie);
  const [these, setThese] = useState("");
  const [runId, setRunId] = useState<string | null>(laufend);
  const [sek, setSek] = useState(0);
  const [fehler, setFehler] = useState<string | null>(null);
  const [sendet, setSendet] = useState(false);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    if (!runId) return;
    const poll = async () => {
      const r = await fetch(`/api/fonds/agent/${runId}`, { cache: "no-store" }).catch(() => null);
      if (!r?.ok) return;
      const d = await r.json() as { status: string; error: string; sekunden: number };
      setSek(d.sekunden);
      if (d.status !== "laeuft") {
        if (timer.current) clearInterval(timer.current);
        const id = runId;
        setRunId(null);
        if (d.status === "fehler") setFehler(d.error || "Der Lauf ist fehlgeschlagen.");
        router.push(`/fonds/agent?run=${id}`);
        router.refresh();
      }
    };
    poll();
    timer.current = setInterval(poll, 4000);
    return () => { if (timer.current) clearInterval(timer.current); };
  }, [runId, router]);

  async function starten(e: React.FormEvent) {
    e.preventDefault();
    setFehler(null);
    setSendet(true);
    const body = modus === "depot" ? { mode: modus, frage } : modus === "suche" ? { mode: modus, frage } : { mode: modus, aktie, these };
    const r = await fetch("/api/fonds/agent", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    setSendet(false);
    if (!r) { setFehler("Keine Verbindung."); return; }
    const d = await r.json().catch(() => ({})) as { id?: string; error?: string };
    if (!r.ok || !d.id) { setFehler(d.error ?? "Das hat nicht geklappt."); return; }
    setSek(0);
    setRunId(d.id);
  }

  if (runId) {
    return (
      <div className="card agent-run" role="status" aria-live="polite">
        <div className="body">
          <div className="spinner" aria-hidden />
          <p><b>Der Agent recherchiert.</b> Er sucht im Netz, liest Quellen und schreibt das Memo. Das dauert meist ein bis drei Minuten ({sek} s).</p>
          <p className="faint">Ihr könnt die Seite offen lassen oder später wiederkommen. Das Ergebnis wird gespeichert.</p>
        </div>
      </div>
    );
  }

  return (
    <form className="card" onSubmit={starten}>
      <div className="body" style={{ gap: 18 }}>
        <div className="segmented" role="radiogroup" aria-label="Was soll der Agent tun?">
          {MODI.map((m) => (
            <button key={m.id} type="button" role="radio" aria-checked={modus === m.id} className={`pick${modus === m.id ? " on" : ""}`} onClick={() => setModus(m.id)}>
              {m.titel}
            </button>
          ))}
        </div>
        <p className="muted">{MODI.find((m) => m.id === modus)!.text}</p>

        {modus === "depot" && (
          <div className="field">
            <label htmlFor="ag-frage">Zusätzliche Frage (freiwillig)</label>
            <textarea id="ag-frage" rows={2} maxLength={600} value={frage} onChange={(e) => setFrage(e.target.value)} placeholder="Zum Beispiel: Wie stark hängt unser Depot an der Autoindustrie?" />
          </div>
        )}
        {modus === "suche" && (
          <div className="field">
            <label htmlFor="ag-suche">Was sucht ihr?</label>
            <textarea id="ag-suche" rows={3} maxLength={600} required value={frage} onChange={(e) => setFrage(e.target.value)} placeholder="Zum Beispiel: Europäische Unternehmen aus dem Gesundheitsbereich, die seit Jahren Dividende zahlen und nicht zu teuer sind." />
          </div>
        )}
        {modus === "aktie" && (
          <>
            <div className="field">
              <label htmlFor="ag-aktie">Aktie (Name, ISIN oder Kürzel)</label>
              <input type="text" id="ag-aktie" maxLength={80} required value={aktie} onChange={(e) => setAktie(e.target.value)} placeholder="Zum Beispiel: Siemens Healthineers" />
            </div>
            <div className="field">
              <label htmlFor="ag-these">Eure These, bevor ihr die KI fragt</label>
              <textarea id="ag-these" rows={3} maxLength={800} required value={these} onChange={(e) => setThese(e.target.value)} placeholder="Wir wollen kaufen, weil …" />
              <span className="hint">Mindestens ein ganzer Satz. Der Agent prüft sie und darf widersprechen.</span>
            </div>
          </>
        )}

        {fehler && <div className="alert error" role="alert">{fehler}</div>}
        <div style={{ display: "flex", gap: 14, alignItems: "center", flexWrap: "wrap" }}>
          <button className="btn" type="submit" disabled={sendet || rest === 0}>{sendet ? "Startet …" : "Agent starten"}</button>
          {rest !== null && <span className="faint">Noch {rest} {rest === 1 ? "Lauf" : "Läufe"} diese Woche für eure AG</span>}
        </div>
      </div>
    </form>
  );
}
