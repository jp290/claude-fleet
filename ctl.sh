#!/bin/sh
# ctl.sh — the Fleet controller's mechanical moves, as verbs instead of hand-typed curl.
#
# WHY THIS EXISTS. A controller (or any MAIN) spends its turns on DECISIONS; the moves that carry
# them are mechanical and were being retyped every session. Measured in one controller night
# (2026-09-07 04:44–05:20, slot 10): `{"slot":1}` instead of `{"target":1}` in a watch body (400
# "bad target"), a SHORT sha in an audit watch (400 — the route wants a full object id), three
# attempts at the fleetReports field shape, and three scratch monitors written from scratch because
# the last session's died with its scratchpad. None of that is judgement. All of it costs a turn,
# and a weaker model in the role pays it twice.
#
# WHAT IT IS NOT. It adds no capability: every verb goes through a route that already exists, with
# the credential the caller already has. It decides nothing — no verb picks a lane, a task or a
# moment. What it removes is the retyping and the field-shape guessing.
#
# TOKEN HYGIENE (AGENTS.md §Hard limits). ensureSlot bakes the self-credentials into every
# pane's zsh string, so `ps -eo command` prints FOREIGN slots' tokens. NOTHING in this file ever
# prints a process command line — `lock` deliberately reports pid/birth/elapsed and NOT the
# holder's command, which is the one place e2e-stage.sh's own wait message does print one.
#
# THE VERB LIST IS A CONTRACT. CTL_VERBS below is the single source for the usage block AND for
# e2e/pins.ts, which holds it against §Werkzeuge in docs/controller.md in both directions: a verb
# with no paragraph, and a paragraph with no verb, are both failures. A dash in a verb name is the
# CLI's space — `wait-merge` is typed `./ctl.sh wait merge 5`.
set -u

CTL_VERBS="get merges lock ctx report task audits watch events inbox comment file land dispatch wait-merge wait-change send reply status commit-main"

usage() {
  cat <<'USAGE'
ctl.sh — the controller's mechanical moves. One decision per call, made by you, not by this script.

  get <path> [--keys] [--json]     GET any route under /api/ with the credential that route wants
                                   (owner; the self token for /api/self) — --keys prints the shape,
                                   not the body. GET only, /api/ only, both refusals by name.
  merges [--json]                  which lands are persisted/unfinished; exit 1 while one is in flight
                                   (in a Fleet pane: GET /api/self/merges — Orchestratorin, bound MAIN)
  lock [--reap] [--json]           suite-mutex health; --reap removes a lock whose holder is dead
  ctx [slot] [--json]              measured context fill of a slot (default: your own)
  report <taskId> [--full] [--json]   the newest fleet-report filed for that task
  task <taskId> [--full] [--json]  one queue row and its lane off GET /api/lane?task=: status, card, start
                                   plan, newest report, outcome, audit — one line each, source named
  audits [--last N] [--fail <text>] [--sha <sha>] [--json]
                                   post-land audit rows off the route, adjudication joined; the first
                                   line says whether an audit is running or waiting right now
  watch lane|merge <slot> | audit <sha> [--repo <path>] [--idle <sec>] [--json]
                                   arm one self-watch; idleSec defaults to 0
  events [--ack] [--json]          your own FleetEvents; --ack closes the delivered ones
  inbox [--program <id>] [--ack <id>|--ack-all] [--json]   read your Program inbox; acknowledge one or the unread entries
  comment <taskId> <textfile> [--json]    append an owner comment (1–2000 characters)
  file <cardjson> [--program <id>] [--json]   file a pending task with an author card; self credential when present
  land <slot> [--wait] [--json]    POST the land; --wait blocks to the verdict and arms the audit watch
  dispatch <taskId> [--force] [--json]   hand-start a queued row, refusing over the lane cap
  wait merge <slot> [--json]       block until that lane's merge is terminal (in a pane: GET /api/self/merges)
  wait change [--tasks a,b,c] [--json]   block until fleet state moves, then print what moved
  send --main <programId> <textfile> [--json]
                                   resolve the Program's bound MAIN slot NOW, refuse a lane/dead/recycled one, then /send
                                   (in a Fleet pane: the Program's inbox through /api/self/messages, notice typed at once)
  send --orchestrator <textfile> [--program <id>] [--json]
                                   address the Orchestrator through /api/self/messages with the self token
  send --lane <slot> <textfile> [--json]
                                   read the lane occupant now, then /send with its openedAt pin
  send --seat <slot> <textfile> [--json]
                                   write another seat through the mailbox (/api/self/messages, self token): it arrives once,
                                   shows as read, and never lands as the owner's input; the door names the rules if it refuses
  reply <messageId> <textfile|-> [--log <file>] [--line <text>] [--program <id>] [--json]
                                   answer a message in one call: to its sender, replyTo set, marked read,
                                   one line appended to --log (self token; ≤10000 characters)
  status [--full] [--json]         where things stand: seats, merge checks, lands, audit, helpers, unread
                                   messages — one line each (self doors + owner routes; UNKNOWN named)
  commit main -m <msgfile> [--budget <sec>] [--json]      (also typed commit-main)
                                   wait (bounded) for `merges` exit 0, git commit the staged index in the main
                                   checkout, then push it ff-only to FLEET_HUB_REMOTE if one is set
                                   (exit 3 = committed here, NOT on the hub; the line names the repair),
                                   then ask POST /api/self/repos/audit-tip (in a Fleet pane; the owner door
                                   POST /api/repos/audit-tip without a self token) to queue the tip's full audit once

<slot> is a slot number or a lane name like 4A (band + letter, the `name` GET /api/sessions serves);
a name no lane holds exits 1 and says the name. `send --lane` accepts either form.

Credentials (each verb names the one it is missing and exits 2):
  FLEET_CTL_URL    else FLEET_HOST from <home>/.env, port FLEET_PORT or 8790
  FLEET_CTL_TOKEN  else FLEET_TOKEN, else `token` in <home>/fleet.json   (owner verbs)
  FLEET_SELF_TOKEN as exported into every pane                           (self verbs)
  FLEET_CTL_HOME   the checkout whose state folder holds fleet.json/.env/the ledgers (default: the main checkout)
USAGE
}

# --- where home is -----------------------------------------------------------------------------
# fleet.json, .env and the three ledgers are gitignored and live ONLY in the main checkout, so a
# LANE running this script must look there — the same anchor state.sh uses, and for the same reason.
# FLEET_CTL_HOME overrides it outright, which is how the suite points these verbs at a throwaway
# instance instead of the live fleet.
rp() { [ -n "${1:-}" ] && (cd "$1" 2>/dev/null && pwd -P) || printf '%s\n' "${1:-}"; }
CTL_DIR=$(rp "$(dirname "$0")")
if [ -n "${FLEET_CTL_HOME:-}" ]; then
  HOME_DIR=$(rp "$FLEET_CTL_HOME")
else
  HOME_DIR=$(rp "$(dirname "$(git -C "$CTL_DIR" rev-parse --path-format=absolute --git-common-dir 2>/dev/null)")")
  [ -f "$HOME_DIR/server.ts" ] || HOME_DIR=$CTL_DIR
fi
export CTL_HOME="$HOME_DIR"
# fleet.json, .env and the ledgers live in that checkout's STATE FOLDER (server/state-dir.ts), asked by the rule the
# server follows: outside the checkout once ./zustand-umzug.sh moved them, the checkout itself before. Without bun or the
# module it is the checkout, as it was. The binding falls back to the checkout's own .env, which Bun also reads.
# Asked from inside that checkout: Bun loads the .env of its working directory, and the caller's (a foreign repo's)
# must never choose where this script reads the URL and the owner token from.
STATE_DIR_OF=$(cd "$HOME_DIR" 2>/dev/null && bun "$CTL_DIR/server/state-dir.ts" "$HOME_DIR" 2>/dev/null) || STATE_DIR_OF=""
CTL_STATE_DIR=${STATE_DIR_OF:-$HOME_DIR}
CTL_ENV="$CTL_STATE_DIR/.env"
[ -f "$CTL_ENV" ] || CTL_ENV="$HOME_DIR/.env"
export CTL_STATE_DIR

# --- base url ----------------------------------------------------------------------------------
if [ -n "${FLEET_CTL_URL:-}" ]; then
  CTL_URL=${FLEET_CTL_URL%/}
else
  _host=""; _port=""
  if [ -f "$CTL_ENV" ]; then
    _host=$(sed -n "s/^FLEET_HOST=['\"]\{0,1\}\([^'\"]*\)['\"]\{0,1\}$/\1/p" "$CTL_ENV" | tail -1)
    _port=$(sed -n "s/^FLEET_PORT=['\"]\{0,1\}\([^'\"]*\)['\"]\{0,1\}$/\1/p" "$CTL_ENV" | tail -1)
  fi
  [ -n "$_host" ] || _host=127.0.0.1
  [ -n "$_port" ] || _port=8790
  CTL_URL="http://$_host:$_port"
fi
export CTL_URL

# --- credentials, resolved lazily: a verb that needs none must never fail for want of one --------
owner_token() {
  if [ -n "${FLEET_CTL_TOKEN:-}" ]; then printf '%s' "$FLEET_CTL_TOKEN"; return 0; fi
  if [ -n "${FLEET_TOKEN:-}" ]; then printf '%s' "$FLEET_TOKEN"; return 0; fi
  [ -f "$CTL_STATE_DIR/fleet.json" ] || return 1
  # the token is the FIRST key saveState writes, one per line (JSON.stringify(..., null, 2))
  sed -n 's/^  "token": "\([^"]*\)".*/\1/p' "$CTL_STATE_DIR/fleet.json" | head -1
}
need_owner() {
  CTL_TOKEN=$(owner_token 2>/dev/null || true)
  if [ -z "${CTL_TOKEN:-}" ]; then
    printf 'ctl.sh %s: no owner token — set FLEET_CTL_TOKEN, or run where %s/fleet.json is readable\n' \
      "$1" "$HOME_DIR" >&2
    exit 2
  fi
  export CTL_TOKEN
}
# A FLEET PANE SPEAKS WITH ITS OWN CREDENTIAL (bau/ohne-owner-token): a verb with a self door takes it whenever this
# shell carries FLEET_SELF_TOKEN and no owner token was handed to it explicitly (FLEET_CTL_TOKEN/FLEET_TOKEN — the owner's
# terminal, the suite). owner_token's fleet.json lookup is then never reached; that lookup is how a session borrowed the
# owner's credential without anyone handing it over.
pane_self() { [ -n "${FLEET_SELF_TOKEN:-}" ] && [ -z "${FLEET_CTL_TOKEN:-}" ] && [ -z "${FLEET_TOKEN:-}" ]; }
need_self() {
  if [ -z "${FLEET_SELF_TOKEN:-}" ]; then
    printf 'ctl.sh %s: no self token — FLEET_SELF_TOKEN is exported into every Fleet pane; this shell has none\n' "$1" >&2
    exit 2
  fi
  export CTL_SELF="$FLEET_SELF_TOKEN"
}
need_state() {
  if [ ! -f "$CTL_STATE_DIR/fleet.json" ]; then
    printf 'ctl.sh %s: %s/fleet.json is not readable — set FLEET_CTL_HOME to the checkout the server runs in, or FLEET_STATE_DIR to its state folder\n' \
      "$1" "$CTL_STATE_DIR" >&2
    exit 2
  fi
}
# A SLOT ARGUMENT IS A NUMBER OR A LANE NAME (S5). A lane's name is its band plus its persisted
# letter — `4A`, what the Leiste shows and GET /api/sessions serves as `name` (server.ts#laneNameOf).
# Only the FORM is checked here; the name is resolved by the embedded program (`slotArg`) against
# that poll, which needs the owner token even for a verb that otherwise runs on the self token.
# Anything else is refused before a request is built — `Number("x")` used to put NaN on the route.
slot_arg() {
  printf '%s' "$2" | grep -Eq '^[0-9]+([A-Z]+)?$' || {
    printf 'ctl.sh %s: "%s" is neither a slot number nor a lane name like 4A\n' "$1" "$2" >&2; exit 2; }
  case "$2" in *[A-Z]) need_owner "$1" ;; esac
  export CTL_SLOT="$2"
}

# --- the embedded bun program ------------------------------------------------------------------
# The JS travels through a TEMP MODULE, never through `$(cat <<EOF)`. That shape looks tidier and is
# a trap: bash 3.2 (which is `sh` on this machine) re-scans a here-document nested inside a command
# substitution for the closing paren and gets it wrong the moment the body carries nested quotes —
# measured here, the `lock` block's `grep -c '^/bin/sh ...'` line made the shell swallow the branch's
# own `;;` and run the NEXT verb's program instead. A plain heredoc REDIRECTION is parsed by nobody.
CTL_TMP="${TMPDIR:-/tmp}/ctl.$$.mjs"
trap 'rm -f "$CTL_TMP"' EXIT INT TERM
js_head() { cat > "$CTL_TMP" <<'EOF'
const HOME = process.env.CTL_HOME, STATE = process.env.CTL_STATE_DIR || HOME, URL_ = process.env.CTL_URL;
const JSONOUT = process.env.CTL_JSON === "1";
const fs = require("fs");
const readState = () => JSON.parse(fs.readFileSync(STATE + "/fleet.json", "utf8"));
const ownerH = () => ({ "content-type": "application/json", authorization: "Bearer " + process.env.CTL_TOKEN,
  ...(process.env.FLEET_SELF_TOKEN ? { "x-fleet-self-token": process.env.FLEET_SELF_TOKEN } : {}) });
const selfH = () => ({ "content-type": "application/json", "x-fleet-self-token": process.env.CTL_SELF });
const chosenProgram = process.env.CTL_CHOICE;
const selfError = (r, verb) => {
  const error = r.body?.error ?? "refused";
  const choice = r.status === 409 && /^this session is bound MAIN of \d+ active programs \(([^)]+)\).*name the one this act belongs to as programId$/.exec(error);
  return choice ? `choose a Program: ./ctl.sh ${verb} … --program <id> (available: ${choice[1]})` : error;
};
// THE ORCHESTRATOR'S WAY, asked only AFTER a self door refused this session as unbound: a lane and a
// bound MAIN never reach this, so their output is the one they had. The role is the server's
// (GET /api/self → position.role), never guessed from a label here. The answer is a sentence that
// names the door which carries the act — the verb does not switch credentials on its own.
const orchestratorWay = async (r, way) => {
  if (r.status !== 409 || !/^not the current bound MAIN of an active program/.test(r.body?.error ?? "")) return null;
  const me = await api("/api/self", { headers: selfH() });
  return me.ok && me.body?.position?.role === "orchestrator" ? way : null;
};
const api = async (path, opts = {}) => {
  const r = await fetch(URL_ + path, opts);
  const text = await r.text();
  let body = null;
  try { body = JSON.parse(text); } catch { body = { raw: text.slice(0, 400) }; }
  return { status: r.status, ok: r.ok, body };
};
const out = (obj, lines) => {
  if (JSONOUT) console.log(JSON.stringify(obj, null, 2));
  else for (const l of lines) console.log(l);
};
const ms = (n) => (typeof n === "number" ? Math.round(n / 1000) + "s" : "?");
// The six verify states server.ts names, kept apart on purpose: a skip, a timeout and a
// never-started are three different non-measurements and none of them is a pass.
const verifyWord = (v) => {
  if (!v) return "none";
  if (v.ok === true) return "ok";
  if (v.ok === false) return "FAILED";
  if (v.waitedOut) return "waitedOut";
  if (v.timedOut) return "timedOut";
  return "skipped";
};
// The slot a verb was given, off the /api/sessions rows: a number is itself, a lane name is the one
// row whose `name` it is. A name no lane holds EXITS 1 and says the name — it never falls through to
// the number of its band, which is the one mistake an address like `4A` makes possible.
const slotArg = (raw, rows, verb) => {
  if (!/^\d+[A-Z]+$/.test(raw)) return { id: Number(raw), name: null, row: (rows ?? []).find((x) => x.id === Number(raw)) ?? null };
  const row = (rows ?? []).find((x) => x.name === raw);
  // a server from before S3c serves lettered lanes and no `name`: that is "cannot resolve", not "free"
  if (!row && (rows ?? []).some((x) => x.worktree?.letter) && !(rows ?? []).some((x) => x.name)) {
    console.error(`${verb}: cannot resolve ${raw} — this server serves no lane names (older than S3c); give the slot number`);
    process.exit(2);
  }
  if (!row) { console.error(`${verb}: no lane named ${raw} on this fleet — the name is free or was never given`); process.exit(1); }
  return { id: row.id, name: raw, row };
};
const slotWord = (a) => a.name ? `slot ${a.id} (${a.name})` : `slot ${a.id}`;
// the rows slotArg reads, for the verbs that had no reason to fetch them before a name was given
const sessionRows = async (verb) => {
  const r = await api("/api/sessions", { headers: ownerH() });
  if (!r.ok) { console.error(`${verb}: /api/sessions ${r.status} — a lane name cannot be resolved without it`); process.exit(2); }
  return r.body.slots ?? [];
};
EOF
}
js_run() { bun "$CTL_TMP"; }

verb=${1:-}
[ -n "$verb" ] || { usage; exit 0; }
shift 2>/dev/null || true
# `wait merge` / `wait change` / `commit main` are one verb each, typed with a space (the dashed
# spelling `commit-main` reaches the same branch directly)
if [ "$verb" = "wait" ] || [ "$verb" = "commit" ]; then
  sub=${1:-}
  [ -n "$sub" ] || { printf 'ctl.sh %s: say `wait merge <slot>`, `wait change` or `commit main -m <msgfile>`\n' "$verb" >&2; exit 2; }
  shift
  verb="$verb-$sub"
fi

CTL_JSON=0
CTL_CHOICE=""
export CTL_JSON CTL_CHOICE
program_choice() {
  [ -z "$CTL_CHOICE" ] && printf '%s' "$2" | grep -Eq '^[0-9a-f]{1,64}$' || {
    printf '%s: give exactly one --program <id> (1–64 lowercase hex characters)\n' "$1" >&2; exit 2;
  }
  CTL_CHOICE=$2
}

case "$verb" in

inbox)
  ack=""
  while [ $# -gt 0 ]; do
    case "$1" in
      --json) CTL_JSON=1 ;;
      --program) program_choice inbox "${2:-}"; shift ;;
      --ack) [ -z "$ack" ] && [ $# -ge 2 ] || { printf 'inbox: give exactly one --ack <id> or --ack-all\n' >&2; exit 2; }; shift; ack=$1
        printf '%s' "$ack" | grep -Eq '^[0-9a-f]{24}$' || { printf 'inbox: bad entry id\n' >&2; exit 2; } ;;
      --ack-all) [ -z "$ack" ] || { printf 'inbox: give exactly one --ack <id> or --ack-all\n' >&2; exit 2; }; ack=all ;;
      *) printf 'inbox: unknown argument %s\n' "$1" >&2; exit 2 ;;
    esac
    shift
  done
  need_self inbox
  export CTL_ACK="$ack"
  js_head
  cat >> "$CTL_TMP" <<'EOF'
