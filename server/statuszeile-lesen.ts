// DIE STATUSZEILE, DIE EIN SITZ OHNE FLEET BEKÄME: gelesen aus den Einstellungen, die Claude Code für ihn liest, lokal vor Projekt vor Nutzer.
// Nur lesend (e2e/pins.ts hält das): Fleet schreibt keine Einstellungen; Fleets Statuszeile (server/kosten-zeile.ts) ruft die gefundene
// danach auf, und die Fassung (server.ts#statuszeileText) zeigt sie.
import { readFileSync } from "node:fs";
import { join } from "node:path";

type Statuszeile = { type?: unknown; command?: unknown };

const liesStatuszeile = (datei: string): Statuszeile | null => {
  try {
    const d = JSON.parse(readFileSync(datei, "utf8")) as { statusLine?: Statuszeile };
    return d && typeof d === "object" && d.statusLine && typeof d.statusLine === "object" ? d.statusLine : null;
  } catch { return null; }
};

/** Die erste Schicht aus lokal, Projekt, Nutzer, die eine Statuszeile setzt, entscheidet: ihr Befehl, oder null, wenn sie keinen trägt (dann zeigt
 *  Claude Code keine). Fleets eigene zählt nicht. `projekt`: der Ordner, in dem Claude Code gestartet wurde (workspace.project_dir). */
export function verketteteStatuszeile(projekt: string | null, konfig: string, eigenesSkript: string): string | null {
  const schichten = [
    ...(projekt ? [join(projekt, ".claude", "settings.local.json"), join(projekt, ".claude", "settings.json")] : []),
    join(konfig, "settings.json"),
  ];
  for (const datei of schichten) {
    const z = liesStatuszeile(datei);
    if (!z) continue;
    if (z.type !== "command" || typeof z.command !== "string" || !z.command.trim()) return null;
    if (z.command.includes(eigenesSkript)) return null;
    return z.command;
  }
  return null;
}
