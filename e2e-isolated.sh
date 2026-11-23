#!/bin/sh
# Run the e2e suite against a throwaway copy of the repo on its own tmux socket
# and port, so the LIVE fleet (socket claudefleet, port 8790, real sessions in
# every slot) is never touched. Slots opened by the test run `true; exec $SHELL`
# instead of claude.
#   ./e2e-isolated.sh
set -u
export FLEET_DISK_MIN_FREE_GIB=0.001 FLEET_DISK_WRITER_GIB=0.001 FLEET_HOST_LOAD_MAX=off FLEET_HOST_SWAP_MAX_PCT=off
# THE LIST CUT IS THE LOCAL BINDING (server/eigenes-setup.ts#readListCut): the suite brings its own, so a host without the
# owner's ~/.config/claude-fleet/listenschnitt.json (the helper) checks the same entries as this Mac
export FLEET_LIST_CUT_FILE="$(cd "$(dirname "$0")" && pwd)/e2e/listenschnitt.fixture.json"
# Hermetic isolation: this suite is often launched from INSIDE a Fleet worktree lane (the
# land-verify gate runs there), whose pane env carries the scoped FLEET_SELF_TOKEN /
# FLEET_SELF_SLOT (and, for a steward pane, FLEET_STEWARD_TOKEN). The throwaway tmux server
# below inherits this env and tmux bakes it into EVERY pane it spawns. That contaminates what
# e2e/self-token.ts probes: a pane would report the OUTER lane's credential as if the test server
# had put it there. Strip the ambient creds so the test server's OWN selfExport logic (server.ts)
# is the only thing that can put a self-token into a pane. Still required after 2026-08-07, when
# the export widened from lanes to every session with a cwd — MORE required, in fact: the check is
# no longer "absent" (which contamination made fail loudly) but "present and equal to THIS slot's
# persisted token", and an inherited credential would be a wrong value, not a missing one.
# FLEET_SELF_URL / FLEET_SELF_LANE (2026-09-13) for the same reason: an inherited LANE flag would make a
# plain test pane read as a lane, and e2e/self-token.ts asserts the plain pane shows none.
# The trail's ACTOR fields (docs/e2e-trail.md §2a) are read out of the pane's lane credentials —
# which the `unset` below is about to remove for the hermetic reason it states. Carried over in
# PLAIN shell variables, never exported: an exported copy would be baked into every pane of the
# throwaway tmux server and would put a self-token into `ps`, which is exactly what the token
# hygiene rule forbids. e2e-stage.sh reads them and exports only the two harmless results.
_st_actor_slot="${FLEET_SELF_SLOT:-}"
_st_actor_token="${FLEET_SELF_TOKEN:-}"
_st_actor_url="${FLEET_SELF_URL:-}"
unset FLEET_SELF_TOKEN FLEET_SELF_SLOT FLEET_SELF_URL FLEET_SELF_LANE FLEET_STEWARD_TOKEN
SRC="$(cd "$(dirname "$0")" && pwd)"
# SOCK/PORT/DIR are derived from $$ so concurrent runs (e.g. two worktree lanes)
# never share a socket/port — one run's kill-server can't hit another's server.
#
# PORT BAND TABLE — the ONE place a band is assigned. Every harness computes
# PORT=$((base + $$ % 2000)), so a band is exactly 2000 wide and two harnesses whose bands
# overlap WILL collide on the HTTP bind for the same $$ (distinct tmux sockets do not help:
# the port is the shared resource, and these suites are expressly run side by side).
# Bands must be pairwise disjoint; they must also never contain the live fleet's 8790.
#   e2e-isolated.sh         8800 – 10799
#   e2e-claude-gate.sh     10800 – 12799
#   e2e-clean-review.sh    13000 – 14999
#   e2e-postland-audit.sh  15000 – 16999
#   drills/drill-3.sh      17400 – 19399
#   e2e-security.sh        21400 – 23399
#   acceptance-probe.sh    23400 – 25399
# Disjoint from each other is only half of it — a band also has to be clear of what else listens
# on this box. Checked with `lsof -nP -iTCP -sTCP:LISTEN` when security was re-spaced: the obvious
# squatter is cloudflared's metrics pair 20241/20242, which is why security skips 19400 and takes
# 21400. Pre-existing and NOT fixed here, so the next hand knows: the 8800 band already contains
# several long-lived local services (8815, 8850, 8862, 8899, 8901, 8924 were up that day) and
# drill-3's contains 18789/18792 — a run whose $$ lands on one of those fails to bind.
DIR="${TMPDIR:-/tmp}/fleet-e2e-instance-$$"
SOCK="fleettest$$"
# THE HELPER'S PORT BAND. $$ keeps socket and dir apart, but NOT the port: a run binds PORT and the
# fixtures PORT+1 … PORT+29 (e2e/restart.ts, e2e/self-token.ts, e2e/trace.ts, e2e/konzepte.ts), so
# two runs side by side collide whenever their pids differ by less than that mod 2000. Measured
# 2026-10-10 06:59 on the work-horse (post-land audit e900ed30): EADDRINUSE on 9857, held by the
# other run. A helper daemon therefore hands each of its parallel runs a distinct FLEET_E2E_BAND
# (helper-daemon/daemon.ts#portBand), and that index picks a 200-wide sub-band of this wrapper's
# band: 8800 + 200*band, plus $$ % 160 so a leftover of an earlier run on the same index is not
# hit every time. 160 + the largest offset (29) stays under 200 — e2e/helper-daemon.ts#bandChecks
# runs this block and holds both facts. Without the variable (a hand-started run, a lane, the
# Mac's own audit) PORT is what it always was. An index that is not one digit is refused, never
# replaced by $$: that would be the collision again, silently. The four gate wrappers (claude-gate,
# clean-review, postland-audit, security) split their own bands the same way and bind PORT alone.
# Still open without the variable: at $$ % 2000 >= 1971 this wrapper's PORT+29 reaches 10800 … 10828,
# the first 29 ports of claude-gate's band — two hand-started runs, never two runs of one helper.
# >>> port band (e2e/helper-daemon.ts#bandChecks runs these lines)
if [ -n "${FLEET_E2E_BAND:-}" ]; then
  case "$FLEET_E2E_BAND" in
    [0-9]) PORT=$((8800 + 200 * FLEET_E2E_BAND + $$ % 160)) ;;
    *) echo "e2e-isolated: FLEET_E2E_BAND=$FLEET_E2E_BAND is not a port band (0-9)" >&2; exit 2 ;;
  esac
else
  PORT=$((8800 + $$ % 2000))
fi
# <<< port band
# >>> ci-busy (ci/ci-busy.test.ts fährt diesen Block)
# LASTSCHUTZ FÜR HANDLÄUFE (ENTWURF-15): ein Lauf, den ein Bausitz von Hand startet — nicht der
# Merge-Check, nicht der Helfer-Daemon; die beiden setzen FLEET_CI_RUNNER=1 und laufen ungehindert
# durch, denn auf ihr Grün baut man — startet nicht, solange ein Check oder ein Audit läuft
# ($FLEET_CI_BUSY_DIR, im Zaun nur lesend eingebunden durch server/pi-zai-fence.ts), und sagt das
# in einer Zeile (ci/ci-busy.sh). Dazu teilt ein Sitz-Lock alle Handläufe dieses Sitzes: einer zur
# Zeit, nicht fünfzehn (22.11.: 15 parallele Läufe eines Bausitzes zerbrachen zwei Checks). Die
# Sperre wird im EXIT-trap unten wiedergegeben; der Runner-Fall definiert den Freigabe-Leerlauf,
# damit der trap den Namen ohne Bedingung rufen kann.
if [ "${FLEET_CI_RUNNER:-}" != 1 ]; then
  . "$SRC/ci/ci-busy.sh"
  ci_busy_refuse "${FLEET_CI_BUSY_DIR:-$HOME/ci/busy}" "e2e-isolated"
  ci_seat_lock_take "${FLEET_ADHOC_E2E_LOCK:-${TMPDIR:-/tmp}/fleet-e2e-adhoc-$(id -u)}.lock"
else
  ci_seat_lock_release() { :; }
fi
# <<< ci-busy

rm -rf "$DIR"
mkdir -p "$DIR"
# What the instance contains is DERIVED from the entry files' imports, not listed here —
# e2e-stage.sh carries the rule and the two dead harnesses that motivated it.
# Entries: server.ts (the app) + fleet-e2e.ts (the runner). 46 of the 49 e2e/*.ts ride in as the
# runner's transitive imports (measured 2026-09-01), so a new check module still needs no change
# to this wrapper — and now neither does a new top-level directory, which used to need one. The
# other three are not this runner's: e2e/pins.ts is the land gate's own first stage, and
# e2e/helper-daemon.ts + e2e/helper-portal.ts belong to fleet-e2e-postland-audit.ts.
# STAGE_EXTRA is FOUR files, all there for the reason (3) in e2e-stage.sh names: e2e/ctl.ts
# SPAWNS ctl.sh and e2e/tasks.ts §TA spawns register.sh, and a spawn is invisible to an import scan.
# (register.sh must also run INSIDE the instance: it reads the tasks-archive.jsonl beside it, and
# from the source tree it would fall back to the main checkout's live ledger.) ctl.sh's history:
# e2e/ctl.ts used to reach it through the node_modules pointer home instead, and that answer only
# exists when the source tree is a git work
# tree — the post-land audit's source is a `git archive` extract with no `.git`, so the probe
# failed in every LOCALLY run audit (`src=unresolved`) while passing on the helper, whose source is
# a real clone. Measured 2026-09-08 in the tree:null trail: both local audits since e2e/ctl.ts
# landed carry exactly one failing row (of 3973 and 3945) and it is that check; the repo-side
# trail's four rows, from lanes, are green. Same trap, same fix, as fleet-sync.sh — which sits in
# e2e-stage.sh's fixed list for having been bitten first.
# The src/ files are NOT here: the two the suite imports (src/backoff.ts via e2e/slots.ts,
# src/protocol.ts via six check modules) come with the closure, and every check that reads client
# SOURCE — six of them, e2e/outcomes.ts's "precondition: node_modules exposes src/client.ts" among
# them — resolves it through the node_modules symlink on purpose, because src/client.ts itself is
# NOT staged.
# scratch-reap.sh joins them for the same reason: e2e/host-hygiene.ts §e SPAWNS it (against a
# fixture root, never $TMPDIR), and a spawn is invisible to an import scan.
STAGE_EXTRA="ctl.sh register.sh scratch-reap.sh"
. "$SRC/e2e-stage.sh"
stage_instance "$SRC" "$DIR" server.ts fleet-e2e.ts || exit 1

