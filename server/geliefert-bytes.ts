// WHAT A SEAT'S LINE HANDS THE MODEL, IN BYTES (Schritt 3, Orchestratorin 7a606cba: the window's start number and the Fassung disagreed —
// a pi builder 24.4 KB in the window, 4.9 KB in the Fassung; a Claude seat in its folder 34.7 KB against 51.5 KB). Who meets it: the
// person who reads one start number before a seat starts. The number now counts what the spawn's line carries (server.ts#spawnZeile):
// the start file in full, Fleet's own text on --append-system-prompt, and one line per skill or subagent its skills folder lists, the
// line the model sees until it opens the file. Claude Code's own appended rows (the list cut and the auto-mode sentence beside it, the habits
// file) stay in Claude Code's part, and the repo's rule files in theirs (src/k15-startzahl.ts); the auto line of a start without a cut has
// no Claude Code row and counts here (server.ts#claudeAppend). Beside the hash, never in it.

export interface GelieferteBytes {
  /** the start file the line names, whole */
  readonly start: number;
  /** Fleet's own text on the line's --append-system-prompt (server rights, rights sentence, Agent-MD, the auto line of a start without a cut),
   *  without Claude Code's rows */
  readonly anhang: number;
  /** the skill list the model sees: `- name: description` per file of the skills folder, as server/sitz-wissen.ts#seatPacks counts it */
  readonly skills: number;
  /** the role card the open types into the pane right after the spawn (server.ts#deliverOrchestratorSpawnCard): an orchestrator whose start
   *  is not in her system prompt (another harness than Claude Code) reads her whole start there. Absent where the open types no card. */
  readonly karte?: number;
}

// a frontmatter value as the skills writers put it: JSON-quoted (server/sitz-skills.ts, server/unteragenten.ts), or bare
const wert = (roh: string): string => {
  const t = roh.trim();
  if (t.startsWith("\"")) { try { const v: unknown = JSON.parse(t); if (typeof v === "string") return v; } catch { /* bare below */ } }
  return t;
};
/** the line per skill file the model reads before it opens one; a file without name and description adds none */
export function skillListeDerDateien(files: readonly { readonly text: string }[]): string {
  const zeilen: string[] = [];
  for (const f of files) {
    const kopf = /^---\n([\s\S]*?)\n---/.exec(f.text)?.[1];
    if (!kopf) continue;
    const feld = (name: string): string | null => {
      const m = new RegExp(`^${name}:(.*)$`, "m").exec(kopf);
      return m ? wert(m[1]!) : null;
    };
    const name = feld("name"), beschreibung = feld("description");
    if (name && beschreibung) zeilen.push(`- ${name}: ${beschreibung}`);
  }
  return zeilen.join("\n");
}

/** `ohneAmEnde`: bytes at the end of the start file that another part of the number counts already (Fleet's habits are Claude Code's row) */
export function gelieferteBytes(o: { readonly startText: string | null; readonly anhang: readonly (string | null)[];
  readonly skillFiles: readonly { readonly text: string }[]; readonly ohneAmEnde?: number; readonly karte?: string | number | null }): GelieferteBytes {
  return { start: o.startText === null ? 0 : Math.max(0, Buffer.byteLength(o.startText) - (o.ohneAmEnde ?? 0)),
    anhang: Buffer.byteLength(o.anhang.filter(Boolean).join("\n\n")),
    skills: Buffer.byteLength(skillListeDerDateien(o.skillFiles)),
    ...(o.karte ? { karte: typeof o.karte === "number" ? o.karte : Buffer.byteLength(o.karte) } : {}) };
}
