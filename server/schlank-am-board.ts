// EIN SCHLANKER START AM BOARD (Richtung Schritt 3: ein Start trägt, was der Sitz braucht, und nichts sonst). Eine neue freie Session aus dem
// Startfenster lässt nur totes Gewicht weg: die eingebauten Werkzeuge, die kein Sitz benutzt (sie startet mit der Liste der bauenden Sitze,
// .fleet/sitz-werkzeuge.json, ohne Artifact und Co.), und die Fach-Packs, die ein Ort ohne Wahl mitgibt (nur der Platz der Person,
// working-with-the-owner, bleibt, im Wortlaut). Fleets Subagenten, die Plugins und die MCP-Server der Person bleiben, wie sie sind.
// Das Fenster schickt dafür an seine Türen (Vorschau, Ordner, Branch) `schlank: true`; je Teil gilt, was der Body selbst nennt, und ohne das
// Feld bleibt jede Tür, wie sie war: gespeicherte Agenten, Konstellationen, Rollen, Lanes und Sitze, die ein Sitz öffnet. Nur Claude Code. Rein.
import { PLATZ_DER_PERSON_ID } from "./eigene-packs";
import type { BibliothekWahl, PackWeg } from "./sitz-wissen";

/** Das Feld an der Tür: fehlt es oder ist es false, gilt der Start von bisher. */
export function schlankDerTuer(v: unknown): { ok: true; an: boolean } | { ok: false; error: string } {
  if (v === undefined || v === null || v === false) return { ok: true, an: false };
  return v === true ? { ok: true, an: true } : { ok: false, error: "schlank must be true or false" };
}

/** Die Werkzeuge eines schlanken Starts: die Liste, die der Body nennt (`roh`, wie er kam), sonst die der bauenden Sitze (`bau`). */
export const schlankeTools = (an: boolean, roh: unknown, bau: readonly string[] | null): unknown =>
  an && (roh === undefined || roh === null) && bau ? [...bau] : roh;

/** Die Bibliothek eines schlanken Starts, wo der Body keine nennt (`roh`) und der Ort sie gäbe (`ortGibt`): nur der Platz der Person, im Wortlaut. */
export function schlankeBibliothek<B extends { wahl: BibliothekWahl | null; genannt: Readonly<Record<string, PackWeg>> }>(an: boolean, roh: unknown, bib: B,
  ortGibt: boolean): B {
  if (!an || roh !== undefined || !ortGibt) return bib;
  return { ...bib, wahl: [PLATZ_DER_PERSON_ID], genannt: { ...bib.genannt, [PLATZ_DER_PERSON_ID]: "start" } };
}
