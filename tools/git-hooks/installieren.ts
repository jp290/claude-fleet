#!/usr/bin/env bun
// LEGT DAS PUSH-TOR (tools/git-hooks/pre-push) in den Hook-Ordner eines Repos: bei einem Checkout mit Worktrees der gemeinsame
// (.git/hooks, oder core.hooksPath, wenn gesetzt), bei einem bare Repo sein eigener. Andere Hooks (post-checkout, post-commit …)
// bleiben unberührt, und ein fremder pre-push wird nie überschrieben: dann bricht der Installer ab und nennt die Datei.
//
//   bun tools/git-hooks/installieren.ts [<repo>]     (Default: der Haupt-Checkout dieses Repos)
//
// Exit: 0 installiert oder schon da · 1 abgelehnt (fremder pre-push) oder Fehler
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const HOOK_QUELLE = join(import.meta.dir, "pre-push");
/** Die zweite Zeile des Hooks, an der der Installer einen älteren eigenen erkennt (und ihn erneuern darf); der Satz anderswo zählt nicht. */
export const MARKE = "# push-tor: Fleets pre-push hook";
export const istEigenerHook = (text: string): boolean => text.startsWith("#!/bin/sh\n") && (text.split("\n")[1] ?? "").startsWith(MARKE);

export function installiere(repo: string): { datei: string; was: "neu" | "erneuert" | "gleich" } {
  const r = Bun.spawnSync(["git", "-C", repo, "rev-parse", "--path-format=absolute", "--git-path", "hooks"], { stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`${repo} ist kein git-Repo: ${r.stderr.toString().trim().slice(0, 200)}`);
  const ordner = r.stdout.toString().trim(), datei = join(ordner, "pre-push"), hook = readFileSync(HOOK_QUELLE, "utf8");
  let was: "neu" | "erneuert" | "gleich" = "neu";
  if (existsSync(datei)) {
    const da = readFileSync(datei, "utf8");
    if (da === hook) return { datei, was: "gleich" };
    if (!istEigenerHook(da)) throw new Error(`refused: ${datei} ist ein fremder pre-push-Hook; er bleibt, wie er ist`);
    was = "erneuert";
  }
  mkdirSync(ordner, { recursive: true });
  writeFileSync(datei, hook);
  chmodSync(datei, 0o755);
  return { datei, was };
}

if (import.meta.main) {
  const repo = process.argv[2] ?? dirname(Bun.spawnSync(["git", "-C", import.meta.dir, "rev-parse", "--path-format=absolute", "--git-common-dir"], { stdout: "pipe" }).stdout.toString().trim());
  try {
    const r = installiere(repo);
    console.log(`push-tor ${r.was === "gleich" ? "ist schon installiert" : r.was === "erneuert" ? "erneuert" : "installiert"}: ${r.datei}`);
  } catch (e) { console.error((e as Error).message); process.exit(1); }
}
