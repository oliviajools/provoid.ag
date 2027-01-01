"use client";

import { useEffect, useMemo, useRef } from "react";
import { verpackeApp } from "@/lib/app-host";

/**
 * Live-Vorschau einer Werkstatt-App. Der Code läuft in einem abgeschotteten iframe ohne eigene Herkunft
 * (kein Zugriff auf Cookies oder die Seite). Fragt die App ihre KI, reicht diese Seite die Frage an
 * /api/projekt/<id>/chat weiter (mit dem Login und Wochenlimit der Person) und schickt die Antwort zurück.
 */
export function AppVorschau({ id, code, slug, titel, farbe, onRest, vollbild }: {
  id: string; code: string; slug: string; titel: string; farbe: string; onRest?: (n: number) => void; vollbild?: boolean;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const srcDoc = useMemo(() => verpackeApp(code, { modus: "bruecke", slug, name: titel, farbe }), [code, slug, titel, farbe]);
  const restRef = useRef(onRest);
  restRef.current = onRest;

  useEffect(() => {
    async function ki(nr: number, messages: unknown) {
      const ziel = frame.current?.contentWindow;
      const sende = (d: Record<string, unknown>) => ziel?.postMessage({ provoid: 1, id: nr, ...d }, "*");
      try {
        const res = await fetch(`/api/projekt/${id}/chat`, {
          method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ messages }),
        });
        if (!res.ok || !res.body) {
          const j = await res.json().catch(() => ({}));
          sende({ typ: "fehler", text: j.error ?? "Die KI antwortet gerade nicht." });
          return;
        }
        const r = res.headers.get("x-remaining");
        if (r && restRef.current) restRef.current(Number(r));
        const rd = res.body.getReader(); const dec = new TextDecoder();
        while (true) {
          const { done, value } = await rd.read();
          if (done) break;
          sende({ typ: "stueck", text: dec.decode(value, { stream: true }) });
        }
        sende({ typ: "fertig" });
      } catch {
        sende({ typ: "fehler", text: "Keine Verbindung. Versuch es noch einmal." });
      }
    }
    function onMessage(e: MessageEvent) {
      if (!frame.current || e.source !== frame.current.contentWindow) return;
      const d = e.data;
      if (!d || d.provoid !== 1 || d.typ !== "ki" || typeof d.id !== "number" || !Array.isArray(d.messages)) return;
      ki(d.id, d.messages.slice(-24));
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [id]);

  return (
    <div className={vollbild ? "ws-vollbild" : "ws-handy"}>
      <iframe ref={frame} title={`Vorschau: ${titel}`} srcDoc={srcDoc}
        sandbox="allow-scripts allow-forms allow-popups allow-modals" allow="clipboard-write" />
    </div>
  );
}
