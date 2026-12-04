// Mängel 449: ein new-session, das scheitert, nennt in der Antwort der Tür tmux' eigenen Satz, nie seinen rohen Text.
// Zwei Nächte in Folge war genau ein Test rot (server/branch-pi-zai-tuer.test.ts „Datengrenze: …“); in der zweiten sagte seine
// Antwort nur „tmux new-session unavailable (exited 1)“: tmux' stderr fiel weg. Hier (1) die Sätze, die das echte tmux schreibt, und
// (2) der ganze Weg einer Öffnung über das Testkit: ein tmux vor dem echten, das beim new-session eines Slots scheitert.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { branchTestkit, post } from "./branches-testkit";
import { tmuxSagt } from "./tmux";

const REAL_TMUX = Bun.which("tmux");
if (!REAL_TMUX) throw new Error("tmux fehlt im PATH");

describe("tmux' eigener Satz über ein gescheitertes new-session", () => {
  test("die Sätze, die das echte tmux schreibt, werden erkannt, ohne Pfad und Namen", () => {
    const dir = mkdtempSync("/tmp/tsagt-");
    const sock = join(dir, "s");
    const run = (...args: string[]) => Bun.spawnSync([REAL_TMUX, "-f", "/dev/null", ...args], { stdout: "pipe", stderr: "pipe" });
    try {
      expect(run("-S", sock, "new-session", "-d", "-s", "a", "sleep", "30").exitCode).toBe(0);
      const doppelt = run("-S", sock, "new-session", "-d", "-s", "a", "sleep", "30");
      expect(doppelt.exitCode).toBe(1);
      expect(tmuxSagt(doppelt.stderr.toString())).toBe("duplicate session");
      run("-S", sock, "kill-server");
      const fehlt = run("-N", "-S", join(dir, "nie"), "new-session", "-d", "-s", "a", "true");
      expect(fehlt.exitCode).toBe(1);
      expect(tmuxSagt(fehlt.stderr.toString())).toBe("error connecting (No such file or directory)");
    } finally {
      run("-S", sock, "kill-server");
      rmSync(dir, { recursive: true, force: true });
    }
    expect(tmuxSagt("server exited unexpectedly\n")).toBe("server exited unexpectedly");
    expect(tmuxSagt("create window failed: fork failed: Resource temporarily unavailable")).toBe("create window failed: fork failed: Resource temporarily unavailable");
    // was kein ganzer Satz von tmux ist, sagt nichts: auch eine Zeile, die einen enthält, und Ziffern (ein Fingerabdruck) im Fehlerwort
    expect(tmuxSagt("-u -L x new-session -d export FLEET_SELF_MARK='ab12'; server exited unexpectedly")).toBeNull();
    expect(tmuxSagt("create window failed: fork failed: ab12cd")).toBe("create window failed");
    expect(tmuxSagt("couldn't create directory /tmp/x (Read-only file system)")).toBe("couldn't create directory (Read-only file system)");
    expect(tmuxSagt("")).toBeNull();
  });
});

const { BIN, TMP, fixture, life, cleanup } = branchTestkit();
afterAll(cleanup);
// das tmux vor dem echten: beim new-session eines Slots (-s s<n>) tut es, was in TMP/art steht, sonst ist es das echte
const ART = join(TMP, "art");
writeFileSync(join(BIN, "tmux"), `#!/bin/sh\ncase " $* " in\n  *" new-session "*" -s s"[0-9]*)\n`
  + `    case "$(cat '${ART}' 2>/dev/null)" in\n`
  + `      satz) echo 'server exited unexpectedly' >&2; exit 1;;\n`
  + `      zeile) printf '%s\\n' "$*"; printf '%s\\n' "$*" >&2; exit 1;;\n    esac;;\nesac\nexec '${REAL_TMUX}' "$@"\n`, { mode: 0o755 });

describe("eine Öffnung, deren new-session scheitert", () => {
  test("die Antwort nennt tmux' Satz, und eine Ausgabe, die keiner seiner Sätze ist, nie", async () => {
    const f = fixture();
    writeFileSync(ART, "satz");
    const [mitSatz] = await life(f, [post("/api/slots/7/open", { cwd: f.repo, label: "Satz" })]);
    writeFileSync(ART, "zeile");
    const [mitZeile] = await life(f, [post("/api/slots/8/open", { cwd: f.repo, label: "Zeile" })]);
    expect([mitSatz?.status, mitSatz?.body.error]).toEqual([503, "tmux new-session unavailable (exited 1): tmux says server exited unexpectedly"]);
    expect([mitZeile?.status, mitZeile?.body.error]).toEqual([503, "tmux new-session unavailable (exited 1)"]);
  }, 90_000);
});
