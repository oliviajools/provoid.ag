/**
 * provoid.js: die kleine Bibliothek, die in jeder Werkstatt-App steckt. Damit kann die App ihre KI fragen,
 * Fotos aufnehmen und Dinge auf dem Handy speichern, ohne einen API-Schlüssel zu kennen.
 *
 *   await provoid.ki("Frage")                 Antwort als Text
 *   await provoid.ki(verlauf, { onText })     Verlauf [{ role: "user" | "assistant", content }], onText bekommt den Text live
 *   await provoid.ki("Was ist das?", { bild }) mit Foto (Daten-URL von provoid.foto())
 *   await provoid.foto()                      öffnet Kamera oder Galerie, gibt ein verkleinertes Foto zurück (oder null)
 *   provoid.speichern("liste", wert)          speichert auf dem Gerät
 *   provoid.laden("liste", standard)          lädt wieder
 *   provoid.zeige(element, text)              zeigt KI-Text mit Überschriften, fett, Listen und Links sicher an
 *
 * Zwei Betriebsarten: "bruecke" (Vorschau in der Werkstatt, die KI läuft über die Seite drumherum) und
 * "direkt" (fertige App auf apps.provoid.de, die KI läuft über ./api/ki).
 */
export const SDK_JS = String.raw`(function () {
  var M = window.__PROVOID || {};
  var praefix = "provoid:" + (M.slug || "app") + ":";
  var speicher = {};
  function speichern(k, v) {
    var s = JSON.stringify(v);
    speicher[k] = s;
    try { localStorage.setItem(praefix + k, s); } catch (e) {}
  }
  function laden(k, standard) {
    var s = null;
    try { s = localStorage.getItem(praefix + k); } catch (e) {}
    if (s == null) s = speicher[k];
    if (s == null) return standard === undefined ? null : standard;
    try { return JSON.parse(s); } catch (e) { return standard === undefined ? null : standard; }
  }

  // Der Hinweis „(sucht im Internet …)“ ist nur während des Wartens da
  function sauber(t) { return String(t).replace(/\n*\(sucht im Internet …\)\n*/g, "\n\n").trim(); }
  var nr = 0, offen = {};
  window.addEventListener("message", function (e) {
    if (e.source !== window.parent) return;
    var d = e.data;
    if (!d || d.provoid !== 1 || !offen[d.id]) return;
    var o = offen[d.id];
    if (d.typ === "stueck") { o.text += d.text; if (o.onText) o.onText(o.text); }
    else if (d.typ === "fertig") { delete offen[d.id]; o.ok(sauber(o.text)); }
    else if (d.typ === "fehler") { delete offen[d.id]; o.no(new Error(d.text)); }
  });

  function ki(eingabe, opt) {
    opt = opt || {};
    var liste = Array.isArray(eingabe) ? eingabe : [String(eingabe)];
    var msgs = liste.map(function (m) {
      if (typeof m === "string") return { role: "user", content: m };
      var n = { role: m.role === "assistant" ? "assistant" : "user", content: String(m.content || m.text || "") };
      if (m.bild) n.bild = m.bild;
      return n;
    }).slice(-24);
    if (!msgs.length) return Promise.reject(new Error("Es fehlt eine Nachricht."));
    if (opt.bild) msgs[msgs.length - 1].bild = opt.bild;
    if (M.modus === "bruecke") {
      return new Promise(function (ok, no) {
        var id = ++nr;
        offen[id] = { text: "", ok: ok, no: no, onText: opt.onText };
        window.parent.postMessage({ provoid: 1, typ: "ki", id: id, messages: msgs }, "*");
      });
    }
    return fetch(M.api, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ messages: msgs }) })
      .then(function (r) {
        if (!r.ok) return r.json().catch(function () { return {}; }).then(function (j) { throw new Error(j.error || "Die KI antwortet gerade nicht."); });
        var rd = r.body.getReader(), dec = new TextDecoder(), t = "";
        function lies() {
          return rd.read().then(function (x) {
            if (x.done) return sauber(t);
            t += dec.decode(x.value, { stream: true });
            if (opt.onText) opt.onText(t);
            return lies();
          });
        }
        return lies();
      });
  }

  function foto() {
    return new Promise(function (ok) {
      var i = document.createElement("input");
      i.type = "file"; i.accept = "image/*";
      i.onchange = function () {
        var f = i.files && i.files[0];
        if (!f) return ok(null);
        var fr = new FileReader();
        fr.onload = function () {
          var img = new Image();
          img.onload = function () {
            var s = Math.min(1, 1280 / Math.max(img.width, img.height));
            var c = document.createElement("canvas");
            c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
            c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
            ok(c.toDataURL("image/jpeg", 0.85));
          };
          img.onerror = function () { ok(null); };
          img.src = fr.result;
        };
        fr.readAsDataURL(f);
      };
      i.click();
    });
  }

  function esc(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function inline(s) {
    return esc(s)
      .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
      .replace(/(https?:\/\/[^\s<)\]]+)/g, function (u) {
        return '<a href="' + u + '" target="_blank" rel="noopener noreferrer">' + u.replace(/^https?:\/\/(www\.)?/, "").slice(0, 48) + "</a>";
      });
  }
  function text(t) {
    var out = [], liste = false;
    String(t || "").split("\n").forEach(function (z) {
      var li = z.match(/^\s*(?:[-*•]|\d+\.)\s+(.*)$/);
      if (li) { if (!liste) { out.push("<ul>"); liste = true; } out.push("<li>" + inline(li[1]) + "</li>"); return; }
      if (liste) { out.push("</ul>"); liste = false; }
      var h = z.match(/^\s*#{1,6}\s+(.*)$/);
      if (h) out.push("<h3>" + inline(h[1]) + "</h3>");
      else if (/^\s*(-{3,}|\*{3,})\s*$/.test(z)) out.push("<hr>");
      else if (z.trim()) out.push("<p>" + inline(z) + "</p>");
    });
    if (liste) out.push("</ul>");
    return out.join("");
  }
  function zeige(el, t) {
    if (typeof el === "string") el = document.querySelector(el);
    if (el) el.innerHTML = text(t);
  }

  window.provoid = { ki: ki, foto: foto, speichern: speichern, laden: laden, text: text, zeige: zeige, app: { name: M.name || "", slug: M.slug || "" } };

  // Hinweis beim ersten Öffnen der fertigen App: hier spricht eine KI
  if (M.modus === "direkt" && !laden("__hinweis")) {
    var zeigen = function () {
      var host = document.createElement("div");
      host.style.cssText = "position:fixed;left:0;right:0;bottom:0;z-index:2147483647";
      var root = host.attachShadow ? host.attachShadow({ mode: "open" }) : host;
      root.innerHTML = '<div style="margin:12px;padding:14px 16px;border-radius:14px;background:#15132b;color:#fff;font:14px/1.45 system-ui,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.35);display:flex;gap:12px;align-items:center">'
        + '<span style="flex:1">Diese App nutzt eine KI (Claude). Sie kann Fehler machen. Gib keine Namen oder persönlichen Daten ein. Gebaut in der KI-AG von PROVOID.</span>'
        + '<button style="border:0;border-radius:10px;padding:8px 14px;background:#fff;color:#15132b;font:600 14px system-ui,sans-serif;cursor:pointer">OK</button></div>';
      root.querySelector("button").onclick = function () { speichern("__hinweis", 1); host.remove(); };
      document.body.appendChild(host);
    };
    if (document.body) zeigen(); else document.addEventListener("DOMContentLoaded", zeigen);
  }
})();`;
