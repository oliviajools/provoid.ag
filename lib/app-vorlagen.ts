/**
 * Baukasten der Werkstatt: Aus ein paar Entscheidungen (Name, Icon, Farbe, Stil, Bildschirme) entsteht der Code
 * einer kompletten kleinen Web-App. Danach können die Teilnehmenden sie mit der App-Bauer-KI oder im Code frei
 * weiterbauen. Läuft im Browser (Vorschau sofort) und auf dem Server.
 */

export type ScreenId = "chat" | "news" | "plan" | "notizen" | "foto" | "info";
export type AppDesign = {
  titel: string;
  icon: string; // ein Emoji
  farbe: string; // Hex
  modus: "dunkel" | "hell";
  schrift: "klar" | "rund" | "verspielt" | "elegant";
  ecken: "rund" | "eckig";
  screens: ScreenId[];
};

export const SCREENS: { id: ScreenId; icon: string; label: string; text: string }[] = [
  { id: "chat", icon: "💬", label: "Chat", text: "Mit deiner KI schreiben" },
  { id: "news", icon: "📰", label: "News", text: "Aktuelles zu deinen Interessen (mit Websuche)" },
  { id: "plan", icon: "📅", label: "Plan", text: "Aufgaben mit Datum, die KI macht daraus einen Plan" },
  { id: "notizen", icon: "📝", label: "Notizen", text: "Notizen, die auf dem Handy bleiben" },
  { id: "foto", icon: "📷", label: "Foto", text: "Foto machen und die KI dazu fragen" },
  { id: "info", icon: "ℹ️", label: "Info", text: "Worum es in deiner App geht" },
];