# Program-MAIN's Fleet frame is defined by git identity, so the staged server tree itself must be
# a real repository before any fixture repos are created. The two selected pack sources are copied
# at their repository paths so the Fleet-frame anchor counter-probe can resolve them at receipt HEAD.
mkdir -p "$DIR/docs"
cp "$SRC/AGENTS.md" "$DIR/AGENTS.md"
cp "$SRC/HANDOFF.md" "$DIR/HANDOFF.md"
cp "$SRC/docs/verify-tiering.md" "$DIR/docs/verify-tiering.md"
cp "$SRC/docs/land-mechanics.md" "$DIR/docs/land-mechanics.md"
cp "$SRC/docs/plan-queue-refinement-2026-08-11.md" "$DIR/docs/plan-queue-refinement-2026-08-11.md"
cp "$SRC/docs/container.md" "$DIR/docs/container.md"
mkdir -p "$DIR/.fleet/vertraege"
cp "$SRC/.fleet/klassen.json" "$DIR/.fleet/klassen.json"
cp "$SRC/.fleet/vertraege/lane.md" "$DIR/.fleet/vertraege/lane.md"
( cd "$DIR" && git init -q -b main && git config user.email t@t && git config user.name t \
  && git config commit.gpgsign false && git add -A && git commit -qm init )
# THE DAEMON-VINTAGE FLOOR for this instance. The server refuses a command-job claim whose device
# reports a daemonSha that does not have the command-kind commit as an ancestor, and it measures
# that in FLEET_HELPER_UPDATE_REPO (default: its own checkout — here, $DIR). The real floor is a
# commit of the SOURCE repo, which $DIR has never heard of, so an unset knob would make the guard
# refuse every claim in this instance and the refusal would say nothing about the code under test.
# Pointed at $DIR's own HEAD instead: e2e/watch.ts enrolls its command-job device with exactly that
# sha, and `--is-ancestor X X` is true.
FLOOR_SHA="$( cd "$DIR" && git rev-parse HEAD )"

# a throwaway git repo the worktree/dispatch tests spawn lanes from
REPO="$DIR/testrepo"
mkdir -p "$REPO"
# .env is gitignored, as in a real repo — so createWorktree's copy of it stays invisible
# to `git status` and doesn't dirty a fresh lane
# -b main is NOT cosmetic and NOT the platform default: it is the branch `fakemerge` rebases
# onto by name (`git rebase -X theirs -q main`). Debian's git 2.39 initializes `master`, so
# without this the whole merge/land family fails with "agent reported rebased, but the lane is
# not clean" — 35 checks, measured 2026-08-02 in a container. It passes on this Mac only because
# /Library/Developer/CommandLineTools/usr/share/git-core/gitconfig — an Apple file nobody in this
# repo wrote — sets init.defaultBranch=main. e2e-security.sh:35 already spelled it out; these
# were the stragglers. On macOS this changes nothing, which is the point: it makes an inherited
# accident into a stated fact.
( cd "$REPO" && git init -q -b main && git config user.email t@t && git config user.name t \
  && printf 'root\n' > code.txt && printf 'SECRET=1\n' > .env && printf '.env\nOWNER.md\nnode_modules/\n' > .gitignore \
  && printf '# Throwaway repository contract\nUse this repository own commands and evidence.\n' > AGENTS.md \
  && printf '{"name":"proportional-gate-fixture","private":true,"dependencies":{"fixture-dep":"file:vendor/fixture-dep"}}\n' > package.json \
  && mkdir -p vendor/fixture-dep && printf '{"name":"fixture-dep","version":"1.0.0"}\n' > vendor/fixture-dep/package.json \
  && mkdir -p e2e && printf 'console.log("proportional fixture pins PASS");\n' > e2e/pins.ts \
  && printf '// proportional gate fixture sentinel\n' > fleet-e2e.ts && bun install >/dev/null \
  && awk 'BEGIN{for(i=0;i<24;i++)print "ctxmod-"i}' > ctx-mod.txt \
  && awk 'BEGIN{for(i=0;i<4000;i++)print "ctxbig-"i}' > ctx-big.txt \
  && printf 'link target original\n' > ctx-linked.txt \
  && git add AGENTS.md code.txt .gitignore package.json bun.lock vendor/fixture-dep/package.json e2e/pins.ts fleet-e2e.ts ctx-mod.txt ctx-big.txt ctx-linked.txt \
  && git commit -qm init )

# Two MORE throwaway repos, and they exist for exactly one question (P-7c): does a land in repo X
# run the verify command configured for repo X? That is only answerable with more than one repo on
# ONE server, and the map is read once at boot — so these have to exist before the srv spawn line,
# not be built by the harness later.
#   testrepo2 HAS an entry (FLEET_VERIFY_CMD_REPOS below) → its own gate, $DIR/fakeverify2
#   testrepo3 has NONE → falls back to the global FLEET_VERIFY_CMD, which is the compatibility half
# `pwd -P` rather than the path as written: TMPDIR here is under /var, itself a symlink to
# /private/var. The server canonicalizes both sides before comparing (repoCanon), so the unresolved
# spelling would match too — but only because of that, and a fixture whose key depends on the
# server resolving it cannot then be used to test the resolution.
REPO2="$DIR/testrepo2"
REPO3="$DIR/testrepo3"
for r in "$REPO2" "$REPO3"; do
  mkdir -p "$r"
  # -b main for the same reason as testrepo above (fakemerge rebases onto `main` BY NAME); gpgsign
  # off so a signing prompt can never hang a lane's commit.
  ( cd "$r" && git init -q -b main && git config user.email t@t && git config user.name t \
    && git config commit.gpgsign false \
    && printf 'root\n' > code.txt && git add code.txt && git commit -qm init )
done
REPO2_P=$(cd "$REPO2" && pwd -P)

# A filename decoy for Program-MAIN classification. These Fleet-shaped names are unrelated data;
# only git toplevel identity may decide the frame.
REPO4="$DIR/decoyrepo"
mkdir -p "$REPO4"
( cd "$REPO4" && git init -q -b main && git config user.email t@t && git config user.name t \
  && git config commit.gpgsign false \
  && printf '# Decoy repository contract\nUse this repository own proof chain.\n' > AGENTS.md \
  && printf 'unrelated state fixture\n' > state.sh \
  && printf 'unrelated registration fixture\n' > register.sh \
  && printf 'unrelated transfer fixture\n' > HANDOFF.md \
  && git add AGENTS.md state.sh register.sh HANDOFF.md && git commit -qm init )

SHAREHOST=sharetest
COMPOSER_MODE="$DIR/fake-pi-composer.mode"
COMPOSER_STATE="$DIR/fake-pi-composer.state"
printf 'normal\n' > "$COMPOSER_MODE"
: > "$COMPOSER_STATE"
export FLEET_E2E_COMPOSER_MODE="$COMPOSER_MODE"
export FLEET_E2E_COMPOSER_STATE="$COMPOSER_STATE"
export FLEET_E2E_REPO="$REPO"
export FLEET_E2E_REPO2="$REPO2"
export FLEET_E2E_REPO3="$REPO3"
export FLEET_E2E_REPO4="$REPO4"

# Stand-in Pi for the early Watch counterprobe. It is a real executable named `pi`, so the
# adapter's fresh ps/comm liveness probe must observe `agent=alive`; it makes no provider call.
# The tiny stdin loop also answers paneEnv's marked token query, proving the subscription uses the
# credential actually exported into this pane rather than one read from fleet.json. It otherwise
# consumes delivered text like a TUI. PATH is prepended only on the INITIAL srv spawn below;
# restartSrv() later reconstructs the normal test PATH from the harness process.
cat > "$DIR/fake-pi.c" <<'EOF'
#include <poll.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/time.h>
#include <termios.h>
#include <unistd.h>
/* ACP-25 paints Pi's measured rule-bounded composer. ACP-26 gives the stand-in a real raw-mode
   input buffer: Enter normally consumes it, while a suite-owned mode file can swallow one Enter,
   append/edit owner bytes, paint a placeholder, or hide the composer. BSpace removes one UTF-8
   code point. A state file exposes the stand-in's INTERNAL buffer to the probe; pane rendering is
   deliberately not allowed to prove that an unobservable composer survived.
   ACP-27 adds the SLOW PASTE: in mode "prefix" only the first PREFIX_VISIBLE bytes of an arriving
   paste enter the composer; the rest waits PREFIX_HOLD_MS in a hold buffer and then joins it. That
   makes "the payload is still arriving" a deterministic, observable state — an Enter that lands
   inside that window submits the truncated prefix and leaves the tail behind, which is exactly the
   measured 2026-08-30 shape. Input is read one byte at a time through poll(), never getchar(), so
   the release timer can fire while no key arrives (stdio buffering would hide bytes from poll). */
/* 24 visible bytes and 500 ms of hold: measured against BOTH sides of the window this fixture has
   to separate. Without the fix Enter follows the paste after ~150 ms plus one capture-pane
   roundtrip (~250 ms observed under suite load) and must land INSIDE the hold; with it the arrival
   poll must still see the released text inside FLEET_ACCEPT_WAIT_MS (800 ms in this wrapper,
   counted from the same 150 ms mark). A first attempt at 250 ms lost the race on a loaded machine
   and rendered the whole paste before Enter — the fixture proved nothing that run. */
