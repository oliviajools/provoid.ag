import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  // Für Docker auf Hetzner: BUILD_STANDALONE=1 erzeugt einen schlanken Build. Auf Vercel nicht nötig.
  output: process.env.BUILD_STANDALONE === "1" ? "standalone" : undefined,
  poweredByHeader: false,
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // Service Worker für Push-Benachrichtigungen: immer die neueste Fassung laden
      { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache, no-store, must-revalidate" }] },
    ];
  },
  // Präsentation Investment-AG (statische Datei in public/investment)
  async rewrites() {
    return [
      { source: "/investment", destination: "/investment/index.html" },
      { source: "/fonds-einfuehrung", destination: "/fonds-einfuehrung/index.html" },
      { source: "/zukunft-arbeit-ich", destination: "/zukunft-arbeit-ich/index.html" },
    ];
  },
};

export default nextConfig;
