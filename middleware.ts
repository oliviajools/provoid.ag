import { NextResponse, type NextRequest } from "next/server";

/*
 * Zwei Adressen, eine Anwendung:
 * - ag.provoid.de: die Plattform
 * - apps.provoid.de/<adresse>/: die fertigen Apps der Werkstatt (eigene Herkunft, ohne Login-Cookies der Plattform)
 */
const APPS_HOST = (process.env.APPS_HOST ?? "apps.provoid.de").trim();

export function middleware(req: NextRequest) {
  const host = (req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? "").split(":")[0];
  const { pathname } = req.nextUrl;

  if (host === APPS_HOST) {
    if (pathname === "/") return NextResponse.redirect(new URL(`https://ag.provoid.de/`));
    const m = pathname.match(/^\/([a-z0-9][a-z0-9-]{1,28}[a-z0-9])(\/.*)?$/);
    if (!m) return new NextResponse("Nicht gefunden", { status: 404 });
    // Ohne Schrägstrich am Ende funktionieren die relativen Pfade (Manifest, Icons) nicht
    if (!m[2]) return NextResponse.redirect(new URL(`/${m[1]}/`, req.url), 308);
    const url = req.nextUrl.clone();
    url.pathname = `/app-host/${m[1]}${m[2] === "/" ? "" : m[2]}`;
    return NextResponse.rewrite(url);
  }
  // Auf der Plattform selbst läuft nie Code aus den Apps
  if (pathname.startsWith("/app-host")) return new NextResponse("Nicht gefunden", { status: 404 });
  return NextResponse.next();
}

export const config = {
  // Statische Dateien von Next.js brauchen die Prüfung nicht
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
