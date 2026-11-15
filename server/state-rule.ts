import { existsSync, realpathSync, statSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { join, resolve } from "node:path";

// WHERE A FLEET KEEPS ITS STATE (direction step 8): fleet.json with its tokens, the own packs, the session streams, every
// ledger and the binding in `.env` live in a folder of their own outside the checkout (uploads stay: each seat receives
// them in `<its cwd>/drops`, server/zustand-umzug.ts names them), so the
// checkout holds only code and `.gitignore` is no longer what keeps personal text out of a commit. One rule, in this
// order, for the server and for every script (they ask `bun server/state-dir.ts <checkout>`, so nobody spells it twice):
//   1. FLEET_STATE_DIR, when set and not empty: exactly that folder (relative: against the working directory).
//   2. A tree that is no main checkout keeps its state beside server.ts: a copy without `.git` (an e2e stage from `git
//      archive`, a test instance's rsync copy, an image) can commit nothing and its harness reads its state there, and a
//      linked worktree (its `.git` is a file) runs only test servers, whose state goes when the worktree goes.
//   3. A checkout whose own folder still holds fleet.json while the outside folder holds none is a Fleet from before this
//      step: it keeps running where it is until `./zustand-umzug.sh` moves it, so no start changes by itself.
//   4. Otherwise `~/.local/state/claude-fleet/fleets/<key>` (~ the account's home, see accountHome), the key being the
//      checkout's real path with its slashes as dashes (`/srv/fleet` → `srv-fleet`): two checkouts on one machine never
//      share a state, and the name says whose it is.
// This module only holds the rule and decides nothing at import. The one decision for THIS process, STATE_DIR, is made in
// server/state-dir.ts when the first module that needs it imports it: a tool, a test or the e2e trail that only asks the
// rule for some checkout must not fix that decision earlier, before a test file has set its own FLEET_STATE_DIR.
export type StateDirWhy = "env" | "copy" | "checkout" | "outside";
export type StateDirChoice = { readonly dir: string; readonly why: StateDirWhy; readonly outside: string };

export const STATE_HOME_REL = join(".local", "state", "claude-fleet", "fleets");

// the account's own home from the user database, not $HOME: a fenced seat, a sandbox or a test runs with a HOME of its
// own, and a script it starts must still find the Fleet's state where the server keeps it
export function accountHome(env: Record<string, string | undefined> = process.env): string {
  try { const h = userInfo().homedir; if (h) return h; } catch { /* no entry for this uid */ }
  return env.HOME || homedir();
}

const isMainCheckout = (checkout: string): boolean => { try { return statSync(join(checkout, ".git")).isDirectory(); } catch { return false; } };

const real = (p: string): string => { try { return realpathSync(p); } catch { return resolve(p); } };

export function stateKeyOf(checkout: string): string {
  return real(checkout).replace(/^\/+/, "").replace(/\/+$/, "").replace(/\//g, "-") || "root";
}

export function outsideStateDirOf(checkout: string, home: string): string {
  return join(home, STATE_HOME_REL, stateKeyOf(checkout));
}

export function stateDirChoice(checkout: string, env: Record<string, string | undefined> = process.env,
  home: string = accountHome(env)): StateDirChoice {
  const outside = outsideStateDirOf(checkout, home);
  if (env.FLEET_STATE_DIR) return { dir: resolve(env.FLEET_STATE_DIR), why: "env", outside };
  if (!isMainCheckout(checkout)) return { dir: checkout, why: "copy", outside };
  if (existsSync(join(checkout, "fleet.json")) && !existsSync(join(outside, "fleet.json")))
    return { dir: checkout, why: "checkout", outside };
  return { dir: outside, why: "outside", outside };
}

export const stateDirFor = (checkout: string, env?: Record<string, string | undefined>, home?: string): string =>
  stateDirChoice(checkout, env, home).dir;

// THE BINDING IN THE STATE FOLDER. `.env` names this Fleet's addresses, hosts, models and switches, and may carry a
// credential: it belongs to this Fleet, not to its code, so it lives in the state folder. Bun loads only the `.env` of the
// working directory by itself; server/state-env.ts, the first import of server.ts, calls this for the state folder
// (process.loadEnvFile) before any other module reads the environment. What is set already (the shell's environment, a
// `.env` Bun loaded from the working directory) wins. The watchdog sources the same file in the srv pane, so under it
// this changes nothing. Returns the names it set, never their values.
export function loadStateEnv(dir: string): string[] {
  const before = new Set(Object.keys(process.env));
  try { process.loadEnvFile(join(dir, ".env")); }
  catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; }
  return Object.keys(process.env).filter((k) => !before.has(k));
}
