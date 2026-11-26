// DER GEZEIGTE HASH IST DER HASH DESSEN, WAS DER SPAWN ÜBERGIBT (Schritt 3, Orchestratorin 255a423e). Wer es trifft: die Person, die vor dem
// Start im Fenster einen Hash sieht, und jeder Leser von Info → Setup danach — der Hash soll heißen „diese Bytes bekommt die Pane“, nicht nur
// „diese Teile hat Fleet gerechnet“. Je Tür (open, self seat, branch, succession, restart, heal, wake, jetzt), auf einem Claude- und einem
// pi-Sitz: die Fassung, die vor dem Spawn gehalten wurde, nennt denselben `geliefert`-Hash, den der Spawn am Slot aufschrieb, und dessen
// `start` ist der sha256 der Datei, die die Zeile wirklich nennt (ein Ersatz-claude und ein Ersatz-pi schreiben ihre Argumente auf).
// Bewegt sich zwischen Halten und Spawn etwas (fassungTestHaken.nachHalten), merkt es jede Tür: Audit, Marke am Slot, neu gehalten.
// Und ohne den Vergleich (fassungTestHaken.ohneVergleich) wird genau diese Prüfung rot.
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { tmuxTestSocket } from "./tmux-testsocket";

const ROOT = join(import.meta.dir, "..");
const TMUX_DIR = dirname(Bun.which("tmux") ?? "/usr/bin/tmux");
const dir = mkdtempSync(join(tmpdir(), "geliefert-tueren-"));
// the goal the open and the self-seat door bring: two short lines, so Claude Code types them unfolded
const ZIEL = "Build the parser.\nbun test green.";
afterAll(() => { if (!process.env.GELIEFERT_KEEP) rmSync(dir, { recursive: true, force: true }); else console.log("kept " + dir); });

interface Lauf {
  door: string; harness: string; status: number; error: string | null; slot: number;
  shown: string | null; held: string | null; heldGeliefert: string | null; spawned: string | null; spawnedStart: string | null;
  argsStart: string | null; bewegt: { gehalten: string | null; fassung?: string; nachStart?: string } | null; audit: number;
  // what the Fassung door says about the move (festgehalten.bewegt): the hash shown before, and whether it moved only after the spawn
  tuer: { gezeigt: string | null; nachStart?: boolean; satz: string } | null;
  // the first section of the running Fassung's „aufgabe“ (maengel 139: the first message as the seat got it)
  aufgabe: string | null;
  // the open door only: the window's start number as the preview named it, and the same bytes read from the stand-in's argv
  zahl?: { fleetAus: string | null; gezeigt: Bytes | null; zeile: Bytes | null };
}
interface Bytes { start: number; anhang: number; skills: number }

const gitRepo = (d: string): void => {
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, "AGENTS.md"), "AGENTS fixture\n");
  Bun.spawnSync(["git", "init", "-q", "-b", "main"], { cwd: d });
  Bun.spawnSync(["git", "add", "."], { cwd: d });
  Bun.spawnSync(["git", "-c", "user.email=f@f.f", "-c", "user.name=f", "commit", "-qm", "init"], { cwd: d });
};

let laeufe: Lauf[] = [];
let schmutz: { erst: number; erstFehler: string | null; dann: number; dannFehler: string | null; vorschauSchmutzig: boolean;
  aussen: number; aussenFehler: string | null; vorschauAussen: boolean } | null = null;