const ack = process.env.CTL_ACK;
const ORCHESTRATOR_INBOX = "inbox: the Orchestrator has no Program inbox — her messages are ./ctl.sh get '/api/self/messages?unread=1' (only the unread ones addressed to her), each receipted with POST /api/self/messages/<id>/read";
const fail = async (r) => {
  const way = await orchestratorWay(r, ORCHESTRATOR_INBOX);
  console.error(way ?? `inbox: ${r.status} ${selfError(r, "inbox")}`);
  process.exit(1);
};
const inboxPath = "/api/self/inbox" + (chosenProgram ? `?program=${encodeURIComponent(chosenProgram)}` : "");
let r;
const acknowledged = [];
if (ack && ack !== "all") {
  r = await api(`/api/self/inbox/${ack}/read`, { method: "POST", headers: selfH() });
  if (!r.ok) await fail(r);
  acknowledged.push(ack);
}
r = await api(inboxPath, { headers: selfH() });
if (!r.ok) await fail(r);
if (ack === "all") {
  for (const entry of r.body.entries ?? []) {
    if (entry.readBy !== null) continue;
    const read = await api(`/api/self/inbox/${entry.id}/read`, { method: "POST", headers: selfH() });
    if (!read.ok) await fail(read);
    acknowledged.push(entry.id);
  }
  r = await api(inboxPath, { headers: selfH() });
  if (!r.ok) await fail(r);
}
out({ ...r.body, acknowledged }, [`inbox: unread=${r.body.unread} dropped=${r.body.dropped} acknowledged=${acknowledged.length}`,
  ...(r.body.entries ?? []).map((e) => `${e.id} ${e.kind} ${e.readBy === null ? "unread" : "read"} ${e.ref}`),
  ...(r.body.unknown ?? []).map((e) => `unknown: ${e}`)]);
EOF
  js_run
  ;;

comment|file)
  target=""; input=""; auth=owner
  while [ $# -gt 0 ]; do
    case "$1" in
      --json) CTL_JSON=1 ;;
      --program) [ "$verb" = "file" ] || { printf 'comment: unknown flag --program\n' >&2; exit 2; }; program_choice file "${2:-}"; shift ;;
      --*) printf '%s: unknown flag %s\n' "$verb" "$1" >&2; exit 2 ;;
      *) if [ "$verb" = "comment" ] && [ -z "$target" ]; then target=$1
         elif [ -z "$input" ]; then input=$1
         else printf '%s: too many arguments\n' "$verb" >&2; exit 2; fi ;;
    esac
    shift
  done
  [ -f "$input" ] && [ -r "$input" ] || { printf '%s: give a readable file\n' "$verb" >&2; exit 2; }
  if [ "$verb" = "comment" ]; then
    printf '%s' "$target" | grep -Eq '^[a-z0-9]+$' || { printf 'comment: bad task id\n' >&2; exit 2; }
    need_owner comment
  elif [ -n "${FLEET_SELF_TOKEN:-}" ]; then need_self file; auth=self
  else need_owner file; fi
  export CTL_INPUT="$input" CTL_TARGET="$target" CTL_WRITE_VERB="$verb" CTL_FILE_AUTH="$auth"
  js_head
  cat >> "$CTL_TMP" <<'EOF'
const verb = process.env.CTL_WRITE_VERB;
const reject = (why) => { console.error(`${verb}: ${why} — nothing sent`); process.exit(2); };
let raw;
try { raw = fs.readFileSync(process.env.CTL_INPUT, "utf8"); } catch { reject("cannot read input file"); }
let path, body, headers;
if (verb === "comment") {
  if (!raw.trim() || raw.length > 2000) reject("comment must be 1–2000 chars");
  path = `/api/tasks/${process.env.CTL_TARGET}/comment`; body = { text: raw }; headers = ownerH();
} else {
  try { body = JSON.parse(raw); } catch { reject("cardjson must be valid JSON"); }
  const object = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  if (!object(body) || !object(body.card) || !object(body.card.surface)) reject("expected task body with card.surface object");
  if (chosenProgram) {
    if (body.programId !== undefined && body.programId !== chosenProgram) reject("--program conflicts with cardjson programId");
    body.programId = chosenProgram;
  }
  if (body.queue !== undefined && body.queue !== false) reject("file only creates pending rows; queue must be false");
  if (typeof body.text !== "string" || !body.text.trim() || body.text.length > 20000) reject("text must be 1–20000 chars");
  const list = (value, name, required = false) => {
    if (value === undefined && !required) return;
    if (!Array.isArray(value) || value.length > 20 || (required && !value.length)
      || value.some((v) => typeof v !== "string" || !v.trim() || v.length > 300))
      reject(`${name} must be an array of ${required ? "1" : "0"}–20 nonempty strings (max 300 chars each); got ${Array.isArray(value) ? "array with invalid entries or length" : typeof value}`);
  };
  for (const key of ["ziel", "done", "verify"]) {
    const value = body.card[key];
    if (typeof value !== "string" || !value.trim() || value.length > 400) reject(`card.${key} must be 1–400 chars`);
  }
  for (const key of ["files", "symbols", "creates"]) list(body.card.surface[key], `card.surface.${key}`, key === "files");
  list(body.card.verboten, "card.verboten");
  list(body.card.after, "card.after");
  list(body.files, "files");
  delete body.queue;
  path = process.env.CTL_FILE_AUTH === "self" ? "/api/self/tasks" : "/api/tasks";
  headers = process.env.CTL_FILE_AUTH === "self" ? selfH() : ownerH();
}
const r = await api(path, { method: "POST", headers, body: JSON.stringify(body) });
const error = r.ok ? null : selfError(r, verb);
const way = verb === "file" && process.env.CTL_FILE_AUTH === "self" ? await orchestratorWay(r,
  `file: the Orchestrator holds no Program binding, so the self door files nothing for her — the owner door POST /api/tasks carries it: FLEET_SELF_TOKEN= ./ctl.sh file ${process.env.CTL_INPUT}`) : null;
if (way) {
  console.error(way);
  out({ ok: false, status: r.status, task: null, comment: null, error, way }, [way]);
  process.exit(1);
}
if (!r.ok) console.error(`${verb}: ${r.status} ${error}`);
out({ ok: r.ok, status: r.status, task: r.body?.task ?? null, comment: r.body?.comment ?? null, error },
  [`${verb}: ${r.status} ${r.ok ? (r.body?.task?.id ?? r.body?.comment?.id ?? "ok") : error}`]);
process.exit(r.ok ? 0 : 1);
EOF
  js_run
  ;;

# ================================================================================================
get)
# ------------------------------------------------------------------------------------------------
# THE CREDENTIALED READ, and why it is ONE verb instead of one verb per route. Every other verb here
# turns a route into a rendering; this one turns the CREDENTIAL into a door and renders nothing. Measured
# over nine sessions of three roles (docs/messungen/2026-09-17-worktrail-bash-datenschichten-
# strategisch.md §5 P1): 61 bash calls went looking for a header name, a token source, a route or a
# field shape that all already exist, and 79 more rebuilt the token lookup by hand — because
# `owner_token`/`need_self` at the top of this file were reachable only through a fixed verb list. Five ledgers
# with a read route were read RAW 1 480 times against 131 route reads in fourteen days.
#
# WHAT IT DOES NOT ADD. No route, no permission, no method. It is GET-only and /api/-only, and both
# refusals are NAMED rather than silent, because the mistake this exists to end is a session that
# cannot tell "I typed the wrong thing" from "the fleet said no". A write still goes through the
# verb that owns it — a passthrough POST would hand every route in the server a caller with no
# field-shape check and no refusal of its own, which is the opposite of this file's purpose.
#
# THE CREDENTIAL FOLLOWS THE PATH, and the split is the server's, not a preference: everything under
# /api/self is scoped to the pane's OWN slot and is opened with the self token; everything else is
# owner-gated. `/api/selfish` is not `/api/self` — the pattern ends at a slash, a `?` or the string,
# so a route that merely starts with those letters gets the owner credential it actually wants.
#
# TOKEN HYGIENE (the file header, and AGENTS.md §Hard limits). The token travels in the
# environment into the embedded program and from there into a request header. It is never an
# argument, never part of the URL, and never printed: a 401 names the SOURCE it was resolved from
# ("FLEET_CTL_TOKEN", "<home>/fleet.json") and never the value, which is the answer the 79 hand-built
# lookups were actually after.
  path=""; keys=0
  for a in "$@"; do
    case "$a" in
      --json) CTL_JSON=1 ;;
      --keys) keys=1 ;;
      # a method or a body, however it is spelled: refused BY NAME rather than quietly downgraded to
      # a GET, which would answer a question the caller did not ask and look like it worked
      -X|-X*|--method|--method=*|--request|--request=*|-d|-d*|--data|--data=*|--data-raw*|--data-binary*|--form|-F|-I|--head)
        printf 'ctl.sh get: "%s" names a method or a body — get does GET and nothing else. There is no write passthrough here: a write goes through the verb that owns it, or through the route'"'"'s own curl.\n' "$a" >&2
        exit 2 ;;
      -*) printf 'ctl.sh get: unknown flag %s — flags are --keys and --json\n' "$a" >&2; exit 2 ;;
      GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)
        printf 'ctl.sh get: "%s" is a method, not a path — get does GET and nothing else. Say: ./ctl.sh get /api/<route>\n' "$a" >&2
        exit 2 ;;
      *)
        [ -z "$path" ] || { printf 'ctl.sh get: two paths given ("%s" and "%s") — one route per call\n' "$path" "$a" >&2; exit 2; }
        path=$a ;;
    esac
  done
  [ -n "$path" ] || { printf 'ctl.sh get: give a path under /api/ — e.g. ./ctl.sh get /api/post-land-audits --keys\n' >&2; exit 2; }
  case "$path" in
    http://*|https://*)
      printf 'ctl.sh get: "%s" is a whole URL — give the PATH only. The base is %s (FLEET_CTL_URL, else FLEET_HOST/FLEET_PORT in %s/.env).\n' "$path" "$CTL_URL" "$HOME_DIR" >&2
      exit 2 ;;
    api/*) path="/$path" ;;
  esac
  case "$path" in
    /api/*) ;;
    *) printf 'ctl.sh get: "%s" is not under /api/ — get reads this fleet'"'"'s API and is not a general curl.\n' "$path" >&2
       exit 2 ;;
  esac
  case "$path" in
    /api/self|/api/self/*|/api/self\?*)
      need_self get
      CTL_CRED=self
      CTL_CRED_SRC="FLEET_SELF_TOKEN, exported into this pane${FLEET_SELF_SLOT:+ (slot $FLEET_SELF_SLOT)}" ;;
    *)
      need_owner get
      CTL_CRED=owner
      if [ -n "${FLEET_CTL_TOKEN:-}" ]; then CTL_CRED_SRC="FLEET_CTL_TOKEN"
      elif [ -n "${FLEET_TOKEN:-}" ]; then CTL_CRED_SRC="FLEET_TOKEN"
      else CTL_CRED_SRC="$CTL_STATE_DIR/fleet.json"; fi ;;
  esac
  export CTL_PATH="$path" CTL_CRED CTL_CRED_SRC CTL_KEYS=$keys
  js_head
  cat >> "$CTL_TMP" <<'EOF'
const path = process.env.CTL_PATH, cred = process.env.CTL_CRED, credSrc = process.env.CTL_CRED_SRC;
// NOT the `api()` helper above: it truncates a non-JSON body at 400 characters, and the artefact
// route (/api/post-land-audits/artifact) serves a whole suite.log as text/plain. A reader that
// silently cut it would be the same defect in a new place.
const res = await fetch(URL_ + path, { headers: cred === "self" ? selfH() : ownerH() });
const ctype = res.headers.get("content-type") ?? "";
const text = await res.text();
let body = null, isJson = false;
try { body = JSON.parse(text); isJson = true; } catch { /* text/plain, and said so below */ }
if (!res.ok) {
  // the credential is named by its SOURCE, never by its value — that IS the question the hand-built
  // token lookups were asking, and printing the token would answer it by leaking it
  const why = res.status === 401 || res.status === 403
    ? ` — the ${cred} credential was refused (resolved from ${credSrc}; this verb prints where a token came from, never the token)`
    : "";
  const snip = text.trim().slice(0, 300);
  console.error(`ctl.sh get: ${path} -> ${res.status}${why}${snip ? `\n  ${snip}` : ""}`);
  process.exit(1);
}
if (path.split("?")[0] === "/api/sessions" && isJson) {
  const staleSlots = Array.isArray(body?.slots) ? body.slots.filter((row) => row.modelSuperseded).map((row) => String(row.id)) : [];
  const staleTasks = Array.isArray(body?.tasks) ? body.tasks.filter((row) => row.modelSuperseded).map((row) => String(row.id)) : [];
  if (staleSlots.length || staleTasks.length)
    console.error(`ctl.sh get: superseded models — slots ${staleSlots.join(",") || "none"}; queue ${staleTasks.join(",") || "none"}`);
}
// NO `process.exit()` PAST THIS POINT, and it is not a style preference. Measured on this machine
// while writing it: `process.stdout.write(<745 KB suite.log>)` followed by `process.exit(0)` handed
// a PIPE exactly 65 536 bytes — one buffer — three times out of three, and said nothing. A reader
// that silently truncates a suite log is the defect this whole verb exists to remove, in a new
// place. Letting the program END instead keeps the handle alive until the write drains.
if (process.env.CTL_KEYS !== "1") {
  if (isJson) console.log(JSON.stringify(body, null, 2));
  else if (JSONOUT) console.log(JSON.stringify({ path, status: res.status, contentType: ctype, text }, null, 2));
  else process.stdout.write(text.endsWith("\n") ? text : text + "\n");
} else if (!isJson) {
  // --keys on a body that has no keys: said as itself, with the two numbers that decide whether
  // reading it without --keys is a good idea at all
  // BYTES, not string length: a suite log with one non-ASCII character makes those two numbers
  // differ (745 847 against 748 038 on the log this was measured with), and the number a reader
  // decides with is the one `wc -c` will also print
  const bytes = Buffer.byteLength(text, "utf8");
  const lines = [`${path}  ${res.status}  ${ctype || "no content-type"} — not JSON, so it has no keys`,
    `  ${bytes} bytes, ${text.split("\n").length} lines — read it without --keys`];
  out({ path, status: res.status, contentType: ctype, json: false, bytes }, lines);
} else {
// --- --keys: the SHAPE instead of the body -----------------------------------------------------
// Two levels and no more. One level answers nothing (`{audits, total, malformed}` is not a field
// shape), and the whole tree is the body again — the thing the caller asked not to be handed. The
// second level of an array is read off element 0 and SAYS SO, because an empty array has no shape
// to read and must not be reported as one.
const scalar = (v) => {
  if (v === null) return "null";
  if (typeof v === "string") return JSON.stringify(v.length > 60 ? v.slice(0, 60) + "…" : v);
  return String(v);
};
const shapeOf = (v) => Array.isArray(v) ? `array[${v.length}]`
  : v === null ? "null" : typeof v === "object" ? `object{${Object.keys(v).length}}` : typeof v;
// the second level of ONE value, as the one sentence that value can honestly support
const inner = (v) => {
  if (Array.isArray(v)) {
    if (v.length === 0) return "(empty — no element to read a shape from)";
    const e = v[0];
    return e !== null && typeof e === "object" && !Array.isArray(e)
      ? `[0] = ${Object.keys(e).join(", ")}` : `[0] = ${shapeOf(e)}`;
  }
  if (v !== null && typeof v === "object") {
    const k = Object.keys(v);
    return k.length === 0 ? "(no keys)" : k.join(", ");
  }
  return scalar(v);
};
const rootShape = shapeOf(body);
const entries = Array.isArray(body) ? body.slice(0, 1).map((v, i) => [`[${i}]`, v])
  : body !== null && typeof body === "object" ? Object.entries(body) : [];
const width = Math.max(0, ...entries.map(([k]) => k.length));
const lines = [`${path}  ${res.status}  ${rootShape}`,
  ...entries.map(([k, v]) => `  ${k.padEnd(width)}  ${shapeOf(v).padEnd(12)}  ${inner(v)}`)];
if (entries.length === 0) lines.push(`  (${rootShape} — no keys at the top level)`);
out({ path, status: res.status, shape: rootShape,
  keys: entries.map(([k, v]) => ({ key: k, shape: shapeOf(v), inner: inner(v) })) }, lines);
}
EOF
  js_run
  ;;

# ================================================================================================
merges)
# ------------------------------------------------------------------------------------------------
# The land sensor. The PERSISTED half comes from fleet.json (`merges`, one MergeLast per slot); the
# LIVE half needs the owner token and is asked per slot (GET /api/slots/:id/merge → running). Both
# are reported, and the absence of the live half is stated rather than filled in with the persisted
# one: "no land is recorded" and "no land is running" are different sentences.
  for a in "$@"; do case "$a" in --json) CTL_JSON=1 ;; *) printf 'merges: unknown flag %s\n' "$a" >&2; exit 2 ;; esac; done
  # IN A FLEET PANE BOTH HALVES COME FROM GET /api/self/merges (bau/ohne-owner-token Schnitt 2): no fleet.json read and no
  # owner token. The Orchestratorin reads the fleet, a bound MAIN its own repo; any other session hears the door's refusal
  # and the live half stays UNKNOWN. A shell with an explicit owner token or without a self token keeps the owner path.
  if pane_self; then
    CTL_SELF="$FLEET_SELF_TOKEN"; export CTL_SELF
  else
    need_state merges
    CTL_TOKEN=$(owner_token 2>/dev/null || true); export CTL_TOKEN
  fi
  js_head
  cat >> "$CTL_TMP" <<'EOF'
