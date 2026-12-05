// DIE KETTE EINES CLAUDE-TRANSKRIPTS VOR DEM FORTSETZEN (Strang AO, docs/messungen/2026-12-03-resume-luecke.md).
//
// Claude Code 2.1.292 bis 2.1.325 schrieb Einträge, deren `parentUuid` auf eine Nachricht zeigt, die nie in die Datei kam; ein Nachzügler in
// 2.1.329, seit 2.1.330 keiner (Zählung je Version in der Messnotiz). Fortsetzungen bis 2.1.316 luden solche Gespräche trotzdem ganz. 2.1.336 baut die
// Kette vom letzten Eintrag rückwärts und hört an einem Nutzer- oder Antwort-Eintrag ohne Vorgänger auf: geladen wird nur, was danach
// kommt, und die Pane sagt „Earlier messages in this session weren't loaded“ (gemessen an einem synthetischen Transkript, interaktiv wie
// in Fleets Pane). Ein Sitz mit einem alten Gespräch, den Fleet mit `--resume` wiederbringt, verlöre so still alles vor der Lücke.
//
// Die Heilung hängt jeden solchen Eintrag an den letzten Eintrag mit `uuid` davor, in der Reihenfolge der Datei, wie die Nachfolge-Probe
// es an ihren Kopien tut (tools/nachfolge-probe.ts#kopieBis). Jede andere Zeile bleibt Byte für Byte, auch eine mit ungültigem UTF-8 oder
// einem `\r` am Ende. Fleet schreibt sonst nie in ein Transkript; hier nur, wenn kein Prozess es mehr schreibt (die Pane ist weg,
// server.ts#ensureSlot startet sie gleich mit `--resume`), und nur, wenn die alte Datei als Sicherung daneben steht.
import { existsSync } from "node:fs";
import { link, open, readFile, rename, rm, stat } from "node:fs/promises";

/** Rein: welche Zeilen sich ändern. Jeder Eintrag (außer Sidechains) mit einem Vorgänger, der in der Datei nicht steht, hängt am letzten
 *  Eintrag mit `uuid` davor; ein Eintrag ohne solchen Vorgänger davor bleibt, wie er ist. Ein `\r` am Zeilenende bleibt stehen. */
export function ketteReparaturen(zeilen: readonly string[]): Map<number, string> {
  const eintraege = zeilen.map((roh): Record<string, unknown> | null => {
    if (!roh.includes("\"uuid\"")) return null;
    try {
      const e: unknown = JSON.parse(roh);
      return e && typeof e === "object" && !Array.isArray(e) ? e as Record<string, unknown> : null;
    } catch { return null; }
  });
  const da = new Set<string>();
  for (const e of eintraege) if (e && typeof e.uuid === "string") da.add(e.uuid);
  const neu = new Map<number, string>();
  let letzte: string | null = null;
  eintraege.forEach((e, i) => {
    if (!e || typeof e.uuid !== "string" || e.isSidechain === true) return;
    if (typeof e.parentUuid === "string" && !da.has(e.parentUuid) && letzte !== null) {
      neu.set(i, JSON.stringify({ ...e, parentUuid: letzte }) + (zeilen[i]!.endsWith("\r") ? "\r" : ""));
    }
    letzte = e.uuid;
  });
  return neu;
}

/** Rein: das Transkript als Text, mit geheilter Kette (siehe ketteReparaturen). */
export function ketteHeilen(jsonl: string): { text: string; repariert: number } {
  const zeilen = jsonl.split("\n");
  const neu = ketteReparaturen(zeilen);
  return { text: zeilen.map((roh, i) => neu.get(i) ?? roh).join("\n"), repariert: neu.size };
}

/** Die Bytes des Transkripts mit geheilter Kette: nur die reparierten Zeilen sind neu, jede andere bleibt, wie sie in der Datei steht. */
function bytesHeilen(roh: Buffer): { bytes: Buffer; repariert: number } {
  const stuecke: Buffer[] = [];
  for (let von = 0; ;) {
    const bis = roh.indexOf(0x0a, von);
    stuecke.push(roh.subarray(von, bis < 0 ? roh.length : bis));
    if (bis < 0) break;
    von = bis + 1;
  }
  const neu = ketteReparaturen(stuecke.map((b) => b.toString("utf8")));
  if (neu.size === 0) return { bytes: roh, repariert: 0 };
  const aus: Buffer[] = [];
  stuecke.forEach((b, i) => {
    if (i > 0) aus.push(Buffer.from("\n"));
    const zeile = neu.get(i);
    aus.push(zeile === undefined ? b : Buffer.from(zeile, "utf8"));
  });
  return { bytes: Buffer.concat(aus), repariert: neu.size };
}

export type KettenHeilung =
  | { readonly art: "heil" }
  | { readonly art: "geheilt"; readonly repariert: number; readonly sicherung: string }
  | { readonly art: "uebersprungen"; readonly grund: string };

/** Die Datei vor dem Fortsetzen: unverändert, wenn ihre Kette heil ist; sonst die geheilte Fassung über eine Zwischendatei an ihren Platz.
 *  Die Sicherung (`<datei>.vor-kettenheilung`; Claude Code liest nur `*.jsonl` als Gespräch) ist ein zweiter Name für die alte Datei
 *  selbst (Hardlink): sie kann nicht halb kopiert sein, und was jemand bis zum Ersetzen noch anhängt, steht in ihr. Hat sich die Datei
 *  zwischen Lesen und Ersetzen verändert, schreibt gerade jemand: dann bleibt sie, wie sie ist. Scheitert ein Schritt, bleibt die Datei
 *  unberührt und keine Sicherung oder Zwischendatei liegen. Wirft nie. */
export async function heileTranskriptKette(datei: string, jetzt: () => number = Date.now): Promise<KettenHeilung> {
  const zwischen = `${datei}.kettenheilung-${process.pid}-${crypto.randomUUID().slice(0, 8)}`;
  let sicherung: string | null = null;
  try {
    const vorher = await stat(datei);
    const h = bytesHeilen(await readFile(datei));
    if (h.repariert === 0) return { art: "heil" };
    const fh = await open(zwischen, "wx", vorher.mode & 0o777);
    try { await fh.writeFile(h.bytes); await fh.sync(); } finally { await fh.close(); }
    const basis = `${datei}.vor-kettenheilung`;
    const name = existsSync(basis) ? `${basis}-${jetzt()}` : basis;
    await link(datei, name);
    sicherung = name;
    // the last look stands right before the rename, so nothing slow lies between them
    const davor = await stat(datei);
    if (davor.size !== vorher.size || davor.mtimeMs !== vorher.mtimeMs) throw new Error("die Datei wurde während der Heilung geschrieben");
    await rename(zwischen, datei);
    return { art: "geheilt", repariert: h.repariert, sicherung: name };
  } catch (e) {
    // rename is the last step, so here the file is still the old one: the backup is only a second name for it
    await rm(zwischen, { force: true }).catch(() => {});
    if (sicherung !== null) await rm(sicherung, { force: true }).catch(() => {});
    return { art: "uebersprungen", grund: e instanceof Error ? e.message : String(e) };
  }
}