let abbruch = "";
// ON THE MAC A pi SEAT OPENS NO SEAT (server/kind-weite.ts#spawnNieWeiter, since 20.11.): pi runs there without Fleet's fence and only
// the person's own door starts one. The self-seat door of the pi round therefore answers with that refusal and spawns nothing; its
// answers are kept here and checked as such, and the door's hash rows cover pi there only off the Mac.
const MAC = process.platform === "darwin";
let macPiSitz: { status: number; error: string | null; slot: number; spawned: boolean }[] = [];
const fahre = async (ohneVergleich: boolean): Promise<Lauf[]> => {
  const d = mkdtempSync(join(dir, ohneVergleich ? "ohne-" : "mit-"));
  const bin = join(d, "bin"), rec = join(d, "rec"), repo = join(d, "repo");
  mkdirSync(bin, { recursive: true }); mkdirSync(rec); mkdirSync(join(d, "state"), { recursive: true }); mkdirSync(join(d, "home"), { recursive: true });
  gitRepo(repo);
  // a stand-in that writes its arguments and folder, shows Claude's input line (the jetzt restart waits for it) and stays alive under its
  // harness's name (a symlink to sleep): Fleet delivers the succession brief only to a pane whose process is that harness (Prüfer 3), and
  // only then does the succession reach its hold after the spawn
  const echt = join(d, "echt");
  mkdirSync(echt);
  for (const name of ["claude", "pi"]) {
    symlinkSync("/bin/sleep", join(echt, name));
    writeFileSync(join(bin, name), `#!/bin/sh\nd=$(mktemp -d ${rec}/s.XXXXXX); : > $d/args; for a in "$@"; do printf '%s\\0' "$a" >> $d/args; done; pwd > $d/cwd\necho "❯ "\nexec ${join(echt, name)} 600\n`, { mode: 0o755 });
  }
  const out = join(d, "out.json");
  const script = `
    const S = await import(${JSON.stringify(join(ROOT, "server.ts"))});
    const { holeFassung } = await import(${JSON.stringify(join(ROOT, "server/start-fassung.ts"))});
    const { readdirSync, readFileSync, existsSync, mkdirSync, realpathSync, statSync, writeFileSync, rmSync } = await import("node:fs");
    const { createHash } = await import("node:crypto");
    const sha = (t) => createHash("sha256").update(t).digest("hex");
    const owner = "geliefert-" + process.pid;
    process.env.FLEET_TOKEN = owner;
    S.adoptTokens();
    const server = { requestIP: () => null };
    const call = async (method, path, body, self) => {
      const req = new Request("http://127.0.0.1:" + process.env.FLEET_PORT + path, { method,
        headers: { host: "127.0.0.1:" + process.env.FLEET_PORT, authorization: "Bearer " + owner, "content-type": "application/json",
          ...(self ? { "x-fleet-self-token": self } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}) });
      const res = await S.serveOptions.fetch.call(server, req, server);
      return { status: res.status, body: await res.json().catch(() => null) };
    };
    const STATE = process.env.FLEET_STATE_DIR, REC = ${JSON.stringify(rec)}, repo = process.env.FIX_REPO;
    ${ohneVergleich ? "S.fassungTestHaken.ohneVergleich = true;" : ""}
    const zustand = async (slot) => { await S.saveStateNow(); return JSON.parse(readFileSync(STATE + "/fleet.json", "utf8")).slots[String(slot)] ?? null; };
    const echt = (p) => { try { return realpathSync(p); } catch { return p; } };
    // the stand-ins of a folder in the order they started: by the time each finished its record, never by pid, which wraps under load
    // (seen 26.11.: a jetzt start had pid 1296 after the succession's 99871, and the newest-by-pid was the older start); each record is a
    // folder of its own (mktemp), so a pid that comes back within one run overwrites nothing
    const starts = (cwd) => readdirSync(REC).filter((p) => existsSync(REC + "/" + p + "/cwd") && echt(readFileSync(REC + "/" + p + "/cwd", "utf8").trim()) === echt(cwd))
      .map((p) => ({ p, at: statSync(REC + "/" + p + "/cwd").mtimeMs })).sort((a, b) => a.at - b.at).map((x) => x.p);
    const warte = async (f, ms = 8000) => { const bis = Date.now() + ms; while (Date.now() < bis) { const v = await f(); if (v) return v; await Bun.sleep(100); } return null; };
    const ZIEL = ${JSON.stringify(ZIEL)}, ZIEL_TUEREN = ["open", "self-seat"];
    // the start file the newest line in this folder named, read from the stand-in's own argv
    const argsStart = (cwd) => {
      const p = starts(cwd).at(-1); if (p === undefined) return null;
      const a = readFileSync(REC + "/" + p + "/args", "utf8").split("\\0");
      const i = a.findLastIndex((x) => x === "--append-system-prompt-file" || x === "--append-system-prompt");
      const datei = i >= 0 ? a[i + 1] : null;
      return datei && existsSync(datei) ? sha(readFileSync(datei, "utf8")) : null;
    };
    // WHAT THE LINE HANDS THE MODEL, read from the argv alone: the start file whole, the appended text that is no file, and per skill or
    // subagent file in a folder the line adds (--add-dir, --skill) the line "- name: description" the model sees before it opens one
    const argsBytes = (cwd) => {
      const p = starts(cwd).at(-1); if (p === undefined) return null;
      const a = readFileSync(REC + "/" + p + "/args", "utf8").split("\\0");
      const b = { start: 0, anhang: 0, skills: 0 }, zeilen = [];
      const feld = (kopf, n) => { const m = new RegExp("^" + n + ":(.*)$", "m").exec(kopf); if (!m) return null; const t = m[1].trim(); try { return t.startsWith('"') ? JSON.parse(t) : t; } catch { return t; } };
      for (let i = 0; i < a.length - 1; i++) {
        const f = a[i], v = a[i + 1];
        if (f === "--append-system-prompt-file" || f === "--append-system-prompt" && v.startsWith("/") && existsSync(v)) b.start += Buffer.byteLength(readFileSync(v, "utf8"));
        else if (f === "--append-system-prompt") b.anhang += Buffer.byteLength(v);
        else if ((f === "--add-dir" || f === "--skill") && existsSync(v)) for (const r of readdirSync(v, { recursive: true })) {
          if (!String(r).endsWith(".md")) continue;
          const kopf = /^---\\n([\\s\\S]*?)\\n---/.exec(readFileSync(v + "/" + r, "utf8"))?.[1];
          const name = kopf && feld(kopf, "name"), d = kopf && feld(kopf, "description");
          if (name && d) zeilen.push("- " + name + ": " + d);
        }
      }
      b.skills = Buffer.byteLength(zeilen.join("\\n"));
      return b;
    };
    const audits = (slot) => { try { return readFileSync(STATE + "/audit.jsonl", "utf8").split("\\n").filter((l) => l.includes("start_geliefert_bewegt") && l.includes('"slot":' + slot)).length; } catch { return -1; } };
    const laeufe = [], macPi = [];
    // the mover: between the held Fassung and the spawn's line, the slot's server rights change; the line names them on both harnesses
    let bewege = false, bewegeNachSpawn = false;
    // the second mover acts after the spawn, before the succession's later hold: that hold must name what the spawn handed over (Prüfer 3, D1)
    S.fassungTestHaken.nachSpawn = async (s, cause) => {
      if (bewegeNachSpawn && echt(s.cwd) === echt(bewegeNachSpawn)) {
        s.rechte = { ...(s.rechte ?? { stufe: "bauen", an: [], aus: [] }), recht: s.rechte?.recht?.includes("overview.fleet") ? [] : ["overview.fleet"] };
        bewegeNachSpawn = false;
      } };
    S.fassungTestHaken.nachHalten = async (s, cause) => { console.log("haken " + s.id + " " + cause + " " + (bewege ? "bewegt" : "-"));
      if (bewege && (bewege === true || echt(s.cwd) === echt(bewege))) {
        // a grant beyond the generic role, given or taken: the FLEET SERVER RIGHTS line the start carries says it on both harnesses
        s.rechte = { ...(s.rechte ?? { stufe: "bauen", an: [], aus: [] }), recht: s.rechte?.recht?.includes("overview.fleet") ? [] : ["overview.fleet"] };
        bewege = false;
      } };
    const nimm = async (door, harness, slot, cwd, a, shown, vorher) => {
      const neu = await warte(async () => { const z = await zustand(slot); return starts(cwd).length > vorher && z?.geliefert?.openedAt === z?.openedAt ? z : null; });
      // the jetzt restart and a moved start hold again after the spawn: wait until the held file names the spawn's hash or time runs out
      await warte(async () => { const z = await zustand(slot); const h = z && holeFassung(STATE, slot, z.openedAt); return h && h.fassung.geliefert?.hash === z.geliefert?.hash; }, 3000);
      const z = await zustand(slot);
      const h = z ? holeFassung(STATE, slot, z.openedAt) : null;
      // a door that brings a goal delivers it after the spawn: read the running Fassung once its first message is booked (checker 3b, D2)
      const lies = () => call("GET", "/api/slots/" + slot + "/fassung?anlass=laufend");
      const ersteDa = (x) => !!(x.body?.teile ?? []).find((t) => t.id === "aufgabe")?.abschnitte?.[0]?.text;
      // ...as long as Fleet's own delivery may take: it types the goal once the pane is ready (READY_WAIT_MS, 20 s) and its accept read waits
      // 3 s times the load per core, up to 5 times (server.ts#acceptWaitMs). Under load a pi seat's goal was booked 6.4 s after its open
      // (26.11.), past the 5 s this waited before; a goal that never arrives still reads null here
      const r = ZIEL_TUEREN.includes(door) ? (await warte(async () => { const x = await lies(); return ersteDa(x) ? x : null; }, 40_000)) ?? await lies() : await lies();
      laeufe.push({ tuer: r.body?.festgehalten?.bewegt ?? null,
        aufgabe: (r.body?.teile ?? []).find((t) => t.id === "aufgabe")?.abschnitte?.[0]?.text ?? null, door, harness, slot, status: a.status, error: neu ? null : a.body?.error ?? "no spawn seen", shown,
        held: h?.fassung.hash ?? null, heldGeliefert: h?.fassung.geliefert?.hash ?? null, spawned: z?.geliefert?.hash ?? null,
        spawnedStart: z?.geliefert?.start ?? null, argsStart: argsStart(cwd), bewegt: z?.geliefert?.bewegt ?? null, audit: audits(slot) });
      await Bun.write(${JSON.stringify(out)}, JSON.stringify(laeufe));
      console.log("lauf " + JSON.stringify(laeufe.at(-1)));
    };
    const ordner = (n) => { const p = repo + "-" + n; mkdirSync(p, { recursive: true }); return p; };
    let platz = 0;
    for (const harness of ["claude", "pi"]) for (const bewegt of [false, true]) {
      const tag = harness + (bewegt ? "-bewegt" : "");
      // OPEN: the window's preview, then the door with the hash it showed
      const cwd = ordner(tag + "-open"), slot = ++platz;
      // ...with Fleet's library on, so the line carries a start file and skills on Claude Code too (in its own setup it carries nothing)
      // ...and a server right beyond the generic role, so a Claude line appends Fleet's own text (pi carries it in its start file)
      const rechte = { stufe: "bauen", an: [], aus: [], recht: ["overview.fleet"] };
      const v = await call("GET", "/api/founding-plan?" + new URLSearchParams({ repo: cwd, role: "nur-ordner", anlass: "neu", harness, bibliothek: "true", rechte: JSON.stringify(rechte) }));
      bewege = bewegt && cwd;
      let n = starts(cwd).length;
      let o = await call("POST", "/api/slots/" + slot + "/open", { cwd, harness, bibliothek: true, rechte, goal: ZIEL, ...(v.body?.fassungsHash ? { fassung: v.body.fassungsHash } : {}) });
      if (o.status === 409 && process.env.GELIEFERT_KEEP) {
        const o2 = await call("POST", "/api/slots/" + slot + "/open", { cwd, harness });
        const lf = await warte(async () => { const r = await call("GET", "/api/slots/" + slot + "/fassung?anlass=laufend"); return r.status === 200 ? r.body : null; });
        await Bun.write(${JSON.stringify(join(d, "diff-"))} + tag + ".json", JSON.stringify({ vorschau: v.body.fassung, laufend: lf, o2: o2.status }));
      }
      await nimm("open", harness, slot, cwd, o, v.body?.fassungsHash ?? null, n);
      laeufe.at(-1).zahl = { fleetAus: v.body?.startSumme?.fleetAus ?? null, gezeigt: v.body?.startSumme?.geliefertBytes ?? null, zeile: argsBytes(cwd) };
      await Bun.write(${JSON.stringify(out)}, JSON.stringify(laeufe));
      console.log("zahl " + JSON.stringify(laeufe.at(-1).zahl));
      const self = (await zustand(slot))?.selfToken;
      // SELF SEAT: a seat opens a seat beside it
      const kcwd = ordner(tag + "-kind");
      bewege = bewegt && kcwd; n = starts(kcwd).length;
      const k = await call("POST", "/api/self/seats/open", { cwd: kcwd, harness, goal: ZIEL }, self);
      const kslot = Number(k.body?.slot ?? 0); platz = Math.max(platz, kslot);
      // on the Mac a pi seat opens no seat (server/kind-weite.ts#spawnNieWeiter): the door's answer is the refusal, and nothing spawns
      if (harness === "pi" && process.platform === "darwin") { macPi.push({ status: k.status, error: k.body?.error ?? null, slot: kslot, spawned: starts(kcwd).length > n });
        await Bun.write(${JSON.stringify(out)} + ".mac.json", JSON.stringify(macPi)); }
      else await nimm("self-seat", harness, kslot, kcwd, k, null, n);
      // RESTART, HEAL, WAKE of the open seat
      bewege = bewegt && cwd; n = starts(cwd).length;
      await nimm("restart", harness, slot, cwd, await call("POST", "/api/slots/" + slot + "/restart", {}), null, n);
      bewege = bewegt && cwd; n = starts(cwd).length;
      Bun.spawnSync(["tmux", "-L", process.env.FLEET_SOCK, "kill-session", "-t", "s" + slot]);
      S.healAlleSlots();
      await nimm("heal", harness, slot, cwd, { status: 200, body: {} }, null, n);
      // SUCCESSION: the owner's door hands the seat to a successor in the same folder; in the moved round the move comes after its spawn
      bewegeNachSpawn = bewegt && cwd; n = starts(cwd).length;
      await nimm("succession", harness, slot, cwd, await call("POST", "/api/slots/" + slot + "/succeed", {}), null, n);
      // JETZT: the successor sets a purpose for its running conversation; Fleet restarts the pane after its turn
      if (harness === "claude") {
        const self2 = (await zustand(slot))?.selfToken;
        bewege = bewegt && cwd; n = starts(cwd).length;
        const j = await call("POST", "/api/self/einrichten", { purpose: "Arbeite an der Probe " + tag + ".", wann: "jetzt" }, self2);
        await nimm("jetzt", harness, slot, cwd, j, null, n);
      }
      // BRANCH: the board's branch door opens a worktree seat
      const name = "Probe " + tag;
      // in the window's order (src/start-fenster.ts#los): the preview BEFORE the branch exists, from the repo and the base the branch starts from
      // (its name is not known yet: a taken one gets a suffix), then the branch, then its session with the hash the preview showed
      const bv = await call("GET", "/api/founding-plan?" + new URLSearchParams({ repo, ab: "", role: "nur-ordner", anlass: "neu", harness }));
      const bshown = bv.body?.fassungsHash ?? null;
      const b = await call("POST", "/api/branches", { repo, name });
      const bslot = ++platz;
      bewege = bewegt;
      const bo = b.status < 300 ? await call("POST", "/api/branches/open", { repo, branch: b.body?.branch, harness, ...(bshown ? { fassung: bshown } : {}) }) : b;
      const bz = Number(bo.body?.slot ?? 0);
      const bcwd = bz ? (await zustand(bz))?.cwd ?? "" : "";
      await nimm("branch", harness, bz || bslot, bcwd, bo, bshown, 0);
      platz = Math.max(platz, bz);
      if (!bewegt && harness === "claude") {
        // A CHECKOUT WHOSE RULES ARE NOT THE BRANCH'S (checker 3b, D1, input A; orchestrator 00000000): the checkout has an uncommitted CLAUDE.md,
        // the worktree gets the base's. The preview of a NEW branch reads the base tree (server/basis-regeln.ts), so the first Start opens; and a
        // preview of a branch whose worktree stands reads that worktree (the window's retry after a refusal, src/start-fenster.ts#urls)
        const regeln = repo + "/CLAUDE.md";
        writeFileSync(regeln, "CLAUDE dirty " + tag);
        const dv = await call("GET", "/api/founding-plan?" + new URLSearchParams({ repo, ab: "", role: "nur-ordner", anlass: "neu", harness }));
        const db = await call("POST", "/api/branches", { repo, name: "Schmutz " + tag });
        const d1 = await call("POST", "/api/branches/open", { repo, branch: db.body?.branch, harness, fassung: dv.body?.fassungsHash });
        const db2 = await call("POST", "/api/branches", { repo, name: "Schmutz zwei " + tag });
        const dv2 = await call("GET", "/api/founding-plan?" + new URLSearchParams({ repo, branch: db2.body?.branch ?? "", role: "nur-ordner", anlass: "neu", harness }));
        const d2 = await call("POST", "/api/branches/open", { repo, branch: db2.body?.branch, harness, fassung: dv2.body?.fassungsHash });
        rmSync(regeln);
        // AN @-IMPORT THAT LEAVES THE REPO (checker 3b, D7): committed CLAUDE.md with @../aussen.md, aussen.md beside the repo. From the worktree
        // (<repo>.worktrees/<b>) the import names <repo>.worktrees/aussen.md, which is not there; the preview resolves it from there as well
        const gitHier = (...a: string[]) => Bun.spawnSync(["git", "-C", repo, "-c", "user.email=t@t", "-c", "user.name=t", ...a], { stdout: "ignore", stderr: "ignore" });
        const aussen = repo + "/../aussen.md";
        writeFileSync(aussen, "AUSSEN " + tag);
        writeFileSync(regeln, "CLAUDE base " + tag + "\\n@../aussen.md\\n");
        gitHier("add", "CLAUDE.md"); gitHier("commit", "-q", "-m", "aussen");
        const av = await call("GET", "/api/founding-plan?" + new URLSearchParams({ repo, ab: "", role: "nur-ordner", anlass: "neu", harness }));
        const ab = await call("POST", "/api/branches", { repo, name: "Aussen " + tag });
        const a1 = await call("POST", "/api/branches/open", { repo, branch: ab.body?.branch, harness, fassung: av.body?.fassungsHash });
        gitHier("rm", "-q", "CLAUDE.md"); gitHier("commit", "-q", "-m", "ohne aussen");
        rmSync(aussen);
        platz = Math.max(platz, Number(d1.body?.slot ?? 0), Number(d2.body?.slot ?? 0), Number(a1.body?.slot ?? 0));
        await Bun.write(${JSON.stringify(out)} + ".d1.json", JSON.stringify({ erst: d1.status, erstFehler: d1.body?.error ?? null, dann: d2.status, dannFehler: d2.body?.error ?? null,
          vorschauSchmutzig: JSON.stringify(dv.body).includes("CLAUDE dirty"), aussen: a1.status, aussenFehler: a1.body?.error ?? null,
          vorschauAussen: JSON.stringify(av.body).includes("AUSSEN") }));
      }
    }
    await Bun.write(${JSON.stringify(out)}, JSON.stringify(laeufe));
    Bun.spawnSync(["tmux", "-L", process.env.FLEET_SOCK, "kill-server"]);
    process.exit(0);
  `;
  // its tmux in a folder of its own, held up the way srv holds the live server (server/tmux-testsocket.ts)
  const T = tmuxTestSocket("geliefert", { sock: `geliefert${process.pid}${ohneVergleich ? "o" : "m"}`, legacy: /^geliefert\d+[om]$/ });
  T.hold();
  const proc = Bun.spawn([process.execPath, "--no-env-file", "-e", script], { cwd: ROOT, stdout: "pipe", stderr: "pipe",
    env: { PATH: `${bin}:${TMUX_DIR}:/usr/local/bin:/usr/bin:/bin`, HOME: join(d, "home"), SHELL: "/bin/sh", FLEET_HOST: "127.0.0.1",
      FLEET_PORT: ohneVergleich ? "8796" : "8795", FLEET_SOCK: T.sock, ...T.env, FLEET_STATE_DIR: join(d, "state"),
      FLEET_CMD: "claude", FLEET_CLAUDE_PROJECTS_DIR: join(d, "home", ".claude", "projects"), FIX_REPO: repo,
      FLEET_SELF_SEAT_ROOT: d, FLEET_MERGE_IDLE_MS: "500", FLEET_FOUNDING_BOOT_GRACE_MS: "250", FLEET_DISPATCH_REPO: realpathSync(repo), ...(process.env.GELIEFERT_KEEP ? { GELIEFERT_KEEP: "1" } : {}) } });
  const code = await Promise.race([proc.exited, Bun.sleep(280_000).then(() => { proc.kill("SIGKILL"); return -1; })]);
  T.close();
  if (process.env.GELIEFERT_KEEP) writeFileSync(join(d, "child.log"), (await new Response(proc.stdout).text()) + "\n---\n" + (await new Response(proc.stderr).text()));
  if (code !== 0) throw new Error(`exit ${code}: ` + ((await new Response(proc.stderr).text()).slice(-3000)));
  schmutz = existsSync(out + ".d1.json") ? JSON.parse(readFileSync(out + ".d1.json", "utf8")) : null;
  if (!ohneVergleich) macPiSitz = existsSync(out + ".mac.json") ? JSON.parse(readFileSync(out + ".mac.json", "utf8")) : [];
  return JSON.parse(readFileSync(out, "utf8")) as Lauf[];
};

