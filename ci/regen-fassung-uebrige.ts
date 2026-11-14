// EINMALIG (Werkzeug des Bausitzes, kein Test): spiegelt server/fassung.test.ts
// "MAIN, Lane, freie Session und Steward: Startbrief und Startzeile sind byte-gleich"
// und schreibt server/fassung-spawn-bytes-uebrige.json neu — nach der absichtlichen
// Änderung des Nachfolge-Briefs (Auftrag K8/K11: Englisch, Übernahme-Satz, Hinweis,
// Shell-Satz). Aufruf: bun ci/regen-fassung-uebrige.ts
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");
const testSrc = readFileSync(join(ROOT, "server/fassung.test.ts"), "utf8");
const start = testSrc.indexOf("    const script = `\n");
if (start < 0) throw new Error("script template not found");
const end = testSrc.indexOf("`;\n", start + 20);
const raw = testSrc.slice(start + "    const script = `\n".length, end);
const script = new Function("ROOT", "join", "JSON", "realpathSync", `return \`${raw}\`;`)(ROOT, join, JSON, realpathSync) as string;

const dir = mkdtempSync(join(tmpdir(), "fassung-regen-"));
const out = join(dir, "after.json");
const home = join(dir, "home");
const state = join(dir, "state");
mkdirSync(state, { recursive: true });
const withOut = script;
const proc = Bun.spawn([process.execPath, "--no-env-file", "-e", withOut], { cwd: ROOT, stdout: "pipe", stderr: "pipe",
  env: { PATH: "/usr/local/bin:/usr/bin:/bin", HOME: home, SHELL: "/bin/sh", FLEET_HOST: "127.0.0.1",
    FLEET_PORT: "8790", FLEET_SOCK: "fleetfixture", FLEET_STATE_DIR: state, FLEET_CMD: "claude", FASSUNG_OUT: out,
    FLEET_LIST_CUT_FILE: join(ROOT, "server/listenschnitt-bisher.fixture.json") } });
const code = await Promise.race([proc.exited, Bun.sleep(90_000).then(() => { proc.kill("SIGKILL"); return -1; })]);
const stderr = await new Response(proc.stderr).text();
if (code !== 0) { console.error(stderr.slice(-2000)); rmSync(dir, { recursive: true, force: true }); process.exit(1); }
const after = JSON.parse(readFileSync(out, "utf8").replaceAll(ROOT, "<checkout>").replaceAll(home, "<home>")
  .replaceAll(state, "<state>").replaceAll(process.execPath, "<bun>"));
writeFileSync(join(ROOT, "server/fassung-spawn-bytes-uebrige.json"), JSON.stringify(after, null, 2) + "\n");
console.log("fixture written; freeBrief head:", (after as { freeBrief: string }).freeBrief.split("\n")[0]);
rmSync(dir, { recursive: true, force: true });
