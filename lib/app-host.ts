import { SDK_JS } from "./app-sdk";

/**
 * Setzt die Technik in den Code einer Werkstatt-App: provoid.js (KI, Fotos, Speichern) und für die fertige App
 * Manifest und Icons, damit man sie aufs Handy holen kann. Der Code der Teilnehmenden bleibt unverändert.
 */
export function verpackeApp(code: string, o: {
  modus: "bruecke" | "direkt"; slug: string; name: string; farbe: string; api?: string;
}) {
  const cfg = JSON.stringify({ modus: o.modus, slug: o.slug, name: o.name, api: o.api ?? "" }).replace(/</g, "\\u003c");
  const kopf = [
    `<script>window.__PROVOID=${cfg};</script>`,
    `<script>${SDK_JS.replace(/<\/script/gi, "<\\/script")}</script>`,
    o.modus === "direkt" ? [
      `<link rel="manifest" href="/${o.slug}/manifest.webmanifest">`,
      `<link rel="icon" href="/${o.slug}/icon-192.png">`,
      `<link rel="apple-touch-icon" href="/${o.slug}/apple-touch-icon.png">`,
      `<meta name="theme-color" content="${/^#[0-9a-f]{6}$/i.test(o.farbe) ? o.farbe : "#8474F5"}">`,
      `<meta name="apple-mobile-web-app-capable" content="yes">`,
      `<meta name="mobile-web-app-capable" content="yes">`,
      `<meta name="apple-mobile-web-app-title" content="${o.name.replace(/[<>"&]/g, "")}">`,
      `<script>if("serviceWorker" in navigator)navigator.serviceWorker.register("/${o.slug}/sw.js",{scope:"/${o.slug}"}).catch(function(){});</script>`,
    ].join("\n") : "",
  ].filter(Boolean).join("\n");

  let html = code.trim();
  if (!/<html[\s>]/i.test(html)) {
    html = `<!DOCTYPE html>\n<html lang="de">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${o.name.replace(/[<>&]/g, "")}</title>\n</head>\n<body>\n${html}\n</body>\n</html>`;
  }
  const m = html.match(/<head[^>]*>/i);
  if (m && m.index !== undefined) {
    const i = m.index + m[0].length;
    // charset muss ganz vorne stehen, deshalb direkt dahinter einfügen, falls vorhanden
    const cs = html.slice(i).match(/^\s*<meta\s+charset[^>]*>/i);
    const j = cs ? i + cs[0].length : i;
    return html.slice(0, j) + "\n" + kopf + "\n" + html.slice(j);
  }
  return html.replace(/<html[^>]*>/i, (h) => `${h}\n<head>\n${kopf}\n</head>`);
}
