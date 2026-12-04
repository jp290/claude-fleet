// WHAT A CLAUDE SESSION FLEET STARTS GETS ON ITS LINE BEYOND MODEL AND CUT (K16 E6 + E10a,
// docs/neuaufbau/befunde/18-einstellungen.md §3.2 and §5.1). Owner 15.10.: „[Zitat entfernt]“
//  and „[Zitat entfernt]“
//  — the compaction half is
// overtaken since 05f21764e (owner Z129/Z132, befunde/23): Claude Code's own compaction stays the fallback
// and is switched off only where Fleet itself acts at the cap (StartFacts.handoverOn,
// server/succession.ts#autoCompactOff). One pure function, so the spawn line (server.ts#agentCmd) and its
// tests read the same answer.
//
// Measured on claude 2.1.300 (befunde/18 §3.2): with the built-in classifier environment, auto blocks
// exactly POST /api/deploy and a tmux delivery into a sibling pane; with the Fleet environment below both
// pass and a push to GitHub stays blocked. `--settings` is a per-launch source for `autoMode` and, with the
// handover on, for `autoCompactEnabled: false` (§5.1: no autocompact check at all, 265 869 tokens without
// compaction, /compact by hand still works) — nothing is written to ~/.claude/settings.json or ~/.claude.json.
import { AUTOMODE_ENVIRONMENT } from "./automode-environment";

export type ClaudeStartRole = "lane" | "main" | "orchestrator" | "generic";
export type ClaudePermissionMode = "auto" | "bypassPermissions";

// Lane, Bau and MAIN run in auto (Bauleitung 15.10.). The Orchestratorin runs in bypass (owner 20.10.: „[Zitat entfernt]“): the classifier blocked her setting up and
// reviewing a build seat as „[Zitat entfernt]“, down to a grep. The worker tier keeps
// `--permission-mode dontAsk` with its allowlist on its own line (server.ts CLAUDE_HARNESS.worker).
export const PERMISSION_MODE: Readonly<Record<ClaudeStartRole, ClaudePermissionMode>> = {
  lane: "auto", main: "auto", orchestrator: "bypassPermissions", generic: "auto",
};

// the brief sentence every auto session reads at its start (befunde/18 §3.2)
export const AUTO_MODE_BRIEF = "AUTO-MODE: You run in auto mode. When the classifier blocks an action, that is an answer: "
  + "don't work around it and don't repeat it unchanged. If your task depends on it, tell your lead and give the reason for the block. "
  // the known cases, and the person's step for each (direction step 4): a lane and a MAIN borrow it, a seat also has it as a skill
  + "The cases Fleet knows, and the person's step for each: GET /api/self/context/classifier-in-fleet.";

// THE SENTENCE FOLLOWS THE MODE THE LINE REALLY SETS (Mängel 144): a door's choice (manual, plan …) beats the role's auto, so a seat
// started in manual never reads "You run in auto mode". `mode` is the --permission-mode of the line (server.ts#startMode), null = none.
// agentCmd and the Fassung (fassungFleetStart) read this one.
export const autoModeZeile = (mode: string | null): string | null => mode === "auto" ? AUTO_MODE_BRIEF : null;
// A SEAT IN ITS OWN SETUP reads no AUTO-MODE brief (its line stays the person's own), but in auto it meets the same classifier: one pointer
// to the known cases, through the door every seat has (checker step 4 round 2, D3: a seat with its own or no library had no way to them)
export const KLASSIFIZIERER_ZEIGER = "AUTO-MODE: When the classifier blocks an act in Fleet, GET /api/self/context/classifier-in-fleet names "
  + "the known cases, what to do instead and, for each, the step only the person can take.";
export const eigenAutoZeile = (mode: string | null): string | null => mode === "auto" ? KLASSIFIZIERER_ZEIGER : null;

export interface StartFacts {
  role: ClaudeStartRole;
  // Fleet acts at the cap for this spawn (server.ts#ensureSlot: claude, and
  // server/succession.ts#autoCompactOff — basePct > 0 and a choice other than "hint"): Fleet hands over
  // before the window ends, so Claude Code's own compaction is switched off. Otherwise it stays on as the
  // last hold at the window's end (owner 10:4x „[Zitat entfernt]“).
  handoverOn: boolean;
  fleetUrl: string;
  tmuxSocket: string;
  // the internal hub remote, null when this server has none; never written into a tracked file
  hub: { remote: string; url: string; host: string } | null;
  // FLEET_NO_BYPASS (a test instance with real seats, testinstanz.sh up --real-seats): no role starts in bypass,
  // the Orchestratorin included — she gets auto and its brief line like every other role
  noBypass?: boolean;
  // where the owner's key lies for this start (keyReadDeny); absent = no read rule, as in a line that only asks for the mode
  keyPlaces?: KeyPlaces;
}