#define PREFIX_VISIBLE 24
#define PREFIX_HOLD_MS 500
static char buf[16384];
static size_t len = 0;
static char hold[16384];
static size_t hold_len = 0;
static long long release_at = 0;
static char display_mode[32] = "normal";
/* mode "blackout": the BOOTING pane. It paints nothing at all — no rules, so no composer for the
   arrival read to find — swallows whatever is pasted into it, and only the Enter that follows
   turns it into an ordinary EMPTY composer without ever submitting a turn. That is the shape of
   the lost Orchestrator succession of 2026-09-20 23:45 (claude 2.1.278 paints nothing for the
   first 8.5-25.9 s of a pane), and it is the one frame sequence in which an empty post-Enter
   composer is NOT evidence of a turn. Sticky once the Enter has been seen, so the mode file can
   stay put while the pane goes back to behaving normally. */
static int blackout_done = 0;
static int zai_footer = 0;
static char turn_id[25] = "none";
/* BRACKETED PASTE, as the real TUIs ask for it: the stand-in turns the mode on at start
   (ESC[?2004h), so tmux's `paste-buffer -p` (server.ts#sendText) wraps Fleet's paste in
   ESC[200~ … ESC[201~, and a line break inside it is TEXT, not Enter. Without it every pasted line
   was submitted on its own: a two-event bundle arrived as five turns, its composer never held the
   whole payload, and each bundle sat out the full 3 s arrival window as "unobservable" — 4.5 s on
   the receiver under suite load (merge check 1024100528-bb69cdaf). A real claude pane took a bundle of
   the same shape as one turn, observed after 1.6 s (test instance, 2026-10-24). Any other ESC sequence goes
   on into the buffer byte for byte, as before. */
#define PASTE_OPEN "\033[200~"
#define PASTE_CLOSE "\033[201~"
static int in_paste = 0;
static char esc[8];
static size_t esc_len = 0;
static const char *mode_path(void) { return getenv("FLEET_E2E_COMPOSER_MODE"); }
static const char *state_path(void) { return getenv("FLEET_E2E_COMPOSER_STATE"); }
static long long now_ms(void) {
  struct timeval tv;
  gettimeofday(&tv, NULL);
  return (long long)tv.tv_sec * 1000 + tv.tv_usec / 1000;
}
/* Every SUBMITTED turn, appended verbatim behind a marker. The state file shows what the composer
   still HOLDS; only this shows what was actually sent — which is where a truncated turn is visible
   as itself instead of as a shorter residue. */
static void record_turn(void) {
  FILE *f;
  char path[4096];
  if (!state_path()) return;
  snprintf(path, sizeof path, "%s.turns", state_path());
  f = fopen(path, "a");
  if (!f) return;
  fprintf(f, "\n===TURN %zu===\n", len);
  fwrite(buf, 1, len, f);
  fclose(f);
}
static void read_mode(void) {
  FILE *f;
  display_mode[0] = '\0';
  f = mode_path() ? fopen(mode_path(), "r") : NULL;
  if (f) { if (!fgets(display_mode, sizeof display_mode, f)) display_mode[0] = '\0'; fclose(f); }
  display_mode[strcspn(display_mode, "\r\n")] = '\0';
  if (!display_mode[0]) strcpy(display_mode, "normal");
}
static void save_state(const char *phase) {
  FILE *f = state_path() ? fopen(state_path(), "w") : NULL;
  if (!f) return;
  fprintf(f, "%s:%s\n", phase, turn_id);
  fwrite(buf, 1, len, f);
  fclose(f);
}
static void composer(void) {
  int j;
  if (!strcmp(display_mode, "blackout") && !blackout_done) {
    /* normal screen, then wiped: fewer than two rules on the frame is exactly "no composer here" */
    fputs("\033[?1049l\033[2J\033[H", stdout);
    fflush(stdout);
    return;
  }
  if (!strcmp(display_mode, "unobservable")) {
    fputs("\033[?1049h\033[2J\033[HDo you trust the files in this folder?\n  1. Yes\n  2. No\n", stdout);
    /* unobservable is a COMPOSER the probe cannot read, not a boot screen: pi-zai's ready marker stays */
    if (zai_footer) fputs("0.0%/1.0M (auto)  glm-5.3 \xe2\x80\xa2 high\n", stdout);
    fflush(stdout);
    return;
  }
  fputs("\033[?1049l", stdout);
  for (j = 0; j < 40; j++) fputs("\xe2\x94\x80", stdout);
  fputs("\n", stdout);
  if (!strcmp(display_mode, "placeholder")) fputs("[Pasted text #1 +4 lines]", stdout);
  else fwrite(buf, 1, len, stdout);
  fputs("\n", stdout);
  for (j = 0; j < 40; j++) fputs("\xe2\x94\x80", stdout);
  fputs("\n", stdout);
  /* pi-zai's measured ready marker (server.ts#PI_ZAI_HARNESS readiness.accept): the context gauge in
     the footer under the composer, redrawn with it so it never scrolls off the stand-in's pane. */
  if (zai_footer) fputs("0.0%/1.0M (auto)  glm-5.3 \xe2\x80\xa2 high\n", stdout);
  fflush(stdout);
}
/* A byte still queued on stdin means the paste is mid-burst. State file and frame are written once
   the burst is drained, like a TUI that paints after a paste: per byte, a 13 KB brief took
   856-1348 ms to land and missed the 800 ms acceptance window
   (docs/messungen/2026-10-19-hold-until-nachfolge-wackler.md). */
static int pending(void) {
  struct pollfd q;
  q.fd = STDIN_FILENO;
  q.events = POLLIN;
  q.revents = 0;
  return poll(&q, 1, 0) > 0;
}
static int has_arg(int argc, char **argv, const char *needle) {
  int i;
  for (i = 1; i < argc; i++) if (!strcmp(argv[i], needle)) return 1;
  return 0;
}
static void consume(void) {
  char *start, *end;
  buf[len] = '\0';
  start = strstr(buf, "printf '\\nenvprobe-");
  if (start) {
    start += strlen("printf '\\n");
    end = strstr(start, "=[%s]");
    if (end) {
      *end = '\0';
      printf("%s=[%s]\n", start, getenv("FLEET_SELF_TOKEN") ? getenv("FLEET_SELF_TOKEN") : "");
    }
  }
  len = 0;
}
int main(int argc, char **argv) {
  struct termios t;
  int c;
  zai_footer = has_arg(argc, argv, "zai");
  if (tcgetattr(STDIN_FILENO, &t) == 0) {
    t.c_lflag &= ~(ICANON | ECHO);
    tcsetattr(STDIN_FILENO, TCSANOW, &t);
  }
  fputs("\033[?2004h", stdout);
  read_mode();
  save_state("ready");
  composer();
  for (;;) {
    struct pollfd pfd;
    unsigned char ch;
    int ready;
    pfd.fd = STDIN_FILENO;
    pfd.events = POLLIN;
    pfd.revents = 0;
    /* only a pending slow-paste tail needs a timeout; otherwise this waits like the old loop did */
    ready = poll(&pfd, 1, hold_len > 0 ? 20 : -1);
    if (ready == 0) {
      if (hold_len > 0 && now_ms() >= release_at) {
        if (len + hold_len < sizeof buf) { memcpy(buf + len, hold, hold_len); len += hold_len; }
        hold_len = 0;
        save_state("released");
        composer();
      }
      continue;
    }
    if (ready < 0) continue;
    if (read(STDIN_FILENO, &ch, 1) != 1) break;
    c = (int)ch;
    // Mode changes are visible while a paste is arriving, not only after Enter. This makes the
    // unobservable falsifier remove the composer before sendText's post-paste read can authorize
    // rollback from a stale visible frame.
    read_mode();
    if (c == 0x1b || esc_len > 0) {
      size_t i;
      esc[esc_len++] = (char)c;
      esc[esc_len] = '\0';
      if (!strcmp(esc, PASTE_OPEN) || !strcmp(esc, PASTE_CLOSE)) {
        in_paste = esc[4] == '0';
        esc_len = 0;
        if (pending()) continue;
        if (!in_paste) save_state("typing");
        composer();
        continue;
      }
      if (!strncmp(PASTE_OPEN, esc, esc_len) || !strncmp(PASTE_CLOSE, esc, esc_len)) continue;
      /* not a paste marker: the bytes before this one are ordinary input, this one is read below */
      esc_len--;
      for (i = 0; i < esc_len && len < sizeof buf - 1; i++) buf[len++] = esc[i];
      esc_len = 0;
      if (c == 0x1b) { esc[esc_len++] = (char)c; esc[esc_len] = '\0'; continue; }
    }
    if (!in_paste && (c == '\r' || c == '\n')) {
      char *event_id;
      buf[len] = '\0';
      event_id = strstr(buf, "[event ");
      if (event_id && strlen(event_id + 7) >= 24) {
        memcpy(turn_id, event_id + 7, 24);
        turn_id[24] = '\0';
      }
      if (!strcmp(display_mode, "append")) {
        const char *owner = " owner append";
        if (len + strlen(owner) < sizeof buf) { memcpy(buf + len, owner, strlen(owner)); len += strlen(owner); }
      } else if (!strcmp(display_mode, "edit") && len > 1) {
        buf[1] = buf[1] == 'f' ? 'F' : 'X';
      } else if (!strcmp(display_mode, "blackout") && !blackout_done) {
        /* the paste is GONE and no turn is recorded — the turns ledger is what proves that */
        blackout_done = 1;
        len = 0;
      } else if (!strcmp(display_mode, "normal") || !strcmp(display_mode, "prefix")) {
        /* recorded BEFORE the buffer is cleared: a prefix submitted while the tail is still held is
           exactly what this file has to be able to show */
        record_turn();
        consume();
      }
      save_state("entered");
    } else if (c == 0x7f || c == 0x08) {
      if (len > 0) { len--; while (len > 0 && (((unsigned char)buf[len]) & 0xc0) == 0x80) len--; }
      save_state("backspace");
    } else if (!strcmp(display_mode, "prefix")
               && (hold_len > 0 || len >= PREFIX_VISIBLE) && hold_len < sizeof hold - 1) {
      if (hold_len == 0) release_at = now_ms() + PREFIX_HOLD_MS;
      hold[hold_len++] = (char)c;
      if (!pending()) save_state("typing");
    } else if (len < sizeof buf - 1) {
      buf[len++] = (char)c;
      if (!pending()) save_state("typing");
    }
    if (pending()) continue;
    composer();
  }
  return 0;
}
EOF
if ! "${CC:-cc}" -o "$DIR/pi" "$DIR/fake-pi.c"; then
  echo "FAIL: watch fake-pi fixture could not compile"
  exit 1