if (process.env.CTL_SELF) {
  const r = await api("/api/self/merges", { headers: selfH() });
  if (!r.ok) {
    const why = `GET /api/self/merges ${r.status}: ${r.body?.error ?? "refused"}`;
    out({ rows: [], busy: [], liveKnown: false, why },
      [`live half UNKNOWN — ${why} (not the same as no)`]);
    process.exit(1);
  }
  const rows = (r.body.rows ?? []).map((x) => ({
    slot: x.slot, status: x.last ? x.last.status : null, landed: x.last ? x.last.landed === true : false,
    hasVerify: !!x.last?.verify, verify: verifyWord(x.last?.verify),
    branch: x.last?.branch ?? x.lane?.branch ?? null, at: x.last?.at ?? null, running: x.running === true,
  }));
  const busy = r.body.busy ?? [];
  const lines = rows.length === 0 ? [`no lane is open and no merge verdict is held (scope ${r.body.scope})`]
    : rows.map((x) => `slot ${x.slot}  ${x.status ?? "no verdict yet"}  landed=${x.landed ? "YES" : "no"}  verify=${x.verify}`
      + `  running=${x.running ? "YES" : "no"}  ${x.branch ?? ""}`);
  if (r.body.scope === "repo") lines.push("scope: the lanes of your own repo (a bound MAIN's view)");
  if (busy.length) lines.push(`WAIT: ${busy.join(", ")} — a land is running or was interrupted without a verdict`);
  out({ rows, busy, liveKnown: true, scope: r.body.scope }, lines);
  process.exit(busy.length ? 1 : 0);
}
const st = readState();
const merges = st.merges ?? {};
// THE UNION, and the reason it is a union and not the merges map: a lane's FIRST land has no
// persisted verdict while it runs (mergeLast is written when the job settles), so a rows list built
// from `merges` alone would probe that lane live and then drop it — the sensor would answer "nothing
// is running" about the exact case it exists for. Every open LANE is therefore a row too, carrying
// `status: null` until a verdict exists.
const live = process.env.CTL_TOKEN ? {} : null;
const subjects = new Set(Object.keys(merges));
for (const [id, s] of Object.entries(st.slots ?? {})) if (s.worktree) subjects.add(id);
if (live) {
  for (const id of subjects) {
    const r = await api("/api/slots/" + id + "/merge", { headers: ownerH() });
    live[id] = r.status === 400 ? { gone: true, running: false } : { running: r.body?.running === true };
  }
}
const rows = [...subjects].map((slot) => {
  const m = merges[slot] ?? null;
  return {
    slot: Number(slot),
    status: m ? m.status : null,
    landed: m ? m.landed === true : false,
    hasVerify: !!m?.verify, verify: verifyWord(m?.verify),
    branch: m?.branch ?? st.slots?.[slot]?.worktree?.branch ?? null,
    at: m?.at ?? null,
    running: live ? (live[slot]?.running ?? false) : null,
  };
}).sort((a, b) => a.slot - b.slot);
// EXIT 1 = "a land is in flight or unfinished — wait". Two facts feed it, and both are honest
// about what they saw: a LIVE running job, and a persisted `interrupted` verdict (the process that
// was landing died mid-flight, so the tree state is exactly what nobody knows). An `interrupted`
// row that DOES carry a verify was at least measured and is reported, not counted as in-flight.
const busy = rows.filter((r) => r.running === true || (r.status === "interrupted" && !r.hasVerify));
// A LANDED LANE'S ROW OUTLIVES ITS SLOT, and it took two red runs to establish rather than assume
// it. The land path does delete the verdict (`mergeLast.delete`), but the merge job's own final
// write comes after the teardown and its guard is `if (!s.cwd || s.cwd === cwd)` — a torn-down slot
// has no cwd, so the FIRST disjunct passes and `{status:"merged", landed:true}` is written back for
// a slot that no longer exists. It is cleared when that slot is next opened. So a landed=YES row
// here is HISTORY, not work in flight, and `busy` deliberately ignores it: what this map answers is
// "may I start a land now", never "what has landed" (that is lane-outcomes.jsonl and the notes).
const lines = rows.length === 0 ? ["no lane is open and no merge verdict is persisted"]
  : rows.map((r) => `slot ${r.slot}  ${r.status ?? "no verdict yet"}  landed=${r.landed ? "YES" : "no"}  verify=${r.verify}`
    + `  running=${r.running === null ? "UNKNOWN" : r.running ? "YES" : "no"}  ${r.branch ?? ""}`);
if (!live) lines.push("live half UNKNOWN — no owner token, so `running` was never asked (not the same as no)");
if (busy.length) lines.push(`WAIT: ${busy.map((r) => r.slot).join(", ")} — a land is running or was interrupted without a verdict`);
out({ rows, busy: busy.map((r) => r.slot), liveKnown: !!live }, lines);
process.exit(busy.length ? 1 : 0);
EOF
  js_run
  ;;

# ================================================================================================
lock)
# ------------------------------------------------------------------------------------------------
# Suite-mutex health, in e2e-stage.sh's own three-way vocabulary (held · stale · parked) plus the
# two it cannot have: FREE (no dir) and UNKNOWN (a live pid whose birth fingerprint is missing or
# unmeasurable — never reaped on a guess).
#
# THE REAP GUARD, and why it is narrower than it looks. `--reap` needs the recorded pid to be dead
# (or its birth fingerprint changed — a recycled pid), and then re-checks pid AND birth immediately
# before the rmdir, exactly as e2e-stage.sh does. On the MACHINE-WIDE default lock it additionally
# refuses while any wrapper process is running, because a wrapper one syscall away from writing its
# pid file would be reaped out from under itself. That guard is deliberately NOT applied to a lock
# path the caller named itself: a probe pointed at a private lock must get a private answer, and a
# wrapper count says nothing whatever about a lock no wrapper uses.
  reap=0
  for a in "$@"; do case "$a" in --json) CTL_JSON=1 ;; --reap) reap=1 ;; *) printf 'lock: unknown flag %s\n' "$a" >&2; exit 2 ;; esac; done
  export CTL_REAP=$reap
  export CTL_LOCK="${FLEET_SUITE_LOCK:-/tmp/fleet-e2e.lock}"
  export CTL_LOCK_IS_DEFAULT=$([ -n "${FLEET_SUITE_LOCK:-}" ] && echo 0 || echo 1)
  js_head
  cat >> "$CTL_TMP" <<'EOF'
const { spawnSync } = require("child_process");
const LOCK = process.env.CTL_LOCK;
const sh = (cmd, args) => (spawnSync(cmd, args, { encoding: "utf8" }).stdout ?? "").trim();
// LC_ALL=C for the same reason e2e-stage.sh sets it: `ps -o lstart=` is locale-formatted, and a
// German helper prints "Di Sep  1 …" which no fingerprint comparison can match.
const birthOf = (pid) => (spawnSync("ps", ["-o", "lstart=", "-p", String(pid)],
  { encoding: "utf8", env: { ...process.env, LC_ALL: "C" } }).stdout ?? "").trim().replace(/\s+/g, " ");
const alive = (pid) => spawnSync("kill", ["-0", String(pid)]).status === 0;
const rd = (p) => { try { return fs.readFileSync(p, "utf8").trim(); } catch { return ""; } };
const exists = (p) => { try { fs.statSync(p); return true; } catch { return false; } };

// The weakest of the three sensors CLAUDE.md names, and it has three known zero-windows (a gate or
// audit running install/pins/tsc/build before its first wrapper; the server's own ff-retry hold).
// COUNTED, never printed as a line: a wrapper's command line is a process command line.
const wrappers = Number(sh("sh", ["-c", "ps -eo command | grep -c '^/bin/sh \\./e2e-'"]) || 0);

const pid = rd(LOCK + "/pid");
const birth = rd(LOCK + "/birth");
let state, why, holderAlive = null, birthState = null;
if (!exists(LOCK)) { state = "free"; why = "no lock directory — the mutex is free"; }
else if (!pid) {
  state = birth ? "stale" : "parked";
  why = birth ? "a process-birth fingerprint but NO pid — a torn acquisition"
    : "the dir carries NO pid file — a human parked the machine; nothing will ever reap it";
} else {
  holderAlive = alive(pid);
  if (!holderAlive) { state = "stale"; birthState = "holder-gone"; why = `recorded pid ${pid} is gone, nothing is running`; }
  else {
    const now = birthOf(pid);
    if (!birth) { state = "unknown"; birthState = "missing"; why = `pid ${pid} is alive but the lock has no birth fingerprint — not reaping a possibly live legacy holder`; }
    else if (!now) { state = "unknown"; birthState = "unmeasurable"; why = `pid ${pid} is alive but its birth fingerprint is unmeasurable — not reaping a possibly live holder`; }
    else if (now === birth) { state = "held"; birthState = "matched"; why = `${rd(LOCK + "/held-by-fleet-server") === pid ? `held by the fleet server itself — never kill this pid ${pid} — ` : ""}held by live pid ${pid} with proven identity`; }
    else { state = "stale"; birthState = "changed"; why = `pid ${pid} is alive but its birth fingerprint changed — a recycled-pid lock`; }
  }
}
let tickets = 0;
try { tickets = fs.readdirSync(LOCK + ".q").filter((n) => /^t\d+\.\d+$/.test(n)).length; } catch { /* no queue dir */ }
const ageMs = (() => { try { return Date.now() - fs.statSync(LOCK).mtimeMs; } catch { return null; } })();

let reaped = false, reapRefused = null;
if (process.env.CTL_REAP === "1") {
  if (state !== "stale") reapRefused = `state is ${state}, not stale — only a lock whose holder is provably gone may be reaped`;
  else if (process.env.CTL_LOCK_IS_DEFAULT === "1" && wrappers > 0)
    reapRefused = `${wrappers} suite wrapper(s) are running and this is the machine-wide lock — one of them may be a syscall away from writing its pid`;
  else {
    // re-read both files immediately before the rmdir: the reap/re-acquire race is microseconds wide
    if (rd(LOCK + "/pid") === pid && rd(LOCK + "/birth") === birth) {
      try { fs.rmSync(LOCK + "/held-by-fleet-server", { force: true }); fs.rmSync(LOCK + "/pid", { force: true }); fs.rmSync(LOCK + "/birth", { force: true }); fs.rmdirSync(LOCK); reaped = true; }
      catch (e) { reapRefused = "rmdir failed: " + String(e).slice(0, 120); }
    } else reapRefused = "the lock changed under us between the read and the reap — left alone";
  }
}
const lines = [
  `lock ${LOCK}: ${reaped ? "REAPED (was stale)" : state.toUpperCase()}`,
  `  ${why}`,
  `  pid ${pid || "-"}  alive=${holderAlive === null ? "-" : holderAlive ? "yes" : "no"}  birth=${birthState ?? "-"}`,
  `  age ${ms(ageMs)}  tickets ${tickets}  wrappers ${wrappers}`,
];
if (reapRefused) lines.push(`  reap REFUSED: ${reapRefused}`);
out({ lock: LOCK, state, reaped, reapRefused, pid: pid || null, holderAlive, birthState, tickets, wrappers, ageMs, why }, lines);
// 0 = the machine is yours (free, or the stale lock is now gone). 1 = something holds it.
process.exit(state === "free" || reaped ? 0 : 1);
EOF
  js_run
  ;;

# ================================================================================================
ctx)
# ------------------------------------------------------------------------------------------------
# The MEASURED fill, off /api/sessions (server.ts#contextFill). `null` is an ANSWER — "Fleet cannot
# tell for this harness/model" — and is printed as UNMEASURABLE, never as 0.
  slot=""
  for a in "$@"; do case "$a" in --json) CTL_JSON=1 ;; --*) printf 'ctx: unknown flag %s\n' "$a" >&2; exit 2 ;; *) slot=$a ;; esac; done
  [ -n "$slot" ] || slot=${FLEET_SELF_SLOT:-}
  if [ -z "$slot" ]; then
    printf 'ctx: no slot — give one, or run in a pane where FLEET_SELF_SLOT is exported\n' >&2; exit 2
  fi
  need_owner ctx
  slot_arg ctx "$slot"
  js_head
  cat >> "$CTL_TMP" <<'EOF'
const r = await api("/api/sessions", { headers: ownerH() });
if (!r.ok) { console.error(`ctx: /api/sessions ${r.status} ${JSON.stringify(r.body).slice(0, 200)}`); process.exit(2); }
const arg = slotArg(process.env.CTL_SLOT, r.body.slots, "ctx");
const want = arg.id, s = arg.row;
if (!s) { console.error(`ctx: no slot ${want} on this fleet`); process.exit(1); }
const c = s.ctx ?? null;
const lines = c
  ? [`${slotWord(arg)} (${s.label ?? "-"}): ${c.pct}% — ${c.usedTokens} of ${c.windowTokens} tokens`]
  : [`${slotWord(arg)} (${s.label ?? "-"}): UNMEASURABLE — Fleet cannot read this session's context (not the same as empty)`];
out({ slot: want, name: s.name ?? null, label: s.label ?? null, ctx: c, occupied: s.cwd !== null }, lines);
process.exit(c ? 0 : 1);
EOF
  js_run
  ;;

# ================================================================================================
report)
# ------------------------------------------------------------------------------------------------
# The newest fleet-report filed for one task, off GET /api/self/fleet-report — which is scoped to
# the caller's own occupant (worker arm or receiver arm). A report filed to the OWNER inbox has no
# receiver occupant and is therefore invisible here by construction, not by omission.
  task=""; full=0
  for a in "$@"; do case "$a" in --json) CTL_JSON=1 ;; --full) full=1 ;; --*) printf 'report: unknown flag %s\n' "$a" >&2; exit 2 ;; *) task=$a ;; esac; done
  [ -n "$task" ] || { printf 'report: give a task id\n' >&2; exit 2; }
  need_self report
  export CTL_TASK="$task" CTL_FULL="$full"
  js_head
  cat >> "$CTL_TMP" <<'EOF'
const want = process.env.CTL_TASK;
const r = await api("/api/self/fleet-report", { headers: selfH() });
if (!r.ok) { console.error(`report: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`); process.exit(2); }
const all = (r.body.reports ?? []).filter((x) => x?.provenance?.taskId === want);
if (!all.length) {
  console.error(`report: no fleet-report for task ${want} is visible to this session (${(r.body.reports ?? []).length} report(s) in total)`);
  process.exit(1);
}
const rep = all.sort((a, b) => b.reportedAt - a.reportedAt)[0];
const d = rep.decision ?? null;
const text = String(rep.text ?? "");
const shown = process.env.CTL_FULL === "1" ? text : text.split("\n").slice(0, 20).join("\n");
const lines = [
  `report ${rep.id}  ${new Date(rep.reportedAt).toISOString()}`,
  `  status ${rep.status}   basis ${rep.basis}`,
  `  worker slot ${rep.worker?.slot} (${rep.worker?.branch ?? "-"})   receiver ${rep.receiver ? "slot " + rep.receiver.slot : "owner-inbox"}`,
  `  decision ${d ? `${d.disposition} by ${d.by === "owner" ? "owner" : d.by?.rule ? `rule ${d.by.rule} (${String(d.mainAfter ?? "").slice(0, 12)})` : `slot ${d.by?.slot ?? "?"}`} at ${new Date(d.at).toISOString()}` : "UNDECIDED"}`,
  `  task ${rep.provenance?.taskId ?? "-"}   program ${rep.provenance?.programId ?? "-"}`,
  "",
  shown,
];
if (shown.length < text.length) lines.push(`… [${text.split("\n").length - 20} more lines — --full]`);
out({ report: rep, total: all.length }, lines);
EOF
  js_run
  ;;

# ================================================================================================
task)
# ------------------------------------------------------------------------------------------------
# ONE ROW AND ITS LANE, off GET /api/lane?task=<id> — the server resolves the id to its branch
# (server.ts#resolveTaskLane: live `sent` row → its slot, else the outcome rows' taskId, else
# tasks-archive.jsonl for a row that left fleet.json) and returns the SAME dossier ?branch= does.
# Measured 2026-09-17 (docs/messungen/2026-09-17-worktrail-bash-datenschichten-strategisch.md §5
# P2): 68 hand joins over fleet.json, /api/sessions and the raw ledgers in 14 days, zero dossier
# calls. The join is the route's; this verb only PRINTS it, one line per source, the source named.
# It judges nothing — a report's head is quoted, never weighed. Exit 1 = the id is unknown to all
# three sources; a known row with no lane is an answer (exit 0), not an error.
  task=""; full=0
  for a in "$@"; do case "$a" in --json) CTL_JSON=1 ;; --full) full=1 ;; --*) printf 'task: unknown flag %s\n' "$a" >&2; exit 2 ;; *) task=$a ;; esac; done
  [ -n "$task" ] || { printf 'task: give a task id\n' >&2; exit 2; }
  printf '%s' "$task" | grep -Eq '^[a-z0-9]{1,64}$' || { printf 'task: %s is not a queue row id ([a-z0-9]{1,64})\n' "$task" >&2; exit 2; }
  need_owner task
  export CTL_TASK="$task" CTL_FULL="$full"
  js_head
  cat >> "$CTL_TMP" <<'EOF'
const want = process.env.CTL_TASK, FULL = process.env.CTL_FULL === "1";
const r = await api("/api/lane?task=" + encodeURIComponent(want), { headers: ownerH() });
const res = r.body?.resolved ?? null;
if (r.status === 404 && res?.result === "unknown-task") {
  out({ resolved: res }, [`task ${want}: UNKNOWN — searched ${res.searched.join(", ")}; no row and no lane carry this id`]);
  process.exit(1);
}
if (!r.ok || !res) { console.error(`task: GET /api/lane?task= ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`); process.exit(2); }
const iso = (t) => (typeof t === "number" && t > 0 ? new Date(t).toISOString() : "?");
const short = (s) => String(s ?? "").slice(0, 12);
const row = res.row;
const lines = [];
lines.push(res.result === "lane"
  ? `task ${want}: lane ${res.branch} (via ${res.via}${res.branches.length > 1 ? `; ${res.branches.length - 1} earlier lane(s): ${res.branches.slice(1).join(", ")}` : ""})`
  : `task ${want}: NO LANE — ${res.why}`);
const rowSrc = row ? (row.from === "live" ? "fleet.json" : "tasks-archive.jsonl") : "";
lines.push(row ? `  status    ${row.status} (${row.kind})${row.note ? ` — note: ${String(row.note).slice(0, 160)}` : ""}   [${rowSrc}]`
  : "  status    UNKNOWN — the row is in neither fleet.json nor tasks-archive.jsonl; only the outcome ledger names it   [-]");
lines.push(!row ? "  card      UNKNOWN — no row to read a card from   [-]"
  : row.card === null ? `  card      none — no card was ever read for this row   [${rowSrc} card]`
  : `  card      ${row.card.valid ? "valid" : "INVALID"}${row.card.gaps.length ? ` — ${row.card.gaps.length} gap(s): ${row.card.gaps.slice(0, 2).join("; ").slice(0, 200)}` : ""}   [${rowSrc} card]`);
const rel = row?.release ?? null;
lines.push(!row || (row.status !== "pending" && row.status !== "queued")
  ? `  startplan — not waiting (${row ? row.status : "no row"})   [start-plan.ts#releaseVerdict]`
  : `  startplan ${rel?.released ? `released by ${rel.by}${rel.hints?.length ? ` (hints: ${rel.hints.join("; ").slice(0, 160)})` : ""}` : `not released${rel?.why ? ` — ${rel.why}` : " — waits for a release"}`}`
    + `${row.note && /^waiting|^after /.test(row.note) ? `; tick: ${String(row.note).slice(0, 200)}` : ""}   [start-plan.ts#releaseVerdict + row note]`);
const rep = row?.report ?? null;
lines.push(rep ? `  report    ${rep.id} ${rep.status} ${iso(rep.reportedAt)} ${rep.decided ? "decided" : "UNDECIDED"}: ${rep.head}   [fleet-reports]`
  : "  report    none retained for this task   [fleet-reports]");
const m = (x) => x && x.state === "read";
if (res.result === "lane") {
  const d = r.body;
  const o = m(d.outcomes) ? d.outcomes.value.rows[0] : null;
  lines.push(!m(d.outcomes) ? `  outcome   UNKNOWN — ${d.outcomes?.why ?? "not in the dossier"}   [lane-outcomes.jsonl]`
    : !o ? `  outcome   none — the lane has not ended${d.liveSlot !== null ? ` (live in slot ${d.liveSlot})` : ""}   [lane-outcomes.jsonl]`
    : `  outcome   ${o.disposition ?? "?"} ${iso(o.ts)}${o.mainAfter ? ` mainAfter ${short(o.mainAfter)}` : ""} verified ${o.verified === true ? "yes" : o.verified === false ? "NO" : "null"}   [lane-outcomes.jsonl]`);
  const a = m(d.audits) ? d.audits.value.rows[0] : null;
  lines.push(!m(d.audits) ? `  audit     UNKNOWN — ${d.audits?.why ?? "not in the dossier"}   [post-land-audits.jsonl]`
    : !a ? "  audit     none covers this branch   [post-land-audits.jsonl]"
    : `  audit     ${a.result} ${iso(a.at)} on ${short(a.mainSha)}${a.fails?.length ? ` fails [${a.fails.slice(0, 3).join(", ")}]` : ""} adj ${a.adjudication ? a.adjudication.verdict : "none"}   [post-land-audits.jsonl]`);
} else {
  lines.push("  outcome   none — no lane on record   [lane-outcomes.jsonl]");
  lines.push("  audit     none — no lane on record   [post-land-audits.jsonl]");
}
if (FULL) {
  if (row) lines.push("", "--- row text", String(row.text ?? ""));
  if (rep) lines.push("", `--- report ${rep.id}`, String(rep.text ?? ""));
}
out(r.body, lines);
EOF
  js_run
  ;;

