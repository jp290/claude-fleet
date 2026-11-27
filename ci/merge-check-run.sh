#!/bin/sh
# Merge-Check, Helfer-Seite. Läuft auf dem Helfer (workhorse), aufgerufen von ci/merge-check.ts:
#   sh -s -- <commit> <große Units>   (der Runner-Text selbst kommt per stdin)
# Der Commit liegt schon in $CI_HOME/repo.git (merge-check.ts schiebt ihn per git push dorthin).
# Fährt zuerst das Tor — tsc (bun run typecheck, tsconfig.json), build, pins, nacheinander —, und ist eins rot, endet der
# Check dort rot, ohne einen Teil zu starten. Danach die Teile des Urteils parallel, jedes mit eigenem TMPDIR, eigenem
# Suite-Lock und eigenem Port-Band (FLEET_E2E_BAND 7–9; der Helfer-Daemon nimmt die kleinsten freien, 0–4 bei fünf Plätzen):
#   local   die Unit-Tests, bun test ./ci ./server und die Pfade von package.json „test“ (ci/unit-tests.ts)
#   gate    ./e2e-claude-gate.sh
#   review  ./e2e-clean-review.sh, danach ./e2e-security.sh, danach ./e2e-postland-audit.sh (seit 27.11., Mangel 443: lief
#           in keinem Check und war vier Tage rot, ohne dass es jemand sah)
#   s1–s3   die kleinen Units in drei Shards, wie immer (die großen laufen dort nie mit)
#   a<k>    je Audit-Shard k/4 (ohne dom), der eine große Unit trägt, die der Kandidat schuldet
# <große Units> sind `unit,…` aus ci/big-units.ts oder „-“. Gefahren werden die Shards des Audits
# selbst (FLEET_E2E_SKIP_UNITS=dom FLEET_E2E_SHARD=k/4, nach der Tabelle des Kandidaten), weil eine große
# Unit nur in der Gesellschaft sicher ist, in der das Audit sie fährt: 22.10. kam programs hinter lanes
# nach einem Neustart nicht mehr hoch, und auch allein lief programs rot („game-maker tree is already open
# in slot 2“), auf einem main, dessen Audit grün war. Trägt jeder der vier Shards eine geschuldete Unit,
# decken sie alle kleinen Units mit, und s1–s3 entfallen. Die Shards gehen nach Gewicht auf das Band mit
# der kleinsten Last (laufen s1–s3, tragen die ersten drei Bänder schon ihren Shard, SMALL_S).
# Vier statt fünf: das Audit fährt n = freie Plätze − 1 (server.ts#auditShardCount), bei fünf freien
# Plätzen des Workhorse also 4/4; ein Audit mit anderem n teilt anders, das fängt weiter das Audit.
# Mit großen Units nimmt der Merge-Check auch die Handlauf-Bänder 5 und 6, wenn sie frei sind (Sperre wie
# ci/band-run.sh, ein Handlauf wartet dann). Die Zeile `bands <genommen> busy=<belegt>` sagt, welche er bekam.
# Ausgabe: je Torschritt eine Zeile `job tor-<name> rc=<rc> ms=<ms>`, bei einem roten seine Zeilen `fail tor-<name> …`,
# je Teil eine Zeile `job <name> rc=<rc> ms=<ms>`, `na <was> — <warum>` für Nicht-Anwendbares,
# je gefahrenem Audit-Shard `audit-shard <k>/<n> <units>`, dazu die `module`/`shard-unit`-Zeilen der
# Shards, je rotem Teil seine roten Prüfungen als `fail <name> <prüfzeile>` (höchstens 5 je Teil, aus
# $RUN/<name>.log), nach einem Rot die Zeilen des Wackler-Nachlaufs (`wackler …`, `wackler-lauf …`, `wackler-pruefung …`,
# ci/wackler.ts), und als letzte Zeile `merge-check green|red <ms>`. Exit 0 nur, wenn jeder Teil 0 war; ob ein Rot aus
# Wacklern grün wird, entscheidet ci/merge-check.ts#nachlaufUrteilOf.
set -u
SHA="${1:?commit fehlt}"
BIG_RUN="${2:?große Units fehlen (unit,… oder -)}"
case "$BIG_RUN" in -|[a-z]*) ;; *) echo "merge-check red 0 — große Units '$BIG_RUN' sind nicht unit,…"; exit 3 ;; esac
case "$BIG_RUN" in *[!a-z,-]*) echo "merge-check red 0 — große Units '$BIG_RUN' sind nicht unit,…"; exit 3 ;; esac
CI_HOME="${CI_HOME:-$HOME/ci}"
BIG_UNITS="core,core-tasks,programs,lanes,watch,dom"
AUDIT_N=4
AUDIT_SKIP=dom
BANDS="7 8 9"
HAND_BANDS="5 6"
SMALL_S=200
JOB_TIMEOUT_S="${MERGE_CHECK_JOB_TIMEOUT_S:-900}"
BIG_JOB_TIMEOUT_S="${MERGE_CHECK_BIG_JOB_TIMEOUT_S:-1800}"
LOCAL_JOB_TIMEOUT_S="${MERGE_CHECK_LOCAL_JOB_TIMEOUT_S:-2700}"
KEEP_RUNS=20
# die Logs der letzten KEEP_RUNS Läufe bleiben, aber tree/ und der Scratch-Ordner nur der letzten
# KEEP_TREES (Mangel 186, Richtung Schritt 11) — die Aufräumarbeit liegt in ci/keep-runs.sh, das jeden
# Abgang nach $CI_HOME/runs/reap.jsonl loggt
KEEP_TREES="${MERGE_CHECK_KEEP_TREES:-5}"
# die Instanzen der Teile liegen außerhalb von $HOME, wie die des Audits (/var/lib/fleet-helper/work): e2e/programs.ts
# öffnet einen Slot in $HOME, und unter $HOME überlappte der jeden game-maker-Baum der Instanz („game-maker tree is
# already open in slot 2“, Lauf 1023040123, auf grünem main) — drei rote programs-Läufe, die das Audit nie hatte
SCRATCH_ROOT="${MERGE_CHECK_SCRATCH:-/var/tmp/fleet-merge-check}"
# …und auf einem Pfad, den es hier gibt: einem Prozess hinter Fleets eigenem Zaun fehlt /var ganz (die Wurzel dort ist ein
# tmpfs), dann bleibt /tmp, und kurz — die Unix-Sockets eines Teils liegen unter TMPDIR/… und dürfen 108 Bytes nicht
# überschreiten (e2e/pins.ts legt sie in ${tmpdir()}/fleet-pins-hy-*/tmux-<uid>/ an)
case "$SCRATCH_ROOT" in /var/tmp/*) [ -d /var/tmp ] || SCRATCH_ROOT="${MERGE_CHECK_SCRATCH:-/tmp/fleet-merge-check}" ;; esac
export PATH="$HOME/.bun/bin:$PATH"
now_ms() { date +%s%3N; }
T0=$(now_ms)
# ein Merge-Check zur Zeit: zwei teilten sich sonst die Port-Bänder 7–9
mkdir -p "$CI_HOME/runs"
exec 9> "$CI_HOME/run.lock"
# wer wartet, sagt es sofort (sonst sähe der Aufrufer bis zu einer Laufzeit lang nichts)
if ! flock -n 9; then
  echo "wartet auf den laufenden Merge-Check (pid $(cat "$CI_HOME/active" 2>/dev/null || echo ?))"
  flock 9
  # ein Audit zwischen zwei Checks: hinter einem Check gewartet, gibt dieser dem Daemon erst einen
  # Poll-Takt (pollSec 15 in /etc/fleet-helper/config.json) ohne gehaltene Plätze, damit ein Audit, das
  # hinter dem vorigen wartete, jetzt startet, statt hinter einer Kette von Checks zu verhungern
  echo "lässt dem Helfer-Daemon ${MERGE_CHECK_GAP_S:-20} s für ein wartendes Audit"
  sleep "${MERGE_CHECK_GAP_S:-20}"
fi
# solange diese Datei auf einen lebenden Prozess zeigt, startet der Helfer-Daemon auf
# mergeCheckSlots seiner Plätze nichts Neues (helper-daemon/daemon.ts#mergeCheckHeld). Er glaubt ihr
# nur 30 min ab ihrem mtime (MERGE_CHECK_STALE_MS); ein Check auf drei Bändern mit allen vier
# Audit-Shards braucht so lange, darum frischt dieser Lauf sie alle 5 min auf
echo $$ > "$CI_HOME/active"
# …und die Kopie für den Zaun und die Handläufe: busy/ trägt nur die zwei Marker (keine Secrets,
# kein Code — darum darf server/pi-zai-fence.ts den Ordner nur lesend einbinden). active bleibt,
# wo der Helfer-Daemon sie über mergeCheckPidFile liest; der Vertrag dorthin ändert sich nicht.
mkdir -p "$CI_HOME/busy"
echo "$$ $(date +%s)" > "$CI_HOME/busy/check"
# (abgekoppelt: kein Kind, auf das das `wait` unten wartete, und ohne die ssh-Ausgabe offen zu halten)
( ( while kill -0 $$ 2>/dev/null; do sleep 300; [ "$(cat "$CI_HOME/active" 2>/dev/null)" = $$ ] && { touch "$CI_HOME/active"; echo "$$ $(date +%s)" > "$CI_HOME/busy/check"; }; done ) \
  < /dev/null > /dev/null 2>&1 9>&- & )
trap 'rm -f "$CI_HOME/active" "$CI_HOME/busy/check"' EXIT
# kurz halten: TMPDIR eines Teils ist $SCRATCH/<name>, und Unix-Sockets darunter (e2e/pins.ts legt welche
# in ${tmpdir()}/fleet-pins-hy-*/tmux-<uid>/ an) dürfen unter Linux 108 Bytes nicht überschreiten
ID="$(date +%m%d%H%M%S)-$(printf %.8s "$SHA")"
RUN="$CI_HOME/runs/$ID"
SCRATCH="$SCRATCH_ROOT/$ID"
case "$SCRATCH" in "$HOME"/*) echo "merge-check red 0 — $SCRATCH liegt unter \$HOME"; exit 3 ;; esac
mkdir -p "$RUN" "$SCRATCH"
echo "run $RUN wait=$(( $(now_ms) - T0 ))"
# die Handlauf-Bänder: fd 4 für 5, fd 3 für 6, gehalten bis zum Ende dieses Laufs
BUSY=""
if [ "$BIG_RUN" != - ]; then
  for b in $HAND_BANDS; do
    fd=$((9 - b))
    eval "exec $fd> \"\$CI_HOME/band-$b.lock\""
    if flock -n "$fd"; then BANDS="$BANDS $b"; else BUSY="$BUSY${BUSY:+,}$b"; eval "exec $fd>&-"; fi
  done
fi
if ! git clone -q --shared --no-checkout "$CI_HOME/repo.git" "$RUN/tree" \
  || ! git -C "$RUN/tree" checkout -q --detach "$SHA"; then
  echo "merge-check red $(( $(now_ms) - T0 )) — $SHA ließ sich nicht auschecken"; exit 3
fi
cd "$RUN/tree" || exit 3
# die Markengesetze: eine Funktion, die der Runner, der Zaun und jeder Handlauf gleich lesen. Der
# Runner erreicht den Helfer aber als Text auf stdin (`sh -s -- …`, ci/merge-check.ts#helperRun):
# dort ist $0 `sh` und nennt keinen Pfad — das `$0`-nahe `. "$(dirname "$0")/ci-busy.sh"` suchte
# im cwd (Home des Helfers) und starb mit Exit 2, bevor active und ein Urteil entstehen (dash).
# Also kommt das Lesen hierher, nach dem Auschecken: der Baum trägt dieselbe Fassung wie die Jobs,
# die hier laufen. Ein Kandidat, der die Datei noch nicht trägt, kennt auch in e2e-isolated.sh
# keinen Block — dann läuft der Check ohne die Gesetze, wie es der Kandidat selbst tut.
HAVE_BUSY=0
[ -f ci/ci-busy.sh ] && { . ci/ci-busy.sh; HAVE_BUSY=1; }
# >>> audit-wait (ci/ci-busy.test.ts fährt diese Zeile)
# DIE ANDERE RICHTUNG DER SPERRE: startet dieser Check, während der Helfer-Daemon ein Audit fährt
# (busy/audit), wartet er sichtbar — eine Zeile, dann still — statt in sein 8-Shard-Audit
# hineinzulaufen (21.11. Abend: beides zugleich, Last 13, roter Check). Er schreibt active und
# busy/check VOR dem Warten, damit der Daemon währenddessen nichts Neues startet (mergeCheckHeld)
# und ein Handlauf abgewiesen wird; das laufende Audit läuft weiter, seine angestauten Shards
# starten erst nach dem Check. Nur die Audit-Marke zählt hier: Checks serialisiert das run.lock,
# und eine tote Marke des vorigen Checks (kill ohne EXIT-trap) hält den nächsten nicht auf.
# MERGE_CHECK_IGNORE_AUDIT=1 ist das Notfall-Override für eine händische Reparatur, nie für den
# Regelbetrieb.
[ "${MERGE_CHECK_IGNORE_AUDIT:-}" = 1 ] || [ "$HAVE_BUSY" = 0 ] || ci_busy_wait_audit "$CI_HOME/busy"
# <<< audit-wait
if ! bun install --frozen-lockfile > "$RUN/install.log" 2>&1; then
  echo "merge-check red $(( $(now_ms) - T0 )) — bun install schlug fehl ($RUN/install.log)"; exit 3
fi
TSC="bun run typecheck"
grep -q "\"typecheck\":" package.json || { echo "merge-check red $(( $(now_ms) - T0 )) — kein typecheck-Skript in package.json"; exit 3; }
# die Unit-Tests: ci und server immer, dazu die Pfade von package.json „test“ (ci/unit-tests.ts); ein Skript, das nicht zu lesen ist,
# ist rot mit Grund. Ein Baum ohne Tests in diesen Pfaden hat keine, und das ist „nicht anwendbar“ (eigene Zeile `na`)
if ! TESTS=$(bun -e 'import { unitTestCommand } from "./ci/unit-tests";
  const r = unitTestCommand("."); if (r.error) { console.error(r.error); process.exit(1); }
  if (r.na) console.error(r.na); console.log(r.cmd);' 2> "$RUN/tests.err"); then
  echo "merge-check red $(( $(now_ms) - T0 )) — Unit-Tests nicht ableitbar: $(cat "$RUN/tests.err")"; exit 3
fi
[ "$TESTS" != true ] || echo "na tests — $(cat "$RUN/tests.err")"
# ein Wackler-Nachlauf von local fährt genau diese Unit-Tests noch einmal, ohne pins, tsc und build (ci/wackler.ts#plan)
printf '%s\n' "$TESTS" > "$RUN/unit-tests.cmd"
# die geschuldeten Audit-Shards, je Zeile `<k> <sekunden> <units>`, aus der Tabelle des Kandidaten
SHARDS=""
if [ "$BIG_RUN" != - ]; then
  SHARDS=$(BIG="$BIG_RUN" N=$AUDIT_N SKIP=$AUDIT_SKIP bun -e '
    import { shardPlan, SHARD_UNITS } from "./e2e/ctx";
    const plan = shardPlan(Number(process.env.N), new Set(process.env.SKIP.split(",")));
    const owed = process.env.BIG.split(",");
    const missing = owed.filter((u) => !plan.has(u));
    if (missing.length) { console.error(`nicht im Audit-Plan: ${missing.join(",")}`); process.exit(1); }
    for (const k of [...new Set(owed.map((u) => plan.get(u)))].sort((a, b) => a - b)) {
      const units = SHARD_UNITS.filter((u) => plan.get(u.unit) === k);
      console.log(k, units.reduce((s, u) => s + u.seconds, 0), units.map((u) => u.unit).join(","));
    }' 2> "$RUN/shards.err") \
    || { echo "merge-check red $(( $(now_ms) - T0 )) — Audit-Shards nicht ableitbar: $(cat "$RUN/shards.err")"; exit 3; }
fi
echo "$SHARDS" | awk -v n=$AUDIT_N 'NF { print "audit-shard " $1 "/" n " " $3 }'
# alle Shards geschuldet: sie tragen jede kleine Unit, s1–s3 entfallen
SMALL=1
[ "$(echo "$SHARDS" | awk 'NF' | wc -l)" -eq "$AUDIT_N" ] && SMALL=0
# Band → Audit-Shard, schwerster zuerst auf das Band mit der kleinsten Last
PLAN=$(echo "$SHARDS" | sort -k2 -rn | awk -v bands="$BANDS" -v small=$((SMALL * SMALL_S)) '
  BEGIN { n = split(bands, b, " "); for (i = 1; i <= n; i++) load[i] = (i <= 3 ? small : 0) }
  NF { best = 1; for (i = 2; i <= n; i++) if (load[i] < load[best]) best = i
    load[best] += $2; print b[best], $1 }')
# ein Handlauf-Band, das kein Shard bekam, gleich wieder frei
for b in $HAND_BANDS; do
  case " $BANDS " in *" $b "*) echo "$PLAN" | grep -q "^$b " || { eval "exec $((9 - b))>&-"; BANDS=$(echo "$BANDS" | sed "s/ $b//"); } ;; esac
done
echo "bands $BANDS busy=${BUSY:--}"
echo "big-units $BIG_RUN small=$SMALL plan=$(echo "$PLAN" | tr '\n' ' ')"

# run <name> <band> <command line> [<sekunden>]: im Vordergrund, mit eigener Prozessgruppe (timeout
# tötet sie ganz); ohne Sekunden gilt JOB_TIMEOUT_S
run() {
  name=$1; band=$2; cmd=$3; secs=${4:-$JOB_TIMEOUT_S}
  mkdir -p "$SCRATCH/$name" "$(dirname "$RUN/$name")"
  # der Befehl bleibt neben dem Log: ein Wackler-Nachlauf eines e2e-Jobs fährt genau ihn noch einmal (ci/wackler.ts#plan)
  printf '%s\n' "$cmd" > "$RUN/$name.cmd"
  s=$(now_ms)
  # ohne die Sperren: ein Rest des Laufs (tmux-Server) hielte sonst ein Handlauf-Band oder run.lock fest
  # FLEET_CI_RUNNER=1 ist der Runnerschein: seine Läufe (und die ihrer Wackler-Nachläufe) gehen durch
  # die Handlauf-Absage von e2e-isolated.sh ungehindert — sie SIND das CI, dessen Marken dort zählen
  TMPDIR="$SCRATCH/$name" FLEET_SUITE_LOCK="$RUN/$name.lock" FLEET_E2E_BAND=$band FLEET_CI_RUNNER=1 \
    timeout -k 15 "$secs" sh -c "$cmd" > "$RUN/$name.log" 2>&1 3>&- 4>&- 9>&-
  rc=$?
  # ein Job, den timeout beendet, kommt nicht zum cleanup seiner Testkits; ihre tmux-Server lösen sich aus der Prozessgruppe
  # und stünden bis zum nächsten Kit, am Workhorse bis zum nächsten Check (Mangel 172). Geräumt wird nur, was einem toten Lauf gehört.
  bun -e 'import { raeumeToteLaeufe } from "./server/branches-testkit"; raeumeToteLaeufe();' > /dev/null 2>&1 3>&- 4>&- 9>&- || true
  # limit= ist das Zeitlimit des Jobs: ci/merge-check.ts#zeitlimitOf warnt daraus, bevor es erreicht ist (Mangel 214)
  # die Nachläufe der Wackler schreiben in ihre eigene Datei (JOBS_FILE), damit sie nie als Teil des Urteils zählen
  echo "job $name rc=$rc ms=$(( $(now_ms) - s )) limit=$(( secs * 1000 ))" >> "${JOBS_FILE:-$RUN/jobs}"
}
# job: dasselbe im Hintergrund
job() { run "$@" & }
# DAS TOR VOR DEN TEILEN: tsc, build und pins laufen nacheinander, bevor ein Teil startet. Ein Typ-, Build- oder Pin-Fehler
# steht nach Sekunden fest; liefen sie in local neben den Shards, käme er erst nach ~20 min zurück. Am Workhorse (23.11.)
# tsc 3 s, build 0,1 s, pins 19 s; die schnellen zuerst, damit ihr Rot am frühesten endet. Ein rotes Tor endet hier rot:
# kein Teil startet, die Zeile nennt das Tor, und `fail tor-<name>` trägt seinen Ausschnitt (ci/merge-check.ts#redOf hängt
# die erste daran an). Seine Zeilen gehen nach $RUN/tor, nie nach $RUN/jobs: dort zählen nur die Teile, die der Wackler-Nachlauf
# kennt — ein rotes Tor ist ohnehin kein Wackler. Die Zeile `job tor-<name>` liest ci/merge-check.ts wie jede andere (Zeitlimit).
TOR_TIMEOUT_S="${MERGE_CHECK_TOR_TIMEOUT_S:-300}"
: > "$RUN/tor"
JOBS_FILE="$RUN/tor"
for tor in tsc build pins; do
  case $tor in tsc) cmd=$TSC ;; build) cmd="bun run build" ;; pins) cmd="bun e2e/pins.ts" ;; esac
  run "tor-$tor" 9 "$cmd" "$TOR_TIMEOUT_S"
  [ "$rc" -eq 0 ] && continue
  cat "$RUN/tor"
  # der Ausschnitt: erst die roten Prüfzeilen (pins schreibt je Pin `PASS  `/`FAIL  `, und Pin-Namen tragen „error“), dann
  # Fehlerzeilen ohne die grünen Zeilen (tsc, build), sonst das Ende des Logs
  { grep -hE '^FAIL  |^\(fail\) ' "$RUN/tor-$tor.log" | head -n 5 | grep . \
    || grep -vE '^(PASS|WARN|SRC-FAIL)  |^\$ ' "$RUN/tor-$tor.log" | grep -E '[Ee]rror' | head -n 5 | grep . \
    || grep -v '^\$ ' "$RUN/tor-$tor.log" | grep . | tail -n 5; } | while IFS= read -r line; do
    printf 'fail tor-%s %s\n' "$tor" "$(printf %.300s "$line")"
  done
  sh ./ci/keep-runs.sh "$CI_HOME/runs" "$SCRATCH_ROOT" "$KEEP_RUNS" "$KEEP_TREES"
  echo "merge-check red $(( $(now_ms) - T0 )) — Tor $tor rot (rc=$rc), kein Teil gestartet"; exit 1
done
unset JOBS_FILE
cat "$RUN/tor"
: > "$RUN/jobs"
# local fuhr bis zum 23.11. pins, tsc, build und alle Unit-Tests nacheinander (die drei stehen jetzt im Tor): am Workhorse 784–894 s (30./31.10.), allein die
# Unit-Tests 1503 s am 3.11. und 1686 s am 5.11., dann rc=124 bei 1800 s ohne einen FAIL. Darum ein eigenes Limit;
# die Audit-Shards brauchen etwa 900 s und behalten ihres, und ein Hänger in local kostet nur diese 15 Minuten mehr.
# Seit dem 5.11. laufen die Unit-Tests in zwei Prozessen, seit dem 21.11. in vier Arbeitern aus einer Queue, je Datei ein
# eigener `bun test` (ci/unit-tests.ts#queueCmd): ein Check bleibt bei den ~19–22 min seines längsten Audit-Shards, und
# ein Kandidat ohne große Units fällt auf local selbst zurück statt auf 30 min davor.
job local 9 "$TESTS" "$LOCAL_JOB_TIMEOUT_S"
job gate 9 "./e2e-claude-gate.sh"
# review trägt seit dem 27.11. auch die Suite des Post-Land-Audits: sie lief in keinem Check und keinem Audit (Mangel 443).
# Am Workhorse brauchte review 19–23 s, die Suite auf dem Mac 1168 s (27.11.); darum das Limit der großen Teile statt der
# 900 s. In 54 der letzten 60 grünen Checks lief ein Teil ohnehin länger (1242–2049 s), dort kostet sie keine Wandzeit; in
# den 6 ohne große Units (längster Teil 866–917 s) rund 4–5 min, geschätzt mit dem Mac-Wert. Das Nacht-Audit hätte sie über
# sein Fenster geschoben (4 Shards zu ~3635 s statt 3342 s nach Mac-Gewichten), darum hier und nicht dort.
job review 9 "./e2e-clean-review.sh && ./e2e-security.sh && ./e2e-postland-audit.sh" "$BIG_JOB_TIMEOUT_S"
k=0
for band in $BANDS; do
  k=$((k + 1))
  (
    [ "$SMALL" -eq 0 ] || [ "$k" -gt 3 ] \
      || run "s$k" "$band" "FLEET_E2E_SKIP_UNITS=$BIG_UNITS FLEET_E2E_SHARD=$k/3 ./e2e-isolated.sh"
    for a in $(echo "$PLAN" | awk -v b="$band" '$1 == b { print $2 }'); do
      run "a$a" "$band" "FLEET_E2E_SKIP_UNITS=$AUDIT_SKIP FLEET_E2E_SHARD=$a/$AUDIT_N ./e2e-isolated.sh" "$BIG_JOB_TIMEOUT_S"
    done
  ) &
done
wait

cat "$RUN/jobs"
for name in s1 s2 s3 $(echo "$PLAN" | awk 'NF { print "a" $2 }'); do
  [ -f "$RUN/$name.log" ] && grep -hE '^(module|shard-unit) ' "$RUN/$name.log" | sed "s/^/$name /"
done
# EIN ROTER CHECK NENNT SEINE ROTEN PRÜFUNGEN: der Server startet jeden Teil mit stdout/stderr auf „ignore“,
# sein Log ist der einzige Ort, an dem steht WELCHE Prüfung rot war. Ohne diese Zeilen muss die Leitung den
# Audit-Shard von Hand nachfahren (~15–20 min) — der teuerste Teil eines roten Checks.
# Quellen: `bun test` schreibt `(fail) <name>`, der e2e-Runner `FAIL  <check>  (<detail>)`. Beides je rotem
# Teil, höchstens 5 Zeilen, jede auf einer Zeile. Vor der Urteilszeile: der Server parst `^job ` und
# `^merge-check (green|red) ` mit Regex, andere Zeilen stören ihn nicht.
red=$(grep -v ' rc=0 ' "$RUN/jobs" | sed 's/^job \([^ ]*\).*/\1/' | tr '\n' ' ')
for name in $red; do
  [ -f "$RUN/$name.log" ] || continue
  grep -hE '^\(fail\) .*|^FAIL  .*' "$RUN/$name.log" | head -n 5 | while IFS= read -r line; do
    printf 'fail %s %s\n' "$name" "$line"
  done
