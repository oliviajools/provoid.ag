"use client";

import { useEffect, useRef, useState } from "react";

type Msg = { role: "user" | "assistant"; content: string; bild?: string };

/** Verkleinert ein Foto im Browser (höchstens 1280 px, JPEG), damit die Anfrage klein bleibt. */
async function verkleinern(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, fail) => { const i = new Image(); i.onload = () => ok(i); i.onerror = fail; i.src = url; });
    const s = Math.min(1, 1280 / Math.max(img.width, img.height));
    const c = document.createElement("canvas");
    c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
    c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", 0.8);
  } finally { URL.revokeObjectURL(url); }
}

export function ProjektChat({ id, name, begruessung, foto, rest: restStart, hinweis }:
  { id: string; name: string; begruessung?: string; foto?: boolean; rest?: number | null; hinweis?: string }) {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const [bild, setBild] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [rest, setRest] = useState<number | null>(restStart ?? null);
  const ende = useRef<HTMLDivElement>(null);
  const dateiRef = useRef<HTMLInputElement>(null);

  useEffect(() => { ende.current?.scrollIntoView({ block: "nearest" }); }, [msgs]);

  async function bildWaehlen(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    if (!f.type.startsWith("image/")) { setError("Bitte ein Foto auswählen."); return; }
    try { setBild(await verkleinern(f)); setError(""); } catch { setError("Das Foto konnte nicht geladen werden."); }
  }

  async function senden(e: React.FormEvent) {
    e.preventDefault();
    const t = text.trim();
    if ((!t && !bild) || busy) return;
    setError("");
    const verlauf: Msg[] = [...msgs, { role: "user", content: t || "Was siehst du auf dem Foto?", bild: bild ?? undefined }];
    setMsgs([...verlauf, { role: "assistant", content: "" }]);
    setText(""); setBild(null); setBusy(true);
    try {
      const res = await fetch(`/api/projekt/${id}/chat`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        // Fotos nur mit der aktuellen Nachricht schicken, ältere bleiben im Browser
        body: JSON.stringify({ messages: verlauf.map((m, i) => ({ role: m.role, content: m.content, ...(i === verlauf.length - 1 && m.bild ? { bild: m.bild } : {}) })) }),
      });
      if (!res.ok || !res.body) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error ?? "Das hat nicht geklappt. Versuch es gleich noch einmal.");
      }
      const r = res.headers.get("x-remaining");
      if (r !== null && r !== "") setRest(Number(r));
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let acc = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        acc += dec.decode(value, { stream: true });
        setMsgs([...verlauf, { role: "assistant", content: acc }]);
      }
      if (!acc.trim()) throw new Error("Keine Antwort bekommen. Versuch es gleich noch einmal.");
    } catch (err) {
      setMsgs(verlauf.slice(0, -1));
      setText(t);
      setError(err instanceof Error ? err.message : "Das hat nicht geklappt.");
    } finally { setBusy(false); }
  }

  return (
    <div className="card dp-chat ws-chat">
      <div className="dp-verlauf" aria-live="polite">
        {begruessung && <div className="dp-msg ki">{begruessung}</div>}
        {!begruessung && msgs.length === 0 && <p className="faint">Schreib {name} deine erste Nachricht.</p>}
        {msgs.map((m, i) => (
          <div key={i} className={`dp-msg ${m.role === "user" ? "ich" : "ki"}`}>
            {m.bild && <img src={m.bild} alt="Dein Foto" className="ws-bild" />}
            {m.content ? <Verlinkt text={m.content} /> : (busy && i === msgs.length - 1 ? <span className="faint">denkt nach …</span> : "")}
          </div>
        ))}
        <div ref={ende} />
      </div>
      {error && <div className="alert error" role="alert" style={{ margin: "0 18px" }}>{error}</div>}
      <form onSubmit={senden} className="dp-eingabe">
        {bild && (
          <div className="ws-anhang">
            <img src={bild} alt="Ausgewähltes Foto" />
            <button type="button" className="linkish" onClick={() => setBild(null)}>Foto entfernen</button>
          </div>
        )}
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={2} maxLength={4000}
          placeholder="Deine Nachricht …" aria-label="Deine Nachricht"
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); (e.currentTarget.form as HTMLFormElement).requestSubmit(); } }} />
        <div className="dp-eingabe-fuss">
          <span className="faint">{hinweis ?? (rest !== null ? `Noch ${rest} Nachrichten` : "")}</span>
          <div style={{ display: "flex", gap: 8 }}>
            {foto && (<>
              <input ref={dateiRef} type="file" accept="image/*" hidden onChange={bildWaehlen} />
              <button type="button" className="btn ghost small" onClick={() => dateiRef.current?.click()} disabled={busy}>Foto</button>
            </>)}
            {msgs.length > 0 && <button type="button" className="btn ghost small" onClick={() => { setMsgs([]); setError(""); }} disabled={busy}>Neues Gespräch</button>}
            <button type="submit" className="btn small" disabled={busy || (!text.trim() && !bild) || rest === 0}>{busy ? "…" : "Senden"}</button>
          </div>
        </div>
      </form>
    </div>
  );
}

/** Links in Antworten anklickbar machen (wichtig für Quellen aus der Websuche) */
/** Links klickbar machen und einfaches Markdown (Überschriften, fett, Listen, Trennlinie) lesbar darstellen. */
function Verlinkt({ text }: { text: string }) {
  const zeilen = text.trim().split("\n");
  return <>{zeilen.map((z, i) => {
    if (/^\s*(-{3,}|\*{3,})\s*$/.test(z)) return <hr key={i} className="ws-hr" />;
    const h = z.match(/^\s*#{1,6}\s+(.*)$/);
    if (h) return <b key={i} className="ws-h">{inline(h[1])}{"\n"}</b>;
    const li = z.match(/^(\s*)[-*•]\s+(.*)$/);
    if (li) return <span key={i}>{li[1]}• {inline(li[2])}{"\n"}</span>;
    return <span key={i}>{inline(z)}{i < zeilen.length - 1 ? "\n" : ""}</span>;
  })}</>;
}

function inline(text: string) {
  return text.split(/(\*\*[^*]+\*\*|https?:\/\/[^\s)\]]+)/g).map((t, i) => {
    if (/^\*\*[^*]+\*\*$/.test(t)) return <b key={i}>{t.slice(2, -2)}</b>;
    if (/^https?:\/\//.test(t)) return <a key={i} href={t} target="_blank" rel="noreferrer noopener">{t.replace(/^https?:\/\/(www\.)?/, "").slice(0, 50)}</a>;
    return <span key={i}>{t}</span>;
  });
}