# ================================================================================================
audits)
# ------------------------------------------------------------------------------------------------
# The tier-2 trail, read off GET /api/post-land-audits instead of out of the raw ledger. Measured
# 2026-09-17 (docs/messungen/2026-09-17-worktrail-bash-datenschichten-strategisch.md §5 P3): 804 raw
# reads of post-land-audits.jsonl in 14 days against 25 calls of its route — a MAIN tailing the last
# row after every audit event, the queue file read on top, a fail name counted with grep over every
# line. The route already serves all of it, newest first, WITH the adjudication joined onto the row
# it judges, and /api/sessions already carries the live half (postLandAuditLive).
# READ ONLY, and it judges nothing: the adjudication shown is the rail's, verbatim, and a red row
# without one is printed as `adj none` — never as a flake this verb decided it looks like.
# THE QUARANTINE rides on the same route (server.ts#quarantineView): each entry with its date and
# reason above the rows, and per row the checks that failed under it (`quar [...]`) — a
# quarantined failure decides no verdict, so this is the place it must stay visible.
  last=""; fail=""; sha=""; want=""
  for a in "$@"; do
    if [ -n "$want" ]; then
      case "$want" in last) last=$a ;; fail) fail=$a ;; sha) sha=$a ;; esac
      want=""; continue
    fi
    case "$a" in
      --json) CTL_JSON=1 ;;
      --last) want=last ;; --fail) want=fail ;; --sha) want=sha ;;
      *) printf 'audits: unknown argument %s\n' "$a" >&2; exit 2 ;;
    esac
  done
  [ -z "$want" ] || { printf 'audits: --%s needs a value\n' "$want" >&2; exit 2; }
  case "$last" in ''|[1-9]|[1-9][0-9]|[1-9][0-9][0-9]|1000) ;;
    *) printf 'audits: --last wants a whole number 1..1000 (the route caps at 1000), got %s\n' "$last" >&2; exit 2 ;; esac
  if [ -n "$sha" ] && ! printf '%s' "$sha" | grep -Eq '^[0-9a-f]{4,40}$'; then
    printf 'audits: --sha wants 4..40 lowercase hex characters, got %s\n' "$sha" >&2; exit 2
  fi
  need_owner audits
  export CTL_LAST="$last" CTL_FAIL="$fail" CTL_SHA="$sha"
  js_head
  cat >> "$CTL_TMP" <<'EOF'
const failQ = process.env.CTL_FAIL || null, shaQ = process.env.CTL_SHA || null;
// a filter reads the WHOLE trail the route will serve unless the caller narrowed it; a plain look
// reads the newest ten. The denominator is always printed, so a narrowed count cannot pass for all.
const limit = process.env.CTL_LAST ? Number(process.env.CTL_LAST) : (failQ || shaQ ? 1000 : 10);
const [ses, r] = await Promise.all([
  api("/api/sessions", { headers: ownerH() }),
  api("/api/post-land-audits?limit=" + limit, { headers: ownerH() }),
]);
if (!r.ok) { console.error(`audits: GET /api/post-land-audits ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`); process.exit(2); }

// --- line one: the live half. null is IDLE (server.ts#postLandAuditLiveView); an absent field or a
// refused read is UNKNOWN, and the two are never printed as each other.
const liveKnown = ses.ok && ses.body && Object.prototype.hasOwnProperty.call(ses.body, "postLandAuditLive");
const live = liveKnown ? ses.body.postLandAuditLive : undefined;
const sec = (t) => Math.round((Date.now() - t) / 1000) + "s";
const short = (s) => String(s ?? "").slice(0, 12);
let liveLine;
if (!liveKnown) liveLine = ses.ok ? "live: UNKNOWN — /api/sessions carried no postLandAuditLive"
  : `live: UNKNOWN — GET /api/sessions ${ses.status}`;
else if (live === null) liveLine = "live: idle — no audit running, none waiting";
else {
  const run = live.running, wait = live.waiting ?? [];
  const parts = [];
  if (run?.phase === "running" && run.sharded) {
    // a helper's sharded run (server.ts#postLandAuditLiveView): clocked from its first claim, one
    // k/n state per shard — a run between two claims is still this run, never a WAITING line
    const sh = run.sharded.shards.map((s) => `${s.k}/${run.sharded.n} ${s.state}${s.device ? ` ${s.device}` : ""}`).join(", ");
    parts.push(`RUNNING (sharded) ${run.repo} ${run.main}@${short(run.mainSha)} since first claim ${sec(run.startedAt)} shards ${sh} covers ${run.covers.join(", ") || "-"}`);
  } else if (run?.phase === "running") {
    const st = live.stats ? ` (p50 ${ms(live.stats.p50)} p90 ${ms(live.stats.p90)} over ${live.stats.n})` : "";
    parts.push(`RUNNING ${run.repo} ${run.main}@${short(run.mainSha)} for ${sec(run.startedAt)} covers ${run.covers.join(", ") || "-"}${st}`);
  } else if (run?.phase === "starting") parts.push("STARTING — the drain holds its lock, the run's identity is not known yet");
  // how long the OLDEST open entry has waited, in minutes — the one sensor for an audit starving
  // behind lane jobs on the helper (2026-10-10, note 12dba626). A row without `at` is an older server.
  const ats = wait.map((w) => w.at).filter((t) => typeof t === "number");
  const oldest = !wait.length ? "" : ats.length === wait.length
    ? ` (oldest waiting ${Math.floor((Date.now() - Math.min(...ats)) / 60000)} min)` : " (oldest waiting UNKNOWN — no `at` on the row)";
  if (wait.length) parts.push(`WAITING ${wait.length}${oldest}: ${wait.map((w) => `${w.branch}@${String(w.mainAfter).slice(0, 8)}`).join(", ")}`);
  liveLine = "live: " + parts.join("; ");
}

// --- the rows
const all = r.body.audits ?? [];
const total = r.body.total ?? all.length;
const coverList = (row) => (Array.isArray(row.covers) ? row.covers : []);
let rows = all;
let shaInfo = null;
if (shaQ) {
  // a sha is either the tip the audit RAN on or a land it answered for (a cover's mainAfter) — a
  // coalesced run covers lands whose own tip it never checked out, and that is still their audit
  rows = all.filter((x) => String(x.mainSha ?? "").startsWith(shaQ) || coverList(x).some((c) => String(c?.mainAfter ?? "").startsWith(shaQ)));
  shaInfo = { query: shaQ, matched: rows.length, of: all.length };
}
let failInfo = null;
if (failQ) {
  const withFails = rows.filter((x) => Array.isArray(x.fails));
  const hit = rows.filter((x) => Array.isArray(x.fails) && x.fails.some((f) => String(f).includes(failQ)));
  failInfo = { text: failQ, count: hit.length, of: rows.length, withFails: withFails.length };
  rows = hit;
}
const project = (x) => ({
  at: x.at, time: typeof x.at === "number" ? new Date(x.at).toISOString() : null,
  result: x.result, mainSha: x.mainSha ?? null,
  covers: coverList(x).map((c) => c?.branch ?? String(c)),
  checks: x.checks ?? null,
  fails: Array.isArray(x.fails) ? x.fails : null,
  adjudication: x.adjudication ?? null,
  ...(x.reason ? { reason: x.reason } : {}),
  ...(x.proportional ? { proportional: true } : {}),
  // the unit tests of a full audit (server/audit-unit-suite.ts); an older row carries neither field
  ...(x.unitSuite ? { unitSuite: true } : {}),
  ...(x.unitTests ? { unitTests: x.unitTests } : {}),
});
const shown = rows.map(project);
const rowLine = (p) => {
  const c = p.checks === null ? "checks unmeasured"
    : `checks ${p.checks.ranIsLowerBound ? "≥" : ""}${p.checks.ran} ran/${p.checks.failed} failed`;
  // counted in the checks above; "asked, not shown": the scope asked for them and no shard's tail carried their summary
  const u = p.unitTests ? `  unit tests ${p.unitTests.ran} ran/${p.unitTests.failed} failed` : p.unitSuite ? "  unit tests asked, not shown" : "";
  const f = p.fails === null ? "fails -" : p.fails.length ? `fails [${p.fails.join(", ")}]` : "fails none";
  const q = p.checks?.quarantined?.length ? `  quar [${p.checks.quarantined.join(", ")}]` : "";
  const a = p.adjudication
    ? `adj ${p.adjudication.verdict} (${typeof p.adjudication.by === "string" ? p.adjudication.by : JSON.stringify(p.adjudication.by)})${p.adjudication.note ? ` "${String(p.adjudication.note).slice(0, 80)}"` : ""}`
    : "adj none";
  return `${p.time ?? "?"}  ${String(p.result).padEnd(7)}  ${short(p.mainSha) || "-"}  covers ${p.covers.join(", ") || "-"}`
    + `${p.proportional ? "  proportional" : ""}  ${c}${u}  ${f}${q}  ${a}${p.reason ? `  reason: ${String(p.reason).slice(0, 120)}` : ""}`;
};

// the quarantine, three states never printed as each other: an absent field is an older server
const quar = r.body.quarantine;
const quarLines = !quar ? ["quarantine: UNKNOWN — the route carried no quarantine field"]
  : quar.state === "absent" ? ["quarantine: no e2e/quarantine.json in the server's tree"]
  : quar.state === "unreadable" ? [`quarantine: UNREADABLE — ${quar.why} (the suite refuses to start on it)`]
  : quar.entries.length === 0 ? ["quarantine: empty — every failing check counts"]
  : [`quarantine: ${quar.entries.length} check(s) run but do not decide a verdict`,
    ...quar.entries.map((e) => `  QUAR  ${e.name}  since ${e.since}  audit ${short(e.auditSha)}  reason: ${e.reason}`)];

const lines = [liveLine];
const more = total > all.length ? `; ${total - all.length} older row(s) not delivered — raise --last` : "";
if (total === 0 && all.length === 0) {
  lines.push(`ledger empty — no post-land audit row is recorded (tier 2 configured: ${r.body.configured === true ? "yes" : r.body.configured === false ? "no" : "unknown"})`);
} else {
  lines.push(`${all.length} of ${total} row(s) delivered, newest first${r.body.malformed ? `, ${r.body.malformed} malformed line(s) skipped` : ""}${more}`);
}
if (shaInfo && shaInfo.matched === 0)
  lines.push(`sha ${shaQ}: UNKNOWN to the trail — no row ran on it or covers it among ${all.length} delivered${more}`);
else if (shaInfo) lines.push(`sha ${shaQ}: ${shaInfo.matched} row(s) ran on it or cover it`);
if (failInfo)
  lines.push(`fail "${failQ}": in ${failInfo.count} of ${failInfo.of} row(s)${shaQ ? " matching the sha" : " delivered"}`
    + ` — ${failInfo.withFails} of them carry a fails list; ${failInfo.of - failInfo.withFails} carry none (an unknown row, or one older than the field) and sit in the denominator unmeasured`);
lines.push(...quarLines);
for (const p of shown) lines.push(rowLine(p));
out({ live: liveKnown ? live : "unknown", total, delivered: all.length, limit, malformed: r.body.malformed ?? 0,
  configured: r.body.configured ?? null, quarantine: quar ?? "unknown", sha: shaInfo, fail: failInfo, audits: shown }, lines);
process.exit(shaInfo && shaInfo.matched === 0 ? 1 : 0);
EOF
  js_run
  ;;

# ================================================================================================
watch)
# ------------------------------------------------------------------------------------------------
# One self-watch, with the two field shapes that cost turns on 2026-09-07: the subject slot is
# `target` (never `slot`), and an audit's `mainAfter` must be a FULL object id — a short sha is a
# 400. Both are handled here: the slot goes on `target`, and a short sha is resolved through
# `git rev-parse` before the request is built.
#
# idleSec DEFAULTS TO 0, which is the opposite of the route's own default and deliberate: a working
# controller never goes 60 s idle, so a watch armed at 60 delivers nothing. Measured the same night
# — two lane watches died `subject-gone` and a merge watch stayed `pending` — while every one of
# them held delivery budget the whole time.
  kind=${1:-}; [ -n "$kind" ] || { printf 'watch: say `watch lane|merge <slot>` or `watch audit <sha>`\n' >&2; exit 2; }
  shift
  arg=""; repo=""; idle=0
  while [ $# -gt 0 ]; do
    case "$1" in
      --json) CTL_JSON=1 ;;
      --repo) shift; repo=${1:-} ;;
      --idle) shift; idle=${1:-0} ;;
      --*) printf 'watch: unknown flag %s\n' "$1" >&2; exit 2 ;;
      *) arg=$1 ;;
    esac
    shift
  done
  [ -n "$arg" ] || { printf 'watch %s: give a slot number (lane/merge) or a sha (audit)\n' "$kind" >&2; exit 2; }
  need_self watch
  if [ "$kind" = "audit" ]; then
    [ -n "$repo" ] || repo=$HOME_DIR
    # --verify --quiet AND ^{commit}: a bare `git rev-parse <hex>` ECHOES an unknown 16-hex string
    # back and exits 128, so the naive form would have handed the route a made-up id and blamed the
    # 400 on the route. This form prints only an object that exists in this repo, or nothing.
    full=$(git -C "$repo" rev-parse --verify --quiet "$arg^{commit}" 2>/dev/null || true)
    if [ -z "$full" ]; then
      printf 'watch audit: %s names no commit in %s — the route wants a FULL object id of a real land and 400s on anything else\n' "$arg" "$repo" >&2
      exit 2
    fi
    export CTL_MAIN_AFTER="$full" CTL_REPO="$repo"
  else
    slot_arg "watch $kind" "$arg"
  fi
  export CTL_KIND="$kind" CTL_IDLE="$idle"
  js_head
  cat >> "$CTL_TMP" <<'EOF'
const kind = process.env.CTL_KIND;
if (!["lane", "merge", "audit"].includes(kind)) { console.error(`watch: kind must be lane, merge or audit — got ${kind}`); process.exit(2); }
const idleSec = Number(process.env.CTL_IDLE ?? 0) | 0;
// the route's `target` is a number; a lane name is resolved to one here (the route has no names)
const target = kind === "audit" ? null
  : /^\d+[A-Z]+$/.test(process.env.CTL_SLOT) ? slotArg(process.env.CTL_SLOT, await sessionRows(`watch ${kind}`), `watch ${kind}`)
  : { id: Number(process.env.CTL_SLOT), name: null };
const body = kind === "audit"
  ? { kind, repo: process.env.CTL_REPO, mainAfter: process.env.CTL_MAIN_AFTER, idleSec }
  : { kind, target: target.id, idleSec };
const r = await api("/api/self/watch", { method: "POST", headers: selfH(), body: JSON.stringify(body) });
if (!r.ok) {
  // verbatim: every rejection this route gives says "this watch could never fire", and paraphrasing
  // it is what turns a precise refusal into a guess.
  console.error(`watch ${kind}: ${r.status} ${r.body?.error ?? JSON.stringify(r.body).slice(0, 300)}`);
  if (JSONOUT) console.log(JSON.stringify({ ok: false, status: r.status, error: r.body?.error ?? null, body }, null, 2));
  process.exit(1);
}
const w = r.body.watch ?? {};
out({ ok: true, watch: w, existing: r.body.existing === true, request: body, name: target?.name ?? null },
  [`watch ${kind} ${w.id}${target ? ` on ${slotWord(target)}` : ""}  armed=${w.armed}  idleSec=${w.idleSec}${r.body.existing ? "  (existing — same question, still armed)" : ""}`]);
EOF
  js_run
  ;;

# ================================================================================================
events)
# ------------------------------------------------------------------------------------------------
# Your own FleetEvents, off GET /api/self. `--ack` closes every event the route will accept
# (`delivered` and `send-uncertain` — pending was never offered, and an inbox row belongs to the
# owner). Acking matters: an unacknowledged event holds delivery budget, which is why "max 5 active
# watches per slot" can refuse a session that has only three armed.
  ack=0
  for a in "$@"; do case "$a" in --json) CTL_JSON=1 ;; --ack) ack=1 ;; *) printf 'events: unknown flag %s\n' "$a" >&2; exit 2 ;; esac; done
  need_self events
  export CTL_ACK=$ack
  js_head
  cat >> "$CTL_TMP" <<'EOF'
const r = await api("/api/self", { headers: selfH() });
if (!r.ok) { console.error(`events: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`); process.exit(2); }
const events = r.body.events ?? [];
const subjectOf = (e) => e.subjectRepo ? `${e.subjectRepo}@${String(e.subjectMainAfter ?? "").slice(0, 12)}`
  : e.jobId ? `job ${e.jobId}`
  : e.subjectSlot ? `slot ${e.subjectSlot} ${e.subjectBranch ?? ""}`.trim() : "-";
const ACKABLE = ["delivered", "send-uncertain"];
const acked = [];
if (process.env.CTL_ACK === "1") {
  for (const e of events.filter((x) => ACKABLE.includes(x.status))) {
    const a = await api(`/api/self/events/${e.id}/ack`, { method: "POST", headers: selfH() });
    acked.push({ id: e.id, ok: a.ok, status: a.status, error: a.ok ? null : (a.body?.error ?? null) });
  }
}
const lines = events.length === 0 ? ["no FleetEvent is bound to this occupant"]
  : events.map((e) => `${e.id}  ${e.kind}  ${e.status}  ${subjectOf(e)}`);
for (const a of acked) lines.push(`  ack ${a.id}: ${a.ok ? "closed" : `${a.status} ${a.error}`}`);
const watches = r.body.watches ?? [];
lines.push(`watches: ${watches.filter((w) => w.armed).length} armed of ${watches.length} (the spent ones say what happened in lastResult)`);
out({ events, acked, watches }, lines);
EOF
  js_run
  ;;

# ================================================================================================
land)
# ------------------------------------------------------------------------------------------------
# POST /api/slots/:id/merge — the owner land door, one lane, nothing implicit. With --wait it polls
# the merge job to its terminal fact and prints the verdict with BOTH clocks: `ms` is work, `waitMs`
# is queueing behind the suite mutex, and they are not interchangeable (a land can spend 94 % of its
# wall clock in the queue). On landed=YES it then arms the audit watch for exactly that land, so the
# tier-2 answer comes back on its own instead of being polled for.
# THREE ways the wait ends, and each says which it was: the verdict; the slot torn down (the land
# took the lane); or the seat RECYCLED onto another lane, where the answer is read out of
# lane-outcomes.jsonl by branch. The fourth — silence to the budget — is what this stopped being.
  slot=""; wait=0
  for a in "$@"; do case "$a" in --json) CTL_JSON=1 ;; --wait) wait=1 ;; --*) printf 'land: unknown flag %s\n' "$a" >&2; exit 2 ;; *) slot=$a ;; esac; done
  [ -n "$slot" ] || { printf 'land: give a slot number or a lane name\n' >&2; exit 2; }
  need_owner land
  slot_arg land "$slot"
  export CTL_WAIT="$wait" CTL_SELF="${FLEET_SELF_TOKEN:-}"
  export CTL_POLL_SEC="${FLEET_CTL_POLL_SEC:-15}" CTL_WAIT_MAX_SEC="${FLEET_CTL_WAIT_MAX_SEC:-3600}"
  js_head
  cat >> "$CTL_TMP" <<'EOF'
