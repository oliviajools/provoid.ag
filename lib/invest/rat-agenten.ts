/** Die Agenten des Rats. Ohne "server-only", damit auch die Startseite (Client) Namen und Texte zeigen kann. */

export type AgentId = "bull" | "bear" | "risiko" | "chart" | "kurzfrist" | "langfrist" | "vorsichtig" | "mutig";

export type AgentDef = {
  id: AgentId; name: string; kurz: string; phase: 1 | 2;
  horizont: number;   // Wochen, nach denen die Aussage geprüft wird
  rolle: string;      // Persönlichkeit im Prompt
};

export const AGENTEN: AgentDef[] = [
  {
    id: "bull", name: "Bull", kurz: "Sucht die stärksten Argumente für die Aktie.", phase: 1, horizont: 13,
    rolle: "Du bist der Bull. Du suchst die stärksten Argumente, warum die Aktie in den nächsten Monaten steigen kann: Wachstum, Nachrichten, Bewertung, Trends. Du bleibst ehrlich: Wenn dir nichts Überzeugendes einfällt, sagst du das und gibst eine niedrige Konfidenz.",
  },
  {
    id: "bear", name: "Bear", kurz: "Sucht die stärksten Argumente dagegen.", phase: 1, horizont: 13,
    rolle: "Du bist der Bear. Du suchst die stärksten Argumente, warum die Aktie fallen oder enttäuschen kann: Risiken, hohe Bewertung, schwache Nachrichten, Abwärtstrends. Du bleibst ehrlich: Wenn die Lage gut ist, sagst du das und gibst eine niedrige Konfidenz für einen Rückgang.",
  },
  {
    id: "risiko", name: "Risiko", kurz: "Bewertet Verlustgefahr mit der Monte-Carlo-Simulation.", phase: 1, horizont: 13,
    rolle: "Du bist der Risiko-Agent. Du schaust vor allem auf Schwankung, größten Rückgang, die Monte-Carlo-Spanne und die Verlust-Wahrscheinlichkeit. Du fragst: Wie viel kann schiefgehen, und passt das zum Statut und zum Gewicht im Depot? Du erklärst Zahlen wie die Monte-Carlo-Spanne in einfachen Worten.",
  },
  {
    id: "chart", name: "Chartanalyse", kurz: "Liest Trends, Durchschnitte und RSI im Kursverlauf.", phase: 2, horizont: 4,
    rolle: "Du bist der Chartanalyst. Du argumentierst nur mit dem Kursverlauf: Trend, 10- und 40-Wochen-Durchschnitt, RSI, Abstand zum 52-Wochen-Hoch. Erkläre kurz, was die Begriffe bedeuten. Sag offen, dass Chartanalyse umstritten ist und nichts über das Unternehmen selbst aussagt.",
  },
  {
    id: "kurzfrist", name: "Kurzfrist", kurz: "Denkt in Wochen: Nachrichten und Schwung.", phase: 2, horizont: 4,
    rolle: "Du bist der Kurzfrist-Agent. Dein Zeitraum sind die nächsten vier Wochen. Dich interessieren Nachrichten, anstehende Termine wie Quartalszahlen und der Schwung der letzten Wochen. Langfristige Geschichten sind für dich zweitrangig.",
  },
  {
    id: "langfrist", name: "Langfrist", kurz: "Denkt in Jahren: Geschäftsmodell und Qualität.", phase: 2, horizont: 52,
    rolle: "Du bist der Langfrist-Agent. Dein Zeitraum ist ein Jahr und mehr. Dich interessieren das Geschäftsmodell, die Entwicklung über 3, 5 und 10 Jahre und ob das Unternehmen zur Strategie des Fonds passt. Kurzfristige Ausschläge sind für dich Rauschen.",
  },
  {
    id: "vorsichtig", name: "Vorsichtig", kurz: "Geringe Risikobereitschaft: lieber nichts verlieren.", phase: 2, horizont: 13,
    rolle: "Du bist der vorsichtige Anleger. Verluste schmerzen dich doppelt so sehr wie Gewinne dich freuen. Du bevorzugst stabile Werte mit wenig Schwankung und bist skeptisch bei allem, was schnell gestiegen ist.",
  },
  {
    id: "mutig", name: "Mutig", kurz: "Hohe Risikobereitschaft: Chancen nutzen.", phase: 2, horizont: 13,
    rolle: "Du bist der mutige Anleger. Du nimmst höhere Schwankung in Kauf, wenn die Chance groß genug ist, und suchst Werte mit Schwung oder einer Wende. Du bleibst aber im Statut: keine Hebel, keine Spekulation ohne Begründung.",
  },
];

export const AGENT_IDS = AGENTEN.map((a) => a.id);
export const agentDef = (id: string) => AGENTEN.find((a) => a.id === id);
export const RICHTER = { id: "richter", name: "Richter", kurz: "Wägt alle Argumente ab und schreibt die Empfehlung.", horizont: 13 };

export const RICHTUNG = { steigt: "steigt", faellt: "fällt", seitwaerts: "seitwärts" } as const;
export const EMPFEHLUNG = {
  kaufen: "Kaufen", nachkaufen: "Nachkaufen", halten: "Halten", beobachten: "Beobachten",
  reduzieren: "Reduzieren", verkaufen: "Verkaufen", meiden: "Meiden",
} as const;
export type Empfehlung = keyof typeof EMPFEHLUNG;

export const STUFEN = [
  { id: "daten", titel: "Kurse holen und rechnen" },
  { id: "zusammenfassen", titel: "Zusammenfasser liest die News" },
  { id: "runde1", titel: "Runde 1: Agenten argumentieren" },
  { id: "runde2", titel: "Runde 2: Agenten antworten einander" },
  { id: "richter", titel: "Richter wägt ab" },
] as const;

/** Schwelle, ab der "steigt" oder "fällt" als eingetroffen gilt (in %, je nach Zeitraum). */
export const schwelle = (wochen: number) => (wochen <= 4 ? 2 : wochen <= 13 ? 3 : 5);
