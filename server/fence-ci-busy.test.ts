// DER ZAUN SIEHT DIE CI-MARKEN NUR LESEND (dritte Aussage des Auftrags): der bwrap-Bau bindet den
// busy-Ordner nur mit --ro-bind an den festen Pfad CI_BUSY_MOUNT (und lässt den äußeren Shell-Schritt
// den Ordner machen), der SBPL-Bau öffnet ihn nur lesend hinter der sonst geschlossenen home. Ohne
// das Feld bleiben Profil und Argumentliste Byte für Byte, was sie waren — die Hausregel für jede
// Zaunerweiterung, an der e2e/pins.ts die Bestände prüft.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CI_BUSY_MOUNT, piZaiBwrapArgs, piZaiFenceProfile, type PiZaiFenceInput } from "../server/pi-zai-fence";

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const fixture = (): { input: PiZaiFenceInput; busy: string } => {
  // der Wurzelname trägt "cimark", nicht "busy": die Assertions unten zählen Treffer auf den genauen
  // Marker-Pfad, und ein Pfadfragment wie "fence-ci-busy-…" würde in die home-Regeln mit hineinlaufen
  const root = mkdtempSync(join(tmpdir(), "fence-cimark-")); dirs.push(root);
  const busy = join(root, "busy");
  const input: PiZaiFenceInput = {
    home: root, fleetDir: join(root, "fleet"), agentDir: join(root, "agent"), keyFile: join(root, "agent", "key"),
    cwd: join(root, "tree"), tmuxDir: join(root, "tmux"), sockets: ["anderer-sock"],
    denyRoots: [join(root, "privat")], tmpRoots: [join(root, "tmp")], ownTmp: join(root, "own"),
    suiteLock: join(root, "suite.lock"), toolRoots: [join(root, "tools")], git: null,
    ciBusyDir: busy,
  };
  return { input, busy };
};

describe("der bwrap-Zaun bindet die CI-Marken nur lesend", () => {
  test("bind an CI_BUSY_MOUNT, Ordner im mkdirs, kein Schreibrecht", () => {
    const { input, busy } = fixture();
    const bw = piZaiBwrapArgs(input)!;
    expect(bw).not.toBeNull();
    // irgendein --ro-bind für den busy-Ordner: Quelle der echte Pfad, Ziel der feste Mount
    const ro: string[][] = [];
    for (let k = 0; k < bw.args.length - 2; k++)
      if (bw.args[k] === "--ro-bind") ro.push(bw.args.slice(k + 1, k + 3));
    expect(ro).toContainEqual([busy, CI_BUSY_MOUNT]);
    expect(bw.mkdirs).toContain(busy);
    // NUR lesend: kein rw-bind nennt den Mount oder den Ordner
    for (let k = 0; k < bw.args.length - 2; k++)
      if (bw.args[k] === "--bind") {
        expect(bw.args.slice(k + 1, k + 3)).not.toContain(CI_BUSY_MOUNT);
        expect(bw.args.slice(k + 1, k + 3)).not.toContain(busy);
      }
  });
  test("ohne das Feld: Byte für Byte der Bau von vorher", () => {
    const { input, busy } = fixture();
    const baseline = piZaiBwrapArgs({ ...input, ciBusyDir: undefined })!;
    const mit = piZaiBwrapArgs(input)!;
    // das eine --ro-bind kommt hinzu, sonst nichts: nimm die drei Argumente heraus, der Rest ist der alte Bau
    const k = mit.args.indexOf(busy) - 1;
    expect(mit.args[k]).toBe("--ro-bind");
    const rest = [...mit.args.slice(0, k), ...mit.args.slice(k + 3)];
    expect(rest).toEqual(baseline.args);
    expect(mit.mkdirs.filter((d) => d !== busy)).toEqual(baseline.mkdirs);
    expect(baseline.args.join(" ")).not.toContain(CI_BUSY_MOUNT);
  });
  test("ein Pfad mit Quote baut keinen Zaun", () => {
    const { input } = fixture();
    expect(piZaiBwrapArgs({ ...input, ciBusyDir: `${input.cwd}/x'y` })).toBeNull();
    expect(piZaiFenceProfile({ ...input, ciBusyDir: `${input.cwd}/x'y` })).toBeNull();
  });
  test("ein Symlink am busy-Pfad wird nicht gebunden — ein Bind folgte seinem Ziel (keine Maske greift dort)", () => {
    const { input, busy } = fixture();
    symlinkSync(join(input.home, "geheim"), busy); // die Art genügt; das Ziel muss nicht existieren
    const bw = piZaiBwrapArgs(input)!;
    expect(bw).not.toBeNull(); // der Zaun bleibt stehen, nur die Bindung fällt weg
    expect(bw.args).not.toContain(busy);
    expect(bw.args).not.toContain(CI_BUSY_MOUNT);
    expect(bw.mkdirs).not.toContain(busy);
  });
  test("eine Datei statt eines Ordners am busy-Pfad wird auch nicht gebunden", () => {
    const { input, busy } = fixture();
    writeFileSync(busy, "kein ordner\n");
    const bw = piZaiBwrapArgs(input)!;
    expect(bw).not.toBeNull();
    expect(bw.args).not.toContain(busy);
    expect(bw.args).not.toContain(CI_BUSY_MOUNT);
    expect(bw.mkdirs).not.toContain(busy);
  });
});

describe("das SBPL-Profil öffnet die CI-Marken nur lesend", () => {
  test("allow mit allen Lesen und keinem Schreiben, genau für den Ordner", () => {
    const { input, busy } = fixture();
    const prof = piZaiFenceProfile(input)!;
    expect(prof).not.toBeNull();
    const sub = `(subpath "${busy}")`;
    // genau EINmal genannt, und zwar in der lesenden Regel: kein Schreiben kennt den Ordner
    expect(prof.split(sub).length - 1).toBe(1);
    expect(prof).toContain(`(allow file-read-data file-read-metadata file-read-xattr ${sub})`);
  });
  test("ohne das Feld: Byte für Byte das Profil von vorher", () => {
    const { input, busy } = fixture();
    const ohne = piZaiFenceProfile({ ...input, ciBusyDir: null })!;
    const mit = piZaiFenceProfile(input)!;
    const allow = `(allow file-read-data file-read-metadata file-read-xattr (subpath "${busy}"))`;
    // das eine allow kommt hinzu, sonst nichts: das Profil mit Feld ist das alte, an einer Stelle um diesen Ausdruck länger
    expect(mit.replace(allow, "")).toBe(ohne);
  });
});