const pollMs = Math.max(1, Number(process.env.CTL_POLL_SEC || 15)) * 1000;
// read the lane's identity BEFORE the land: a landed lane's slot is torn down, and its repo and
// branch are exactly what the audit watch and the outcome-ledger join need afterwards.
const sess = await api("/api/sessions", { headers: ownerH() });
if (!sess.ok && /^\d+[A-Z]+$/.test(process.env.CTL_SLOT)) { console.error(`land: /api/sessions ${sess.status} — a lane name cannot be resolved without it`); process.exit(2); }
const arg = slotArg(process.env.CTL_SLOT, sess.body?.slots, "land");
const slot = arg.id, row = arg.row;
const lane = row?.worktree ? { repo: row.worktree.repo, branch: row.worktree.branch } : null;

// A NAME IS POSTED AS THE NAME, pinned to the occupant just read (S3c's ?openedAt=): a letter is
// handed out again once its lane is gone, and a land that went to whoever took `4A` since the read
// would be a land nobody asked for. The route answers that case 409 and runs nothing.
const started = await api(arg.name ? `/api/slots/${arg.name}/merge?openedAt=${row.openedAt}` : `/api/slots/${slot}/merge`,
  { method: "POST", headers: ownerH(), body: "{}" });
const lines = [`land ${slotWord(arg)}: ${started.status} ${JSON.stringify(started.body).slice(0, 300)}`];
// A BLOCKED LAND IS A 200, and calling that a success is the mistake this line exists to stop: the
// door answers `{"status":"blocked", …}` with HTTP 200 for an uncommitted tree, a busy pane, a
// git op in progress or a collision. Exit 0 means "a job is running" or "it landed", nothing else.
const startedOk = started.ok && (started.body?.running === true || started.body?.landed === true);
if (!startedOk || process.env.CTL_WAIT !== "1") {
  if (started.ok && !startedOk) lines.push(`  NOT STARTED — ${started.body?.status ?? "the door refused"}: nothing was merged`);
  out({ started: started.body, status: started.status, startedOk, lane, slot, name: arg.name }, lines);
  process.exit(startedOk ? 0 : 1);
}
// `{running:true}` is the ONLY answer that means a job was started. Every other 200 this door gives
// is already terminal — `blocked` (the tree, the pane or a collision refused it), `already merged`,
// or a parked ⏸ verdict handed straight back — and polling after one of those would read the
// PREVIOUS land's persisted verdict and report it as this call's outcome.
let last = null, gone = false, waitedOut = false, recycled = null;
if (started.body?.running !== true) {
  last = started.body?.last ?? (started.body?.status ? started.body : null);
  lines.push("  no job was started — the answer above is the whole answer");
} else {
  // Bounded, and the bound is a NON-ANSWER with its own exit code (3), never a verdict: a wait that
  // ran out has not looked at anything, which is the distinction runVerify spends two budgets on.
  const deadline = Date.now() + Math.max(1, Number(process.env.CTL_WAIT_MAX_SEC || 3600)) * 1000;
  for (;;) {
    const g = await api(`/api/slots/${slot}/merge`, { headers: ownerH() });
    if (g.status === 400) { gone = true; break; }           // slot torn down = the land took it
    // …AND THE OTHER WAY A LANE LEAVES A SLOT, which is the normal one the moment the fleet is busy:
    // the land frees the seat and the tick puts a NEW lane in it before this loop looks again. The
    // route then answers 200 for a lane nobody here asked about — `running:false`, `last:null` —
    // and neither exit above fires. Measured 2026-09-08 02:22 at the land of 7539985d: no verdict,
    // no armed audit watch, and a process that sat on the poll for the full hour of
    // FLEET_CTL_WAIT_MAX_SEC. `lane` is the route's own answer to "who am I speaking for", so this
    // compares against the endpoint's fact rather than against a guess about ticks.
    const seat = g.body?.lane ?? null;
    if (lane && seat && (seat.branch !== lane.branch || seat.repo !== lane.repo)) { recycled = seat; break; }
    if (!g.body?.running && g.body?.last) { last = g.body.last; break; }
    if (Date.now() >= deadline) { waitedOut = true; break; }
    await new Promise((r) => setTimeout(r, pollMs));
  }
  if (waitedOut) {
    lines.push(`  STILL RUNNING after ${process.env.CTL_WAIT_MAX_SEC || 3600}s — this is a non-answer, not a verdict`);
    out({ started: started.body, gone: false, last: null, waitedOut: true, lane }, lines);
    process.exit(3);
  }
}
// mainAfter: the outcome ledger is the authority (it is what the audit itself joins on); a git
// rev-parse is the fallback and is NAMED as one, because it can only be read after the fact.
let mainAfter = null, mainAfterFrom = null, ledgerSaid = null;
if (lane && (gone || recycled || last?.landed)) {
  try {
    const mine = fs.readFileSync(STATE + "/lane-outcomes.jsonl", "utf8").split("\n")
      .filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } })
      .filter((x) => x && x.branch === lane.branch);
    // HOW THAT LANE ENDED, which is the only place left to ask once the seat belongs to someone
    // else: the ledger is keyed by BRANCH and outlives the slot. Read as two separate facts — a row
    // may exist while carrying no `mainAfter` (a killed or shelved lane), and reading its absence as
    // "not landed" would be a verdict nobody reached.
    if (mine.length) ledgerSaid = mine[mine.length - 1].disposition ?? null;
    const advanced = mine.filter((x) => typeof x.mainAfter === "string");
    if (advanced.length) { mainAfter = advanced[advanced.length - 1].mainAfter; mainAfterFrom = "lane-outcomes.jsonl"; }
  } catch { /* the ledger lives only where the server runs */ }
  // The git fallback stands only where the LAND itself is the established fact — the slot was torn
  // down under us, or the verdict says landed. On the recycled path it is not: all that is known
  // there is that this seat now holds someone else, and reading main's current tip as "what my land
  // moved it to" would attribute whatever else landed meanwhile — and then arm an audit watch on it.
  if (!mainAfter && (gone || last?.landed)) {
    const { spawnSync } = require("child_process");
    const main = (spawnSync("git", ["-C", lane.repo, "symbolic-ref", "--short", "HEAD"], { encoding: "utf8" }).stdout ?? "").trim() || "main";
    const sha = (spawnSync("git", ["-C", lane.repo, "rev-parse", main], { encoding: "utf8" }).stdout ?? "").trim();
    if (/^[0-9a-f]{40,64}$/.test(sha)) { mainAfter = sha; mainAfterFrom = `git rev-parse ${main} (AFTER the fact — not the ledger)`; }
  }
}
const v = last?.verify ?? null;
lines.push(gone ? `  slot ${slot} is gone — the land took the lane down`
  : recycled ? `  slot ${slot} was RECYCLED onto ${recycled.branch} — this endpoint can no longer answer for ${lane.branch}`
  : last ? `  status ${last.status}  landed=${last.landed ? "YES" : "NO"}` : "  no verdict was recorded");
// …and then the one line the criterion is: the verdict of the land that was waited on, or a
// NAMED non-answer. Never the silence that a 3600 s poll amounted to.
if (recycled) lines.push(ledgerSaid === null
  ? `  ${lane.branch}: no row in lane-outcomes.jsonl — a named NON-ANSWER, not a verdict`
  : `  ${lane.branch}: lane-outcomes.jsonl says disposition=${ledgerSaid} — the ledger's verdict, read where the slot could no longer be asked`);
if (last) lines.push(`  detail ${String(last.detail ?? "").slice(0, 200)}`);
if (v) lines.push(`  verify ${verifyWord(v)}  ms=${v.ms ?? "?"} waitMs=${v.waitMs ?? "?"}${v.waitPartial ? " (lower bound)" : ""}`
  + `  proportional=${v.proportional === true}  steps=[${(v.steps ?? []).join(", ")}]`);
else if (last) lines.push("  verify none — no gate was configured for this repo (never a silent pass)");
if (mainAfter) lines.push(`  mainAfter ${mainAfter}  (${mainAfterFrom})`);

let auditWatch = null;
if (mainAfter && lane) {
  if (!process.env.CTL_SELF) lines.push("  audit watch NOT armed — no FLEET_SELF_TOKEN in this shell");
  else {
    const w = await api("/api/self/watch", { method: "POST", headers: selfH(),
      body: JSON.stringify({ kind: "audit", repo: lane.repo, mainAfter, idleSec: 0 }) });
    auditWatch = w.ok ? w.body.watch : { error: w.body?.error ?? null, status: w.status };
    lines.push(w.ok ? `  audit watch ${w.body.watch?.id} armed for ${mainAfter.slice(0, 12)}`
      : `  audit watch REFUSED: ${w.status} ${w.body?.error ?? ""}`);
  }
}
out({ started: started.body, gone, recycled, ledgerSaid, last, waitedOut: false, mainAfter, mainAfterFrom, lane, auditWatch }, lines);
// exit 0 means "it landed", as it always has. On the recycled path the LEDGER is what says so —
// a seat that changed hands proves only that the lane left, and a lane can leave by being killed.
process.exit(gone || last?.landed || (recycled && ledgerSaid === "landed") ? 0 : 1);
EOF
  js_run
  ;;

# ================================================================================================
dispatch)
# ------------------------------------------------------------------------------------------------
# The hand-start door remains independent of the tick. This CLI reads the server's current caps
# and counts occupied lanes in the target repo before offering its optional attended refusal.
  task=""; force=0
  for a in "$@"; do case "$a" in --json) CTL_JSON=1 ;; --force) force=1 ;; --*) printf 'dispatch: unknown flag %s\n' "$a" >&2; exit 2 ;; *) task=$a ;; esac; done
  [ -n "$task" ] || { printf 'dispatch: give a task id\n' >&2; exit 2; }
  need_owner dispatch
  export CTL_TASK="$task" CTL_FORCE="$force"
  js_head
  cat >> "$CTL_TMP" <<'EOF'
const want = process.env.CTL_TASK;
const t = await api("/api/tasks", { headers: ownerH() });
if (!t.ok) { console.error(`dispatch: /api/tasks ${t.status}`); process.exit(2); }
const tasks = t.body.tasks ?? [];
const row = tasks.find((x) => x.id === want);
if (!row) { console.error(`dispatch: no task ${want} on this fleet`); process.exit(1); }
const [sessions, caps, programs] = await Promise.all([
  api("/api/sessions", { headers: ownerH() }),
  api("/api/repo-lane-caps", { headers: ownerH() }),
  api("/api/programs", { headers: ownerH() }),
]);
if (!sessions.ok || !caps.ok || !programs.ok) {
  console.error(`dispatch: cap read failed sessions=${sessions.status} caps=${caps.status} programs=${programs.status}`);
  process.exit(2);
}
const canon = (path) => { try { return fs.realpathSync(path); } catch { return path; } };
const repo = row.repo ?? sessions.body.dispatch?.repo;
if (!repo) { console.error("dispatch: no target repo"); process.exit(2); }
const key = canon(repo);
const stored = caps.body.caps?.[key];
const repoCap = typeof stored === "number" ? stored : caps.body.default;
const open = (sessions.body.slots ?? []).filter((s) => s.cwd && s.worktree?.repo && canon(s.worktree.repo) === key).length;
const program = (programs.body.programs ?? []).find((p) => p.id === row.programId && p.status === "active");
const machineProgramCap = caps.body.programDefault ?? repoCap;
const programCap = Math.min(program?.dispatch?.maxLanes ?? machineProgramCap, machineProgramCap);
const programOpen = (sessions.body.slots ?? []).filter((s) => s.cwd && s.programId === row.programId).length;
const held = open >= repoCap ? { source: typeof stored === "number" ? "repo cap" : "machine default", count: open, cap: repoCap }
  : row.programId && programOpen >= programCap ? { source: `program cap (${row.programId})`, count: programOpen, cap: programCap } : null;
const lines = [`task ${want}  kind=${row.kind}  status=${row.status}  repo=${repo}`];
// Two plain-language notes the route itself will not give: an advisory row has no motor at all, and
// a row whose harness the automation policy declines can ONLY be started through this door.
if (row.kind !== "auftrag") lines.push(`  NOTE: a ${row.kind} is advisory — the dispatcher never runs this, and this door will refuse it too`);
const namedHarness = row.spawn ? row.spawn.harness : row.card?.rolle?.harness;
if (namedHarness) lines.push(`  NOTE: the row names harness ${namedHarness}${row.spawn ? "" : " (card)"} — if FLEET_HARNESS_AUTOMATION declines it, the unattended tick never starts this row and this door is its only start path`);
if (held && process.env.CTL_FORCE !== "1") {
  lines.push(`  REFUSED: ${held.count}/${held.cap} lanes open (${held.source}) — land or close one, or pass --force`);
  out({ ok: false, task: row, openLanes: held.count, cap: held.cap, refused: held.source }, lines);
  process.exit(1);
}
const d = await api(`/api/tasks/${want}/dispatch`, { method: "POST", headers: ownerH(), body: "{}" });
lines.push(`  dispatch ${d.status} ${JSON.stringify(d.body).slice(0, 300)}`);
// WHICH AGENT the start handed the lane, as the server resolved it: this door sends `{}`, so every
// field is the row's stored choice, its card's ROLLE, or the default — each named by its origin.
const sp = d.body?.spawn;
if (d.ok && sp) lines.push(`  spawn harness=${sp.harness} (${sp.from?.harness}) model=${sp.model ?? "ambient"} (${sp.from?.model}) effort=${sp.effort ?? "none"} (${sp.from?.effort})`);
out({ ok: d.ok, task: row, openLanes: open, cap: repoCap, response: d.body, status: d.status }, lines);
process.exit(d.ok ? 0 : 1);
EOF
  js_run
  ;;

# ================================================================================================
wait-merge)
# ------------------------------------------------------------------------------------------------
# One long wait on one lane's merge, instead of a poll cadence in the pane. Intended to be started
# detached (`run_in_background`) — the lane brief rule "a background suite is ONE long wait, not a
# poll rhythm" is the same rule read from the controller's side.
# It binds to the LANE it first sees on that slot, not to the slot: a seat that changes hands ends
# the wait with a named non-answer (exit 3) instead of polling on about a lane that is not there.
  slot=""
  for a in "$@"; do case "$a" in --json) CTL_JSON=1 ;; --*) printf 'wait merge: unknown flag %s\n' "$a" >&2; exit 2 ;; *) slot=$a ;; esac; done
  [ -n "$slot" ] || { printf 'wait merge: give a slot number or a lane name\n' >&2; exit 2; }
  # in a Fleet pane the wait reads GET /api/self/merges and resolves a lane name off its rows (Schnitt 2)
  if pane_self; then
    need_self "wait merge"
    printf '%s' "$slot" | grep -Eq '^[0-9]+([A-Z]+)?$' || {
      printf 'ctl.sh wait merge: "%s" is neither a slot number nor a lane name like 4A\n' "$slot" >&2; exit 2; }
    export CTL_SLOT="$slot"
  else
    need_owner "wait merge"
    slot_arg "wait merge" "$slot"
  fi
  export CTL_POLL_SEC="${FLEET_CTL_POLL_SEC:-15}" CTL_WAIT_MAX_SEC="${FLEET_CTL_WAIT_MAX_SEC:-3600}"
  js_head
  cat >> "$CTL_TMP" <<'EOF'
// a name is resolved ONCE, to the place its lane holds now; from there the wait binds to the lane
// it first sees (below), so a letter handed on later cannot redirect it
const self = !!process.env.CTL_SELF;
const selfRows = async () => {
  const r = await api("/api/self/merges", { headers: selfH() });
  if (!r.ok) { console.error(`wait merge: GET /api/self/merges ${r.status} ${r.body?.error ?? ""}`); process.exit(2); }
  return r.body.rows ?? [];
};
let slot;
if (self && /^\d+[A-Z]+$/.test(process.env.CTL_SLOT)) {
  const hit = (await selfRows()).find((x) => x.name === process.env.CTL_SLOT);
  if (!hit) { console.error(`wait merge: no lane named ${process.env.CTL_SLOT} in your view of this fleet`); process.exit(1); }
  slot = hit.slot;
} else slot = /^\d+[A-Z]+$/.test(process.env.CTL_SLOT)
  ? slotArg(process.env.CTL_SLOT, await sessionRows("wait merge"), "wait merge").id : Number(process.env.CTL_SLOT);
// the self view answers per row; a slot with no lane row reads as the owner route's 400 (the land took the lane down)
const poll = async () => {
  if (!self) return api(`/api/slots/${slot}/merge`, { headers: ownerH() });
  const row = (await selfRows()).find((x) => x.slot === slot && x.lane);
  return row ? { status: 200, ok: true, body: row } : { status: 400, ok: false, body: null };
};
const pollMs = Math.max(1, Number(process.env.CTL_POLL_SEC || 15)) * 1000;
const deadline = Date.now() + Math.max(1, Number(process.env.CTL_WAIT_MAX_SEC || 3600)) * 1000;
// WHICH LANE THIS WAIT IS ABOUT, learned from the endpoint's first answer rather than assumed from
// the slot number. `land --wait` reads its lane before it posts; this verb has no such moment, so
// the first poll is it. Without this the loop below cannot tell "my lane has not finished" from
// "my lane is gone and a new one is sitting in its seat" — and the second one polls to the budget.
let watched = null;
for (;;) {
  const g = await poll();
  if (g.status === 400) { out({ gone: true, watched, last: null }, [`slot ${slot} is gone — the land took the lane down`]); process.exit(0); }
  const seat = g.body?.lane ?? null;
  if (!watched && seat) watched = seat;
  // A NAMED NON-ANSWER, and the same exit code the spent budget gets, because it is the same kind
  // of statement: nothing about the lane this wait was started for was ever measured. It is said
  // here in one poll period instead of in an hour of silence.
  if (watched && seat && (seat.branch !== watched.branch || seat.repo !== watched.repo)) {
    out({ gone: false, recycled: seat, watched, last: null, waitedOut: false },
      [`slot ${slot} was RECYCLED onto ${seat.branch} — this wait was about ${watched.branch}, and this endpoint`,
        `  can no longer answer for it: a NON-ANSWER, not a verdict. Its outcome is in lane-outcomes.jsonl, keyed by branch.`]);
    process.exit(3);
  }
  if (!g.body?.running && g.body?.last) {
    const l = g.body.last;
    out({ gone: false, watched, last: l }, [`slot ${slot}: ${l.status}  landed=${l.landed ? "YES" : "NO"}  verify=${verifyWord(l.verify)}`,
      `  ${String(l.detail ?? "").slice(0, 300)}`]);
    process.exit(0);
  }
  // the same bounded non-answer `land --wait` gives, with the same exit code: a wait that ran out
  // has measured nothing, and saying "not landed" here would be a verdict nobody reached.
  if (Date.now() >= deadline) {
    out({ gone: false, watched, last: null, waitedOut: true },
      [`slot ${slot}: STILL RUNNING after ${process.env.CTL_WAIT_MAX_SEC || 3600}s — a non-answer, not a verdict`]);
    process.exit(3);
  }
  await new Promise((r) => setTimeout(r, pollMs));
}
EOF
  js_run
  ;;