done
red=$(grep -v ' rc=0 ' "$RUN/jobs" | sed 's/^job \([^ ]*\).*/\1/' | tr '\n' ' ')
EXPECTED=$((3 + 3 * SMALL + $(echo "$PLAN" | awk 'NF' | wc -l)))
# DER NACHLAUF DER WACKLER (Richtung Schritt 1): was rot war, läuft zweimal neu, auf diesem Baum und in diesem Lauf, und
# ci/merge-check.ts urteilt: beide grün = grün, die Prüfungen als Wackler benannt; ein Rot = rot wie heute. Was nachläuft und warum
# nicht, entscheidet ci/wackler.ts des Kandidaten (wie ci/unit-tests.ts); die Nachläufe gehen reihum auf die Bänder dieses Laufs,
# jeder mit dem Zeitlimit seines Jobs. Ihre Zeilen heißen `wackler-lauf`, nie `job`: das Urteil zählt nur die Teile des ersten Laufs.
if [ -n "$red" ]; then
  if [ "$(grep -c '^job ' "$RUN/jobs")" -ne "$EXPECTED" ]; then
    echo "wackler kein — nicht jeder Teil meldete sich, ein Nachlauf belegte nichts"
  elif [ ! -f ci/wackler.ts ]; then
    echo "wackler kein — der Kandidat bringt kein ci/wackler.ts mit"
  elif ! bun ci/wackler.ts plan "$RUN" 2> "$RUN/wackler-plan.err"; then
    echo "wackler kein — der Plan schlug fehl: $(head -c 300 "$RUN/wackler-plan.err" | tr '\n' ' ')"
  elif [ -s "$RUN/w/plan" ]; then
    : > "$RUN/w/jobs"
    TASKS=$(awk '{ print $1 ":1:" $2; print $1 ":2:" $2 }' "$RUN/w/plan")
    NB=$(echo $BANDS | wc -w)
    k=0
    for band in $BANDS; do
      k=$((k + 1))
      (
        JOBS_FILE="$RUN/w/jobs"
        i=0
        for task in $TASKS; do
          i=$((i + 1))
          [ $(( (i - 1) % NB + 1 )) -eq "$k" ] || continue
          j=${task%%:*}; rest=${task#*:}; t=${rest%%:*}; secs=${rest#*:}
          run "w/$j-$t" "$band" "sh \"$RUN/w/$j.sh\"" "$secs"
        done
      ) &
    done
    wait
    sed -n 's/^job w\/\([^ ]*\)-\([12]\) /wackler-lauf \1 \2 /p' "$RUN/w/jobs"
    bun ci/wackler.ts urteil "$RUN" 2> "$RUN/wackler-urteil.err" \
      || echo "wackler kein — das Ergebnis der Nachläufe ließ sich nicht lesen: $(head -c 300 "$RUN/wackler-urteil.err" | tr '\n' ' ')"
  fi
fi
TOTAL=$(( $(now_ms) - T0 ))
# alte Läufe weg: die letzten KEEP_RUNS behalten ihre Logs (ein rotes Instanzverzeichnis liegt in
# $SCRATCH_ROOT), tree/ und Scratch nur die letzten KEEP_TREES — ci/keep-runs.sh, loggt jeden Abgang
sh ./ci/keep-runs.sh "$CI_HOME/runs" "$SCRATCH_ROOT" "$KEEP_RUNS" "$KEEP_TREES"
if [ -z "$red" ] && [ "$(grep -c '^job ' "$RUN/jobs")" -eq "$EXPECTED" ]; then
  echo "merge-check green $TOTAL"; exit 0
fi
echo "merge-check red $TOTAL — ${red:-ein Teil meldete sich nicht}"; exit 1
