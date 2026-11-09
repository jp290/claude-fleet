// DIE REGELDATEIEN EINES NEUEN BRANCHS, WIE SEIN WORKTREE SIE HABEN WIRD (Prüfer 3b, D1; Orchestratorin 00000000). Die Vorschau eines Starts
// auf einem Branch, den es noch nicht gibt, rechnet im Checkout; der Worktree kommt erst mit dem Start und trägt den Baum, von dem er abzweigt,
// plus das, was laneScaffoldFor aus dem Checkout kopiert. Ein Checkout mit einer ungesicherten CLAUDE.md zeigte darum einen Hash, den der
// Start nicht trug, und die Tür lehnte ab. Dieser Leser legt sich für die Regeldateien über die Platte: ein Pfad im Repo liest, was der Baum
// an der Stelle hat; was er nicht hat, gibt es nicht, außer der Start kopiert es (`kopiert`). Ein Pfad außerhalb des Repos geht an die Platte.
// Ein @-Import, der das Repo verlässt, zeigt vom Worktree aus woanders hin als vom Checkout (`@../aussen.md`: <repo>.worktrees/aussen.md):
// importZiel löst ihn vom Ort des Worktrees aus auf.
// Nicht erfasst (die Vorschau liest sie weiter im Checkout): Hooks, Skills und .mcp.json des Baums, und eine CLAUDE.md in <repo>.worktrees/.
import { realpathSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";

export interface RegelLeser {
  /** der Inhalt, null = gibt es im Worktree nicht, undefined = kein Pfad dieses Repos: die Platte entscheidet */
  lies(pfad: string): Buffer | null | undefined;
  /** die Dateien unter einem Ordner (relativ zu ihm, rekursiv), undefined = kein Ordner dieses Repos */
  liste(ordner: string): string[] | undefined;
  /** wohin ein @-Import der Datei `von` im Worktree zeigt (Prüfer 3b, D7): relativ zum Ort der Datei im Worktree, nicht im Checkout. Ein
   *  Ziel im Worktree heißt wieder wie im Repo (lies liest es aus dem Baum), eines außerhalb ist der Pfad, den der Worktree erreicht. */
  importZiel(von: string, spec: string): string;
}

type Git = (args: readonly string[], stdin?: string) => { code: number; out: Buffer };
const gitIn = (root: string): Git => (args, stdin) => {
  const p = Bun.spawnSync(["git", "-C", root, ...args], { stdin: stdin === undefined ? "ignore" : new TextEncoder().encode(stdin), stdout: "pipe", stderr: "ignore" });
  return { code: p.exitCode ?? 1, out: Buffer.from(p.stdout ?? new Uint8Array()) };
};

// was der Lader von Claude Code und Codex im Repo liest (server.ts#nativeLoaderBytes); ein @-Import kommt danach dazu
const REGEL_NAMEN = new Set(["CLAUDE.md", "CLAUDE.local.md", "AGENTS.md", "AGENTS.override.md"]);
const istRegel = (rel: string): boolean => REGEL_NAMEN.has(rel.split("/").at(-1)!) || (rel.startsWith(".claude/") && rel.endsWith(".md"));
const IMPORT = /^@(\S+)\s*$/gm;

// `git cat-file --batch`: je Zeile `<ref>:<pfad>` ein Kopf `<sha> blob <größe>` und der Inhalt
function holeAlle(git: Git, ref: string, rels: readonly string[]): Map<string, Buffer> {
  const m = new Map<string, Buffer>();
  if (!rels.length) return m;
  const r = git(["cat-file", "--batch"], rels.map((rel) => `${ref}:${rel}`).join("\n") + "\n");
  if (r.code !== 0) return m;
  let i = 0;
  for (const rel of rels) {
    const ende = r.out.indexOf(10, i);
    if (ende < 0) break;
    const kopf = r.out.subarray(i, ende).toString("utf8");
    i = ende + 1;
    const groesse = /^\S+ blob (\d+)$/.exec(kopf);
    if (!groesse) continue; // `missing` oder kein blob: nur der Kopf
    const n = Number(groesse[1]);
    m.set(rel, Buffer.from(r.out.subarray(i, i + n)));
    i += n + 1;
  }
  return m;
}

/** Der Leser für einen Worktree aus `ref` im Repo `root`; null, wenn git den Baum nicht nennt (die Vorschau liest dann wie bisher die Platte).
 *  `kopiert`: die Pfade (relativ zum Repo), die der Start aus dem Checkout in den Worktree kopiert (server.ts#laneScaffoldFor).
 *  `worktree`: wo der Worktree stehen wird (server.ts#worktreePathFor); ohne ihn löst ein Import vom Checkout aus auf wie bisher. */
export function regelnAusBasis(rootRoh: string, ref: string, kopiert: ReadonlySet<string> = new Set(), git: Git = gitIn(rootRoh),
  worktree: string | null = null): RegelLeser | null {
  if (ref.startsWith("-")) return null;
  const root = resolve(rootRoh);
  const ls = git(["ls-tree", "-r", "-z", "--name-only", ref]);
  if (ls.code !== 0) return null;
  const im = new Set(ls.out.toString("utf8").split("\0").filter(Boolean));
  const inhalt = holeAlle(git, ref, [...im].filter(istRegel));
  // die @-Importe, so tief wie der Lader geht (fünf), soweit sie im Baum liegen
  let neu = [...inhalt.keys()];
  for (let tiefe = 0; tiefe < 5 && neu.length; tiefe++) {
    const ziele = new Set<string>();
    for (const rel of neu) for (const m of inhalt.get(rel)!.toString("utf8").matchAll(IMPORT)) {
      if (m[1]!.startsWith("~/")) continue;
      const ziel = relative(root, resolve(dirname(resolve(root, rel)), m[1]!));
      if (!ziel.startsWith("..") && im.has(ziel) && !inhalt.has(ziel)) ziele.add(ziel);
    }
    const geholt = holeAlle(git, ref, [...ziele]);
    for (const [rel, b] of geholt) inhalt.set(rel, b);
    neu = [...geholt.keys()];
  }
  // the Fassung reads a folder by its real path (/private/var for /var on macOS), the door by the one it was given: both name this repo
  const wurzeln = [...new Set([root, (() => { try { return realpathSync(root); } catch { return root; } })()])];
  const relVon = (pfad: string): string | null => {
    for (const w of wurzeln) {
      const rel = relative(w, resolve(pfad));
      if (rel !== "" && !rel.startsWith("..") && !rel.startsWith("/")) return rel;
    }
    return null;
  };
  const istWurzel = (pfad: string): boolean => wurzeln.includes(resolve(pfad));
  const wt = worktree === null ? null : resolve(worktree);
  return {
    importZiel(von, spec) {
      const rel = istWurzel(von) ? "" : relVon(von);
      if (wt === null || rel === null || isAbsolute(spec)) return resolve(dirname(von), spec);
      const ziel = resolve(dirname(resolve(wt, rel)), spec), imWt = relative(wt, ziel);
      return imWt === "" || imWt.startsWith("..") || isAbsolute(imWt) ? ziel : resolve(root, imWt);
    },
    lies(pfad) {
      const rel = relVon(pfad);
      if (rel === null) return istWurzel(pfad) ? null : undefined;
      if (kopiert.has(rel)) return undefined;
      const b = inhalt.get(rel);
      if (b) return b;
      if (!im.has(rel)) return null;
      // eine Datei im Baum, die kein Regelname ist und kein Import bis Tiefe fünf: einzeln
      const r = holeAlle(git, ref, [rel]).get(rel) ?? null;
      if (r) inhalt.set(rel, r);
      return r;
    },
    liste(ordner) {
      const rel = istWurzel(ordner) ? "" : relVon(ordner);
      if (rel === null) return undefined;
      const vor = rel ? `${rel}/` : "";
      return [...new Set([...im, ...kopiert])].filter((p) => p.startsWith(vor)).map((p) => p.slice(vor.length)).sort();
    },
  };
}