# ================================================================================================
wait-change)
# ------------------------------------------------------------------------------------------------
# The file monitor the scratchpad kept losing. It snapshots the five state facts a controller
# actually waits on and returns at the FIRST difference, naming it. Not a tick and not a timer: a
# controller that must "check back later" is a controller that guessed how long later is.
  tasks=""
  while [ $# -gt 0 ]; do
    case "$1" in
      --json) CTL_JSON=1 ;;
      --tasks) shift; tasks=${1:-} ;;
      *) printf 'wait change: unknown flag %s\n' "$1" >&2; exit 2 ;;
    esac
    shift
  done
  need_state "wait change"
  export CTL_TASKS="$tasks" CTL_POLL_SEC="${FLEET_CTL_POLL_SEC:-15}"
  js_head
  cat >> "$CTL_TMP" <<'EOF'
const pollMs = Math.max(1, Number(process.env.CTL_POLL_SEC || 15)) * 1000;
const watched = (process.env.CTL_TASKS || "").split(",").map((s) => s.trim()).filter(Boolean);
const auditLines = () => { try { return fs.readFileSync(STATE + "/post-land-audits.jsonl", "utf8").split("\n").filter(Boolean).length; } catch { return null; } };
const snap = () => {
  const st = readState();
  const m = new Map();
  for (const a of st.attentionRequests ?? []) m.set(`attention ${a.id}`, a.status);
  for (const [slot, v] of Object.entries(st.merges ?? {})) m.set(`merge slot ${slot}`, `${v.status}/landed=${v.landed === true}`);
  for (const r of st.fleetReports ?? []) m.set(`report ${r.id}`, r.decision?.disposition ?? "undecided");
  for (const t of st.tasks ?? []) if (!watched.length || watched.includes(t.id)) m.set(`task ${t.id}`, t.status);
  for (const j of st.laneSuiteJobs ?? []) m.set(`suite-offer ${j.id}`, `${j.state ?? "?"}/${j.claimedBy ?? "-"}`);
  m.set("post-land-audit rows", String(auditLines()));
  return m;
};
let base;
try { base = snap(); } catch (e) { console.error("wait change: " + String(e).slice(0, 200)); process.exit(2); }
for (;;) {
  await new Promise((r) => setTimeout(r, pollMs));
  let now;
  try { now = snap(); } catch { continue; }   // a mid-write state file is not a change
  const diff = [];
  for (const [k, v] of now) if (base.get(k) !== v) diff.push({ key: k, from: base.get(k) ?? null, to: v });
  for (const [k, v] of base) if (!now.has(k)) diff.push({ key: k, from: v, to: null });
  if (diff.length) {
    out({ changed: diff }, diff.map((d) => `${d.key}: ${d.from ?? "(absent)"} -> ${d.to ?? "(gone)"}`));
    process.exit(0);
  }
}
EOF
  js_run
  ;;

# ================================================================================================
send)
# ------------------------------------------------------------------------------------------------
# POST /send to a Program's MAIN, addressed by PROGRAM, never by a slot number the caller remembers.
# The incident this exists for (2026-09-14 12:08): a MAIN had succeeded from slot 5 to slot 8, a
# dispatch filled the freed slot 5 with a spawning lane, and an owner /send to „[Zitat entfernt]“ in the same
# move killed that lane. /send addresses a NUMBER with no occupant pin, so the number has to be read
# the instant before it is used — which is all this verb does: GET /api/programs and /api/sessions
# together, then the POST, with nothing in between that waits.
#
# FIVE REFUSALS, each named, none of them a POST: no bound MAIN · a binding the server already calls
# stale · a slot whose occupant is not the bound one (openedAt differs — the recycled-slot case, read
# here from the SAME two responses rather than trusting `health` alone) · a slot that is a LANE · a
# slot with no agent alive. `agent` is the git tick's cached probe, and its `null` ("not probed yet")
# is refused as UNKNOWN; `unprobed` is accepted because it is the server's own delivery waiver
# (server.ts#claudeAlive) for a command nobody declared. What remains is a window of milliseconds
# between the read and the POST, and the POST closes it: it carries the bound openedAt, so a slot
# re-occupied inside that window answers 409 naming its new occupant (server.ts, route POST /send).
#
# A bare `send <slot>` is refused on purpose: it is exactly the hand move this verb replaces.
  mode=""; program=""; textfile=""; lane=""; seat=""
  while [ $# -gt 0 ]; do
    case "$1" in
      --json) CTL_JSON=1 ;;
      --program) program_choice send "${2:-}"; shift ;;
      --main) [ -z "$mode" ] && [ $# -ge 2 ] || { printf 'send: choose exactly one target\n' >&2; exit 2; }; mode=main; shift; program=$1 ;;
      --orchestrator) [ -z "$mode" ] || { printf 'send: choose exactly one target\n' >&2; exit 2; }; mode=orchestrator ;;
      --lane) [ -z "$mode" ] && [ $# -ge 2 ] || { printf 'send: choose exactly one target\n' >&2; exit 2; }; mode=lane; shift; lane=$1 ;;
      --seat) [ -z "$mode" ] && [ $# -ge 2 ] || { printf 'send: choose exactly one target\n' >&2; exit 2; }; mode=seat; shift; seat=$1 ;;
      --*) printf 'send: unknown flag %s\n' "$1" >&2; exit 2 ;;
      *) [ -z "$textfile" ] || {
           if [ -z "$mode" ]; then printf 'send: use send --main <programId> <textfile>, send --lane <slot> <textfile>, send --seat <slot> <textfile> or send --orchestrator <textfile>\n' >&2
           else printf 'send: too many arguments\n' >&2; fi
           exit 2;
         }; textfile=$1 ;;
    esac
    shift
  done
  [ -z "$CTL_CHOICE" ] || [ "$mode" = "orchestrator" ] || { printf 'send: --program applies to --orchestrator; --main names its target and --lane derives its Program from the lane\n' >&2; exit 2; }
  if [ "$mode" = "lane" ]; then
    [ -f "$textfile" ] && [ -s "$textfile" ] || { printf 'send --lane: give a nonempty text file\n' >&2; exit 2; }
    if [ -n "${FLEET_SELF_TOKEN:-}" ] && printf '%s' "$lane" | grep -Eq '^[0-9]+$'; then
      need_self send
      export CTL_SLOT="$lane" CTL_TEXTFILE="$textfile"
      js_head
      cat >> "$CTL_TMP" <<'EOF'
const targetSlot = Number(process.env.CTL_SLOT);
let text;
try { text = fs.readFileSync(process.env.CTL_TEXTFILE, "utf8"); } catch {
  console.error("send --lane: cannot read text file — nothing sent"); process.exit(2);
}
if (!text.trim() || text.length > 10000) {
  console.error("send --lane: text must be 1–10000 chars — nothing sent"); process.exit(2);
}
const execution = await api("/api/self/program-execution", { headers: selfH() });
const view = execution.body;
const session = view?.session;
const binding = (view?.programs ?? []).find((entry) =>
  entry?.authority?.executionState === "active"
  && entry.authority.boundSlot === session?.slot
  && entry.authority.boundOpenedAt === session?.openedAt
  && (entry.lanes?.rows ?? []).some((row) => row.slot === targetSlot));
const target = (binding?.lanes?.rows ?? []).find((row) => row.slot === targetSlot);
if (!execution.ok || !session || !binding || !target || typeof target.openedAt !== "number" || target.openedAt <= 0) {
  process.exit(42);
}
const key = "ctl-lane-" + require("node:crypto").randomBytes(12).toString("hex");
const r = await api("/api/self/messages", { method: "POST", headers: selfH(),
  body: JSON.stringify({ to: { kind: "lane", slot: targetSlot, openedAt: target.openedAt },
    payload: { kind: "text", text }, idempotencyKey: key, ...(binding.program?.id ? { programId: binding.program.id } : {}) }) });
const error = r.ok ? null : (r.body?.error ?? "refused");
if (error) console.error(`send --lane: ${r.status} ${error}`);
out({ ok: r.ok, sent: r.ok, slot: targetSlot, openedAt: target.openedAt, status: r.status,
  message: r.body?.message ?? null, error },
  [`send --lane slot ${targetSlot}: ${r.status} ${error ?? `message ${r.body?.message?.id ?? "?"}`}`]);
process.exit(r.ok ? 0 : 1);
EOF
      js_run
      self_status=$?
      [ "$self_status" -eq 42 ] || exit "$self_status"
    fi
    slot_arg "send --lane" "$lane"
    need_owner send
    export CTL_TEXTFILE="$textfile"
    js_head
    cat >> "$CTL_TMP" <<'EOF'
const reject = (why) => { console.error(`send --lane: ${why} — nothing sent`); process.exit(1); };
let text;
try { text = fs.readFileSync(process.env.CTL_TEXTFILE, "utf8"); } catch { reject("cannot read text file"); }
if (!text.trim() || text.length > 1000000) reject("text must be 1–1000000 chars");
const target = slotArg(process.env.CTL_SLOT, await sessionRows("send --lane"), "send --lane");
const row = target.row;
if (!row?.cwd || !row.worktree) reject(`${slotWord(target)} is not an active LANE`);
if (!(typeof row.openedAt === "number" && row.openedAt > 0)) reject(`${slotWord(target)} has no openedAt pin`);
if (row.agent !== "alive" && row.agent !== "unprobed") reject(`${slotWord(target)} has no agent alive (${row.agent ?? "unknown"})`);
const r = await api("/send", { method: "POST", headers: ownerH(),
  body: JSON.stringify({ slot: target.id, text, openedAt: row.openedAt }) });
const receipt = r.body?.receipt ?? null;
const pinned = receipt?.receiver?.slot === target.id && receipt?.receiver?.openedAt === row.openedAt;
const error = !r.ok ? (r.body?.error ?? "refused") : !pinned ? "receipt does not match the openedAt pin" : null;
if (error) console.error(`send --lane: ${r.status} ${error}`);
out({ ok: r.ok && pinned, sent: r.ok, slot: target.id, openedAt: row.openedAt, status: r.status, receipt, error },
  [`send --lane ${slotWord(target)}: ${r.status} ${error ?? `receipt ${receipt.sendId} acceptance=${receipt.acceptance}`}`]);
process.exit(r.ok && pinned ? 0 : 1);
EOF
    js_run
    exit $?
  fi
  if [ "$mode" = "seat" ]; then
    # ONE ADDRESS FORM {"kind":"session","slot":N} and ONE CAP (MAX_MESSAGE_TEXT, 10 000 characters, server/types.ts): the door answers both
    [ -n "$textfile" ] && [ -s "$textfile" ] || { printf 'send --seat: give a nonempty text file\n' >&2; exit 2; }
    printf '%s' "$seat" | grep -Eq '^[0-9]+$' || { printf 'send --seat: give the slot number\n' >&2; exit 2; }
    need_self send
    export CTL_SLOT="$seat" CTL_TEXTFILE="$textfile"
    js_head
    cat >> "$CTL_TMP" <<'EOF'
const slot = Number(process.env.CTL_SLOT);
const text = fs.readFileSync(process.env.CTL_TEXTFILE, "utf8");
const key = "ctl-seat-" + require("node:crypto").randomBytes(12).toString("hex");
const r = await api("/api/self/messages", { method: "POST", headers: selfH(),
  body: JSON.stringify({ to: { kind: "session", slot }, payload: { kind: "text", text }, idempotencyKey: key }) });
const error = r.ok ? null : selfError(r, "send --seat");
const fill = r.body?.receiverFill ?? null;
const fillText = fill ? ` — receiver at ${fill.pct} % (${fill.usedTokens} of ${fill.windowTokens} tokens)` : "";
out({ ok: r.ok, sent: r.ok, slot, status: r.status, message: r.body?.message ?? null, holder: r.body?.holder ?? null,
  delivery: r.body?.delivery ?? null, receiverFill: fill, error },
  [`send --seat slot ${slot}: ${r.status} ${r.ok ? `message ${r.body?.message?.id ?? "?"}${r.body?.delivery ? ` — stored, not typed yet: ${r.body.delivery.reason ?? "see delivery"}` : ""}${fillText}` : error}`]);
process.exit(r.ok ? 0 : 1);
EOF
    js_run
    exit $?
  fi
  if [ "$mode" = "orchestrator" ]; then
    [ -n "$textfile" ] && [ -s "$textfile" ] || { printf 'send --orchestrator: give a nonempty text file\n' >&2; exit 2; }
    need_self send
    export CTL_TEXTFILE="$textfile"
    js_head
    cat >> "$CTL_TMP" <<'EOF'
const text = fs.readFileSync(process.env.CTL_TEXTFILE, "utf8");
const key = "ctl-orchestrator-" + require("node:crypto").randomBytes(12).toString("hex");
const r = await api("/api/self/messages", { method: "POST", headers: selfH(),
  body: JSON.stringify({ to: { kind: "role", role: "orchestrator" },
    payload: { kind: "text", text }, idempotencyKey: key, ...(chosenProgram ? { programId: chosenProgram } : {}) }) });
const error = r.ok ? null : selfError(r, "send --orchestrator");
const fill = r.body?.receiverFill ?? null;
const fillText = fill ? ` — receiver at ${fill.pct} % (${fill.usedTokens} of ${fill.windowTokens} tokens)` : "";
out({ ok: r.ok, sent: r.ok, status: r.status, message: r.body?.message ?? null,
  holder: r.body?.holder ?? null, escalatedTo: r.body?.escalatedTo ?? null, receiverFill: fill,
  error },
  [`send --orchestrator: ${r.status} ${r.ok ? `message ${r.body?.message?.id ?? "?"}${fillText}` : error}`]);
process.exit(r.ok ? 0 : 1);
EOF
    js_run
    exit $?
  fi
  if [ "$mode" != "main" ]; then
    printf 'send: choose `send --main <programId>`, `send --lane <slot>` or `send --orchestrator` and a text file\n' >&2
    exit 2
  fi
  [ -n "$program" ] || { printf 'send --main: give a program id\n' >&2; exit 2; }
  [ -n "$textfile" ] || { printf 'send --main %s: give the file holding the text\n' "$program" >&2; exit 2; }
  [ -s "$textfile" ] || { printf 'send --main %s: %s is missing or empty — nothing sent\n' "$program" "$textfile" >&2; exit 2; }
  # IN A FLEET PANE the message goes through the Program's inbox under this session's own address (the Orchestratorin
  # sends as role:orchestrator); the server resolves the bound MAIN and types its notice at once
  # (server.ts#tickMessageNudge). A MAIN that is gone keeps the message for the next one (`note`).
  if pane_self; then
    need_self send
    export CTL_PROGRAM="$program" CTL_TEXTFILE="$textfile"
    js_head
    cat >> "$CTL_TMP" <<'EOF'
const want = process.env.CTL_PROGRAM;
const text = fs.readFileSync(process.env.CTL_TEXTFILE, "utf8");
const key = "ctl-main-" + require("node:crypto").randomBytes(12).toString("hex");
const r = await api("/api/self/messages", { method: "POST", headers: selfH(),
  body: JSON.stringify({ to: { kind: "program", id: want }, payload: { kind: "text", text }, idempotencyKey: key }) });
const error = r.ok ? null : selfError(r, "send --main");
const holder = r.body?.holder ?? null;
const note = r.body?.note ?? null;
// an escalated message names the Orchestratorin (or nobody) as holder, never the MAIN: only a direct holder is its slot
const main = r.body?.escalatedTo ? null : holder;
const lines = [`send --main ${want}: ${r.status} ${r.ok ? `message ${r.body?.message?.id ?? "?"}${main ? ` → MAIN slot ${main.slot}` : ""}` : error}`];
if (r.ok && note) lines.push(`  ${note}`);
out({ ok: r.ok, sent: r.ok, program: want, status: r.status, message: r.body?.message ?? null, holder, note,
  escalatedTo: r.body?.escalatedTo ?? null, error }, lines);
process.exit(r.ok ? 0 : 1);
EOF
    js_run
    exit $?
  fi
  need_owner send
  export CTL_PROGRAM="$program" CTL_TEXTFILE="$textfile"
  js_head
  cat >> "$CTL_TMP" <<'EOF'
const want = process.env.CTL_PROGRAM;
const text = fs.readFileSync(process.env.CTL_TEXTFILE, "utf8");
const refuse = (reason, extra = {}) => {
  if (JSONOUT) console.log(JSON.stringify({ ok: false, sent: false, program: want, refused: reason, ...extra }, null, 2));
  console.error(`send --main ${want}: REFUSED — ${reason} — nothing sent`);
  process.exit(1);
};
// both reads in ONE await: the answer is only as fresh as the older of the two
const [pr, se] = await Promise.all([api("/api/programs", { headers: ownerH() }), api("/api/sessions", { headers: ownerH() })]);
if (!pr.ok || !se.ok) {
  console.error(`send --main ${want}: /api/programs ${pr.status} /api/sessions ${se.status} — could not resolve, nothing sent`);
  process.exit(2);
}
const p = (pr.body.programs ?? []).find((x) => x.id === want);
if (!p) refuse(`no program ${want} on this fleet`);
const main = p.main ?? null;
const label = `program ${want} (${String(p.title ?? "-").slice(0, 60)})`;
if (!main || typeof main.slot !== "number") refuse(`${label} has no bound MAIN`);
const occupancy = p.health?.occupancy ?? "unknown";
if (occupancy !== "live") refuse(`${label}: its MAIN binding is ${occupancy} — slot ${main.slot} no longer holds the bound occupant`, { slot: main.slot, occupancy });
const row = (se.body.slots ?? []).find((x) => x.id === main.slot);
if (!row || !row.cwd) refuse(`${label}: slot ${main.slot} is empty`, { slot: main.slot });
if (row.openedAt !== main.openedAt)
  refuse(`${label}: slot ${main.slot} holds a different occupant than the bound MAIN (openedAt ${row.openedAt} ≠ ${main.openedAt}) — a recycled slot`, { slot: main.slot });
if (row.worktree) refuse(`${label}: slot ${main.slot} is a LANE (${row.worktree.branch ?? "?"}), not a MAIN`, { slot: main.slot });
const agent = row.agent ?? null;
if (agent !== "alive" && agent !== "unprobed")
  refuse(`${label}: no agent alive in slot ${main.slot} (agent=${agent ?? "UNKNOWN — not probed yet"})`, { slot: main.slot, agent });

const r = await api("/send", { method: "POST", headers: ownerH(), body: JSON.stringify({ slot: main.slot, text, openedAt: main.openedAt }) });
const receiver = r.body?.receipt?.receiver ?? null;
// the route pins its receipt to the occupant it actually typed into; one that is not the bound MAIN
// means the slot moved inside the window above, and saying "sent" would hide exactly that.
const wrongOccupant = receiver !== null && receiver.openedAt !== main.openedAt;
const lines = [`send --main ${want} → slot ${main.slot}: ${r.status} ${r.ok ? `receipt ${r.body.receipt?.sendId} acceptance=${r.body.receipt?.acceptance ?? "?"}` : (r.body?.error ?? JSON.stringify(r.body).slice(0, 300))}`];
if (wrongOccupant) lines.push(`  DELIVERED TO A DIFFERENT OCCUPANT (openedAt ${receiver.openedAt} ≠ bound ${main.openedAt}) — the slot moved between the read and the POST`);
out({ ok: r.ok && !wrongOccupant, sent: r.ok, program: want, slot: main.slot, status: r.status, receipt: r.body?.receipt ?? null, error: r.ok ? null : (r.body?.error ?? null) }, lines);
process.exit(r.ok && !wrongOccupant ? 0 : 1);
EOF
  js_run
  ;;

