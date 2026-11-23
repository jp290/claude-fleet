# ci-busy.sh — der EINE LESER der CI-Marken am Workhorse (Lastschutz, ENTWURF-15). Zwei Schreiber:
# ci/merge-check-run.sh hält $CI_HOME/busy/check frisch, solange ein Merge-Check läuft (die Kopie von
# $CI_HOME/active — jener Pfad bleibt, wo der Helfer-Daemon ihn über mergeCheckPidFile liest), und
# helper-daemon/daemon.ts hält $CI_HOME/busy/audit frisch, solange seine Audit-Jobs laufen. Beide
# Marker liegen in einem winzigen Ordner, den der pi-Zaun (server/pi-zai-fence.ts) nur lesend
# einbindet: nur pid und Zeitpunkt, keine Geheimnisse, kein Code.
#
# FORMAT: `<pid> <epoch-sekunden> [<count>]`. Der Zeitpunkt steht IN der Datei, denn ein Leser kann
# die Marke nicht stat'en: hinter dem bwrap-Zaun ist /proc ein eigener PID-Namensraum, ein Fremd-pid
# ist unsichtbar, und `stat` heißt auf BSD anders als auf GNU. Der Schreiber frischt die Marke selbst
# auf (Check alle 5 min, Daemon je Poll-Takt), also ist Frische der Lebensbeweis.
#
# REGEL: eine Marke hält, solange sie frisch ist (älter als CI_BUSY_*_STALE_S hält nichts) und eine
# pid enthält, die eine pid sein kann (>1, sonst zählt sie nicht). Liest der Leser den Prozess
# lebend (`kill -0`), hält sie sicher. Liest er ihn nicht, ist der Fall zwiefach — tot am Host oder
# fremd hinter einem Zaun — und unterscheidet sich von dort nicht: Dann gilt sie als lebend, solange
# sie jünger ist als CI_BUSY_*_GRACE_S (größer als der Schreiberrhythmus, kleiner als die Stale-Frist:
# ein lebender Schreiber hätte längst aufgefrischt), und danach als tot. Eine veraltete oder tote
# Marke hält also nichts; am Host endet der Halt nach der Gnadenfrist, im Zaun nach der Stale-Frist.
# POSIX sh, denn der Leser läuft auf dem Linux-Workhorse wie hinter dem macOS-Zaun.
CI_BUSY_CHECK_STALE_S="${CI_BUSY_CHECK_STALE_S:-720}"   # 12 min; der Check frischt alle 5 min auf
CI_BUSY_CHECK_GRACE_S="${CI_BUSY_CHECK_GRACE_S:-360}"   # 6 min; > Auf frisch-Rhythmus, < Stale
CI_BUSY_AUDIT_STALE_S="${CI_BUSY_AUDIT_STALE_S:-180}"   # 3 min; der Daemon frischt je Poll (15 s)
CI_BUSY_AUDIT_GRACE_S="${CI_BUSY_AUDIT_GRACE_S:-60}"    # 1 min
CI_BUSY_AUDIT_POLL_S="${CI_BUSY_AUDIT_POLL_S:-10}"      # der Takt, in dem der wartende Check nachliest
CI_SEAT_LOCK_WAIT_S="${CI_SEAT_LOCK_WAIT_S:-1800}"      # höchstens so lange auf ein fremdes Handlauf-Lock warten

# Hält dieser Marker? $1=Pfad $2=stale_s $3=grace_s → Grund auf stdout und Exit 0, sonst Exit 1.
_ci_busy_marker_hold() {
  _cbm_line=$(cat "$1" 2>/dev/null) || return 1
  set -- "$1" "$2" "$3" $_cbm_line
  _cbm_pid=$4; _cbm_ts=$5
  case "${_cbm_pid:-}" in ''|*[!0-9]*) return 1 ;; esac
  [ "$_cbm_pid" -gt 1 ] || return 1
  case "${_cbm_ts:-}" in ''|*[!0-9]*) return 1 ;; esac
  _cbm_age=$(( $(date +%s) - _cbm_ts ))
  [ "$_cbm_age" -lt 0 ] && _cbm_age=0   # eine Uhr eine Sekunde hinter der des Schreibers
  [ "$_cbm_age" -lt "$2" ] || return 1  # veraltet: hält nichts
  if kill -0 "$_cbm_pid" 2>/dev/null; then
    printf '%s pid %s (%ss ago)' "${1##*/}" "$_cbm_pid" "$_cbm_age"; return 0
  fi
  # nicht sichtbar: tot am Host oder fremd hinter einem Zaun. Ein lebender Schreiber hätte
  # längst aufgefrischt — über die Gnadenfrist hinaus gilt die Marke als tot.
  [ "$_cbm_age" -lt "$3" ] || return 1
  printf '%s pid %s (%ss ago, unseen)' "${1##*/}" "$_cbm_pid" "$_cbm_age"; return 0
}

