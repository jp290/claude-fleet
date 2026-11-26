// STEP 3'S PROMISE WITH STEP 4'S START PARTS IN (Grundlage 3 Start, bed2cdc3). Who meets it: the person who chooses an agent with classifier
// entries and a permission mode, reads the hash and the start number in the window, and then Info → Setup. At every Claude door (open, self
// seat, restart, heal, succession, jetzt, branch), in auto and in manual: the Fassung held before the spawn names the hash the spawn wrote,
// the open and branch doors show that hash, the line carries autoMode.allow with the entry and the chosen --permission-mode, the AUTO text
// only in auto, the Fassung's "Darf" names the entry, and the window's start number equals the bytes the line hands the model, the auto
// line of a seat in its own setup included (server.ts#claudeAppend).
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { tmuxTestSocket } from "./tmux-testsocket";

const ROOT = join(import.meta.dir, "..");
const TMUX_DIR = dirname(Bun.which("tmux") ?? "/usr/bin/tmux");
const dir = mkdtempSync(join(tmpdir(), "probe-kl-modus-"));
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
  zeile?: { allow: string[] | null; modus: string | null; auto: boolean; zeiger: boolean }; darfKl?: boolean;
  zahl?: { fleetAus: string | null; gezeigt: Bytes | null; zeile: Bytes | null };
  // the open door only: the packs the window's plan names in its library-skills row (the auto-mode pack follows the door's mode)
  planSkills?: string[] | null;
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
let abbruch = "";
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
    const { readdirSync, readFileSync, existsSync, mkdirSync, realpathSync, statSync } = await import("node:fs");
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
    const argsZeile = (cwd) => {
      const p = starts(cwd).at(-1); if (p === undefined) return null;
      const a = readFileSync(REC + "/" + p + "/args", "utf8").split("\\0");
      const si = a.lastIndexOf("--settings"); let allow = null; try { allow = si >= 0 ? JSON.parse(a[si + 1]).autoMode?.allow ?? null : null; } catch {}
      const mi = a.lastIndexOf("--permission-mode");
      const anh = a.filter((x, i) => a[i - 1] === "--append-system-prompt").join("\\n");
      return { allow, modus: mi >= 0 ? a[mi + 1] : null, auto: anh.includes("AUTO-MODE: You run in auto mode"), zeiger: anh.includes("GET /api/self/context/classifier-in-fleet") };
    };
    const audits = (slot) => { try { return readFileSync(STATE + "/audit.jsonl", "utf8").split("\\n").filter((l) => l.includes("start_geliefert_bewegt") && l.includes('"slot":' + slot)).length; } catch { return -1; } };
    const laeufe = [];
    // the mover: between the held Fassung and the spawn's line, the slot's server rights change; the line names them on both harnesses
    let bewege = false, bewegeNachSpawn = false;
    // the second mover acts after the spawn, before the succession's later hold: that hold must name what the spawn handed over (Prüfer 3, D1)
    S.fassungTestHaken.nachSpawn = async (s, cause) => {
      // the heal's spawn ends slower than its start shows (the merge check's flake of 10.11.): the succession that follows must wait for it
      if (cause === "heal") await Bun.sleep(1500);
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
    // alt: the start the record named before the act, for a door that keeps the occupancy (jetzt): its stand-in can appear before the
    // spawn writes the new record, and the old record carries the same openedAt, so the wait also needs the record to have moved on
    const nimm = async (door, harness, slot, cwd, a, shown, vorher, alt = null) => {
      const neu = await warte(async () => { const z = await zustand(slot); return starts(cwd).length > vorher && z?.geliefert?.openedAt === z?.openedAt && (alt === null || z?.geliefert?.start !== alt) ? z : null; });
      // the jetzt restart and a moved start hold again after the spawn: wait until the held file names the spawn's hash or time runs out
      await warte(async () => { const z = await zustand(slot); const h = z && holeFassung(STATE, slot, z.openedAt); return h && h.fassung.geliefert?.hash === z.geliefert?.hash; }, 3000);
      const z = await zustand(slot);
      const h = z ? holeFassung(STATE, slot, z.openedAt) : null;
      const r = await call("GET", "/api/slots/" + slot + "/fassung?anlass=laufend");
      const darfT = ((r.body?.teile ?? []).find((t) => t.id === "darf")?.abschnitte ?? []).map((x) => x.text ?? "").join("\\n");
      laeufe.push({ zeile: argsZeile(cwd), darfKl: darfT.includes(SATZ), tuer: r.body?.festgehalten?.bewegt ?? null,
        aufgabe: (r.body?.teile ?? []).find((t) => t.id === "aufgabe")?.abschnitte?.[0]?.text ?? null, door, harness, slot, status: a.status, error: neu ? null : a.body?.error ?? "no spawn seen", shown,
        held: h?.fassung.hash ?? null, heldGeliefert: h?.fassung.geliefert?.hash ?? null, spawned: z?.geliefert?.hash ?? null,
        spawnedStart: z?.geliefert?.start ?? null, argsStart: argsStart(cwd), bewegt: z?.geliefert?.bewegt ?? null, audit: audits(slot) });
      await Bun.write(${JSON.stringify(out)}, JSON.stringify(laeufe));
      console.log("lauf " + JSON.stringify(laeufe.at(-1)));
    };
    const ordner = (n) => { const p = repo + "-" + n; mkdirSync(p, { recursive: true }); return p; };
    let platz = 0;
    const SATZ = "Writing to the scratch folder /tmp/fleet-probe is allowed: it is wiped every night";
    for (const harness of ["claude"]) for (const MODE of ["auto", "manual"]) {
      const bewegt = false;
      const tag = harness + "-" + MODE;
      const ag = await call("POST", "/api/agenten", { name: "Probe " + MODE, wahlen: { harness: "claude", klassifizierer: [SATZ], permissionMode: MODE, bibliothek: true, rechte: { stufe: "bauen", an: [], aus: [], recht: ["overview.fleet"] } } });
      const AG = ag.body?.agent?.id ?? ag.body?.id;
      console.log("agent " + ag.status + " " + AG + " " + JSON.stringify(ag.body).slice(0, 300));
      // OPEN: the window's preview, then the door with the hash it showed
      const cwd = ordner(tag + "-open"), slot = ++platz;
      // ...with Fleet's library on, so the line carries a start file and skills on Claude Code too (in its own setup it carries nothing)
      // ...and a server right beyond the generic role, so a Claude line appends Fleet's own text (pi carries it in its start file)
      const rechte = { stufe: "bauen", an: [], aus: [], recht: ["overview.fleet"] };
      const v = await call("GET", "/api/founding-plan?" + new URLSearchParams({ repo: cwd, role: "nur-ordner", anlass: "neu", agent: AG }));
      bewege = bewegt && cwd;
      let n = starts(cwd).length;
      // ...with the plan hash too, as the window sends it when the start is startable (src/start-fenster.ts): the door re-reads the plan in the same mode
      let o = await call("POST", "/api/slots/" + slot + "/open", { cwd, agent: AG, ...(v.body?.fassungsHash ? { fassung: v.body.fassungsHash } : {}),
        ...(v.body?.start?.startbar && v.body?.plan?.planHash ? { plan: { hash: v.body.plan.planHash, role: "nur-ordner" } } : {}) });
      if (o.status === 409 && process.env.GELIEFERT_KEEP) {
        const o2 = await call("POST", "/api/slots/" + slot + "/open", { cwd, harness });
        const lf = await warte(async () => { const r = await call("GET", "/api/slots/" + slot + "/fassung?anlass=laufend"); return r.status === 200 ? r.body : null; });
        await Bun.write(${JSON.stringify(join(d, "diff-"))} + tag + ".json", JSON.stringify({ vorschau: v.body.fassung, laufend: lf, o2: o2.status }));
      }
      await nimm("open", harness, slot, cwd, o, v.body?.fassungsHash ?? null, n);
      laeufe.at(-1).zahl = { fleetAus: v.body?.startSumme?.fleetAus ?? null, gezeigt: v.body?.startSumme?.geliefertBytes ?? null, zeile: argsBytes(cwd) };
      laeufe.at(-1).planSkills = (v.body?.plan?.bausteine ?? []).find((z) => z.id === "bibliothek-skills")?.details?.packs ?? null;
      await Bun.write(${JSON.stringify(out)}, JSON.stringify(laeufe));
      console.log("zahl " + JSON.stringify(laeufe.at(-1).zahl));
      const self = (await zustand(slot))?.selfToken;
      // SELF SEAT: a seat opens a seat beside it
      const kcwd = ordner(tag + "-kind");
      bewege = bewegt && kcwd; n = starts(kcwd).length;
      const k = await call("POST", "/api/self/seats/open", { cwd: kcwd, harness, klassifizierer: [SATZ], permissionMode: MODE }, self);
      const kslot = Number(k.body?.slot ?? 0); platz = Math.max(platz, kslot);
      await nimm("self-seat", harness, kslot, kcwd, k, null, n);
      // RESTART, HEAL, WAKE of the open seat
      bewege = bewegt && cwd; n = starts(cwd).length;
      await nimm("restart", harness, slot, cwd, await call("POST", "/api/slots/" + slot + "/restart", {}), null, n);
      bewege = bewegt && cwd; n = starts(cwd).length;
      Bun.spawnSync(["tmux", "-L", process.env.FLEET_SOCK, "kill-session", "-t", "s" + slot]);
      S.healAlleSlots();
      await nimm("heal", harness, slot, cwd, { status: 200, body: {} }, null, n);
      // SUCCESSION: the owner's door hands the seat to a successor in the same folder; in the moved round the move comes after its spawn
      // ...once the heal's spawn has ended: its start shows before it ends, and the door refuses a slot still spawning (slot-changing), as
      // the board's button says through the same read
      await warte(async () => (await call("GET", "/api/slots/" + slot + "/succeed")).body?.refusal?.reason !== "slot-changing");
      bewegeNachSpawn = bewegt && cwd; n = starts(cwd).length;
      await nimm("succession", harness, slot, cwd, await call("POST", "/api/slots/" + slot + "/succeed", {}), null, n);
      // JETZT: the successor sets a purpose for its running conversation; Fleet restarts the pane after its turn
      if (harness === "claude") {
        const self2 = (await zustand(slot))?.selfToken;
        bewege = bewegt && cwd; n = starts(cwd).length;
        const alt = (await zustand(slot))?.geliefert?.start ?? null;
        const j = await call("POST", "/api/self/einrichten", { purpose: "Arbeite an der Probe " + tag + ".", wann: "jetzt" }, self2);
        await nimm("jetzt", harness, slot, cwd, j, null, n, alt);
      }
      // BRANCH: the board's branch door opens a worktree seat
      const name = "Probe " + tag;
      const b = await call("POST", "/api/branches", { repo, name });
      const bslot = ++platz;
      bewege = bewegt;
      // ...with the hash its preview showed: the repo and the branch, before the door checks the worktree out
      const bv = b.status < 300 ? await call("GET", "/api/founding-plan?" + new URLSearchParams({ repo, branch: b.body?.branch, role: "nur-ordner", anlass: "neu", agent: AG })) : null;
      const bshown = bv?.body?.fassungsHash ?? null;
      const bo = b.status < 300 ? await call("POST", "/api/branches/open", { repo, branch: b.body?.branch, agent: AG, ...(bshown ? { fassung: bshown } : {}) }) : b;
      const bz = Number(bo.body?.slot ?? 0);
      const bcwd = bz ? (await zustand(bz))?.cwd ?? "" : "";
      await nimm("branch", harness, bz || bslot, bcwd, bo, bshown, 0);
      platz = Math.max(platz, bz);
    }
    await Bun.write(${JSON.stringify(out)}, JSON.stringify(laeufe));
    Bun.spawnSync(["tmux", "-L", process.env.FLEET_SOCK, "kill-server"]);
    process.exit(0);
  `;
  // its tmux in a folder of its own, held up the way srv holds the live server (server/tmux-testsocket.ts)
  const T = tmuxTestSocket("probekl", { sock: `probekl${process.pid}${ohneVergleich ? "o" : "m"}`, legacy: /^probekl\d+[om]$/ });
  T.hold();
  const proc = Bun.spawn([process.execPath, "--no-env-file", "-e", script], { cwd: ROOT, stdout: "pipe", stderr: "pipe",
    env: { PATH: `${bin}:${TMUX_DIR}:/usr/local/bin:/usr/bin:/bin`, HOME: join(d, "home"), SHELL: "/bin/sh", FLEET_HOST: "127.0.0.1",
      FLEET_PORT: "8797", FLEET_SOCK: T.sock, ...T.env, FLEET_STATE_DIR: join(d, "state"),
      FLEET_CMD: "claude", FLEET_CLAUDE_PROJECTS_DIR: join(d, "home", ".claude", "projects"), FIX_REPO: repo,
      FLEET_SELF_SEAT_ROOT: d, FLEET_MERGE_IDLE_MS: "500", FLEET_FOUNDING_BOOT_GRACE_MS: "250", FLEET_DISPATCH_REPO: realpathSync(repo), ...(process.env.GELIEFERT_KEEP ? { GELIEFERT_KEEP: "1" } : {}) } });
  const code = await Promise.race([proc.exited, Bun.sleep(280_000).then(() => { proc.kill("SIGKILL"); return -1; })]);
  T.close();
  if (process.env.GELIEFERT_KEEP) writeFileSync(join(d, "child.log"), (await new Response(proc.stdout).text()) + "\n---\n" + (await new Response(proc.stderr).text()));
  if (code !== 0) throw new Error(`exit ${code}: ` + ((await new Response(proc.stderr).text()).slice(-3000)));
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

const TUEREN = ["open", "self-seat", "restart", "heal", "succession", "jetzt", "branch"];
describe("Schritt 3 nach Schritt 4: Klassifizierer-Einträge und Modus im gezeigten Hash, an jeder Claude-Tür", () => {
  test("die Läufe", async () => {
    try { laeufe = await fahre(false); } catch (e) { abbruch = e instanceof Error ? e.message : String(e); }
    expect(abbruch).toBe("");
    console.log(JSON.stringify(laeufe.map((l) => ({ door: l.door, status: l.status, error: l.error, zeile: l.zeile, darfKl: l.darfKl, zahl: l.zahl, shown: l.shown?.slice(0, 8), held: l.held?.slice(0, 8) })), null, 1));
    expect(laeufe.length).toBe(TUEREN.length * 2);
  }, 300_000);
  test("gehalten = geliefert, gezeigt = gehalten, keine Marke", () => {
    for (const l of laeufe) expect(schuld(l, false)).toEqual(erwartet(l, false));
  });
  test("die Zeile trägt die Einträge und den Modus, der AUTO-Satz nur in auto, die Fassung nennt die Einträge", () => {
    laeufe.forEach((l, i) => {
      const mode = i < TUEREN.length ? "auto" : "manual";
      expect({ door: l.door, mode, allow: l.zeile?.allow, auto: l.zeile?.auto || l.zeile?.zeiger, darfKl: l.darfKl })
        .toEqual({ door: l.door, mode, allow: ["$defaults", "Writing to the scratch folder /tmp/fleet-probe is allowed: it is wiped every night"], auto: mode === "auto", darfKl: true });
    });
  });
  test("der Plan des Fensters nennt den Klassifizierer-Pack genau dann, wenn die Zeile in auto startet", () => {
    const offen = laeufe.filter((x) => x.door === "open");
    expect(offen.length).toBeGreaterThan(1);
    for (const l of offen) {
      expect(Array.isArray(l.planSkills)).toBe(true);
      expect(l.planSkills!.includes("classifier-in-fleet")).toBe(l.zeile?.modus === "auto");
    }
  });

  test("die Startzahl des Fensters zählt die Zeile", () => {
    for (const l of laeufe.filter((x) => x.door === "open")) expect(l.zahl?.gezeigt).toEqual(l.zahl?.zeile);
  });
});