export interface StartAspects {
  mode: ClaudePermissionMode;
  settings: { autoMode: { environment: string[] }; autoCompactEnabled?: false; permissions?: { deny: string[] } };
  // the auto-mode sentence, null for a session that runs without the classifier
  briefLine: string | null;
}

const PLACEHOLDER = /\{(fleetUrl|tmuxSocket|hubRemote|hubUrl|hubHost)\}/g;
const HUB_PLACEHOLDER = /\{hub(?:Remote|Url|Host)\}/;

// The template carries no address (a tracked file must not name this machine's hosts); the facts fill
// it per spawn. An entry about the hub is dropped whole when this server has no hub remote.
export function fillEnvironment(template: readonly string[], f: StartFacts): string[] {
  const values: Record<string, string> = { fleetUrl: f.fleetUrl, tmuxSocket: f.tmuxSocket,
    hubRemote: f.hub?.remote ?? "", hubUrl: f.hub?.url ?? "", hubHost: f.hub?.host ?? "" };
  return template.filter((e) => f.hub || !HUB_PLACEHOLDER.test(e))
    .map((e) => e.replace(PLACEHOLDER, (_, k: string) => values[k] ?? ""));
}

// A REAL SEAT STARTS NO FURTHER CLAUDE (acceptance 22.10.): it runs under the owner's HOME, whose shell puts the real claude
// first on PATH, so its Bash would reach it past the test instance's wrapper — uncounted, and `--dangerously-skip-permissions`
// there asks nothing. The rules deny the command by name and by path; the classifier still stands in front of anything else.
// was die Fassung für „keine Pack-Server auf der Zeile“ sagt (server.ts#fassungFleetStart); die Zeile selbst trägt dann kein --mcp-config
export const MCP_CONFIG_KEINE = "--mcp-config keine";

export const REAL_SEAT_DENY: readonly string[] = ["Bash(claude:*)", "Bash(*/claude *)", "Bash(*/claude)"];

// THE OWNER'S KEY BEHIND A READ RULE (Strang DD; system concept „[Zitat entfernt]“): `token` in fleet.json opens
// every door Fleet has, and no seat holds it (the Orchestratorin has her self door, ./ctl.sh
// reads the file in its own process). Claude Code's Read deny rules hold in every mode and also cover the file commands Bash names
// (cat, head, tail, sed …); a script that opens the file itself gets past them (code.claude.com/docs/en/permissions, „Read and Edit“).
// `//` is the absolute form: one leading slash would anchor at the settings source. A deny written for a path also holds for a
// symlink to it, and each place is named by its spelling and its real path, so /tmp and /private/tmp both match.
// `stateDirs`: the state folder (server/state-dir.ts): fleet.json with the save's .bak, .corrupt and .tmp files, .env with its backups;
// `envDirs`: Fleet's checkout, where .env lay before the state folder; `worktreeRoots`: the folder of the checkout's worktrees, each of
// which gets a .env copy (server.ts#laneScaffoldFor), so a seat reads neither its own copy nor a sibling's. A foreign repo's own .env
// is not Fleet's key and stays readable.
export interface KeyPlaces { stateDirs: readonly string[]; envDirs: readonly string[]; worktreeRoots: readonly string[] }
export const keyReadDeny = (k: KeyPlaces): string[] => [...new Set([
  ...k.stateDirs.flatMap((d) => [`Read(/${d}/fleet.json*)`, `Read(/${d}/.env*)`]),
  ...k.envDirs.map((d) => `Read(/${d}/.env*)`),
  ...k.worktreeRoots.map((w) => `Read(/${w}/*/.env*)`)])];

export function startAspects(f: StartFacts, template: readonly string[] = AUTOMODE_ENVIRONMENT): StartAspects {
  const mode: ClaudePermissionMode = f.noBypass ? "auto" : PERMISSION_MODE[f.role];
  const deny = [...(f.keyPlaces ? keyReadDeny(f.keyPlaces) : []), ...(f.noBypass ? REAL_SEAT_DENY : [])];
  return {
    mode,
    settings: { autoMode: { environment: fillEnvironment(template, f) },
      ...(f.handoverOn ? { autoCompactEnabled: false as const } : {}),
      ...(deny.length ? { permissions: { deny } } : {}) },
    briefLine: autoModeZeile(mode),
  };
}

// FLEET_CMD carried the bypass flag (`claude --dangerously-skip-permissions`, the old opt-in). Fleet now
// sets the mode per role itself, so the flag is taken off the line of every session that gets one;
// a line Fleet sets no mode on (container adapter, foreign harness) keeps FLEET_CMD as it is.
export function withoutSkipPermissions(cmd: string): string {
  return cmd.split(/\s+/).filter((t) => t && t !== "--dangerously-skip-permissions").join(" ");
}