# ================================================================================================
commit-main)
# ------------------------------------------------------------------------------------------------
# A direct commit in the main checkout, but only when no land is in flight — the rule "read the
# merges sensor before a direct commit" as one move instead of a memory. A land rebases onto main;
# a commit landing under it moves the ground the land's verify just measured.
#
# The sensor is THIS SCRIPT's `merges`, called as a child and read through its --json, so there is
# one land sensor and not a second copy of its union/busy rule. Three answers stop the commit, each
# named: busy past the budget ("a land is running (slot N) — nothing committed"), a sensor that could
# not run, and a live half that was never asked (no owner token: a lane's FIRST land has no persisted
# verdict while it runs, so a persisted-only „[Zitat entfernt]“ is not a no). A sensor that fails to
# answer is retried within the same budget before it is refused.
#
# WHAT IT COMMITS is the index as the caller staged it — this verb stages nothing and chooses nothing.
# git's own refusal (nothing staged, a hook) is passed through. The window between the sensor's last
# exit 0 and `git commit` is one process spawn wide; it is narrowed, not closed.
#
# …AND SINCE W5d IT PUSHES (owner 2026-09-23, „[Zitat entfernt]“). A direct
# commit was never LOST to the hub — `server.ts#pushLandToHub` pushes the landed sha, and a direct
# commit is that sha's ancestor, so the next land carries it along. What it was, was LATE: measured
# 2026-09-22, b3ea7306 was committed at 22:02 and reached the hub at 23:56 with the next land,
# 1 h 54 min later, and 8 of the 60 commits before it were the same shape. Under one lander that is
# only a delay. Under two it is a window: if the other host lands inside it, this host's main now
# holds a commit the hub refuses, and the next land here fails with it — the direct commit strands
# the lane that had nothing to do with it. So the commit and its push are ONE move.
#
# ABSENCE IS OFF, the same doctrine as the server's: no FLEET_HUB_REMOTE, no push, and no claim
# about one. And a REFUSED push never rewrites or discards the commit — it says, in words, that the
# commit is here and not on the hub, and which two git commands settle it. Exit 3 is its own code
# for exactly that state, distinct from 1 ("nothing was committed"): a reader who sees 3 knows the
# work exists and knows where it is not.
#
# …AND SINCE 2026-10-09 IT ASKS FOR THE TIP'S AUDIT. A land queues its post-land audit; a direct
# commit is invisible to every land ledger and was measured by nobody until the next land happened
# to carry it. So a commit that is final on this main asks POST /api/repos/audit-tip once, with its
# own sha as the guard — the same queueing, idempotence included, the deploy preflight has.
  msgfile=""; budget=${FLEET_CTL_WAIT_MAX_SEC:-600}
  while [ $# -gt 0 ]; do
    case "$1" in
      --json) CTL_JSON=1 ;;
      -m) shift; msgfile=${1:-} ;;
      --budget) shift; budget=${1:-} ;;
      *) printf 'commit-main: unknown argument %s\n' "$1" >&2; exit 2 ;;
    esac
    shift
  done
  [ -n "$msgfile" ] || { printf 'commit-main: give the message file with -m <msgfile>\n' >&2; exit 2; }
  [ -s "$msgfile" ] || { printf 'commit-main: %s is missing or empty — nothing committed\n' "$msgfile" >&2; exit 2; }
  case "$budget" in ''|*[!0-9]*) printf 'commit-main: --budget wants whole seconds, got "%s"\n' "$budget" >&2; exit 2 ;; esac
  need_state commit-main
  msgabs=$(cd "$(dirname "$msgfile")" && pwd -P)/$(basename "$msgfile")
  export CTL_MSGFILE="$msgabs" CTL_BUDGET_SEC="$budget" CTL_POLL_SEC="${FLEET_CTL_POLL_SEC:-15}"
  export CTL_SCRIPT="$CTL_DIR/$(basename "$0")"
  # The hub remote is the SERVER's setting, so it is read where the server reads it — out of the
  # checkout's gitignored .env — rather than from this caller's shell, which is a different process
  # with a different environment and no reason to agree. An explicit FLEET_HUB_REMOTE in the
  # environment still wins, which is how the suite points this at a throwaway hub.
  if [ -z "${FLEET_HUB_REMOTE:-}" ] && [ -f "$CTL_ENV" ]; then
    FLEET_HUB_REMOTE=$(sed -n "s/^FLEET_HUB_REMOTE=['\"]\{0,1\}\([^'\"]*\)['\"]\{0,1\}$/\1/p" "$CTL_ENV" | tail -1)
  fi
  export CTL_HUB_REMOTE="${FLEET_HUB_REMOTE:-}"
  # the audit-tip door below is an owner route; resolved the way `merges` resolves it — lazily, and
  # its absence is a line about the door, never a refusal of the commit
  # …and the self door instead of it in a Fleet pane (bau/ohne-owner-token Schnitt 1): the Orchestratorin and a bound
  # MAIN ask with their own token, the audit row names their role, and every other session hears the door's refusal
  if pane_self; then CTL_SELF="$FLEET_SELF_TOKEN"; CTL_TOKEN=""
  else CTL_SELF=""; CTL_TOKEN=$(owner_token 2>/dev/null || true); fi
  export CTL_SELF CTL_TOKEN
  js_head
  cat >> "$CTL_TMP" <<'EOF'
const { spawnSync } = require("child_process");
const pollMs = Math.max(1, Number(process.env.CTL_POLL_SEC || 15)) * 1000;
const deadline = Date.now() + Number(process.env.CTL_BUDGET_SEC) * 1000;
const refuse = (code, reason, extra = {}) => {
  if (JSONOUT) console.log(JSON.stringify({ ok: false, committed: false, refused: reason, ...extra }, null, 2));
  console.error(`commit-main: ${reason} — nothing committed`);
  process.exit(code);
};
const sleep = () => new Promise((res) => setTimeout(res, Math.max(0, Math.min(pollMs, deadline - Date.now()))));
let sensor;
for (;;) {
  const r = spawnSync("sh", [process.env.CTL_SCRIPT, "merges", "--json"], { encoding: "utf8" });
  try { sensor = JSON.parse(r.stdout); } catch { sensor = null; }
  // a sensor that did not answer is retried inside the budget — a fleet.json caught mid-write is not
  // a verdict — and refused by name once the budget is spent; it is never read as "no land running"
  if (sensor === null || (r.status !== 0 && r.status !== 1)) {
    if (Date.now() >= deadline)
      refuse(2, `the merges sensor could not run (exit ${r.status}: ${String(r.stderr ?? "").trim().slice(0, 200)})`);
    await sleep();
    continue;
  }
  if (sensor.liveKnown !== true)
    refuse(1, `the live half of merges is UNKNOWN (${sensor.why ?? "no owner token"}) — a lane's first land has no persisted verdict while it runs`
      + (process.env.CTL_SELF ? ". In a Fleet pane commit main is the door of the Orchestratorin and of a bound Program-MAIN; in the owner's terminal it runs with FLEET_CTL_TOKEN" : ""));
  if (r.status === 0 && (sensor.busy ?? []).length === 0) break;
  if (Date.now() >= deadline)
    refuse(1, `a land is running (slot ${(sensor.busy ?? []).join(", ")})`, { busy: sensor.busy ?? [], budgetSec: Number(process.env.CTL_BUDGET_SEC) });
  await sleep();
}
const c = spawnSync("git", ["-C", HOME, "commit", "-F", process.env.CTL_MSGFILE], { encoding: "utf8" });
if (c.status !== 0)
  refuse(1, `git commit in ${HOME} refused (exit ${c.status}): ${`${c.stdout ?? ""}${c.stderr ?? ""}`.trim().split("\n").slice(0, 3).join(" | ").slice(0, 300)}`);
const sha = (spawnSync("git", ["-C", HOME, "rev-parse", "HEAD"], { encoding: "utf8" }).stdout ?? "").trim();
// --- W5d: and the same commit goes to the hub, or this run says out loud that it did not -------
// The commit HAS HAPPENED by the time anything below runs, and nothing below may take it back —
// so every exit from here on reports `committed: true`, and the only question a reader is left
// with is whether the fleet's history has it too.
const hub = (process.env.CTL_HUB_REMOTE ?? "").trim();
// --- …and the TIP'S AUDIT, which no land ledger queues for a direct commit (server.ts#auditTipVerb).
// Asked once the commit is final on this main — pushed, or no hub configured — and never after a
// refused push, whose sha the repair's rebase will replace. The sha just made rides as the door's
// guard: a server whose integration tip is not this commit queues nothing. The commit stands
// whatever the door says, so its answer is one line and never this verb's exit code.
const askTip = async (path, headers) => {
  try {
    const r = await api(path, { method: "POST", headers, body: JSON.stringify({ sha }), signal: AbortSignal.timeout(15_000) });
    return { asked: true, status: r.status, door: path, ...r.body };
  } catch (e) {
    return { asked: false, why: `the door did not answer (${e instanceof Error ? e.message : String(e)})` };
  }
};
// A Fleet pane asks the self door and takes its answer, a refusal included: falling back to the owner door there
// would hand the owner's credential to exactly the sessions the door refused (Gegenspieler S1-2). The owner door is
// for a shell without a self token — the owner's own terminal.
const auditTip = async () => {
  if (process.env.CTL_SELF) return askTip("/api/self/repos/audit-tip", selfH());
  if (!process.env.CTL_TOKEN) return { asked: false, why: "no owner token — the door was not asked" };
  return askTip("/api/repos/audit-tip", ownerH());
};
const tipLine = (t) => t.asked && t.status === 200
  ? `commit-main: audit of the tip — queued ${t.queued} — ${t.why}`
  : `commit-main: audit of the tip NOT queued (${t.asked ? `${t.status} ` : ""}${t.why ?? t.error ?? JSON.stringify(t).slice(0, 200)})`
    + ` — the commit stands; POST /api/repos/audit-tip {"sha":"${sha}"} asks again`;
// a door that did not say 200 is said on stderr in both modes, beside the JSON — the commit's own
// line and object stay what they were
const tipFailed = (t) => { if (!(t.asked && t.status === 200)) console.error(tipLine(t)); };
if (!hub) {
  const tip = await auditTip();
  out({ ok: true, committed: true, pushed: null, sha, home: HOME, auditTip: tip },
    [`commit-main: ${sha.slice(0, 12)} committed in ${HOME} — merges read exit 0 immediately before (no FLEET_HUB_REMOTE: nothing was pushed and nothing is claimed)`,
      ...(tip.asked && tip.status === 200 ? [tipLine(tip)] : [])]);
  tipFailed(tip);
} else {
  // the branch is READ, never assumed to be "main": this verb commits wherever the checkout
  // stands, and pushing that onto a branch name it was not on would be a different act entirely.
  const br = (spawnSync("git", ["-C", HOME, "rev-parse", "--abbrev-ref", "HEAD"], { encoding: "utf8" }).stdout ?? "").trim();
  if (!br || br === "HEAD") {
    if (JSONOUT) console.log(JSON.stringify({ ok: false, committed: true, pushed: false, sha, home: HOME,
      refused: `the checkout is not on a branch (${br || "unreadable"}), so there is nothing to push onto` }, null, 2));
    console.error(`commit-main: ${sha.slice(0, 12)} IS COMMITTED in ${HOME}, but the checkout is not on a branch — nothing was pushed to '${hub}'`);
    process.exit(3);
  }
  // no --force, ever: fast-forward or nothing is the hub's one arbitration rule, and this verb is
  // not the place that gets to be the exception to it.
  const p = spawnSync("git", ["-C", HOME, "push", hub, `${sha}:refs/heads/${br}`],
    { encoding: "utf8", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
  if (p.status === 0) {
    const tip = await auditTip();
    out({ ok: true, committed: true, pushed: true, sha, home: HOME, hub, auditTip: tip },
      [`commit-main: ${sha.slice(0, 12)} committed in ${HOME} and pushed to '${hub}' — merges read exit 0 immediately before`,
        ...(tip.asked && tip.status === 200 ? [tipLine(tip)] : [])]);
    tipFailed(tip);
  } else {
    const said = `${p.stderr ?? ""}${p.stdout ?? ""}`.trim().split("\n").slice(0, 4).join(" | ").slice(0, 300);
    // THE REPAIR IS IN THE REFUSAL, because the caller is standing in a checkout that now holds a
    // commit the hub does not. Naming the two commands is the difference between a message and a
    // move — and neither of them is this verb's to run: a rebase rewrites the caller's history.
    const fix = `git -C ${HOME} fetch ${hub} && git -C ${HOME} rebase ${hub}/${br} && git -C ${HOME} push ${hub} HEAD:refs/heads/${br}`;
    if (JSONOUT) console.log(JSON.stringify({ ok: false, committed: true, pushed: false, sha, home: HOME,
      hub, branch: br, refused: said, fix }, null, 2));
    console.error(`commit-main: ${sha.slice(0, 12)} IS COMMITTED in ${HOME} and was NOT pushed to '${hub}': ${said}`);
    console.error(`commit-main: this host now holds a commit the hub does not — the next land here will be refused until it is settled: ${fix}`);
    process.exit(3);
  }
}
EOF
  js_run
  ;;

# ================================================================================================
reply)
# ------------------------------------------------------------------------------------------------
# ONE CALL FOR AN ANSWER IN THE MAILBOX. Measured 22.–23.10. over the Orchestratorin's transcripts: a reply was three
# to four calls — write the text, POST /api/self/messages with to/replyTo/key typed by hand (slot and openedAt copied
# out of an earlier read), POST …/read, a line into her plan file — and each call carried ~250k tokens of context.
# The address is never typed here: it is the `from` of the message being answered, read off her own view
# (GET /api/self/messages) in the same call, so the openedAt pin is the sender's own and a successor on that line
# still receives it (docs/self-api.md §messages). The idempotency key is the answered id plus the text's hash: the
# same reply sent twice is one message (`existing`), a different text is a second one.
# ORDER: send, then receipt, then the log line. A refused send receipts nothing and logs nothing; a receipt or log
# that fails after the send says so and exits 1 — the message stands either way.
  msg=""; textfile=""; log=""; line=""; line_set=0
  while [ $# -gt 0 ]; do
    case "$1" in
      --json) CTL_JSON=1 ;;
      --program) program_choice reply "${2:-}"; shift ;;
      --log) [ $# -ge 2 ] || { printf 'reply: --log needs a file\n' >&2; exit 2; }; shift; log=$1 ;;
      --line) [ $# -ge 2 ] || { printf 'reply: --line needs a text\n' >&2; exit 2; }; shift; line=$1; line_set=1 ;;
      -) [ -z "$textfile" ] && [ -n "$msg" ] || { printf 'reply: use reply <messageId> <textfile|-> [--log <file>]\n' >&2; exit 2; }; textfile=- ;;
      --*) printf 'reply: unknown flag %s\n' "$1" >&2; exit 2 ;;
      *) if [ -z "$msg" ]; then msg=$1
         elif [ -z "$textfile" ]; then textfile=$1
         else printf 'reply: too many arguments\n' >&2; exit 2; fi ;;
    esac
    shift
  done
  printf '%s' "$msg" | grep -Eq '^[0-9a-f]{6,24}$' || {
    printf 'reply: give the id of the message you answer (6–24 lowercase hex, a prefix is enough), then a text file or - for stdin\n' >&2; exit 2; }
  [ -n "$textfile" ] || { printf 'reply: give a text file, or - and the text on stdin\n' >&2; exit 2; }
  [ "$textfile" = "-" ] || [ -f "$textfile" ] || { printf 'reply: %s is not a file — nothing sent\n' "$textfile" >&2; exit 2; }
  [ "$line_set" -eq 0 ] || [ -n "$line" ] || { printf 'reply: --line is empty\n' >&2; exit 2; }
  [ "$line_set" -eq 0 ] || [ -n "$log" ] || { printf 'reply: --line names the line for --log; give --log <file> too\n' >&2; exit 2; }
  # the log is a file she keeps; a mistyped path must not become a new file nobody reads
  [ -z "$log" ] || [ -f "$log" ] || { printf 'reply: --log %s does not exist — nothing sent\n' "$log" >&2; exit 2; }
  need_self reply
  export CTL_MSG="$msg" CTL_TEXTFILE="$textfile" CTL_LOG="$log" CTL_LINE="$line" CTL_LINE_SET="$line_set"
  js_head
  cat >> "$CTL_TMP" <<'EOF'
const want = process.env.CTL_MSG, src = process.env.CTL_TEXTFILE, logFile = process.env.CTL_LOG;
const refuse = (why, code = 1) => { console.error(`reply: ${why} — nothing sent`); process.exit(code); };
let text;
try { text = fs.readFileSync(src === "-" ? 0 : src, "utf8").trimEnd(); } catch { refuse("cannot read the text", 2); }
if (!text.trim()) refuse("the text is empty", 2);
if (text.length > 10000) refuse(`the text is ${text.length} characters, the mailbox takes at most 10000`, 2);
const key = (a) => !a ? "" : a.kind === "program" ? `program:${a.id}` : a.kind === "role" ? `role:${a.role}` : `${a.kind}:${a.slot}:${a.openedAt}`;
const who = (a) => !a ? "?" : a.kind === "program" ? `program ${String(a.id).slice(0, 8)}` : a.kind === "role" ? `the ${a.role}` : `slot ${a.slot}`;
// a connection that drops is an answer of its own (status 0), never a stack trace: after the POST it means "unknown"
const tryApi = (path, opts) => api(path, opts).catch((e) => ({ status: 0, ok: false,
  body: { error: `no answer from ${URL_} (${e?.code ?? e?.message ?? e})` } }));
const view = await tryApi("/api/self/messages", { headers: selfH() });
if (!view.ok) refuse(`GET /api/self/messages ${view.status}: ${selfError(view, "reply")}`);
const own = new Set((view.body.addresses ?? []).map(key));
// only her incoming messages: a reply to her own outgoing line would be addressed to herself
const hits = (view.body.entries ?? []).filter((e) => String(e.id).startsWith(want) && !own.has(key(e.from)));
if (hits.length === 0) refuse(`no message ${want} addressed to you in GET /api/self/messages`);
if (hits.length > 1) refuse(`${want} names ${hits.length} messages (${hits.map((e) => e.id).join(", ")}) — give more of the id`, 2);
const m = hits[0];
const digest = require("node:crypto").createHash("sha256").update(text).digest("hex").slice(0, 16);
const r = await tryApi("/api/self/messages", { method: "POST", headers: selfH(), body: JSON.stringify({
  to: m.from, payload: { kind: "text", text }, idempotencyKey: `ctl-reply-${m.id}-${digest}`, replyTo: m.id,
  ...(chosenProgram ? { programId: chosenProgram } : {}) }) });
