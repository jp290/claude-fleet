// DER MODUS, IN DEM EIN SITZ WIRKLICH LÄUFT, WIE DIE TÜREN IHN LESEN (Richtung Schritt 4, Mängel 107): nicht der Stempel seines Starts
// allein. Fleet hält den Modus fest, den es gesetzt hat (die Wahl an der Tür, sonst der der Rolle beim Start); Claude Code schreibt je Zug
// eine `{"type":"permission-mode"}`-Zeile in das Transkript, auch nach einem Shift+Tab. Das Transkript liegt aber in Reichweite der Shell
// des Sitzes, er könnte sich eine Zeile anhängen (Orchestratorin 8.11.): darum ENGT das Transkript nur ein, nie weiter. Eine Weitung gilt
// nur über eine Tür, die Fleet der Person zuschreibt — sie ändert den festgehaltenen Modus. laufModus ist rein; die Datei liest
// letzterModusInDatei, wenn die jüngste Modus-Zeile hinter dem Fenster liegt, das der Kontextleser liest (Prüfer Runde 2 D1).
import { closeSync, openSync, readSync, statSync } from "node:fs";
import { MODUS_RANG } from "./eigenes-setup";

const STUECK = 1024 * 1024;
/** Die jüngste `permission-mode`-Zeile der Datei hinter dem Byte `bis` (dort beginnt eine Zeile: die Größe beim letzten Lesen), rückwärts in
 *  Stücken von 1 MiB; `modus` null = keine dort. `groesse` ist das nächste `bis`. Ein langer Zug ohne Moduswechsel schiebt die Zeile aus dem
 *  Fenster des Kontextlesers (512 KiB), und ohne sie gälte wieder der weitere, festgehaltene Modus. */
export function letzterModusInDatei(file: string, bis = 0): { modus: string | null; groesse: number } {
  let fd: number;
  try { fd = openSync(file, "r"); } catch { return { modus: null, groesse: bis }; }
  try {
    const groesse = statSync(file).size;
    if (groesse < bis) bis = 0; // eine kürzere Datei ist eine andere: von vorn
    let ende = groesse, rest = "";
    while (ende > bis) {
      const von = Math.max(bis, ende - STUECK);
      const buf = Buffer.alloc(ende - von);
      readSync(fd, buf, 0, buf.length, von);
      const zeilen = (buf.toString("utf8") + rest).split("\n");
      // die erste Zeile kann mitten im Stück beginnen: sie wartet auf das Stück davor
      rest = von > bis ? zeilen.shift() ?? "" : "";
      for (let i = zeilen.length - 1; i >= 0; i--) {
        if (!zeilen[i]!.includes('"type":"permission-mode"')) continue;
        try {
          const m = JSON.parse(zeilen[i]!) as { type?: unknown; permissionMode?: unknown };
          if (m.type === "permission-mode" && typeof m.permissionMode === "string") return { modus: m.permissionMode, groesse };
        } catch { /* eine abgeschnittene Zeile entscheidet nichts */ }
      }
      ende = von;
    }
    return { modus: null, groesse };
  } finally { closeSync(fd); }
}

// Claude Codes Namen im Transkript; "default" ist das, was Fleet „manual“ nennt
const AUS_DEM_TRANSKRIPT: Readonly<Record<string, string>> = { default: "manual" };
const rang = (m: string): number => MODUS_RANG.findIndex((x) => x === m);

/** Der engere von festgehaltenem und gelesenem Modus. `null` festgehalten = kein Claude-Modus (ein anderer Harness): bleibt null.
 *  Kein Transkript-Modus (vor dem ersten Zug) = der festgehaltene, der dann noch stimmt. Ein Name, den Fleet nicht kennt, zählt
 *  als der engste. */
export function laufModus(festgehalten: string | null, transkript: string | null | undefined): string | null {
  if (festgehalten === null) return null;
  if (!transkript) return festgehalten;
  const gelesen = AUS_DEM_TRANSKRIPT[transkript] ?? transkript;
  if (rang(gelesen) < 0) return MODUS_RANG[0]!;
  if (rang(festgehalten) < 0) return gelesen;
  return rang(gelesen) < rang(festgehalten) ? gelesen : festgehalten;
}
