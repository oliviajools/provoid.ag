import { createElement as h } from "react";
import { ImageResponse } from "next/og";
import { json } from "@/lib/live-api";
import { projektPerSlug, zaehleOeffentlich, TAGESLIMIT_OEFFENTLICH, APPS_HOST, type Projekt } from "@/lib/werkstatt";
import { leseNachrichten, streamKi } from "@/lib/werkstatt-ki";
import { verpackeApp } from "@/lib/app-host";
import { sauberesDesign } from "@/lib/app-vorlagen";

/*
 * Die fertigen Apps der Werkstatt auf apps.provoid.de/<adresse>/ (die Middleware leitet dorthin um).
 * Eigene Herkunft: Der Code der Teilnehmenden kommt so nie an die Logins von ag.provoid.de.
 * Nur freigegebene Apps sind erreichbar.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const CSP = [
  "default-src 'self'", "script-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:", "media-src 'self' data: blob: https:", "font-src 'self' data:",
  "connect-src 'self'", "frame-src 'none'", "object-src 'none'", "base-uri 'none'", "form-action 'self'",
].join("; ");

function nichtDa(text = "Diese App gibt es nicht oder sie ist noch nicht freigegeben.") {
  return new Response(`<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>KI-AG Apps</title></head>
<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#0c0a33;color:#fff;font:18px/1.5 system-ui,sans-serif;text-align:center;padding:24px">
<div><p style="font-size:48px;margin:0">🔒</p><p>${text}</p><p style="color:#a9a6c9;font-size:15px">KI-AG von PROVOID</p></div></body></html>`,
    { status: 404, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}

async function live(slug: string): Promise<Projekt | null> {
  const p = await projektPerSlug(slug);
  return p && p.status === "live" && p.app_html ? p : null;
}

function icon(p: Projekt, groesse: number, rand: boolean) {
  const d = sauberesDesign(p.app_design, p.name);
  return new ImageResponse(
    h("div", { style: { width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", background: d.farbe } },
      h("div", { style: { fontSize: Math.round(groesse * (rand ? 0.5 : 0.62)), display: "flex" } }, d.icon)),
    { width: groesse, height: groesse, emoji: "twemoji", headers: { "cache-control": "public, max-age=3600" } },
  );
}

export async function GET(_req: Request, { params }: { params: Promise<{ slug: string; rest?: string[] }> }) {
  const { slug, rest = [] } = await params;
  const datei = rest.join("/");
  const p = await live(slug);
  if (!p) return nichtDa();
  const d = sauberesDesign(p.app_design, p.name);

  if (datei === "") {
    const html = verpackeApp(p.app_html!, { modus: "direkt", slug: p.slug, name: d.titel, farbe: d.farbe, api: `/${p.slug}/api/ki` });
    return new Response(html, { headers: {
      "content-type": "text/html; charset=utf-8", "cache-control": "no-cache", "content-security-policy": CSP,
    } });
  }
  if (datei === "manifest.webmanifest") {
    return Response.json({
      name: d.titel, short_name: d.titel.slice(0, 12), description: p.pitch.slice(0, 200), lang: "de",
      start_url: `/${p.slug}/`, scope: `/${p.slug}/`, id: `/${p.slug}/`, display: "standalone",
      background_color: d.modus === "hell" ? "#f6f5fb" : "#0f0d1f", theme_color: d.farbe,
      icons: [
        { src: `/${p.slug}/icon-192.png`, sizes: "192x192", type: "image/png" },
        { src: `/${p.slug}/icon-512.png`, sizes: "512x512", type: "image/png", purpose: "any" },
        { src: `/${p.slug}/icon-maskable.png`, sizes: "512x512", type: "image/png", purpose: "maskable" },
      ],
    }, { headers: { "content-type": "application/manifest+json", "cache-control": "no-cache" } });
  }
  if (datei === "icon-192.png") return icon(p, 192, false);
  if (datei === "icon-512.png") return icon(p, 512, false);
  if (datei === "icon-maskable.png") return icon(p, 512, true);
  if (datei === "apple-touch-icon.png") return icon(p, 180, false);
  if (datei === "sw.js") {
    // Minimaler Service Worker: macht die App installierbar, lädt aber immer frisch aus dem Netz
    return new Response(`self.addEventListener("install",function(){self.skipWaiting()});
self.addEventListener("activate",function(e){e.waitUntil(self.clients.claim())});
self.addEventListener("fetch",function(){});`, { headers: { "content-type": "text/javascript", "cache-control": "no-cache", "service-worker-allowed": `/${p.slug}/` } });
  }
  return nichtDa("Diese Seite gibt es in der App nicht.");
}

export async function POST(req: Request, { params }: { params: Promise<{ slug: string; rest?: string[] }> }) {
  const { slug, rest = [] } = await params;
  if (rest.join("/") !== "api/ki") return json({ error: "Nicht gefunden." }, 404);
  const origin = req.headers.get("origin");
  if (origin) {
    let oh = "?"; try { oh = new URL(origin).host; } catch { /* ungültig */ }
    if (oh !== APPS_HOST && oh !== (req.headers.get("x-forwarded-host") ?? req.headers.get("host"))) return json({ error: "Nicht erlaubt." }, 403);
  }
  const p = await live(slug);
  if (!p) return json({ error: "Diese App ist gerade nicht online." }, 404);
  if (!process.env.ANTHROPIC_API_KEY) return json({ error: "Der KI-Dienst ist noch nicht eingerichtet." }, 503);
  const messages = await leseNachrichten(req);
  if (messages instanceof Response) return messages;
  const n = await zaehleOeffentlich(p.id);
  if (n === null) return json({ error: `${p.name} hat für heute genug geredet. Morgen geht es weiter.` }, 429);
  return streamKi(p, messages, Math.max(0, TAGESLIMIT_OEFFENTLICH - n));
}