fi
rm -f "$DIR/fake-pi.c"

# Stand-in for interactive Codex slots. It lives in its own bin directory: e2e/restart.ts adds
# only that directory to the scratch tmux server's global PATH when the recovery section begins,
# after the early fake-Pi checks. The tmux-global seam is deliberate — unlike FLEET_* settings,
# restartSrv() does not carry a server command's local PATH across later server panes.
mkdir -p "$DIR/codex-bin"
cat > "$DIR/fake-codex.c" <<'EOF'
#include <stdio.h>
#include <unistd.h>
int main(void) {
  fputs("stream disconnected before completion\n", stdout);
  fflush(stdout);
  for (;;) pause();
}
EOF
if ! "${CC:-cc}" -o "$DIR/codex-bin/codex" "$DIR/fake-codex.c"; then
  echo "FAIL: recovery fake-codex fixture could not compile"
  exit 1
fi
rm -f "$DIR/fake-codex.c"

# stand-in summarizer: swallows the prompt on stdin, answers in claude -p's
# --output-format json envelope — exercises the real gather→spawn→parse→cache path
# without a model call
cat > "$DIR/fakesum" <<'EOF'
#!/bin/sh
cat >/dev/null
printf '{"result": "{\\"summary\\": \\"fake summary of the session\\", \\"openThreads\\": [\\"thread-a\\"], \\"verification\\": \\"none seen\\"}"}'
EOF
chmod +x "$DIR/fakesum"

# stand-in for the NEW per-worker Codex exec route. The ordinary suite server still carries
# FLEET_SUMMARY_CMD, so none of its existing summary checks can reach this binary. e2e/summary.ts
# restarts that same isolated instance with FLEET_SUMMARY_CMD explicitly empty for one bounded
# section, then restores the wrapper env. This keeps the old stand-in path byte-for-byte while
# exercising the production argv/stdin/-o protocol with no Codex login or model usage.
cat > "$DIR/fakecodex" <<'EOF'
#!/bin/sh
base="$(dirname "$0")"
printf '%s\n' "$@" > "$base/codex-argv"
cat > "$base/codex-prompt"
printf 'run\n' >> "$base/codex-runs"
out=
while [ "$#" -gt 0 ]; do
  if [ "$1" = "-o" ] && [ "$#" -ge 2 ]; then out="$2"; shift 2; else shift; fi
done
printf '%s\n' "$out" > "$base/codex-tmpout"
mode="$(cat "$base/codex-mode" 2>/dev/null || echo success)"
case "$mode" in
  success)
    printf '{"summary":"codex summary of the session","openThreads":["codex-thread"],"verification":"codex saw tests"}' > "$out"
    printf '%s\n' '{"type":"turn.completed","usage":{"input_tokens":17,"output_tokens":5}}'
    ;;
  unknown)
    printf '{"summary":"codex summary without usage","openThreads":[],"verification":"none"}' > "$out"
    printf '%s\n' '{"type":"turn.completed"}'
    ;;
  commit)
    printf '{"message":"feat(worker): codex spark commit message"}' > "$out"
    printf '%s\n' '{"type":"turn.completed"}'
    ;;
  digest)
    printf '{"digest":{"conditions":{"1":"healthy-running"},"changed":["codex digest change"],"attention":[]}}' > "$out"
    printf '%s\n' '{"type":"turn.completed"}'
    ;;
  malformed)
    printf 'controlled malformed worker answer' > "$out"
    printf '%s\n' '{"type":"turn.completed"}'
    ;;
  nonzero)
    printf 'controlled codex failure on stderr' >&2
    printf 'controlled codex event on stdout\n'
    exit 23
    ;;
  missing)
    printf '%s\n' '{"type":"turn.completed"}'
    ;;
  timeout)
    trap 'printf killed > "$base/codex-killed"; exit 0' TERM
    while :; do sleep 0.05; done
    ;;
esac
EOF
chmod +x "$DIR/fakecodex"

# stand-in 🔍 reviewer: same envelope, answers two findings DELIBERATELY worst-last plus one
# uncited claim — so the test proves the server ranks by impact and drops a finding without a
# cited line. Each run appends its cwd (= the reviewed lane's worktree) to $DIR/reviewruns, which
# is how "the cache served it without a second spawn" is checked as a fact rather than inferred
# from the payload. Per-LANE lines, not a bare counter: auto-③ reviews other lanes on its own
# schedule, so a global count would make every spawn assertion a race.
# $DIR/reviewdelay (seconds, default 0) keeps a run in flight so the identity/inflight races are
# deterministically testable; $DIR/reviewfail makes it exit non-zero, which is how "a failed
# review is a non-event — one attempt per git state, no retry storm" is checked.
cat > "$DIR/fakereview" <<'EOF'
#!/bin/sh
# persist the received prompt, cwd-keyed: the context-delivery checks assert what the server
# actually BUILT (full files ride, symlink skipped, caps named), which only this capture can prove.
# ONE printf, not a { ...; } group: two reviews can run at once (AUTO_REVIEW_MAX_CONCURRENT=2),
# and O_APPEND only keeps whole write()s intact — a three-write group can interleave mid-block
printf '===REVIEWPROMPT %s===\n%s\n===ENDPROMPT===\n' "$PWD" "$(cat)" >> "$(dirname "$0")/reviewprompts"
echo "$PWD" >> "$(dirname "$0")/reviewruns"
delay="$(cat "$(dirname "$0")/reviewdelay" 2>/dev/null || echo 0)"
[ "$delay" != 0 ] && sleep "$delay"
[ -f "$(dirname "$0")/reviewfail" ] && exit 1
printf '{"result": "{\\"findings\\": [{\\"title\\": \\"low one\\", \\"file\\": \\"b.ts\\", \\"line\\": 7, \\"impact\\": \\"low\\", \\"cost\\": \\"slower\\", \\"basis\\": \\"inferred\\", \\"detail\\": \\"d2\\"}, {\\"title\\": \\"uncited claim\\", \\"file\\": \\"c.ts\\", \\"impact\\": \\"high\\", \\"cost\\": \\"x\\", \\"basis\\": \\"verified\\", \\"detail\\": \\"no line\\"}, {\\"title\\": \\"high one\\", \\"file\\": \\"a.ts\\", \\"line\\": 42, \\"impact\\": \\"high\\", \\"cost\\": \\"data loss\\", \\"basis\\": \\"verified\\", \\"detail\\": \\"d1\\"}], \\"notes\\": \\"diff truncated\\"}"}'
EOF
chmod +x "$DIR/fakereview"

# stand-in ✨ enhancer: same envelope contract, answers a fixed reworked prompt
cat > "$DIR/fakeenh" <<'EOF'
#!/bin/sh
cat >/dev/null
printf '{"result": "{\\"prompt\\": \\"enhanced prompt. own your work! /sharpen3\\"}"}'
EOF
chmod +x "$DIR/fakeenh"

# stand-in ⏫ merge agent: cwd is the lane worktree. The agent's contract is REBASE-ONLY
# (the server ff-merges and lands afterwards) and it is only ever spawned on a real
# conflict — the server resolves conflict-free rebases itself. The mode file next to the
# test repo steers each run: blocked — report blocked · lie — claim rebased without
# rebasing (the server must catch this via merge-base) · do — really resolve+rebase, then
# claim rebased · prose — really resolve+rebase, then answer off-contract (in prose)
cat > "$DIR/fakemerge" <<'EOF'
#!/bin/sh
req="$(cat)"
ctl="$(dirname "$(dirname "$PWD")")/mergemode"
mode="$(cat "$ctl" 2>/dev/null || echo blocked)"
# REPAIR call: the server re-invokes this agent with a "REPAIRING" prompt when a conflict
# resolution rebased cleanly but the deterministic verify failed. The fix here mirrors what a
# real repair agent does — make the tree pass: scrub the VERIFYBAD sabotage marker the resolution
# left, commit (no rebase), report repaired. The server re-verifies and decides.
case "$req" in
  *REPAIRING*)
    git grep -lI VERIFYBAD -- . 2>/dev/null | while IFS= read -r f; do
      tmp="$(mktemp)"; sed 's/VERIFYBAD//g' "$f" > "$tmp" && mv "$tmp" "$f"
    done
    git add -A >/dev/null 2>&1
    git commit -qm "repair: scrub VERIFYBAD marker" >/dev/null 2>&1
    printf '{"result": "{\\"status\\": \\"repaired\\", \\"detail\\": \\"fake repair — scrubbed the marker\\"}"}'
    exit 0 ;;
esac
# hang — stay in flight (sleep) so a test can recycle the slot WHILE the merge job runs,
# proving the job's mergeInflight/mergeStart entries are dropped on recycle (F5). No git.
if [ "$mode" = hang ]; then
  sleep 8
  printf '{"result": "{\\"status\\": \\"blocked\\", \\"detail\\": \\"fake hang\\"}"}'
  exit 0
fi
# do/prose simulate the real agent, which only runs on a CONFLICT (clean rebases are
# handled by the server's script pre-pass and never reach here) — so resolve with a
# strategy that always completes, leaving a clean tree rebased onto main for the server
# to verify. -X theirs keeps the lane's side on conflict.
if [ "$mode" = do ] || [ "$mode" = prose ] || [ "$mode" = dohang ]; then
  git rebase -X theirs -q main >/dev/null 2>&1