// `ssh://user@host/path` or scp-like `user@host:path` → `user@host`; anything else (a local path, https) → null
export function hubHostOf(url: string): string | null {
  const ssh = /^ssh:\/\/([^/:]+)(?::\d+)?\//.exec(url);
  if (ssh) return ssh[1] ?? null;
  const scp = /^([^/@:\s]+@[^/:\s]+):/.exec(url);
  return scp?.[1] ?? null;
}

// WHICH ROLE A CLAUDE SPAWN KNOWS (server.ts#ensureSlot), and with it the tools and list cut on its line
// (server.ts#agentCmd): a lane by its worktree, the Orchestratorin by her position, a MAIN only when a Program
// is bound to her at this spawn — a MAIN founded in the window is bound after her first spawn and starts
// "generic". Any other harness: null, Fleet puts none of this on its line.
export function spawnListRole(f: { claude: boolean; lane: boolean; orchestrator: boolean; boundMain: boolean }): ClaudeStartRole | null {
  if (!f.claude) return null;
  return f.lane ? "lane" : f.orchestrator ? "orchestrator" : f.boundMain ? "main" : "generic";
}

// THE OCCUPATION'S LAST CLAUDE SPAWN as the board reads it (K16 R3, Bauleitung 16.10.: which tools a running MAIN
// really has). Bound to the occupation like a standing handover: persisted with the slot, so a server restart keeps
// it, and a record of another occupation, or a malformed one, loads as none. No timestamp: a restart that re-runs the
// spawn must leave the persisted record as it was (e2e/lanes-lifecycle.ts), and nothing read one. `bau`: a "generic" seat
// that builds and so started with its own tools (.fleet/sitz-werkzeuge.json). `eigen`: a "generic" seat that started in its
// own setup (server/eigenes-setup.ts#eigenesSetup); the succession tick reads it (server.ts#thresholdFor).
// `startModus`: an own-setup seat whose line carries no --permission-mode starts in the mode Claude Code picks, read once at this spawn
// (server/fassung-umfeld.ts#eigenerStartModus, W3 Auftrag 22 E2); the self door and the brief use it instead of reading the files again.
// `frisch`: the time of the einrichten door with wann jetzt this spawn read its start for (server/einrichten-jetzt.ts); absent = none.
export interface SlotSpawn { role: ClaudeStartRole; openedAt: number; bau?: true; eigen?: true; bibliothek?: SpawnBibliothek; startModus?: StartModus; frisch?: number }
export interface StartModus { modus: string; quelle: string }
// FLEETS BIBLIOTHEK AT THAT SPAWN (server/sitz-wissen.ts): which start block the conversation reads. Claude Code records
// the system prompt on a conversation's first request and keeps it after --resume until the conversation is compacted
// (code.claude.com/docs/en/cli-reference, „System prompt flags in resumed conversations“). `wirksam` = the sha256 of the
// block in that recorded prompt (null: not known to be in it), `zuletzt` = the block the newest spawn appended, `am` =
// that spawn, so a compaction after it makes `zuletzt` the one that counts.
export interface SpawnBibliothek { wirksam: string | null; zuletzt: string; am: number }
const START_ROLES: readonly string[] = ["lane", "main", "orchestrator", "generic"];
const SHA = /^[0-9a-f]{64}$/;
export function slotSpawnFrom(raw: unknown, openedAt: number): SlotSpawn | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.role !== "string" || !START_ROLES.includes(r.role) || r.openedAt !== openedAt) return null;
  const b = typeof r.bibliothek === "object" && r.bibliothek !== null ? r.bibliothek as Record<string, unknown> : null;
  const bibliothek = b && (b.wirksam === null || typeof b.wirksam === "string" && SHA.test(b.wirksam)) && typeof b.zuletzt === "string"
    && SHA.test(b.zuletzt) && typeof b.am === "number" && Number.isFinite(b.am) ? { wirksam: b.wirksam as string | null, zuletzt: b.zuletzt, am: b.am } : null;
  const m = typeof r.startModus === "object" && r.startModus !== null ? r.startModus as Record<string, unknown> : null;
  const startModus = m && typeof m.modus === "string" && m.modus && typeof m.quelle === "string" ? { modus: m.modus, quelle: m.quelle } : null;
  return { role: r.role as ClaudeStartRole, openedAt, ...(r.role === "generic" && r.bau === true ? { bau: true as const } : {}),
    ...(r.role === "generic" && r.eigen === true ? { eigen: true as const } : {}), ...(bibliothek ? { bibliothek } : {}),
    ...(r.role === "generic" && r.eigen === true && startModus ? { startModus } : {}),
    ...(typeof r.frisch === "number" && Number.isFinite(r.frisch) && r.frisch > 0 ? { frisch: r.frisch } : {}) };
}
