// DIE ABSAGE DES IMPORTS, wenn die Datei kein Agent ist (Stück 6, Punkt 8; Owner 4.11.: „[Zitat entfernt]“).
// Eine Person, die eine fremde AGENTS.md hat, zieht sie in den Chat des Super FleetBot; er richtet daraus ihren Agenten ein. Kein zweites Dateiformat: der Import liest nur
// Setup-Dateien, und die Absage nennt den Weg für eine Markdown-Datei. Rein, ohne DOM. Das Fenster deckt den Chat zu, also sagt sie auch, wie es einen Super FleetBot gibt, wenn noch keiner läuft (Prüfung Stück 6, D2).
export const absageKeinAgent = (dateiname: string): string =>
  /\.(md|markdown)$/i.test(dateiname)
    ? `${dateiname} is not an agent file. Drop it into the chat of your Super FleetBot instead: it sets up an agent from it. None running yet? Start it from this menu (Super FleetBot → Start), then drop the file into its chat.`
    : `${dateiname} is not an agent file (no JSON).`;