// what every door owes: held before the spawn = what the spawn handed over, its start = the file the line named, and a move noticed
const schuld = (l: Lauf, bewegt: boolean): Record<string, unknown> => ({
  door: l.door, harness: l.harness, bewegt, error: l.error,
  heldIsSpawned: l.heldGeliefert !== null && l.heldGeliefert === l.spawned,
  startIsFile: l.spawnedStart === l.argsStart,
  shownIsHeld: !["open", "branch"].includes(l.door) || bewegt || l.shown === l.held,
  noticed: bewegt ? l.bewegt !== null && l.audit > 0 : l.bewegt === null && l.audit === 0,
});
const erwartet = (l: Lauf, bewegt: boolean) => ({ door: l.door, harness: l.harness, bewegt, error: null, heldIsSpawned: true, startIsFile: true, shownIsHeld: true, noticed: true });

// the doors each run must cover, per harness (jetzt is a Claude Code door: pi has no restart in the same conversation)
const TUEREN = { claude: ["open", "self-seat", "restart", "heal", "succession", "jetzt", "branch"],
  pi: ["open", ...(MAC ? [] : ["self-seat"]), "restart", "heal", "succession", "branch"] };

describe("der gehaltene Hash ist der, der läuft — an jeder Tür, Claude und pi", () => {
  test("die Läufe", async () => {
    try { laeufe = await fahre(false); } catch (e) { abbruch = e instanceof Error ? e.message : String(e); }
    expect(abbruch).toBe("");
    const { ruhig, bewegt } = gruppiere(laeufe);
    for (const g of [ruhig, bewegt]) for (const [harness, doors] of Object.entries(TUEREN))
      expect(g.filter((l) => l.harness === harness).map((l) => l.door).sort()).toEqual([...doors].sort());
  }, 300_000);

  test("ohne Bewegung: gehalten = geliefert, Start = die Datei der Zeile, gezeigt = gehalten, keine Marke", () => {
    for (const l of gruppiere(laeufe).ruhig) expect(schuld(l, false)).toEqual(erwartet(l, false));
  });

  test("mit Bewegung zwischen Halten und Spawn: jede Tür merkt es, markiert den Slot und hält neu", () => {
    for (const l of gruppiere(laeufe).bewegt) expect(schuld(l, true)).toEqual(erwartet(l, true));
  });

  // the person before the start reads one number: for a seat it counts the bytes its line hands the model, not the plan's rows
  test("die Startzahl des Fensters zählt, was die Zeile dem Modell übergibt (Startdatei, angehängter Text, Skill-Zeilen)", () => {
    const offen = gruppiere(laeufe).ruhig.filter((l) => l.door === "open");
    expect(offen.map((l) => l.harness).sort()).toEqual(["claude", "pi"]);
    for (const l of offen) {
      expect({ harness: l.harness, fleetAus: l.zahl?.fleetAus, gezeigt: l.zahl?.gezeigt }).toEqual({ harness: l.harness, fleetAus: "geliefert", gezeigt: l.zahl?.zeile ?? null });
      // ...and the line carries something, so the equality is not two empty starts
      expect((l.zahl!.zeile!.start + l.zahl!.zeile!.anhang + l.zahl!.zeile!.skills) > 0).toBe(true);
    }
  });

  // a move only after the spawn (the succession's round) is not a move before it: the start that was held runs, so the door names no hash
  // shown before and says the slot changed after it started; every other door's move happened before its spawn and says that (Prüfer 3, R1-1)
  test("eine Bewegung erst nach dem Spawn heißt so: kein gezeigter Hash, „after it started“; vor dem Spawn bleibt es „between hold and spawn“", () => {
    const bewegt = gruppiere(laeufe).bewegt;
    const sha = /^[0-9a-f]{64}$/;
    for (const l of bewegt) {
      const nach = l.door === "succession";
      expect({ door: l.door, harness: l.harness, nachStartMarke: sha.test(l.bewegt?.nachStart ?? ""), fassungMarke: l.bewegt?.fassung !== undefined,
        tuerNachStart: l.tuer?.nachStart === true, gezeigt: l.tuer?.gezeigt ?? null, satz: l.tuer?.satz.includes(nach ? "after this session started" : "between the moment") })
        .toEqual({ door: l.door, harness: l.harness, nachStartMarke: nach, fassungMarke: !nach, tuerNachStart: nach,
          gezeigt: nach ? null : l.tuer?.gezeigt ?? null, satz: true });
      // the after-spawn mark names the line a restart would start now, never the one that runs
      if (nach) expect(l.bewegt?.nachStart).not.toBe(l.spawned);
    }
  });

  // the successor's first message is its brief: the Fassung shows it as the pane got it, with the header Fleet typed in front of it and,
  // on Claude Code, inside the block a long paste is folded into (maengel 139); pi reads header and text as typed
  test("die Aufgabe nach einer Nachfolge ist der Brief, wie zugestellt: Kopf, und auf Claude Code die Hülle der langen Einfügung", () => {
    const nach = laeufe.filter((l) => l.door === "succession");
    expect(nach.map((l) => l.harness).sort()).toEqual(["claude", "claude", "pi", "pi"]);
    for (const l of nach) {
      const a = l.aufgabe ?? "";
      expect({ harness: l.harness, kopf: a.startsWith("[fleet-delivery · succession brief · path=succession · Slot "),
        huelle: /\] \n\n<pasted_content id="…">\n[\s\S]+\n<\/pasted_content id="…">$/.test(a) })
        .toEqual({ harness: l.harness, kopf: true, huelle: l.harness === "claude" });
    }
  });

  // the first message of a door that brings a goal is that goal as the seat got it, with its header, on the open and the self-seat door too:
  // they hold the start before the goal is delivered (checker 3b, D2), so the running Fassung carries it along
  test("die Aufgabe an der Öffnen- und der Sitz-Tür ist das Ziel, wie zugestellt: Kopf, dann die Nachricht mit dem Ziel", () => {
    const mit = gruppiere(laeufe).ruhig.filter((l) => l.door === "open" || l.door === "self-seat");
    expect(mit.length).toBe(MAC ? 3 : 4);
    for (const l of mit) expect({ door: l.door, harness: l.harness, kopf: (l.aufgabe ?? "").startsWith("[fleet-delivery · "), ziel: (l.aufgabe ?? "").includes(ZIEL) })
      .toEqual({ door: l.door, harness: l.harness, kopf: true, ziel: true });
  });

  test("ein Branch aus einem Checkout mit anderen Regeln: der erste Start öffnet, die Vorschau zeigt die Regeln des Baums; die eines stehenden Branchs öffnet ihn (Prüfer 3b, D1)", () => {
    // ...and an @-import that leaves the repo resolves from where the worktree stands, so its first Start opens too (D7)
    expect(schmutz).toEqual({ erst: 200, erstFehler: null, dann: 200, dannFehler: null, vorschauSchmutzig: false,
      aussen: 200, aussenFehler: null, vorschauAussen: false });
  });

  test.if(MAC)("am Mac öffnet ein pi-Sitz keinen Sitz: die Sitz-Tür lehnt in beiden Runden ab, und nichts startet", () => {
    expect(macPiSitz.map((a) => ({ status: a.status, satz: String(a.error).includes("on this Mac only the person's own door starts it"),
      slot: a.slot, spawned: a.spawned }))).toEqual([0, 1].map(() => ({ status: 409, satz: true, slot: 0, spawned: false })));
  });

  test("ohne den Vergleich wird genau diese Prüfung rot, an jeder Tür", async () => {
    const bewegt = gruppiere(await fahre(true)).bewegt;
    expect(bewegt.length).toBe(TUEREN.claude.length + TUEREN.pi.length);
    // a door that does not compare misses its due: no audit, no mark, and the held Fassung names another line than the one that runs
    for (const l of bewegt) expect([l.door, l.harness, JSON.stringify(schuld(l, true)) === JSON.stringify(erwartet(l, true))]).toEqual([l.door, l.harness, false]);
  }, 300_000);
});

// the child runs, per harness, first every door without a move, then every door with one; each round begins at "open"
function gruppiere(ls: Lauf[]): { ruhig: Lauf[]; bewegt: Lauf[] } {
  const ruhig: Lauf[] = [], bewegt: Lauf[] = [];
  let runde = -1;
  for (const l of ls) { if (l.door === "open") runde++; (runde % 2 === 0 ? ruhig : bewegt).push(l); }
  return { ruhig, bewegt };
}
