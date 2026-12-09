/** Übersetzt eine Fehlerantwort der Claude-API in eine verständliche Meldung. */
export function kiFehlerText(status: number, body: string): string {
  let msg = "";
  try { msg = (JSON.parse(body) as { error?: { message?: string } }).error?.message ?? ""; } catch { msg = body; }
  const m = msg.toLowerCase();
  if (status === 401) return "Der API-Schlüssel für den KI-Dienst ist ungültig (ANTHROPIC_API_KEY in Vercel prüfen).";
  if (m.includes("credit balance")) return "Das Guthaben beim KI-Dienst ist aufgebraucht. In der Anthropic-Konsole unter Billing aufladen.";
  if (m.includes("web search") || m.includes("web_search")) return "Die Websuche ist im Anthropic-Konto nicht freigeschaltet. In der Anthropic-Konsole in den Einstellungen die Websuche erlauben.";
  if (m.includes("model")) return `Das KI-Modell ist nicht verfügbar (FONDS_MODEL prüfen): ${msg.slice(0, 140)}`;
  if (status === 429) return "Der KI-Dienst ist gerade ausgelastet oder das Limit ist erreicht. In ein paar Minuten noch einmal versuchen.";
  return `Der KI-Dienst hat abgelehnt (Status ${status})${msg ? `: ${msg.slice(0, 160)}` : "."}`;
}

/** Ist das ein Fehler, bei dem ein zweiter Versuch ohne Websuche helfen kann? */
export function websucheGesperrt(status: number, body: string): boolean {
  const m = body.toLowerCase();
  return status === 400 && (m.includes("web search") || m.includes("web_search"));
}
