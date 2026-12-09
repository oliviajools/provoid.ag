import type { MetadataRoute } from "next";

/** Damit sich die Plattform zum Home-Bildschirm hinzufügen lässt (nötig für Push auf dem iPhone). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "KI-AG · PROVOID",
    short_name: "KI-AG",
    description: "Die Plattform der KI-AG von PROVOID",
    start_url: "/start",
    scope: "/",
    display: "standalone",
    background_color: "#0B0A2E",
    theme_color: "#0B0A2E",
    lang: "de",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