fi
# dohang — really resolve+rebase (so the lane now carries agent-chosen resolutions, committed and
# rebased onto main) and then STAY IN FLIGHT, so a test can kill the server in the window between
# "the lane was rewritten" and "a verdict was recorded". That window is the whole defect; the
# rebase above is the deterministic signal a test polls for before pulling the plug.
if [ "$mode" = dohang ]; then
  sleep 25
  printf '{"result": "{\\"status\\": \\"rebased\\", \\"detail\\": \\"fake rebased after hanging\\"}"}'
  exit 0
fi
if [ "$mode" = blocked ]; then
  printf '{"result": "{\\"status\\": \\"blocked\\", \\"detail\\": \\"fake conflict\\"}"}'
elif [ "$mode" = prose ]; then
  printf '{"result": "Rebase complete! I resolved the conflicts but forgot to answer in the JSON contract."}'
else
  printf '{"result": "{\\"status\\": \\"rebased\\", \\"detail\\": \\"fake rebased\\"}"}'
fi
EOF
chmod +x "$DIR/fakemerge"

# stand-in deterministic verify (FLEET_VERIFY_CMD). cwd = the REBASED lane worktree.
# Its result is a fact about that tree, not the agent's word (design note §2 layer 1).
# Scans the tracked tree for a sabotage marker: present → exit 1 (verify RED, "the
# rebased tree breaks the build"), absent → exit 0 (GREEN) — the same shape a real
# tsc/test gate has. Tests plant/omit the marker in a lane's committed content.
cat > "$DIR/fakeverify" <<'EOF'
#!/bin/sh
# A real verify command may DECLINE to verify the tree in front of it (watchdog.sh's repo guard).
# Both halves of the skip contract are exercised: the reserved exit code, and the legacy
# "verify skipped:" marker line at exit 0 that a not-yet-kickstarted watchdog still emits.
if git grep -qI VERIFYSKIP42 -- . 2>/dev/null; then
  echo "verify skipped: this stand-in does not know how to verify that tree"
  exit 42
fi
if git grep -qI VERIFYSKIPZERO -- . 2>/dev/null; then
  echo "verify skipped: legacy exit-0 form, this stand-in verified nothing"
  exit 0
fi
if git grep -qI VERIFYBAD -- . 2>/dev/null; then
  echo "verify FAIL: VERIFYBAD marker present in the rebased tree"
  exit 1
fi
# A bounded green run gives the merge-event fixture enough time to subscribe to the concrete
# in-flight operation before the clean path lands and tears its target slot down.
if git grep -qI VERIFYSLOWPASS -- . 2>/dev/null; then
  sleep 3
  echo "verify OK: delayed green stand-in"
  exit 0
fi
# A gate that WORKS and never answers, so FLEET_VERIFY_TIMEOUT_MS — the WORK budget — has to kill
# it. The sleep's fds are redirected AWAY from the inherited pipe on purpose: otherwise the
# grandchild keeps stdout open after the server SIGTERMs its parent and the collecting read blocks
# for the sleep's full duration instead of returning what was already printed (measured — with the
# redirect the read returns at the kill, output intact).
# The suite-lock lines are part of the fixture, not decoration: they are what e2e-stage.sh prints in
# a real chain (including the `position N of M` segment the FIFO queue added on 2026-09-05), and the server both sums them into verify.waitMs and reads them LIVE to decide which
# of its two budgets is running. Three staged steps, two of which blocked (3s + 0s + 1s), and the
# LAST lock line is an acquire — so this run is working when the clock kills it, and the 4s it spent
# queueing must have been credited back to the work budget rather than eaten out of it. That is the
# whole regression: before 2026-08-07 this would have died at the budget, not at budget + 4s.
if git grep -qI VERIFYHANG -- . 2>/dev/null; then
  echo "[suite-lock] e2e-clean-review.sh waiting 0s for /tmp/fleet-e2e.lock — position 1 of 2 — held by live pid 4242 with proven identity (up 04:11): /bin/sh ./e2e-isolated.sh"
  echo "[suite-lock] e2e-clean-review.sh acquired after 3s (pid 4243)"
  echo "PASS  the chain step that finished before the machine got busy"
  echo "ALL PASS"
  echo "[suite-lock] e2e-security.sh acquired after 0s (pid 4244)"
  echo "[suite-lock] e2e-claude-gate.sh acquired after 1s (pid 4245)"
  sleep 30 </dev/null >/dev/null 2>&1
  echo "verify OK: the hang stand-in was never meant to reach this line"
  exit 0
fi
# A gate that never gets to START, so FLEET_VERIFY_WAIT_MS has to kill it — and this, not the one
# above, is the exact shape of the 2026-08-06 incident: one chain step got in and printed its ALL
# PASS, the next one blocked behind somebody else's ~8-minute suite, and the clock ran out with the
# log ending mid-sentence. That was recorded as `ok:false`, a reasoned "no" over an output holding
# zero failures, and the affected lane went looking for a defect in its own work.
# The LAST lock lines are heartbeats with no acquire after them: the step is still queued when the
# run ends, so its wait is known only to the last heartbeat (waitPartial, a lower bound) — and the
# run itself never verified anything at all.
if git grep -qI VERIFYWAIT -- . 2>/dev/null; then
  echo "[suite-lock] e2e-clean-review.sh acquired after 1s (pid 5101)"
  echo "PASS  the one chain step that got in before the machine got busy"
  echo "ALL PASS"
  echo "[suite-lock] e2e-security.sh waiting 0s for /tmp/fleet-e2e.lock — position 2 of 2 — held by live pid 5100 with proven identity (up 07:41): /bin/sh ./e2e-isolated.sh"
  echo "[suite-lock] e2e-security.sh waiting 2s for /tmp/fleet-e2e.lock — position 2 of 2 — held by live pid 5100 with proven identity (up 07:43): /bin/sh ./e2e-isolated.sh"
  sleep 30 </dev/null >/dev/null 2>&1
  echo "verify OK: the wait stand-in was never meant to reach this line"
  exit 0
fi
# The shape a REAL suite has, and the one the old tail-slice could not survive: hundreds of
# result lines, the failing one buried among them, only the COUNT at the end — plus a noisy
# stderr big enough that concatenate-then-tail-slice kept nothing but stderr. A red run that
# cannot name its failing check is the defect this exercises.
if git grep -qI VERIFYNOISY -- . 2>/dev/null; then
  i=0; while [ $i -lt 400 ]; do echo "PASS  filler check $i"; i=$((i+1)); done
  echo "FAIL  §9 the needle check that actually broke"
  i=0; while [ $i -lt 400 ]; do echo "PASS  trailing filler $i"; i=$((i+1)); done
  i=0; while [ $i -lt 400 ]; do echo "noise: deprecation warning $i" >&2; i=$((i+1)); done
  echo ""
  echo "1 FAILURES"
  exit 1
fi
# A gate that IGNORES THE TERM — the case the timeout alone could not end. The server declares the
# timeout, sends SIGTERM, and then goes on awaiting a process that has decided not to leave; the
# verdict is already `null`, so every second after that is the server waiting on an answer it has
# promised never to use. The staffel (SIGTERM → grace → SIGKILL) is what ends it, and the two
# outcomes are far apart on the clock: killed at budget+grace (~13s), or this stand-in's own exit
# at 30s. `trap '' TERM` is inherited as ignored by the sleep too, which is the point — a real
# gate chain is a shell blocked in `wait`, not a process choosing to be stubborn.
# Same fd redirect as VERIFYHANG, same reason: the sleep must not hold the inherited stdout pipe
# open after its parent dies, or the collecting read blocks for the sleep's full duration and the
# escalation looks like it did nothing.
if git grep -qI VERIFYNOKILL -- . 2>/dev/null; then
  trap '' TERM
  echo "PASS  the gate printed this before it stopped listening"
  sleep 30 </dev/null >/dev/null 2>&1
  echo "verify OK: the no-kill stand-in was never meant to reach this line"
  exit 0
fi
echo "verify OK: no sabotage marker in the tree"
exit 0
EOF
chmod +x "$DIR/fakeverify"

# The SECOND repo's gate (FLEET_VERIFY_CMD_REPOS, P-7c). It deliberately does NOT know any of
# $DIR/fakeverify's markers, and fakeverify does not know this one's: each repo's lane carries the
# sabotage marker only the OTHER command ignores. So a resolution that picked the wrong command
# comes back GREEN and auto-lands — a loud, differently-shaped failure rather than a pass that
# looks identical to the right answer.
cat > "$DIR/fakeverify2" <<'EOF'
#!/bin/sh
if git grep -qI VERIFY2BAD -- . 2>/dev/null; then
  echo "verify2 FAIL: VERIFY2BAD marker present in the rebased tree"
  exit 1
fi
echo "verify2 OK: no sabotage marker in the tree"
exit 0
EOF
chmod +x "$DIR/fakeverify2"

# stand-in 💾 commit-message agent: same {"result": …} envelope, answers a fixed
# conventional-commit message so the agent-mode commit path round-trips without a model.
cat > "$DIR/fakecommit" <<'EOF'
#!/bin/sh
cat >/dev/null
# $DIR/commitfail (default 0) makes the message worker DIE instead of answering, so the SAVE's
# two halves are separable: the commit must still succeed (a save may never fail on the model)
# while the answer says the agent message was not the one the button promised. Same knob shape
# as fakedigest's digestfail.
[ "$(cat "$(dirname "$0")/commitfail" 2>/dev/null || echo 0)" != 0 ] && exit 7
printf '{"result": "{\\"message\\": \\"feat: stand-in commit message\\"}"}'
EOF
chmod +x "$DIR/fakecommit"

# The PER-REPO ✎ commit-message worker (/api/repo-worker). Never named in SRV_ENV: the whole point
# of the feature is that this is chosen at RUNTIME and stored, so a test that could only reach it
# through the server's environment would prove the opposite of what is claimed. Its answer differs
# from $DIR/fakecommit's by one word, which is the entire assertion — the two paths are otherwise
# indistinguishable from the outside, so a resolution that ignored the stored entry and fell
# through to the env default would come back as a PASSING commit with the wrong subject.
cat > "$DIR/fakecommit2" <<'EOF'
#!/bin/sh
cat >/dev/null
printf '{"result": "{\\"message\\": \\"feat: per-repo stand-in commit message\\"}"}'
EOF
chmod +x "$DIR/fakecommit2"

