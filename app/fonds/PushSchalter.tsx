"use client";

import { useEffect, useState } from "react";

type Zustand = "laedt" | "nicht-unterstuetzt" | "ios-homescreen" | "aus" | "an" | "blockiert" | "fehlt";

function schluessel(b64: string) {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

function istIos() {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}
function istHomescreen() {
  return window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

/** Schalter für Push-Benachrichtigungen auf diesem Gerät */
export function PushSchalter({ publicKey }: { publicKey: string }) {
  const [z, setZ] = useState<Zustand>("laedt");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  useEffect(() => {
    (async () => {
      if (!publicKey) return setZ("fehlt");
      const kannPush = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
      if (!kannPush) return setZ(istIos() && !istHomescreen() ? "ios-homescreen" : "nicht-unterstuetzt");
      if (Notification.permission === "denied") return setZ("blockiert");
      try {
        const reg = await navigator.serviceWorker.register("/sw.js");
        const sub = await reg.pushManager.getSubscription();
        setZ(sub ? "an" : "aus");
      } catch { setZ("nicht-unterstuetzt"); }
    })();
  }, [publicKey]);

  async function einschalten() {
    setBusy(true); setMsg("");
    try {
      const erlaubt = await Notification.requestPermission();
      if (erlaubt !== "granted") { setZ(erlaubt === "denied" ? "blockiert" : "aus"); return; }
      const reg = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
      const sub = (await reg.pushManager.getSubscription()) ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: schluessel(publicKey) });
      const r = await fetch("/api/push", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(sub.toJSON()) });
      if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? "Das hat nicht geklappt.");
      setZ("an"); setMsg("Fertig. Du bekommst jetzt Meldungen aus dem AG-Fonds.");
    } catch (e) { setMsg((e as Error).message || "Das hat nicht geklappt."); }
    finally { setBusy(false); }
  }

  async function ausschalten() {
    setBusy(true); setMsg("");
    try {
      const reg = await navigator.serviceWorker.getRegistration("/sw.js");
      const sub = await reg?.pushManager.getSubscription();
      if (sub) {
        await fetch("/api/push", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ endpoint: sub.endpoint }) });
        await sub.unsubscribe();
      }
      setZ("aus"); setMsg("Ausgeschaltet.");
    } finally { setBusy(false); }
  }

  async function testen() {
    setBusy(true); setMsg("");
    const r = await fetch("/api/push/test", { method: "POST" });
    const d = (await r.json().catch(() => ({}))) as { error?: string };
    setMsg(r.ok ? "Testnachricht ist unterwegs." : d.error ?? "Das hat nicht geklappt.");
    setBusy(false);
  }

  return (
    <div className="stack" style={{ gap: 12 }}>
      {z === "laedt" && <p className="faint">Einen Moment …</p>}
      {z === "fehlt" && <p className="faint">Benachrichtigungen sind auf der Plattform noch nicht eingerichtet.</p>}
      {z === "nicht-unterstuetzt" && <p className="faint">Dieser Browser kann keine Benachrichtigungen empfangen. Probier es am Handy mit Chrome oder Safari.</p>}
      {z === "ios-homescreen" && (
        <>
          <p>Auf dem iPhone geht das nur über den Home-Bildschirm:</p>
          <ol className="plain-list" style={{ paddingLeft: 20, listStyle: "decimal" }}>
            <li>Unten in Safari auf <b>Teilen</b> tippen (Quadrat mit Pfeil).</li>
            <li><b>Zum Home-Bildschirm</b> wählen und bestätigen.</li>
            <li>Die KI-AG über das neue Symbol öffnen und hier auf <b>Benachrichtigungen aktivieren</b> tippen.</li>
          </ol>
        </>
      )}
      {z === "blockiert" && <p className="faint">Benachrichtigungen sind für diese Seite blockiert. Du kannst sie in den Einstellungen deines Handys oder Browsers wieder erlauben.</p>}
      {z === "aus" && (
        <>
          <p>Bekomm eine Meldung aufs Handy, wenn der Agenten-Rat oder der Research-Agent etwas Auffälliges findet.</p>
          <button className="btn small" onClick={einschalten} disabled={busy} style={{ alignSelf: "flex-start" }}>Benachrichtigungen aktivieren</button>
        </>
      )}
      {z === "an" && (
        <>
          <p><b>Aktiv auf diesem Gerät.</b></p>
          <div className="row" style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <button className="btn ghost small" onClick={testen} disabled={busy}>Test senden</button>
            <button className="btn ghost small" onClick={ausschalten} disabled={busy}>Ausschalten</button>
          </div>
        </>
      )}
      {msg && <p className="faint" role="status">{msg}</p>}
    </div>
  );
}