if (r.status === 0) {
  console.error(`reply: SENT UNKNOWN — ${r.body.error}; nothing marked read, nothing logged. The same command again is safe: the same text is the same key, so it stays one message`);
  process.exit(1);
}
if (!r.ok) {
  if (JSONOUT) console.log(JSON.stringify({ ok: false, sent: false, replyTo: m.id, to: m.from, status: r.status, error: selfError(r, "reply") }, null, 2));
  refuse(`POST /api/self/messages ${r.status}: ${selfError(r, "reply")}`);
}
const sent = r.body?.message ?? null, existing = r.body?.existing === true;
const read = await tryApi(`/api/self/messages/${m.id}/read`, { method: "POST", headers: selfH() });
let logged = null, logError = null;
if (logFile && !existing) {
  const first = text.split("\n").find((l) => l.trim()) ?? "";
  const hhmm = new Date().toTimeString().slice(0, 5);
  logged = process.env.CTL_LINE_SET === "1" ? process.env.CTL_LINE.replace(/\s*\n\s*/g, " ")
    : `- ${hhmm} → ${who(m.from)} (zu ${m.id.slice(0, 8)}): ${first.length > 120 ? first.slice(0, 119) + "…" : first}`;
  try {
    const prior = fs.readFileSync(logFile, "utf8");
    fs.appendFileSync(logFile, (prior && !prior.endsWith("\n") ? "\n" : "") + logged + "\n");
  } catch (e) { logError = String(e?.message ?? e); }
}
const lines = [`reply to ${who(m.from)} (re ${m.id.slice(0, 8)}): ${existing ? "already sent as" : "sent"} ${String(sent?.id ?? "?").slice(0, 8)}`
  + ` · ${read.ok ? "marked read" : `READ FAILED ${read.status} ${read.body?.error ?? ""}`}`
  + (!logFile ? "" : existing ? " · not logged again (the run that sent it did)" : logError ? ` · LOG FAILED ${logError}` : ` · logged to ${logFile}`)];
if (r.body?.holder === null && r.body?.note) lines.push(`  ${r.body.note}`);
out({ ok: read.ok && !logError, sent: true, existing, message: sent, replyTo: m.id, to: m.from, holder: r.body?.holder ?? null,
  note: r.body?.note ?? null, read: read.ok, readStatus: read.status, logged: logError ? null : logged, logError }, lines);
process.exit(read.ok && !logError ? 0 : 1);
EOF
  js_run
  ;;

# ================================================================================================
status)
# ------------------------------------------------------------------------------------------------
# WHERE THINGS STAND, IN ONE CALL. Measured 22.–23.10.: 12 % of the Orchestratorin's context went to looking it up —
# GET /api/sessions piped through python, `audits`, `merges`, the helper's jobs, the merge-check ledger, a ps for running
# checks — each a call of its own. This verb reads the same sources in parallel and prints one short line per fact.
# THE CREDENTIAL FOLLOWS THE SOURCE, as in `get`: unread messages, lands and — in a pane — the seats come through the self
# doors (/api/self/messages, /api/self/merges, /api/self/overview: the seats of this pane's line, every seat for the
# Orchestratorin, server/lagebild.ts); audits, helpers and the branch view have no self door and are owner routes
# (owner_token: FLEET_CTL_TOKEN, FLEET_TOKEN, else fleet.json), and so are the seats in a shell without a self token. A source that cannot be read is printed as
# UNKNOWN with its route and status, never left out, and makes the exit 1.
# TOKEN HYGIENE: running merge checks are found in the process table; of each process only its elapsed time and the
# branch argument after ci/merge-check.ts (git ref characters only) are kept — no command line is ever printed.
  full=0
  for a in "$@"; do case "$a" in --json) CTL_JSON=1 ;; --full) full=1 ;; *) printf 'status: unknown argument %s\n' "$a" >&2; exit 2 ;; esac; done
  CTL_TOKEN=$(owner_token 2>/dev/null || true)
  CTL_SELF=${FLEET_SELF_TOKEN:-}
  if [ -z "$CTL_TOKEN" ] && [ -z "$CTL_SELF" ]; then
    printf 'status: neither a self token (FLEET_SELF_TOKEN) nor an owner token — nothing can be read\n' >&2; exit 2
  fi
  export CTL_TOKEN CTL_SELF CTL_FULL="$full"
  js_head
  cat >> "$CTL_TMP" <<'EOF'
const owner = !!process.env.CTL_TOKEN, self = !!process.env.CTL_SELF, now = Date.now();
const me = Number(process.env.FLEET_SELF_SLOT || 0);
const ago = (t) => {
  if (typeof t !== "number") return "?";
  const s = Math.max(0, Math.round((now - t) / 1000));
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m` : s < 172800 ? `${Math.floor(s / 3600)}h${String(Math.floor(s % 3600 / 60)).padStart(2, "0")}` : `${Math.floor(s / 86400)}d`;
};
const cut = (s, n) => { const t = String(s ?? "").replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1) + "…" : t; };
const sha8 = (s) => String(s ?? "").slice(0, 8) || "-";
const unknown = [];
const why = (label, route, r, need) => { unknown.push(label); return `${label}: UNKNOWN — ${r ? `${route} ${r.status} ${r.body?.error ?? ""}`.trim() : `needs the ${need} credential, this shell has none`}`; };
// a refused connection is a source that could not be read (status 0), never a crash: a restart is when this is wanted.
// A 200 whose shape is not the expected one is unread too — an empty list from it would read as "none".
const read = (path, headers, shape) => api(path, { headers }).then((r) => r.ok && !shape(r.body)
  ? { status: r.status, ok: false, body: { error: "unexpected shape" } } : r)
  .catch((e) => ({ status: 0, ok: false, body: { error: `no answer (${e?.code ?? e?.message ?? e})` } }));
const arr = (...keys) => (b) => keys.every((k) => Array.isArray(b?.[k]));
const [ov, ses, jobs, br, msgs, mer, trail] = await Promise.all([
  self ? read("/api/self/overview", selfH(), arr("seats")) : null,
  owner ? read("/api/sessions", ownerH(), arr("slots")) : null,
  owner ? read("/api/helper/jobs", ownerH(), arr("jobs")) : null,
  owner ? read("/api/branches", ownerH(), arr("repos")) : null,
  self ? read("/api/self/messages?unread=1", selfH(), arr("entries")) : null,
  self ? read("/api/self/merges", selfH(), arr("rows", "busy")) : null,
  // `pending` carries what holds a queued audit (server.ts#auditHoldOf); postLandAuditLive names only the disk hold
  owner ? read("/api/post-land-audits?limit=1", ownerH(), arr("audits", "pending")) : null,
]);
const lines = [];
const result = {};

// --- seats: in a pane from the overview door (its line; the Orchestratorin every seat), else from the owner's /api/sessions
const slots = ses?.ok ? (ses.body.slots ?? []).filter((s) => s.cwd) : null;
const waitText = (w) => w.kind === "permission" ? `permission ${ago(w.since)}` : w.kind === "trust" ? "trust"
  : w.kind === "mail" ? `mail ${w.count}` : w.step === "hinted" ? `handover hinted ${w.nudges}x ${ago(w.lastAt)} ago` : `handover ${ago(w.since)}`;
if (self) {
  if (ov?.ok) {
    const scope = ov.body.me?.scope === "fleet" ? "every seat" : "your line";
    // the own row (me.seat) first and marked *, as the owner route's list had it, then the seats by slot
    const rows = [...(ov.body.me?.seat ? [ov.body.me.seat] : []), ...ov.body.seats.filter((s) => s.slot !== null)].sort((a, b) => a.slot - b.slot);
    result.seats = rows.map((s) => ({ slot: s.slot, relation: s.relation, name: s.name ?? null, state: s.state,
      ctxPct: s.ctxPct ?? null, idleMs: s.idleMs ?? null, branch: s.branch?.name ?? null, agent: s.agent ?? null, waits: s.waits ?? [], unknown: s.unknown ?? {} }));
    lines.push(`seats (${result.seats.length}, ${scope}, GET /api/self/overview):`);
    for (const s of result.seats) {
      const self_ = s.relation === "self";
      const name = s.relation === "owner-seat" ? "(a seat of the owner)" : cut(self_ ? (s.name ?? "") : `${s.name ?? ""} · ${s.relation}`, 30);
      const how = s.state !== "live" ? s.state : typeof s.idleMs !== "number" ? "live" : s.idleMs < 60000 ? "active" : `quiet ${ago(now - s.idleMs)}`;
      const ctx = s.relation === "owner-seat" ? "" : s.ctxPct === null ? "ctx ?" : `${Math.round(s.ctxPct)}%`;
      lines.push(`  ${String(s.slot).padStart(2)}${self_ ? "*" : " "} ${name.padEnd(30)}  ${ctx.padStart(5)}  ${how.padEnd(10)}  ${s.branch ?? "-"}`
        + (s.agent && s.agent !== "alive" && s.agent !== "unprobed" ? `  agent=${s.agent}` : "")
        + (s.waits.length ? `  waits: ${s.waits.map(waitText).join(", ")}` : ""));
    }
  } else lines.push(why("seats", "GET /api/self/overview", ov, "self"));
} else if (slots) {
  result.seats = slots.map((s) => ({ slot: s.id, name: s.name ?? null, label: s.label ?? null, ctxPct: s.ctx?.pct ?? null,
    lastOutput: s.lastOutput ?? null, branch: s.worktree?.branch ?? s.git?.branch ?? null, agent: s.agent ?? null }));
  lines.push(`seats (${slots.length}):`);
  for (const s of result.seats) {
    const quiet = typeof s.lastOutput !== "number" ? "quiet ?" : now - s.lastOutput < 60000 ? "active" : `quiet ${ago(s.lastOutput)}`;
    lines.push(`  ${String(s.slot).padStart(2)}${s.slot === me ? "*" : " "} ${cut([s.name, s.label].filter(Boolean).join(" "), 30).padEnd(30)}`
      + `  ${s.ctxPct === null ? "ctx ?" : `${Math.round(s.ctxPct)}%`.padStart(4)}  ${quiet.padEnd(10)}  ${s.branch ?? "-"}`
      + (s.agent && s.agent !== "alive" && s.agent !== "unprobed" ? `  agent=${s.agent}` : ""));
  }
} else lines.push(why("seats", "GET /api/sessions", ses, "owner"));

// --- merge checks: running (process table, and the server's own runs off /api/branches) and the newest verdicts
const running = new Map();
const ps = require("node:child_process").spawnSync("ps", ["-Ao", "etime=,args="], { encoding: "utf8" });
const secs = (e) => { const [d, rest] = e.includes("-") ? e.split("-") : ["0", e]; return rest.split(":").map(Number).reduce((a, n) => a * 60 + n, 0) + Number(d) * 86400; };
const psRead = !ps.error && ps.status === 0;
for (const l of psRead ? String(ps.stdout).split("\n") : []) {
  // ci/merge-check.ts <branch> [--base <ref>] [--repair], the flags also before the branch
  const m = /^\s*([\d:-]+)\s+\S*\bbun\s+(?:run\s+)?\S*ci\/merge-check\.ts\s+(?:(?:--base\s+\S+|--repair)\s+)*([A-Za-z0-9._\/][A-Za-z0-9._\/-]*)(?:\s|$)/.exec(l);
  if (m) running.set(m[2], now - secs(m[1]) * 1000);
}
if (br?.ok) for (const repo of br.body.repos ?? []) for (const b of repo.branches ?? [])
  if (b.check?.state === "running" && !running.has(b.branch)) running.set(b.branch, null);
result.checksRunning = [...running].map(([branch, since]) => ({ branch, since }));
if (!psRead) unknown.push("checks running");
lines.push(`checks running: ${!psRead ? `UNKNOWN — ps ${ps.error?.code ?? `exit ${ps.status}`}${running.size ? `; the server runs ${[...running.keys()].join(", ")}` : ""}` : running.size ? result.checksRunning.map((c) => `${c.branch}${c.since ? ` (${ago(c.since)})` : ""}`).join(", ") : "none"}`);
const common = require("node:child_process").spawnSync("git", ["-C", HOME, "rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8" });
let ledger = null;
try { ledger = fs.readFileSync(String(common.stdout).trim() + "/merge-checks.jsonl", "utf8"); } catch {}
if (ledger === null) lines.push(`checks last: no merge-checks.jsonl under ${HOME}'s git dir`);
else {
  const rows = ledger.split("\n").flatMap((l) => { try { return l.trim() ? [JSON.parse(l)] : []; } catch { return []; } }).slice(-3).reverse();
  result.checksLast = rows.map((x) => ({ at: x.at, branch: x.branch, tip: x.tip, verdict: x.verdict, mergeable: x.mergeable, ...(x.verdict === "lost" ? { why: x.why } : {}) }));
  lines.push("checks last:");
  // a lost check (server/check-verlust.ts) says why, so nobody waits on a run that no longer runs
  for (const x of rows) lines.push(`  ${x.branch} ${sha8(x.tip)} ${x.verdict === "lost" ? "LOST" : x.verdict}${x.mergeable ? " mergeable" : ""} ${ago(x.at)} ago`
    + (x.verdict === "lost" && typeof x.why === "string" ? ` — ${x.why.slice(0, 200)}` : ""));
}

// --- lands in flight (the self door's own busy rule)
if (mer?.ok) {
  const busy = mer.body.busy ?? [];
  const runningRows = (mer.body.rows ?? []).filter((x) => x.running === true);
  result.lands = { busy, running: runningRows.map((x) => x.slot) };
  lines.push(busy.length || runningRows.length
    ? `lands: WAIT — ${[...new Set([...busy, ...runningRows.map((x) => x.slot)])].map((s) => {
        const row = (mer.body.rows ?? []).find((x) => x.slot === s);
        return `slot ${s}${row?.lane?.branch ? ` ${row.lane.branch}` : ""}${row?.running ? " running" : " interrupted"}`; }).join(", ")}`
    : "lands: none in flight");
  if (mer.body.scope !== "fleet") lines.push(`  (scope ${mer.body.scope}: the lanes of your own repo only)`);
} else lines.push(why("lands", "GET /api/self/merges", mer, "self"));

// --- audit: now and the last one with its verdict
if (ses?.ok) {
  const live = ses.body.postLandAuditLive;
  const run = live?.running, wait = live?.waiting ?? [];
  let now_ = live === undefined ? "UNKNOWN — /api/sessions carried no postLandAuditLive" : "idle";
  if (live === undefined) unknown.push("audit now");
  if (run?.phase === "running") now_ = `RUNNING ${run.main}@${sha8(run.mainSha)} for ${ago(run.startedAt)}`
    + (run.sharded ? ` shards ${run.sharded.shards.map((s) => `${s.k}/${run.sharded.n} ${s.state}`).join(", ")}` : "")
    + ` covers ${(run.covers ?? []).join(", ") || "-"}`;
  else if (run?.phase === "starting") now_ = "STARTING";
  if (wait.length) now_ = (now_ === "idle" ? "" : now_ + "; ") + `WAITING ${wait.length}: ${wait.map((w) => `${w.branch}@${sha8(w.mainAfter)}${w.at ? ` since ${ago(w.at)}` : ""}`).join(", ")}`;
  // …and what holds it, per repo: quiet until the cadence releases it, a helper nobody has claimed, the disk
  if (wait.length) {
    const clock = (t) => new Date(t).toTimeString().slice(0, 5);
    const holdOf = (p) => !p ? "not in the queue" : p.hold === "quiet" ? `quiet until ${clock(p.releaseAt)} (a deploy or audit-tip starts it now)`
      : p.hold ?? "nothing holds it";
    const repos = [...new Set(wait.map((w) => w.repo))];
    if (trail?.ok) now_ += ` — held: ${repos.map((r) => `${repos.length > 1 ? `${r} ` : ""}${holdOf(trail.body.pending.find((p) => p.repo === r))}`).join("; ")}`;
    else { unknown.push("audit hold"); now_ += ` — held: UNKNOWN (GET /api/post-land-audits ${trail?.status ?? "not asked"})`; }
    result.auditPending = trail?.ok ? trail.body.pending : null;
  }
  lines.push(`audit now: ${now_}`);
  const last = ses.body.postLandAudit;
  result.audit = { live: live ?? null, last: last ?? null };
  if (last) {
    const adj = last.adjudication;
    const verdict = !adj ? "adj none" : `adj ${typeof adj === "string" ? adj : adj.verdict}`;
    const covers = (last.covers ?? []).map((c) => typeof c === "string" ? c : c?.branch).filter(Boolean).join(", ") || "-";
    lines.push(`audit last: ${last.result} ${sha8(last.mainSha)} ${ago(last.at)} ago covers ${covers}${last.result === "green" ? "" : ` · ${verdict}`}`);
  } else lines.push("audit last: none recorded");
} else lines.push(why("audit", "GET /api/sessions", ses, "owner"));

// --- helpers: each device, what they run (their claims), then what waits for one
if (ses?.ok) {
  const onlineMs = ses.body.helperOnlineMs ?? 90000;
  const devices = ses.body.helperDevices ?? [];
  for (const h of devices) {
    const online = typeof h.lastSeen === "number" && now - h.lastSeen < onlineMs;
    lines.push(`helper ${h.name}: ${online ? `online ${h.mode ?? "?"} · ${h.running ?? "?"}/${h.maxParallelSuites ?? "?"} running` : `offline ${ago(h.lastSeen)}`}`);
  }
  const claims = devices.flatMap((h) => (h.claims ?? []).map((c) => ({ device: h.name, kind: c.kind, repo: c.repo, ref: c.ref, slot: c.slot ?? null, claimedAt: c.claimedAt })));
  result.helperClaims = claims;
  lines.push(`helper jobs running: ${claims.length ? claims.map((c) => `${c.kind} ${c.repo} ${c.ref ?? ""}${c.slot ? ` slot ${c.slot}` : ""} on ${c.device} ${ago(c.claimedAt)}`.replace(/ +/g, " ")).join("; ") : "none"}`);
}
// GET /api/helper/jobs without a deviceId leaves out shard, command and narrowed suite jobs (server.ts#helperJobsView);
// what it shows is what waits, and the line says that it is that view
if (jobs?.ok) {
  const open = jobs.body.jobs.filter((j) => !j.claim);
  result.helperQueued = open.map((j) => ({ id: j.id, kind: j.kind, repo: j.repo, branches: j.branches, oldestAt: j.oldestAt }));
  lines.push(`helper jobs queued (deviceless view): ${open.length ? open.map((j) => `${j.kind} ${j.repo} ${(j.branches ?? []).join(",")} ${ago(j.oldestAt)}`).join("; ") : "none"}`);
} else lines.push(why("helper jobs queued", "GET /api/helper/jobs", jobs, "owner"));

// --- unread messages: one line each, the whole text with --full
if (msgs?.ok) {
  const entries = msgs.body.entries ?? [];
  const label = (a) => {
    if (a?.kind === "program") { const p = (ses?.ok ? ses.body.programs ?? [] : []).find((x) => x.id === a.id); return `program ${sha8(a.id)}${p?.title ? ` ${cut(p.title, 24)}` : ""}`; }
    if (a?.kind === "role") return a.role;
    const s = slots?.find((x) => x.id === a?.slot);
    return `slot ${a?.slot}${s && s.openedAt === a?.openedAt ? ` ${cut(s.label, 24)}` : ""}`;
  };
  result.unread = entries.map((e) => ({ id: e.id, at: e.at, from: e.from, text: e.payload?.text ?? null }));
  lines.push(`unread: ${entries.length}`);
  for (const e of entries) {
    lines.push(`  ${sha8(e.id)} ${new Date(e.at).toTimeString().slice(0, 5)} ${label(e.from)}: ${process.env.CTL_FULL === "1" ? "" : cut(e.payload?.text, 140)}`);
    if (process.env.CTL_FULL === "1") lines.push(...String(e.payload?.text ?? "").split("\n").map((l) => `    ${l}`));
  }
} else lines.push(why("unread", "GET /api/self/messages", msgs, "self"));

result.unknown = unknown;
out(result, lines);
process.exit(unknown.length ? 1 : 0);
EOF
  js_run
  ;;

*)
  printf 'ctl.sh: unknown verb "%s" — verbs: %s\n\n' "$verb" "$CTL_VERBS" >&2
  usage >&2
  exit 2
  ;;
esac