# stand-in 🧭 steward-digest worker: same envelope, answers a fixed digest so the
# compose→spawn→parse→clamp pipeline round-trips without a model. Sleeps for the seconds
# in $DIR/digestdelay (default 0) so the P3 bounded-wait race is deterministically testable
# ($0's dir is $DIR — same file the test writes via parent-of-REPO).
cat > "$DIR/fakedigest" <<'EOF'
#!/bin/sh
# keep the prompt: the done-looking rule the worker is handed is GENERATED from the same clause
# list the deterministic predicate iterates, and the test asserts that here (anti-drift, §3)
cat > "$(dirname "$0")/digestprompt"
# $DIR/digestfail (default 0) makes the worker DIE instead of answering, so the route's
# failed-vs-null distinction is testable: runWorker turns a non-zero exit into the `error`
# the digest reports, and a channel that goes quiet without one is the thing under test.
[ "$(cat "$(dirname "$0")/digestfail" 2>/dev/null || echo 0)" != 0 ] && exit 7
delay="$(cat "$(dirname "$0")/digestdelay" 2>/dev/null || echo 0)"
[ "$delay" != 0 ] && sleep "$delay"
printf '{"result": "{\\"digest\\": {\\"conditions\\": {\\"1\\": \\"healthy-running\\"}, \\"changed\\": [\\"slot 1 committed\\"], \\"attention\\": []}}"}'
EOF
chmod +x "$DIR/fakedigest"

# ORPHAN REAP — the complement to the trap below, for the one abort path the trap cannot cover.
# Measured 2026-07-26, so the negative half is on the record too: the EXIT trap DOES run on TERM,
# on HUP, on a real terminal Ctrl-C (group SIGINT), and on tmux's kill-session teardown of a lane
# pane — those paths already clean up and need no extra trap specs. SIGKILL is the escape: the
# shell dies without running anything, and because the socket name carries this wrapper's own PID,
# no later run ever reuses that socket to collect it. Reproduced: `kill -9` on the wrapper left
# `tmux -L fleettest<pid>` alive with its ORIGINAL start time (so, never re-created — simply never
# killed), the scratch dir behind, and the suite child reparented to init still driving the socket.
# That is the shape of the orphan found in the wild, whose node_modules symlink pointed at a lane
# worktree that no longer existed.
# TEARDOWN REAP — kill-server alone is what BUILT the orphan population this file's startup reap
# only sweeps the sockets of: the server's exit closes the pty, the pane shell dies of HUP, and a
# work child (codex, node) that does not die with it is reparented to init — measured 2026-09-15
# as 20 node+codex pairs under $TMPDIR/fleet-e2e-instance-*, ppid 1, up to 12 days old, ~630 MB,
# growing 4-5 pairs per day. So before every kill-server of a fleettest socket, kill the PROCESS
# GROUPS of that socket's panes and of all their descendants. Groups, not bare pids, because a
# job-control pane shell parks children in groups of their own. The pid set comes ONLY from this
# socket's own pane list walked over ppid links — never a name pattern, never a pid that did not
# come out of this socket. The hard bound is the pane's process SESSION, not descent beyond it, and
# it holds only because membership is tested with awk's `in`: a bare index READ (want[pid[j]] in a
# condition) CREATES the key, the created keys then iterate, and the first draft enumerated and
# killed ~every process group on the machine — including the live fleet server (measured
# 2026-09-16, srv 11878 dead at 13:44:15). So: membership via `in` only, and a group is printed
# only as the pgid of a pid that is itself in the walked set. Residual window, accepted: between
# the ps snapshot and the kill after `sleep 1`, PID recycling can hand a printed pgid to a foreign
# new group — the same window any snapshot-guided kill has.
reap_socket_panes() {
  _rsp_pids=$(tmux -L "$1" list-panes -a -F '#{pane_pid}' 2>/dev/null | tr '\n' ' ') || return 0
  [ -n "$_rsp_pids" ] || return 0
  _rsp_groups=$(ps -eo pid=,ppid=,pgid= | awk -v roots="$_rsp_pids" '
    { pid[NR] = $1; ppid[$1] = $2; pgid[$1] = $3 }
    END {
      n = split(roots, r, " ");
      for (i = 1; i <= n; i++) want[r[i]] = 1;
      changed = 1;
      while (changed) {
        changed = 0;
        for (j = 1; j <= NR; j++) {
          p = pid[j];
          if (!(p in want) && (ppid[p] in want)) { want[p] = 1; changed = 1 }
        }
      }
      for (k in want) if ((k in pgid) && pgid[k] + 0 > 0) print pgid[k];
    }' | sort -u)
  for _rsp_g in $_rsp_groups; do kill -TERM "-$_rsp_g" 2>/dev/null; done
  sleep 1
  for _rsp_g in $_rsp_groups; do kill -KILL "-$_rsp_g" 2>/dev/null; done
}

# So: reap at START, keyed on whether the socket's OWNER PID is still alive. Deliberately NOT the
# age heuristic („[Zitat entfernt]“) — these wrappers are expressly run
# concurrently and a live run's owner PID is alive BY DEFINITION, so liveness cannot shoot down a
# neighbour the way an age cutoff could. The residual failure is the safe direction: if a dead
# owner's PID has since been recycled by an unrelated process, the reap is skipped and the socket
# just survives to the next run. Killing a live run would be worse than the leak.
TMUX_SOCKDIR="${TMUX_TMPDIR:-/tmp}/tmux-$(id -u)"
for _s in "$TMUX_SOCKDIR"/fleettest*; do
  [ -S "$_s" ] || continue                        # no glob match → the pattern itself; not a socket
  _own="${_s##*/fleettest}"
  case "$_own" in ''|*[!0-9]*) continue ;; esac    # only fleettest<pid>, never fleettestlane…
  [ "$_own" = "$$" ] && continue
  kill -0 "$_own" 2>/dev/null && continue          # owner alive → a live run, hands off
  # reap first, THEN kill-server: bare kill-server would reparent this stale server's pane trees
  # to init and mint exactly the orphan pairs this block exists to prevent.
  reap_socket_panes "fleettest$_own"
  tmux -L "fleettest$_own" kill-server 2>/dev/null
done

# The SCRATCH half of the same reap, and it runs AFTER the socket loop on purpose: that loop is
# what retires a dead run's `fleettest<pid>`, and the dir sweep treats a surviving socket as a
# live run. Run first, it would hold back every dir the loop is about to free.
# Its rule, its measured classes and why the window is age and not class: scratch-reap.sh's
# header and docs/verify-tiering.md §15b. It removes DIRS ONLY, never a process, and its glob
# `fleet-e2e-instance-*` is disjoint from the six other wrapper families — a post-land audit
# running beside this one cannot lose its instance to it.
[ -x "$SRC/scratch-reap.sh" ] && "$SRC/scratch-reap.sh" "${TMPDIR:-/tmp}"

# unique-per-run socket: without this trap an interrupted run would leak its tmux
# server forever (no later run reuses the socket to kill it)
trap 'ci_seat_lock_release; reap_socket_panes "$SOCK"; tmux -L "$SOCK" kill-server 2>/dev/null' EXIT
# ...and a SIGNAL ends the run through that trap too: sh runs an EXIT trap on `exit`, not on a fatal
# signal, and `timeout` (ci/band-run.sh, the helper daemon) ends a run with TERM — so a timed-out run
# left its fleettest server and the test instance in it standing until some later run's start reap
# (Mangel 86, ueb-b-big 16.10.). The handler runs once the foreground child has exited; timeout
# signals the whole group, so that is at once, and the reap's own `sleep 1` fits its -k grace.
trap 'exit 143' TERM
trap 'exit 130' INT
trap 'exit 129' HUP

