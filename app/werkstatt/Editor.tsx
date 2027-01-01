"use client";

import { useActionState, useMemo, useState } from "react";
import { SubmitButton } from "@/components/SubmitButton";
import { FARBEN, FELDER, bauePrompt, mitStandard, slugVorschlag, type Bausteine, type Felder } from "@/lib/werkstatt-prompt";
import { speichern, type SaveState } from "./actions";

type Props = {
  p?: { id: string; name: string; pitch: string; slug: string; farbe: string; felder: Partial<Felder>; bausteine: Partial<Bausteine> };
  host: string;
  offen?: boolean;
};

export function Editor({ p, host, offen = true }: Props) {
  const [s, action] = useActionState<SaveState, FormData>(speichern, undefined);
  const [meta, setMeta] = useState({ name: p?.name ?? "", pitch: p?.pitch ?? "", slug: p?.slug ?? "", farbe: p?.farbe ?? "lila" });
  const [slugFix, setSlugFix] = useState(!!p);
  const [felder, setFelder] = useState<Felder>(() => mitStandard(p?.felder ?? {}));
  const [b, setB] = useState<Bausteine>({ websuche: !!p?.bausteine.websuche, foto: !!p?.bausteine.foto });
  const prompt = useMemo(() => bauePrompt(felder, meta, b), [felder, meta, b]);

  const form = (
    <form action={action} className="dp-editor">
      {p && <input type="hidden" name="id" value={p.id} />}
      {s?.error && <div className="alert error" role="alert">{s.error}</div>}
      {s?.ok && <div className="alert ok" role="status">{s.ok}</div>}

      <div className="ws-meta">
        <div className="field">
          <label htmlFor="ws-name">Name deines Projekts</label>
          <input type="text" id="ws-name" name="name" maxLength={40} required value={meta.name} placeholder="z. B. Satura"
            onChange={(e) => setMeta({ ...meta, name: e.target.value, slug: slugFix ? meta.slug : slugVorschlag(e.target.value) })} />
        </div>
        <div className="field">
          <label htmlFor="ws-slug">Adresse</label>
          <div className="ws-slug"><span>{host}/p/</span>
            <input type="text" id="ws-slug" name="slug" maxLength={30} required value={meta.slug} placeholder="satura"
              onChange={(e) => { setSlugFix(true); setMeta({ ...meta, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "") }); }} />
          </div>
        </div>
        <div className="field ws-span">
          <label htmlFor="ws-pitch">Dein Projekt in einem Satz</label>
          <input type="text" id="ws-pitch" name="pitch" maxLength={240} required value={meta.pitch}
            placeholder="z. B. Satura hilft allen, einfach die Nachrichten zu finden, die sie interessieren."
            onChange={(e) => setMeta({ ...meta, pitch: e.target.value })} />
        </div>
        <fieldset className="field ws-span ws-farben">
          <legend>Farbe</legend>
          {FARBEN.map((f) => (
            <label key={f.id} className={meta.farbe === f.id ? "an" : ""} title={f.label}>
              <input type="radio" name="farbe" value={f.id} checked={meta.farbe === f.id} onChange={() => setMeta({ ...meta, farbe: f.id })} />
              <span style={{ background: f.hex }} />
            </label>
          ))}
        </fieldset>
      </div>

      <div className="dp-felder">
        {FELDER.map((f) => (
          <div className={`dp-feld${f.standard ? " fest" : ""}`} key={f.id}>
            <label htmlFor={`ws-${f.id}`}>{f.ab && <b className="dp-nr">{f.ab}</b>} {f.label}</label>
            <p className="hint">{f.frage}{f.standard ? " Der Vorschlag kann so bleiben." : ""}</p>
            <textarea id={`ws-${f.id}`} name={f.id} rows={f.zeilen} maxLength={f.max} value={felder[f.id]}
              placeholder={f.beispiel ? `Beispiel: ${f.beispiel}` : ""}
              onChange={(e) => setFelder({ ...felder, [f.id]: e.target.value })} />
          </div>
        ))}
      </div>

      <fieldset className="ws-bausteine">
        <legend>Extras</legend>
        <label className="check"><input type="checkbox" name="websuche" checked={b.websuche} onChange={(e) => setB({ ...b, websuche: e.target.checked })} />
          <span><b>Websuche:</b> Deine KI darf im Internet nach aktuellen Infos suchen, zum Beispiel für Nachrichten. Sie nennt dann die Quellen.</span></label>
        <label className="check"><input type="checkbox" name="foto" checked={b.foto} onChange={(e) => setB({ ...b, foto: e.target.checked })} />
          <span><b>Fotos:</b> Man kann deiner KI ein Foto schicken, zum Beispiel von einer Aufgabe.</span></label>
      </fieldset>

      <details className="dp-vorschau">
        <summary>Fertige Anweisung ansehen <span className="faint">(der Rahmen der AG kommt automatisch dazu)</span></summary>
        <pre className="dp-prompt">{prompt}</pre>
      </details>

      <SubmitButton pending="Wird gespeichert" className="btn">{p ? "Speichern" : "Speichern und testen"}</SubmitButton>
    </form>
  );

  if (offen) return form;
  return (
    <details className="card dp-details">
      <summary>Bausteine anzeigen und ändern</summary>
      <div className="body">{form}</div>
    </details>
  );
}
