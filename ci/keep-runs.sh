#!/bin/sh
# keep-runs.sh — der Hüter der Merge-Check-Läufe (Mangel 186, Richtung Schritt 11: „Jede Art Datei
# hat einen Hüter und eine Lebensdauer“).
#
# REGEL. Der Check behielt 20 ganze Bäume (~115 MB je Lauf) plus 20 Scratch-Ordner — rund 3,2 GB
# am Workhorse. Die Logs der letzten <keep-logs> Läufe bleiben (die Rückschau liest sie; ein rotes
# Instanzverzeichnis liegt im Scratch), aber `tree/` — der geklonte Baum — und der Scratch-Ordner
# eines Laufs nur der letzten <keep-trees> (Standard 5, MERGE_CHECK_KEEP_TREES). Die Sortierung ist
# die nach mtime, die merge-check-run.sh schon immer nutzte (`ls -1dt`).
#
# WER ES NICHT ANFASST. Nur Verzeichnisse, deren Name dem Laufnamen-Muster [0-9]*-* folgt, und nur
# unter den zwei übergebenen Wurzeln — $CI_HOME/runs und $SCRATCH_ROOT, Pfade, die der Check selbst
# schreibt. Ein lebender Lauf kann nicht getroffen werden: der Check hält run.lock über seine ganze
# Laufzeit, und dieses Skript läuft als sein letzter Schritt im selben Prozess. Unter $RUNS wird
# einem Lauf nie mehr als tree/ genommen, solange seine Logs nach der Regel bleiben.
#
# JEDER ABGANG IST GELOGGT: eine Zeile in <runs>/reap.jsonl (ts, path, kind, wer). Bytes zählen
# nur, wo `du` sie liefert; die Zeile gilt auch ohne sie.
set -u
RUNS="${1:?usage: keep-runs.sh <runs-dir> <scratch-dir> <keep-logs> <keep-trees> [--dry-run]}"
SCRATCH="${2:?scratch-dir fehlt}"
KEEP_LOGS="${3:?keep-logs fehlt}"
KEEP_TREES="${4:?keep-trees fehlt}"
DRY=""
[ "${5:-}" = "--dry-run" ] && DRY=1
case "$KEEP_LOGS" in ''|*[!0-9]*) echo "keep-runs: keep-logs '$KEEP_LOGS' ist keine Zahl" >&2; exit 2 ;; esac
case "$KEEP_TREES" in ''|*[!0-9]*) echo "keep-runs: keep-trees '$KEEP_TREES' ist keine Zahl" >&2; exit 2 ;; esac

# stellt das mtime eines Pfades auf Epoch-Sekunden zurück, GNU wie BSD (Prüfung 2, D2): `touch -t`
# mit dem Stempel versteht jede Variante (POSIX), nur die Epoch→Stempel-Formatierung trennt die
# date-Varianten — GNU: -d "@EPOCH", BSD: -r EPOCH. Schlägt eine Stufe fehl, kehrt die Funktion
# mit Fehler zurück; der Rufer sagt es in seiner Zeile, statt es mit || true zu begraben.
restore_mtime() {
  _stamp="$(date -d "@$2" "+%Y%m%d%H%M.%S" 2>/dev/null || date -r "$2" "+%Y%m%d%H%M.%S" 2>/dev/null)" || return 1
  touch -t "$_stamp" "$1" 2>/dev/null
}

removed=0
# die Entfernung loggt erst der Erfolg; --dry-run sagt sie nur. Ohne Bytes kein Abbruch: du kann an
# einer Stelle fehlen, die Zeile gilt trotzdem.
log() {
  if [ -n "$DRY" ]; then echo "[keep-runs] would remove $1 — $2"; return 0; fi
  _kb=""
  [ -e "$1" ] && _kb="$(du -sk "$1" 2>/dev/null | awk '{print $1}')"
  if ! rm -rf "$1" 2>/dev/null; then echo "[keep-runs] cannot remove $1 — $2" >&2; return 1; fi
  printf '%s\n' "{\"ts\":$(date +%s)000,\"path\":\"$1\",\"kind\":\"$3\",\"who\":\"fleet\",\"bytesK\":${_kb:-null}}" >> "$RUNS/reap.jsonl" \
    || echo "[keep-runs] cannot log removal of $1" >&2
  echo "[keep-runs] removed $1 — $2"
  return 0
}

# --- die Läufe unter $RUNS: Logs bis keep-logs, der Baum nur bis keep-trees ---
i=0
for d in $(ls -1dt "$RUNS"/[0-9]*-*/ 2>/dev/null); do
  i=$((i + 1))
  if [ "$i" -gt "$KEEP_LOGS" ]; then
    log "$d" "past keep-logs=$KEEP_LOGS" "merge-check-run" && removed=$((removed + 1))
  elif [ "$i" -gt "$KEEP_TREES" ] && [ -e "${d}tree" ]; then
    # D2 (Prüfung 1): das Entfernen von tree/ stellt das mtime des LAUF-Ordners — der frisch
    # beschnittene Lauf rückt bei der mtime-Sortierung des nächsten Durchgangs nach vorn und
    # verdrängt die wirklich jüngsten Läufe aus der Baum-Grenze (gemessen: 3 Bäume statt 5,
    # und die falschen). Deshalb: mtime vor dem Schnitt lesen, nach dem geglückten Schnitt
    # zurückstellen. D2 (Prüfung 2): die Rückstellung versteht GNU und BSD (restore_mtime), und
    # was ihr scheitert — Lesen wie Zurückstellen — steht in einer Zeile mit dem Pfad; die Regel
    # fällt dann aufs alte Verhalten zurück, sie bricht den Lauf nie ab und begräbt nichts mehr.
    _mt="$(stat -c %Y "$d" 2>/dev/null || stat -f %m "$d" 2>/dev/null)" || \
      echo "[keep-runs] cannot read mtime of $d — no restore after the cut, the ranking may drift" >&2
    if log "${d}tree" "tree past keep-trees=$KEEP_TREES" "merge-check-tree"; then
      removed=$((removed + 1))
      if [ -n "$_mt" ] && ! restore_mtime "$d" "$_mt"; then
        echo "[keep-runs] cannot restore mtime of $d — the ranking may drift, the cut stays done" >&2
      fi
    fi
  fi
done

# --- der Scratch: nur die letzten KEEP_TREES, ein rotes Instanzverzeichnis liegt hier ---
i=0
for d in $(ls -1dt "$SCRATCH"/[0-9]*-*/ 2>/dev/null); do
  i=$((i + 1))
  if [ "$i" -gt "$KEEP_TREES" ]; then
    log "$d" "scratch past keep-trees=$KEEP_TREES" "merge-check-scratch" && removed=$((removed + 1))
  fi
done

if [ -n "$DRY" ]; then
  echo "[keep-runs] --dry-run: $removed would be removed · logs keep=$KEEP_LOGS · trees keep=$KEEP_TREES"
else
  echo "[keep-runs] $removed removed · logs keep=$KEEP_LOGS · trees keep=$KEEP_TREES"
fi
exit 0