tmux -L "$SOCK" kill-server 2>/dev/null
# FLEET_STEWARD_JOURNAL_PER_HOUR RAISES the hourly journal cap (prod default 6) above what this
# suite legitimately writes: the steward sections anchor ~9-11 rundgang records over their run, and
# the cap is a one-way door inside its hour. Set high enough that only the dedicated cap check at
# the END of e2e/steward-outcomes.ts closes it, with headroom for a future anchor or two. Raised
# 15→30 when the cap's filter-then-count fix (slice-displacement leak) made the door honest: at 15
# the earlier sections' legitimate writes starved the rotation/digest-anchor fixtures (5 real 429s
# the leaky cap used to let through).
#
# ONE list, used TWICE: for the srv spawn below and for the harness process further down. The
# suite restarts srv mid-run and rebuilds the server env from a whitelist of process.env keys, so
# a knob set on only one of the two lines silently REVERTS at that restart (the post-restart server
# would fall back to the 10-min outcome window, lose the dispatch repo, and run the real `claude`
# instead of the stand-ins). Two hand-kept copies could drift; one string cannot.
# Values are single-quoted for the inner shell tmux runs, which is why the harness invocation goes
# through `eval` — assignments that arrive by expansion are not assignments to the parser, and only
# a re-parse both recognises them and strips these quotes.
# FLEET_HOST stays OUT of the list on purpose: it is a server-side bind knob, and the harness
# hardcodes 127.0.0.1 (e2e/harness.ts's IP) rather than reading it.
# FLEET_VERIFY_TIMEOUT_MS=8000 exists so the gate's TIMEOUT state is reachable in a suite (the
# 120 s production default is not). It is the smallest value with real headroom: every other
# fakeverify path in this run is a git-grep and a few echoes, tens of milliseconds, so the margin
# to a false timeout is ~100x — while 5000, the server's own floor, would buy 8 s of suite time
# for a thinner one. e2e/merge.ts reads it back off process.env rather than restating the number.
# FLEET_VERIFY_WAIT_MS=5000 does the same for the OTHER budget, and the gap between the two is what
# makes the pair separable: the VERIFYWAIT fixture credits 1 s of reported wait and then queues
# forever, so its kill falls at ~4 s — unambiguously the wait clock, with 4 s of load slack before
# it could be confused with the 8 s work clock. Both numbers are read back off process.env there.
# FLEET_VERIFY_CMD_REPOS names testrepo2 and NOTHING else on purpose: the suite then holds all three
# resolution states at once — a repo with its own command, a repo (testrepo, testrepo3) falling back
# to the global, and, after e2e/restart.ts drops FLEET_VERIFY_CMD, a repo with neither. The JSON's
# double quotes survive to the inner shell the same way every single-quoted value here does; only
# the assignment below needs them escaped.
# FLEET_AUTOS_TICK_MS / FLEET_DISPATCH_TICK_MS: the production 5 s / 8 s scheduler intervals are a
# floor under every check that proves a NON-event (no auto fires while the kill-switch is off; the
# dispatcher leaves a pending row alone) — those cannot poll, they must out-wait a full tick, and
# on the trail they were the most expensive checks in this suite. Both ticks are cheap no-ops when
# nothing is due, and no analyst exists any more (retired 2026-09-10), so the git read inside
# tickDispatch is not on this path either. e2e/harness.ts reads both back off process.env and
# sizes the windows from them — same one-string discipline as FLEET_VERIFY_TIMEOUT_MS above.
# THE FOUR SERVER WAIT WINDOWS. All four are env knobs whose UNSET value is the production literal
# (pinned in e2e/pins.ts, where no suite env reaches); the suite shortens them because a wait window
# is wall clock this suite spends NOT measuring. Sized off the phase measurement of 2026-09-14
# (docs/messungen/2026-09-14-suite-wartezeit-phasen.md), which booked ~530 s of a 2 225 s run behind
# exactly these four numbers. Anything that reads them back — e2e/lane-helpers.ts, e2e/security.ts,
# e2e/programs.ts' unbound-succession fixture — parses the SAME env with the SAME floor, so the
# harness window and the server gate can never be two numbers.
# FLEET_MERGE_IDLE_MS=500 shortens the land/commit idle gate (production 3000). Nearly every land in
# this suite first out-waits the fresh lane pane's own shell prompt, so the gate's width was paid
# once per land (~100 lands): 145,4 s in `settleForMerge` alone. 500 is the server's own floor.
# e2e/lanes-basic.ts's busy probes no longer BORROW their window from the gate — at 500 a fixed 1 s
# margin below it is a window that cannot open — they MAKE one with a bounded output generator and
# bracket the POST with two busy reads, which is a guard the gate's width cannot weaken.
# FLEET_GIT_TICK_MS=2000 shortens the git/liveness fact cache (production 10 000). Every check that
# waits for `git.ahead` or a liveness reading waits for a tick it cannot trigger; 190,7 s of that
# run sat in `e2e/programs.ts#waitDoneLooking` and 33,0 s in `e2e/security.ts#agentOf`, which sleeps
# one whole tick on purpose to defeat a stale write and reads the value back off this env.
# e2e/deploy-facts.ts already set the same 2000 for its own module and still does — it plants and
# RESTORES the key around its section, so the module-local value survives this one unchanged.
# FLEET_FOUNDING_BOOT_GRACE_MS=2000 and FLEET_SEND_BOOT_WAIT_MS=500 shorten the two boot windows
# (production 4000 / 3000): 143,3 s of that run sat inside `bootstrap-main` POSTs that answer only
# after the grace, plus 43,7 s in the dispatch tail. Every pane this suite founds into is a stand-in
# that is ready the moment it exists, so the grace buys nothing here — but it has a HARD FLOOR that
# has nothing to do with booting, and 750 was below it (measured 2026-09-17: 21 red on a helper
# preview, the same tree green at the production 4000). `ensureSlot` arms a 1 500 ms quiet window on
# every fresh pane (server.ts, `s.quietUntil = Date.now() + 1500`), and `poll()` refuses to stamp
# `lastOutput` inside it once the pane has been observed at all. The founding brief is pasted this
# grace after that pane exists — so a grace UNDER 1 500 ms makes every founding brief's own echo
# unstampable, and every fixture that waits for the paste to be OBSERVED
# (e2e/programs.ts#awaitFoundingBrief, the M1/M2/M3/M5 land setups) waits forever. 2000 clears the
# window by 500 ms; e2e/pins.ts pins the RELATION to the server's literal, not this number. The
# READINESS proof (FLEET_READY_WAIT_MS=3000 above) is what actually decides, at any grace.
# FLEET_HARNESS_AUTOMATION=0 is STATED, not left to chance: the vars in this string are explicit,
# but anything NOT named here is inherited from whatever shell started the suite. §6c asserts the
# foreign-harness policy in its CLOSED state, so an operator who exports the flag in their own shell
# would flip a test's premise out from under it and the failure would read as a broken gate. The
# live fleet turns it on (watchdog.sh); this line keeps the suite's answer independent of that.
# FLEET_HARNESS_RESUME=codex lifts the register's Codex pause (model-register.ts#HARNESS_AVAILABILITY)
# for this suite only: `codex` is the suite's stand-in foreign harness (FLEET_CMD=true starts none),
# so its adapter checks keep proving the way back. The role defaults stay paused; the 409 itself is
# checked by a restart that drops this key (e2e/tasks.ts, "paused harness").
# FLEET_DEVICE_ONLINE_MS=20000 makes the helper-presence TRANSITION observable. The production
# default is 90 s (server.ts#DEVICE_ONLINE_MS) and the offer door refuses to mint a preview offer
# while nothing is beating inside that window — so with the default, e2e/lane-suite.ts could only
# ever measure the online half: e2e/watch.ts enrols a device minutes earlier in the same run, and
# 90 s is long enough that "is it stale yet?" would be a race rather than a fact. 20 s is the
# smallest value with real headroom in BOTH directions: the module beats immediately before every
# mint (one localhost round trip, milliseconds, ~1000x margin), while the gap between watch.ts's
# beat and lane-suite's first call is nine intervening modules of lane opens and lands. It is a
# policy number, not a test-only knob — an operator whose daemon beats every five minutes needs a
# wider window for the same reason this suite needs a narrower one.
# FLEET_CARD_MS=0 is stated for the same reason and one worse consequence: the card extractor's tick
# spawns a throwaway Haiku per open row, and §(j2) arms it with a stand-in and restores it to THIS value.
# FLEET_LANE_AUTOCLOSE=0 is stated for the same reason, and this one has a measured leak behind it.
# The live fleet ARMS it (watchdog.sh, since 566cbae), and server.ts#runVerify spawns the land
# gate's chain — which is three of these wrappers — with NO env filter, so a gate chain inherits
# every knob the deployed srv carries. The post-land audit is the one caller that does filter
# (server.ts#auditChildEnv drops every FLEET_*), which is why this hole never showed up there:
# measured 2026-09-04, the audit's own suite servers carry no autoclose flag while the live srv
# carries `1`. Stated 0 rather than left unset, because an absence is indistinguishable from
# "nobody thought about it" — e2e/watch.ts's D2 family READS this value off the srv process before
# it measures the off-state, so an inherited `1` fails as a wrong PREMISE instead of reading as a
# broken close. e2e-stage.sh exports the same 0 for the other six wrappers.
CODEX_SESSIONS="$DIR/codex-sessions"
mkdir -p "$CODEX_SESSIONS"
# CODEX_HOME: the codex trust prelude (server.ts#CODEX_HARNESS) appends to
# ${CODEX_HOME:-$HOME/.codex}/config.toml, and every codex slot this suite opens has a per-run temp
# cwd. Without this export those entries went to the owner's config — 8 502 of its 9 883 trust
# entries were suite temp paths (docs/messungen/2026-09-14-codex-lane-verdrahtung.md), and one run
# on 48c09050 added 15. EXPORTED, not put into SRV_ENV, because a pane's env is the tmux server's
# global env, which is THIS shell's env at the new-session below — a server-local variable never
# reaches a pane. HOME itself stays: claude and bun keep their caches under it.
CODEX_HOME="$DIR/codex-home"
mkdir -p "$CODEX_HOME"
export CODEX_HOME
PI_ZAI_AGENT_DIR="$DIR/pi-zai-agent"
PI_ZAI_KEY_FILE="$DIR/pi-zai-coding-plan.key"
mkdir -p "$PI_ZAI_AGENT_DIR"
# Pi reads its credential store at startup, and server/pi-zai-fence.ts#piZaiFenceProfile grants
# that read only for an EMPTY regular auth.json — without one the profile ends in a named (error),
# so on darwin every real seatbelt start of a pi-zai pane fails (Mac audit on 88b36885, d41496ef).
printf '{}' > "$PI_ZAI_AGENT_DIR/auth.json"
printf '%s\n' 'fleet-e2e-zai-stand-in-key' > "$PI_ZAI_KEY_FILE"
chmod 600 "$PI_ZAI_KEY_FILE"
# pi-zai starts pi only behind a seatbelt read fence (server.ts#PI_ZAI_SANDBOX_EXEC). A host
# without seatbelt (the Linux helper) would, correctly, refuse every pi-zai start, and each check
# that needs the stand-in Pi live would go red for the platform, not the tree. So OFF darwin only,
# the fence binary is a pass-through; e2e/security.ts §6a says out loud that no fence was measured.
# The same holds INSIDE a seatbelt: a pi-zai lane runs this suite behind its own fence, and macOS
# refuses a nested sandbox_apply under any outer profile with a rule in it (measured 2026-10-06,
# the pre-allowlist profile included) — every pi-zai pane would print its fence-failed marker.
# Probed, not guessed: one nested apply of the emptiest profile, here, before anything spawns.
# EXPORTED like CODEX_HOME above: the srv and the runner (restartSrv forwards every FLEET_*) see it.
if [ "$(uname -s)" != Darwin ] || ! /usr/bin/sandbox-exec -p '(version 1)(allow default)' /usr/bin/true 2>/dev/null; then
  printf '#!/bin/sh\nwhile [ "$1" = -p ] || [ "$1" = -D ]; do shift 2; done\nexec "$@"\n' > "$DIR/sandbox-exec-standin"
  chmod +x "$DIR/sandbox-exec-standin"
  export FLEET_PI_ZAI_SANDBOX_EXEC="$DIR/sandbox-exec-standin"
