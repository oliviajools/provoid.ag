"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AGENTEN, RICHTER, STUFEN, type AgentId } from "@/lib/invest/rat-agenten";

type Kand = { key: string; name: string; imDepot: boolean; gewicht: number | null };

export function RatPanel({ kandidaten, laufend, rest, max }: {
  kandidaten: Kand[]; laufend: { id: string; stufe: string } | null; rest: number | null; max: number;
}) {
  const router = useRouter();
  const [werte, setWerte] = useState<string[]>(kandidaten.slice(0, max).map((k) => k.key));
  const [agenten, setAgenten] = useState<AgentId[]>(AGENTEN.map((a) => a.id));
  const [runId, setRunId] = useState<string | null>(laufend?.id ?? null);
  const [stufe, setStufe] = useState(laufend?.stufe ?? "daten");
  const [sek, setSek] = useState(0);
  const [fehler, setFehler] = useState<string | null>(null);
  const [sendet, setSendet] = useState(false);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    if (!runId) return;
    const poll = async () => {
      const r = await fetch(`/api/fonds/rat/${runId}`, { cache: "no-store" }).catch(() => null);
      if (!r?.ok) return;
      const d = await r.json() as { status: string; stufe: string; error: string; sekunden: number };
      setSek(d.sekunden);
      setStufe(d.stufe);
      if (d.status !== "laeuft") {
        if (timer.current) clearInterval(timer.current);
        const id = runId;
        setRunId(null);
        if (d.status === "fehler") setFehler(d.error || "Der Lauf ist fehlgeschlagen.");
        router.push(`/fonds/rat?run=${id}`);
        router.refresh();
      }
    };
    poll();
    timer.current = setInterval(poll, 5000);
    return () => { if (timer.current) clearInterval(timer.current); };
  }, [runId, router]);

  const umschalten = <T,>(liste: T[], x: T, setze: (l: T[]) => void) => setze(liste.includes(x) ? liste.filter((y) => y !== x) : [...liste, x]);

  async function starten(e: React.FormEvent) {
    e.preventDefault();
    setFehler(null);
    setSendet(true);
    const r = await fetch("/api/fonds/rat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ werte, agenten }) }).catch(() => null);
    setSendet(false);
    if (!r) { setFehler("Keine Verbindung."); return; }
    const d = await r.json().catch(() => ({})) as { id?: string; error?: string };
    if (!r.ok || !d.id) { setFehler(d.error ?? "Das hat nicht geklappt."); return; }
    setSek(0);
    setStufe("daten");
    setRunId(d.id);
  }

  if (runId) {
    const i = STUFEN.findIndex((s) => s.id === stufe);
    return (
      <div className="card agent-run" role="status" aria-live="polite">
        <div className="body" style={{ gap: 14 }}>
          <p><b>Der Rat tagt.</b> Jede Stufe läuft für sich, insgesamt dauert es meist fünf bis zehn Minuten ({Math.floor(sek / 60)}:{String(sek % 60).padStart(2, "0")}).</p>
          <ol className="rat-stufen">
            {STUFEN.map((s, j) => (
              <li key={s.id} className={j < i ? "fertig" : j === i ? "jetzt" : ""}>
                {j === i && <span className="spinner klein" aria-hidden />}{s.titel}
              </li>
            ))}
          </ol>
          <p className="faint">Ihr könnt die Seite schließen. Das Ergebnis wird gespeichert und erscheint hier.</p>
        </div>
      </div>
    );
  }

  if (!kandidaten.length) {
    return (
      <div className="card"><div className="body">
        <p className="muted">Der Rat braucht Werte: Positionen im Depot oder Aktien auf der Merkliste. <a href="/fonds/statut#merkliste">Zur Merkliste</a></p>
      </div></div>
    );
  }

  return (
    <form className="card" onSubmit={starten}>
      <div className="body" style={{ gap: 22 }}>
        <fieldset className="rat-wahl">
          <legend>Über welche Werte soll der Rat beraten? <span className="faint">({werte.length} von höchstens {max})</span></legend>
          <div className="rat-chips">
            {kandidaten.map((k) => (
              <label key={k.key} className={`pick${werte.includes(k.key) ? " on" : ""}`}>
                <input type="checkbox" className="sr-only" checked={werte.includes(k.key)}
                  disabled={!werte.includes(k.key) && werte.length >= max}
                  onChange={() => umschalten(werte, k.key, setWerte)} />
                {k.name}{k.imDepot ? " · Depot" : ""}
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset className="rat-wahl">
          <legend>Welche Agenten sitzen im Rat? <span className="faint">Der Richter ist immer dabei.</span></legend>
          <div className="rat-agenten">
            {AGENTEN.map((a) => (
              <label key={a.id} className={`rat-agent${agenten.includes(a.id) ? " on" : ""}`}>
                <input type="checkbox" checked={agenten.includes(a.id)} onChange={() => umschalten(agenten, a.id, setAgenten)} />
                <span><b>{a.name}</b><small>{a.kurz} Prüfung nach {a.horizont} Wochen.</small></span>
              </label>
            ))}
            <div className="rat-agent on fix"><span><b>{RICHTER.name}</b><small>{RICHTER.kurz}</small></span></div>
          </div>
        </fieldset>

        {fehler && <div className="alert error" role="alert">{fehler}</div>}
        <div style={{ display: "flex", gap: 14, alignItems: "center", flexWrap: "wrap" }}>
          <button className="btn" type="submit" disabled={sendet || rest === 0 || werte.length === 0 || agenten.length < 2}>{sendet ? "Startet …" : "Rat starten"}</button>
          {agenten.length < 2 && <span className="faint">Mindestens zwei Agenten, sonst gibt es keine Debatte.</span>}
          {rest !== null && <span className="faint">Noch {rest} {rest === 1 ? "Lauf" : "Läufe"} diese Woche für eure AG</span>}
        </div>
      </div>
    </form>
  );
}