export const SCHRIFTEN: { id: AppDesign["schrift"]; label: string; css: string }[] = [
  { id: "klar", label: "Klar", css: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif' },
  { id: "rund", label: "Rund", css: 'ui-rounded, "SF Pro Rounded", "Nunito", "Varela Round", system-ui, sans-serif' },
  { id: "verspielt", label: "Verspielt", css: '"Comic Neue", "Chalkboard SE", "Comic Sans MS", ui-rounded, cursive' },
  { id: "elegant", label: "Elegant", css: 'Georgia, "Times New Roman", ui-serif, serif' },
];

export const APP_FARBEN = ["#8474F5", "#E86A92", "#3CC8C0", "#F2C94C", "#5BC97A", "#4D9BFF", "#FF8A3D", "#1F2937"];

export function standardDesign(name: string, websuche = false): AppDesign {
  return {
    titel: name || "Meine App", icon: "✨", farbe: APP_FARBEN[0], modus: "dunkel", schrift: "rund", ecken: "rund",
    screens: websuche ? ["chat", "news", "info"] : ["chat", "info"],
  };
}

export function sauberesDesign(d: Partial<AppDesign> | undefined, name: string): AppDesign {
  const s = standardDesign(name);
  const screens = (d?.screens ?? s.screens).filter((x): x is ScreenId => SCREENS.some((y) => y.id === x));
  return {
    titel: (d?.titel ?? s.titel).slice(0, 30) || s.titel,
    icon: [...(d?.icon ?? s.icon)].slice(0, 2).join("") || s.icon,
    farbe: /^#[0-9a-fA-F]{6}$/.test(d?.farbe ?? "") ? d!.farbe! : s.farbe,
    modus: d?.modus === "hell" ? "hell" : "dunkel",
    schrift: SCHRIFTEN.some((x) => x.id === d?.schrift) ? d!.schrift! : s.schrift,
    ecken: d?.ecken === "eckig" ? "eckig" : "rund",
    screens: screens.length ? screens : ["chat"],
  };
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** Text sicher in ein JavaScript-Stringliteral im generierten Code schreiben */
const js = (s: string) => JSON.stringify(s).replace(/</g, "\\u003c");

/** Erzeugt den kompletten Code der App. */
export function baueApp(d: AppDesign, info: { pitch: string; begruessung: string }): string {
  const schrift = (SCHRIFTEN.find((s) => s.id === d.schrift) ?? SCHRIFTEN[0]).css;
  const dunkel = d.modus === "dunkel";
  const r = d.ecken === "rund" ? 18 : 4;
  const screens = SCREENS.filter((s) => d.screens.includes(s.id));
  const mehrere = screens.length > 1;

  const html: Record<ScreenId, string> = {
    chat: `
    <section class="screen" id="chat">
      <div class="verlauf" id="chat-verlauf"></div>
      <form class="eingabe" id="chat-form">
        <input id="chat-text" placeholder="Schreib etwas …" autocomplete="off">
        <button class="knopf">Senden</button>
      </form>
    </section>`,
    news: `
    <section class="screen" id="news">
      <h2>Deine News</h2>
      <p class="leise">Was interessiert dich? Tippe Themen ein, dann holt die KI Neues dazu.</p>
      <form class="eingabe" id="news-form">
        <input id="news-thema" placeholder="z. B. Fußball, Weltraum" autocomplete="off">
        <button class="knopf">Dazu</button>
      </form>
      <div class="chips" id="news-chips"></div>
      <button class="knopf gross" id="news-holen">Neues holen</button>
      <div class="karte text" id="news-ergebnis"></div>
    </section>`,
    plan: `
    <section class="screen" id="plan">
      <h2>Mein Plan</h2>
      <form class="eingabe" id="plan-form">
        <input id="plan-text" placeholder="Was steht an?" autocomplete="off">
        <input id="plan-datum" type="date">
        <button class="knopf">+</button>
      </form>
      <ul class="liste" id="plan-liste"></ul>
      <button class="knopf gross" id="plan-ki">KI, mach mir einen Plan</button>
      <div class="karte text" id="plan-ergebnis"></div>
    </section>`,
    notizen: `
    <section class="screen" id="notizen">
      <h2>Notizen</h2>
      <form class="eingabe" id="notiz-form">
        <input id="notiz-text" placeholder="Neue Notiz" autocomplete="off">
        <button class="knopf">+</button>
      </form>
      <ul class="liste" id="notiz-liste"></ul>
    </section>`,
    foto: `
    <section class="screen" id="foto">
      <h2>Foto fragen</h2>
      <button class="knopf gross" id="foto-waehlen">Foto machen oder wählen</button>
      <img id="foto-bild" alt="Dein Foto" hidden>
      <form class="eingabe" id="foto-form">
        <input id="foto-frage" placeholder="Was willst du dazu wissen?" autocomplete="off">
        <button class="knopf">Fragen</button>
      </form>
      <div class="karte text" id="foto-ergebnis"></div>
    </section>`,
    info: `
    <section class="screen" id="info">
      <div class="info-kopf"><span class="icon gross">${esc(d.icon)}</span><h2>${esc(d.titel)}</h2></div>
      <p>${esc(info.pitch || "Meine eigene KI-App.")}</p>
      <p class="leise">Gebaut in der KI-AG von PROVOID. Die App nutzt eine KI, die Fehler machen kann.</p>
    </section>`,
  };

  const skript: Record<ScreenId, string> = {
    chat: `
  // Chat: Der Verlauf geht bei jeder Frage mit, damit die KI weiß, worum es geht
  var verlauf = [];
  function blase(rolle, text) {
    var b = document.createElement("div");
    b.className = "blase " + rolle;
    provoid.zeige(b, text);
    document.getElementById("chat-verlauf").appendChild(b);
    b.scrollIntoView({ block: "end" });
    return b;
  }
  blase("ki", ${js(info.begruessung || "Hi! Wie kann ich dir helfen?")});
  document.getElementById("chat-form").onsubmit = function (e) {
    e.preventDefault();
    var feld = document.getElementById("chat-text");
    var text = feld.value.trim();
    if (!text) return;
    feld.value = "";
    blase("ich", text);
    verlauf.push({ role: "user", content: text });
    var antwort = blase("ki", "…");
    provoid.ki(verlauf, { onText: function (t) { provoid.zeige(antwort, t); } })
      .then(function (t) { verlauf.push({ role: "assistant", content: t }); provoid.zeige(antwort, t); })
      .catch(function (err) { antwort.textContent = err.message; verlauf.pop(); });
  };`,
    news: `
  // News: Themen bleiben auf dem Handy gespeichert
  var themen = provoid.laden("themen", []);
  function zeigeThemen() {
    var box = document.getElementById("news-chips");
    box.innerHTML = "";
    themen.forEach(function (t, i) {
      var c = document.createElement("button");
      c.className = "chip"; c.textContent = t + " ×";
      c.onclick = function () { themen.splice(i, 1); provoid.speichern("themen", themen); zeigeThemen(); };
      box.appendChild(c);
    });
  }
  zeigeThemen();
  provoid.zeige("#news-ergebnis", provoid.laden("news", ""));
  document.getElementById("news-form").onsubmit = function (e) {
    e.preventDefault();
    var feld = document.getElementById("news-thema");
    if (feld.value.trim()) { themen.push(feld.value.trim()); provoid.speichern("themen", themen); zeigeThemen(); }
    feld.value = "";
  };
  document.getElementById("news-holen").onclick = function () {
    var ziel = document.getElementById("news-ergebnis");
    if (!themen.length) { ziel.textContent = "Füg zuerst ein Thema hinzu."; return; }
    ziel.textContent = "Ich schaue nach …";
    provoid.ki("Gib mir 3 bis 5 aktuelle, gute Nachrichten zu diesen Themen: " + themen.join(", ") + ". Für jede Nachricht: eine kurze Überschrift und zwei Sätze.",
      { onText: function (t) { provoid.zeige(ziel, t); } })
      .then(function (t) { provoid.speichern("news", t); })
      .catch(function (err) { ziel.textContent = err.message; });
  };`,
    plan: `
  // Plan: Aufgaben mit Datum, abhaken, und die KI macht daraus einen Lernplan
  var aufgaben = provoid.laden("plan", []);
  function zeigePlan() {
    var liste = document.getElementById("plan-liste");
    liste.innerHTML = "";
    aufgaben.sort(function (a, b) { return (a.datum || "9").localeCompare(b.datum || "9"); });
    aufgaben.forEach(function (a, i) {
      var li = document.createElement("li");
      if (a.fertig) li.className = "fertig";
      var box = document.createElement("input");
      box.type = "checkbox"; box.checked = !!a.fertig;
      box.onchange = function () { a.fertig = box.checked; provoid.speichern("plan", aufgaben); zeigePlan(); };
      var text = document.createElement("span");
      text.textContent = a.text + (a.datum ? "  ·  " + new Date(a.datum).toLocaleDateString("de-DE", { weekday: "short", day: "numeric", month: "numeric" }) : "");
      var weg = document.createElement("button");
      weg.className = "weg"; weg.textContent = "×";
      weg.onclick = function () { aufgaben.splice(i, 1); provoid.speichern("plan", aufgaben); zeigePlan(); };
      li.append(box, text, weg);
      liste.appendChild(li);
    });
  }
  zeigePlan();
  document.getElementById("plan-form").onsubmit = function (e) {
    e.preventDefault();
    var t = document.getElementById("plan-text"), d = document.getElementById("plan-datum");
    if (!t.value.trim()) return;
    aufgaben.push({ text: t.value.trim(), datum: d.value, fertig: false });
    provoid.speichern("plan", aufgaben);
    t.value = ""; d.value = "";
    zeigePlan();
  };
  document.getElementById("plan-ki").onclick = function () {
    var ziel = document.getElementById("plan-ergebnis");
    var offen = aufgaben.filter(function (a) { return !a.fertig; });
    if (!offen.length) { ziel.textContent = "Trag zuerst ein paar Aufgaben ein."; return; }
    ziel.textContent = "Ich plane …";
    var liste = offen.map(function (a) { return "- " + a.text + (a.datum ? " (bis " + a.datum + ")" : ""); }).join("\\n");
    provoid.ki("Heute ist " + new Date().toLocaleDateString("de-DE") + ". Das sind meine Aufgaben:\\n" + liste + "\\nMach mir einen kurzen, machbaren Plan für die nächsten Tage mit Pausen.",
      { onText: function (t) { provoid.zeige(ziel, t); } })
      .catch(function (err) { ziel.textContent = err.message; });
  };`,
    notizen: `
  // Notizen: bleiben auf dem Handy gespeichert
  var notizen = provoid.laden("notizen", []);
  function zeigeNotizen() {
    var liste = document.getElementById("notiz-liste");
    liste.innerHTML = "";
    notizen.forEach(function (n, i) {
      var li = document.createElement("li");
      var text = document.createElement("span");
      text.textContent = n;
      var weg = document.createElement("button");
      weg.className = "weg"; weg.textContent = "×";
      weg.onclick = function () { notizen.splice(i, 1); provoid.speichern("notizen", notizen); zeigeNotizen(); };
      li.append(text, weg);
      liste.appendChild(li);
    });
  }
  zeigeNotizen();
  document.getElementById("notiz-form").onsubmit = function (e) {
    e.preventDefault();
    var feld = document.getElementById("notiz-text");
    if (!feld.value.trim()) return;
    notizen.unshift(feld.value.trim());
    provoid.speichern("notizen", notizen);
    feld.value = "";
    zeigeNotizen();
  };`,
    foto: `
  // Foto: Bild aufnehmen oder wählen und die KI dazu fragen
  var bild = null;
  document.getElementById("foto-waehlen").onclick = function () {
    provoid.foto().then(function (b) {
      if (!b) return;
      bild = b;
      var img = document.getElementById("foto-bild");
      img.src = b; img.hidden = false;
    });
  };
  document.getElementById("foto-form").onsubmit = function (e) {
    e.preventDefault();
    var ziel = document.getElementById("foto-ergebnis");
    if (!bild) { ziel.textContent = "Wähl zuerst ein Foto."; return; }
    var frage = document.getElementById("foto-frage").value.trim() || "Was siehst du auf dem Foto?";
    ziel.textContent = "Ich schaue mir das an …";
    provoid.ki(frage, { bild: bild, onText: function (t) { provoid.zeige(ziel, t); } })
      .catch(function (err) { ziel.textContent = err.message; });
  };`,
    info: "",
  };

  const nav = mehrere ? `
  <nav class="leiste">
${screens.map((s) => `    <button data-ziel="${s.id}"><span>${s.icon}</span>${s.label}</button>`).join("\n")}
  </nav>` : "";

  return `<!DOCTYPE html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(d.titel)}</title>
<style>
  /* Farben und Stil deiner App: hier kannst du alles ändern */
  :root {
    --farbe: ${d.farbe};
    --hintergrund: ${dunkel ? "#0f0d1f" : "#f6f5fb"};
    --flaeche: ${dunkel ? "#1b1933" : "#ffffff"};
    --text: ${dunkel ? "#f4f3ff" : "#1a1830"};
    --leise: ${dunkel ? "#a9a6c9" : "#6b6887"};
    --linie: ${dunkel ? "#2e2b4d" : "#e4e2ef"};
    --ecken: ${r}px;
    --schrift: ${schrift};
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; height: 100%; }
  body { background: var(--hintergrund); color: var(--text); font-family: var(--schrift); font-size: 17px; line-height: 1.45; display: flex; flex-direction: column; }
  header { display: flex; align-items: center; gap: 12px; padding: calc(14px + env(safe-area-inset-top)) 18px 14px; background: var(--farbe); color: #fff; }
  header h1 { margin: 0; font-size: 22px; }
  .icon { font-size: 28px; line-height: 1; }
  .icon.gross { font-size: 56px; }
  main { flex: 1; overflow-y: auto; padding: 18px; }
  .screen { display: none; flex-direction: column; gap: 14px; max-width: 640px; margin: 0 auto; }
  .screen.aktiv { display: flex; }
  h2 { margin: 0; font-size: 22px; }
  h3 { margin: 10px 0 4px; font-size: 18px; }
  p { margin: 0 0 8px; }
  .leise { color: var(--leise); font-size: 15px; }
  .karte { background: var(--flaeche); border: 1px solid var(--linie); border-radius: var(--ecken); padding: 14px 16px; }
  .karte:empty { display: none; }
  .text ul { margin: 0 0 8px; padding-left: 20px; }
  a { color: var(--farbe); }
  hr { border: 0; border-top: 1px solid var(--linie); }
  .eingabe { display: flex; gap: 8px; }
  input { flex: 1; min-width: 0; font: inherit; color: var(--text); background: var(--flaeche); border: 1px solid var(--linie); border-radius: var(--ecken); padding: 12px 14px; }
  input[type=date] { flex: 0 0 auto; }
  #plan-form { flex-wrap: wrap; }
  #plan-text { flex-basis: 100%; }
  #plan-datum { flex: 1; }
  input[type=checkbox] { flex: 0 0 auto; width: 22px; height: 22px; accent-color: var(--farbe); }
  .knopf { font: inherit; font-weight: 700; border: 0; border-radius: var(--ecken); padding: 12px 18px; background: var(--farbe); color: #fff; cursor: pointer; }
  .knopf.gross { width: 100%; padding: 14px; }
  .verlauf { display: flex; flex-direction: column; gap: 10px; min-height: 50vh; }
  .blase { max-width: 85%; padding: 10px 14px; border-radius: var(--ecken); }
  .blase p:last-child { margin: 0; }
  .blase.ki { align-self: flex-start; background: var(--flaeche); border: 1px solid var(--linie); }
  .blase.ich { align-self: flex-end; background: var(--farbe); color: #fff; }
  #chat .eingabe { position: sticky; bottom: 0; padding: 8px 0; background: var(--hintergrund); }
  .chips { display: flex; flex-wrap: wrap; gap: 8px; }
  .chip { font: inherit; font-size: 15px; border: 1px solid var(--farbe); color: var(--text); background: transparent; border-radius: 999px; padding: 6px 12px; cursor: pointer; }
  .liste { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
  .liste li { display: flex; align-items: center; gap: 10px; background: var(--flaeche); border: 1px solid var(--linie); border-radius: var(--ecken); padding: 10px 12px; }
  .liste li span { flex: 1; }
  .liste li.fertig span { text-decoration: line-through; color: var(--leise); }
  .weg { border: 0; background: none; color: var(--leise); font-size: 22px; cursor: pointer; }
  #foto-bild { max-width: 100%; border-radius: var(--ecken); }
  .info-kopf { display: flex; align-items: center; gap: 14px; }
  .leiste { display: flex; background: var(--flaeche); border-top: 1px solid var(--linie); padding-bottom: env(safe-area-inset-bottom); }
  .leiste button { flex: 1; font: inherit; font-size: 12px; border: 0; background: none; color: var(--leise); padding: 8px 0 10px; display: flex; flex-direction: column; align-items: center; gap: 2px; cursor: pointer; }
  .leiste button span { font-size: 22px; }
  .leiste button.aktiv { color: var(--farbe); font-weight: 700; }
</style>
</head>
<body>
  <header><span class="icon">${esc(d.icon)}</span><h1>${esc(d.titel)}</h1></header>
  <main>${screens.map((s) => html[s.id]).join("\n")}
  </main>${nav}
<script>
  // Bildschirme wechseln
  function zeigeScreen(id) {
    document.querySelectorAll(".screen").forEach(function (s) { s.classList.toggle("aktiv", s.id === id); });
    document.querySelectorAll(".leiste button").forEach(function (b) { b.classList.toggle("aktiv", b.dataset.ziel === id); });
  }
  document.querySelectorAll(".leiste button").forEach(function (b) { b.onclick = function () { zeigeScreen(b.dataset.ziel); }; });
  zeigeScreen(${js(screens[0]?.id ?? "chat")});
${screens.map((s) => skript[s.id]).filter(Boolean).join("\n")}
</script>
</body>
</html>
`;
}