fi
# pi-zai's fence is unbuildable without FLEET_PI_ZAI_DENY_ROOTS (server/pi-zai-fence.ts), and the
# owner's real roots are private names that live only in the host's .env. The suite fences five
# SYNTHETIC roots under $DIR instead, each with a real child file, so e2e/security.ts §6a can run the
# spawned profile against root AND child. EXPORTED like the stand-in above: srv and runner see it.
FLEET_PI_ZAI_DENY_ROOTS=
for r in deny-a deny-b deny-b.worktrees deny-c deny-d; do
  mkdir -p "$DIR/pi-zai-deny-roots/$r/child"
  printf 'synthetic\n' > "$DIR/pi-zai-deny-roots/$r/child/canary"
  FLEET_PI_ZAI_DENY_ROOTS="${FLEET_PI_ZAI_DENY_ROOTS:+$FLEET_PI_ZAI_DENY_ROOTS:}$DIR/pi-zai-deny-roots/$r"
done
export FLEET_PI_ZAI_DENY_ROOTS
# FLEET_LANE_STAND_COMMITS=0 FLEET_LANE_STAND_IDLE_MS=0: the stand reminder (server.ts#tickLaneStand)
# is ON by default (3 commits / 20 min) and types one line into a Program lane — at the suite's
# 500 ms MERGE_IDLE_MS that would land in any program fixture lane with three commits and change
# what its pane, history and prompt log hold under some unrelated check. Off here, so no timer is
# registered; e2e/programs.ts arms it for its own lane with restartSrv and measures it there.
# FLEET_SUITE_LOCK_HELD_BY: this server runs INSIDE the hold this wrapper is already holding, and
# saying so is load-bearing since M1 (2026-09-06). The land gate's clean path now takes the suite
# mutex IN THE SERVER before it spawns the gate — and this wrapper holds that very lock for its
# whole run, so without this the server would queue behind its own runner and every clean land in
# this suite would die `waitedOut` (measured: e2e-clean-review.sh hung at waitMerge for its full
# 60 s, 2026-09-06). This is the SAME hand-down e2e-stage.sh already honours for its own steps, in
# the same direction: the variable grants nothing on its own — server.ts checks that the lock file
# on disk names this pid and that the process is alive, exactly as the shell does.
SRV_ENV="FLEET_SUITE_LOCK_HELD_BY=$_st_lock_pid FLEET_HELPER_CMD_FLOOR_SHA=$FLOOR_SHA FLEET_PORT=$PORT FLEET_SOCK=$SOCK FLEET_MODEL= FLEET_CMD=true FLEET_INSTANCE=e2e-isolated FLEET_HARNESS_AUTOMATION=0 FLEET_HARNESS_RESUME=codex FLEET_LANE_AUTOCLOSE=0 FLEET_E2E_COMPOSER_MODE='$COMPOSER_MODE' FLEET_E2E_COMPOSER_STATE='$COMPOSER_STATE' FLEET_TEST_WATCH_TICK_LATCH='$DIR/watch-tick.latch' FLEET_CODEX_SESSIONS_DIR='$CODEX_SESSIONS' FLEET_PI_ZAI_AGENT_DIR='$PI_ZAI_AGENT_DIR' FLEET_PI_ZAI_KEY_FILE='$PI_ZAI_KEY_FILE' FLEET_READY_WAIT_MS=3000 FLEET_ACCEPT_WAIT_MS=800 FLEET_AUTOS_TICK_MS=250 FLEET_DISPATCH_TICK_MS=250 FLEET_DISK_MIN_FREE_GIB=0.001 FLEET_DISK_WRITER_GIB=0.001 FLEET_MIGRATE_PCT=44 FLEET_LANE_MIGRATE_PCT=44 FLEET_MIGRATE_IDLE_MS=0 FLEET_MIGRATE_COOLDOWN_MS=900000 FLEET_MIGRATE_TICK_MS=250 FLEET_MIGRATE_GRACE_MS=500 FLEET_ALLOWED_HOSTS='$SHAREHOST' FLEET_SHARE_HOSTS='$SHAREHOST' FLEET_DISPATCH_REPO='$REPO' FLEET_STEWARD_JOURNAL_PER_HOUR=30 FLEET_STEWARD_MIN_IDLE_MS=800 FLEET_DELIVERY_BUNDLE_SEC=0 FLEET_CARD_MS=0 FLEET_LANE_STAND_COMMITS=0 FLEET_LANE_STAND_IDLE_MS=0 FLEET_AUTO_REVIEW_MS=1000 FLEET_AUTO_REVIEW_IDLE_MS=1500 FLEET_STALLED_IDLE_MS=3000 FLEET_DEVICE_ONLINE_MS=20000 FLEET_VERIFY_TIMEOUT_MS=8000 FLEET_VERIFY_WAIT_MS=5000 FLEET_MERGE_IDLE_MS=500 FLEET_GIT_TICK_MS=2000 FLEET_FOUNDING_BOOT_GRACE_MS=2000 FLEET_SEND_BOOT_WAIT_MS=500 FLEET_SUMMARY_CMD='$DIR/fakesum' FLEET_ENHANCE_CMD='$DIR/fakeenh' FLEET_MERGE_CMD='$DIR/fakemerge' FLEET_VERIFY_CMD='$DIR/fakeverify' FLEET_VERIFY_CMD_REPOS='{\"$REPO2_P\":\"$DIR/fakeverify2\"}' FLEET_COMMIT_CMD='$DIR/fakecommit' FLEET_REVIEW_CMD='$DIR/fakereview' FLEET_DIGEST_CMD='$DIR/fakedigest'"
tmux -L "$SOCK" new-session -d -s srv \
  "cd '$DIR' && FLEET_STATE_DIR='$DIR' PATH='$DIR:$PATH' FLEET_HOST=127.0.0.1 $SRV_ENV exec bun server.ts >> server.log 2>&1"
# wait for the server to actually bind (loaded dev box can take >2s) instead of a fixed sleep.
# ANY HTTP status means it's listening (401 without a token still proves the port is up).
# --max-time bounds each attempt: this loop runs under the suite mutex, and a port that accepts and
# never answers would otherwise hold it until the outer timeout (e2e/verify-queue.ts §2d).
code=000
for _ in $(seq 1 60); do
  code=$(curl -s --max-time 5 -o /dev/null -w "%{http_code}" "http://127.0.0.1:$PORT/" 2>/dev/null)
  [ "$code" != "000" ] && break
  sleep 0.5
done
if [ "$code" = "000" ]; then
  stage_server_start_failed "e2e-isolated.sh" "isolated suite server" "$DIR"
  exit 3
fi
sleep 0.5

cd "$DIR" || exit 1
# the SAME env the srv spawn got — see the SRV_ENV comment above for why the two must be one string.
# FLEET_E2E_SUITE rides in FRONT of it, not inside it: it is a harness-only label (the name every
# trail row this run writes is stamped with, e2e/trail-emit.ts) and the server has no use for it.
# The runner writes scratch of its own beside $DIR, named by ITS pid, not by this wrapper's $$:
# fleet-e2e-standin-<pid> (e2e/harness.ts#standInBin), fleet-e2e-stagelock-<pid> plus its .q/.owner/
# .say files and fleet-e2e-fifo-<pid> plus fleet-e2e-fifo-order-<pid> (e2e/verify-queue.ts §2b, §2c),
# fleet-e2e-gaprepo-<pid> (e2e/restart.ts) and fleet-e2e-ratelimit-<pid> (e2e/steward-core.ts). Nobody removed them: 683 standin dirs on
# 2026-10-11, and a full TMPDIR killed a gate on 2026-10-07 (fcd441a9). The pid comes from the
# runner's own shell: `exec` keeps both its pid and its ppid.
RUNNER_PID_FILE="${TMPDIR:-/tmp}/fleet-e2e-runnerpid-$$"
eval "PATH='$DIR:$PATH' FLEET_E2E_SUITE=isolated $SRV_ENV sh -c 'echo \$\$ > \"\$0\"; exec bun fleet-e2e.ts' '$RUNNER_PID_FILE'"
code=$?

reap_socket_panes "$SOCK"
tmux -L "$SOCK" kill-server 2>/dev/null
# the runner's scratch goes on EVERY verdict: the post-mortem a red run keeps is $DIR, not these
_runner_pid=$(cat "$RUNNER_PID_FILE" 2>/dev/null); rm -f "$RUNNER_PID_FILE"
case "$_runner_pid" in
  ''|*[!0-9]*) echo "runner scratch NOT removed: no runner pid in $RUNNER_PID_FILE" ;;
  *) _rt="${TMPDIR:-/tmp}"
     rm -rf "$_rt/fleet-e2e-standin-$_runner_pid" "$_rt/fleet-e2e-gaprepo-$_runner_pid" \
       "$_rt/fleet-e2e-ratelimit-$_runner_pid" "$_rt/fleet-e2e-stagelock-$_runner_pid" \
       "$_rt/fleet-e2e-stagelock-$_runner_pid".* "$_rt/fleet-e2e-fifo-$_runner_pid" \
       "$_rt/fleet-e2e-fifo-$_runner_pid".* "$_rt/fleet-e2e-fifo-order-$_runner_pid" ;;
esac
# unique-per-run DIR: clean up on success, keep for post-mortem on failure. $DIR.worktrees is the
# same instance: the server's lanes land next to their repo (server.ts#createWorktree), 35 MB in a
# four-module run of 2026-10-11, and nothing else ever removed it on a green run.
if [ "$code" = 0 ]; then rm -rf "$DIR" "$DIR.worktrees"; else echo "kept test instance for inspection: $DIR"; fi
exit $code