# Hält CI hier? $1=busy-Ordner, $2=optional nur dieser Marker (check|audit).
# Halt → Grund auf stdout und Exit 0; frei → Exit 1.
ci_busy_reason() {
  _cbr_dir=${1:?busy dir fehlt}
  case "${2:-}" in check|audit) _cbr_list=$2 ;; *) _cbr_list="check audit" ;; esac
  for _cbr_m in $_cbr_list; do
    case $_cbr_m in
      check) _ci_busy_marker_hold "$_cbr_dir/check" "$CI_BUSY_CHECK_STALE_S" "$CI_BUSY_CHECK_GRACE_S" && return 0 ;;
      audit) _ci_busy_marker_hold "$_cbr_dir/audit" "$CI_BUSY_AUDIT_STALE_S" "$CI_BUSY_AUDIT_GRACE_S" && return 0 ;;
    esac
  done
  return 1
}

# Ein Handlauf startet nicht, wenn CI läuft: eine Zeile, dann Exit 3. $1=busy-Ordner $2=Werkzeugname.
ci_busy_refuse() {
  if _cbf_why=$(ci_busy_reason "$1"); then
    printf '%s: NOT started — CI is busy (%s); start it when the check or audit has ended\n' "$2" "$_cbf_why" >&2
    exit 3
  fi
}

# Die Gegenseite des Merge-Checks: wartet, bis die Audit-Marke frei ist, und sagt EINmal, dass er
# wartet (ci/merge-check-run.sh). Nur die Audit-Marke: Checks halten sich untereinander über das
# run.lock, und eine tote Marke des vorigen Checks (kill, ohne sein EXIT-trap) hält den nächsten nicht.
ci_busy_wait_audit() {
  _cwa_dir=${1:?busy dir fehlt}
  _cwa_said=""
  while _cwa_why=$(ci_busy_reason "$_cwa_dir" audit); do
    if [ -z "$_cwa_said" ]; then
      printf 'wartet auf das laufende Audit (%s) — der Check startet, wenn es endet\n' "$_cwa_why"
      _cwa_said=1
    fi
    sleep "$CI_BUSY_AUDIT_POLL_S"
  done
  return 0
}

# Der Sitz-Lock: alle Handläufe eines Sitzes teilen sich eine mkdir-Sperre (wie e2e-stage.sh sie
# hält), so kann ein Bausitz nicht mehr beliebig viele Läufe zugleich starten. Der Halter schreibt
# seine pid; eine tote Halter-pid wird gestohlen (gleicher Sitz, gleicher Namensraum — die pid ist
# sichtbar; am Host ebenso). Ein lebender Halter wird gewartet, höchstens CI_SEAT_LOCK_WAIT_S, dann
# wird der Lauf abgewiesen statt für immer zu hängen. Ohne Geburts-Fingerabdruck: pid-Recycling
# kann einen toten Halter kurz lebend lesen; die Warte-Grenze begrenzt den Schaden.
ci_seat_lock_take() {
  _csl_path=${1:?seat lock path fehlt}
  _csl_waited=0
  while :; do
    if mkdir "$_csl_path" 2>/dev/null; then
      printf '%s\n' "$$" > "${_csl_path}/pid" 2>/dev/null || { rmdir "$_csl_path" 2>/dev/null; return 1; }
      CI_SEAT_LOCK_HELD=$_csl_path
      return 0
    fi
    _csl_h=$(cat "${_csl_path}/pid" 2>/dev/null)
    case "$_csl_h" in ''|*[!0-9]*) rm -rf "$_csl_path" 2>/dev/null; continue ;; esac
    if ! kill -0 "$_csl_h" 2>/dev/null; then rm -rf "$_csl_path" 2>/dev/null; continue; fi
    _csl_waited=$((_csl_waited + 2))
    if [ "$_csl_waited" -ge "$CI_SEAT_LOCK_WAIT_S" ]; then
      printf 'ci-seat-lock: NOT started — another suite of this seat holds %s (pid %s)\n' "$_csl_path" "$_csl_h" >&2
      exit 3
    fi
    sleep 2
  done
}

# Gibt den Sitz-Lock frei (Aufrufer: der EXIT-trap des Skripts); ohne Lock ein stiller Leerlauf.
ci_seat_lock_release() {
  [ -n "${CI_SEAT_LOCK_HELD:-}" ] || return 0
  [ "$(cat "${CI_SEAT_LOCK_HELD}/pid" 2>/dev/null)" = "$$" ] && rm -rf "$CI_SEAT_LOCK_HELD"
  CI_SEAT_LOCK_HELD=""
}
