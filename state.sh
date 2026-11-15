#!/bin/sh
# Fleet's derivable state, computed at read time — never written down, so it cannot rot.
# This describes the full diagnosis; --brief reads the server-held metadata view.
#
# WHY THIS EXISTS: a handoff that states state is wrong by the next land. Session 8's was wrong
# by six ledger rows within a day; two of session 9's own errors were stale numbers quoted from
# prose. Everything this script prints is derived from git, the ledgers and the running fleet.
# HANDOFF.md carries only the RESIDUE — intent, what is in flight, corrections, the next-step
# order and its reasoning — i.e. the things git genuinely cannot carry.
#
# Usage:  ./state.sh            (run it at the start of a session, before believing anything)
#         ./state.sh --brief         (role start output; full diagnosis: --full)
#         ./state.sh --since <ref>   (default: the last handoff commit)
set -u
cd "$(dirname "$0")" || exit 1

# --brief reads the held owner metadata view; --full explicitly selects the diagnosis below.
case "${1:-}" in
"" | --since) ;;
--full) shift ;;
--brief)
  python3 - <<'PYBRIEF'
import json, os, re, subprocess, time
schema = 'fleet.operational-view/v1'
lines, reads = [], []
terminal = {'done', 'archived', 'complete', 'terminal', 'closed', 'settled'}
MAX_LINES, MAX_BYTES = 80, 10000
# THE LINE'S OWN RECORD rides on top of that budget, never inside it, and is bounded by itself: its
# intent whole (server/types.ts#LINEAGE_INTENT_MAX) and at most RECORD_ROWS obligations of RECORD_WIDTH
# bytes, content first (ten = five armed watches and five autos, what one occupant can hold; 600 bytes
# carry a live check-in text, 201-422 bytes on 2026-10-09). Measured that day at a succession: a
# 1979-byte intent cut to 282, and the one obligation with content counted under omitted.
INTENT_MAX, RECORD_ROWS, RECORD_WIDTH = 10000, 10, 600
http = 0
def short(text, limit=320, door='GET /api/self'):
    raw = str(text).replace('\n', r'\n').replace('\r', r'\r').encode('utf-8')
    suffix = f'... [shortened; {door}]'.encode('utf-8')
    return raw.decode('utf-8') if len(raw) <= limit else raw[:limit-len(suffix)].decode('utf-8', 'ignore') + suffix.decode()
def emit(text, door='GET /api/self'): lines.append(short(text, door=door))
def compact(value): return json.dumps(value, ensure_ascii=False, separators=(',', ':'))
def read(path):
    global http
    at = int(time.time() * 1000)
    reason = None
    try:
        result = subprocess.run(['./ctl.sh', 'get', path, '--json'], capture_output=True, text=True, timeout=10)
        # ctl get issues exactly one fetch after local validation (exit 2 issues none).
        if http is not None:
            if result.returncode == 0 or re.search(r' -> [0-9]{3}', result.stderr):
                http += 1
            elif result.returncode != 2:
                http = None
        if result.returncode:
            reason = 'credential-or-local-validation-missing' if result.returncode == 2 else 'ctl-read-failed'
        else:
            value = json.loads(result.stdout)
            if isinstance(value, dict):
                reads.append(f'source {path} fetchedAt={at}')
                return value
            reason = 'unsupported-shape'
    except subprocess.TimeoutExpired:
        http = None
        reason = 'source-timeout; HTTP-count-unknown'
    except OSError:
        reason = 'ctl-unavailable'
    except ValueError:
        reason = 'invalid-json'
    reads.append(f'unknown source {path} reason={reason}; freshness=unknown; full diagnosis: ./state.sh --full')
    return None
def newest(rows):
    # Metadata without a clock retains the source's insertion order, newest last.
    def clock(item):
        i, row = item
        if not isinstance(row, dict): return (0, i)
        at = next((row[k] for k in ('at', 'createdAt', 'openedAt', 'reportedAt') if isinstance(row.get(k), (int, float))), 0)
        return (at, i)
    return [row for _, row in sorted(enumerate(rows), key=clock, reverse=True)]
def ended(row, name):
    if not isinstance(row, dict): return False
    if name == 'audit': return row.get('state') == 'terminal' and row.get('result') == 'green'
    return row.get('status', row.get('state')) in terminal
def group(name, rows, door, render=None, limit=5, accept=lambda r: True, rank=None, width=280, record=False):
    if not isinstance(rows, list):
        emit(f'unknown {name} reason=missing-or-unreadable; detail: {door}')
        return
    terminal_count = sum(ended(r, name) for r in rows)
    eligible = [r for r in rows if not ended(r, name) and accept(r)]
    if render is None: render = lambda row: f'door={door} {compact(row)}'
    ordered = newest(eligible)
    if name == 'audit': ordered.sort(key=lambda r: r.get('result') != 'red')
    if rank is not None: ordered.sort(key=rank)
    entry = {'name': name, 'count': len(rows), 'terminal': terminal_count,
             'filtered': len(rows)-terminal_count-len(eligible), 'open': len(eligible), 'door': door,
             'rows': [short(f'{name} {render(r)}', width, door) for r in ordered[:limit]], 'record': record}
    if name == 'watches':
        # scharf = armed and never fired (firing stores armed=false AND firedAt); the rest spent.
        entry['armed'] = sum(1 for r in rows if isinstance(r, dict) and r.get('armed') and r.get('firedAt') is None)
        entry['spent'] = len(rows) - entry['armed']
    lines.append(entry)
def output():
    header = [f'start-output HTTP={http if http is not None else "unknown"} observations=separate; GET-only; no ack/re-arm'] + reads
    def summary(g, shown):
        counts = f"{g['name']} count={g['count']}"
        if g['name'] == 'watches': counts += f" armed={g['armed']} spent={g['spent']}"
        for key, value in [('omitted', g['open']-shown), ('terminal', g['terminal']), ('filtered', g['filtered'])]:
            if value: counts += f' {key}={value}'
        return f"{counts}; detail: {g['door']}"
    # A str is charged against the budget. The line's own record rides on top of it: its intent
    # ({'record': line}) and the rows of a record group, each already bounded where it was built.
    fixed = header + [g if isinstance(g, str) else summary(g, 0) for g in lines if isinstance(g, str) or 'rows' in g]
    remaining_lines = MAX_LINES - len(fixed)
    remaining_bytes = MAX_BYTES - len(('\n'.join(fixed)+'\n').encode('utf-8'))
    groups = [g for g in lines if isinstance(g, dict) and 'rows' in g]
    for g in groups: g['shown'] = g['rows'][:] if g['record'] else []
    # Give every category its newest relevant entry before spending the remaining budget.
    for index in range(max((len(g['rows']) for g in groups), default=0)):
        for g in groups:
            if g['record'] or index >= len(g['rows']) or len(g['shown']) != index: continue
            row = g['rows'][index]
            cost = len((row+'\n').encode('utf-8'))
            if remaining_lines <= 0 or cost > remaining_bytes: continue
            g['shown'].append(row)
            remaining_lines -= 1
            remaining_bytes -= cost
    result = header[:]
    for g in lines:
        if isinstance(g, str):
            result.append(g)
        elif 'rows' in g:
            result.append(summary(g, len(g['shown'])))
            result.extend(g['shown'])
        else:
            result.append(g['record'])
    print('\n'.join(result))
def title(value):
    text = str(value)
    return compact(text if len(text) <= 80 else text[:80] + '... [title-shortened]')
CARD_LINE = re.compile(r'^\s*(KLASSE|ROLLE|GROESSE|GRÖSSE|FLAECHE|FLÄCHE|NEU|NACH|WEB|VERIFY|DONE|DELEGATION|VERBOTEN)\s*:[ \t]*(.*)$', re.I)
CARD_REQUIRED = ('GROESSE', 'FLAECHE', 'VERIFY', 'DONE')
def card_goal(text):
    # card-extract.ts#parseFormattedCard: optional [title] line, header block, then the FIRST
    # PARAGRAPH is the goal. A half header block stays prose, so text that merely opens with
    # "DONE:" keeps its first-line reading instead of inventing a card.
    lines = text.split('\n')
    at = 0
    while at < len(lines) and not lines[at].strip(): at += 1
    if at < len(lines) and lines[at].lstrip().startswith('[') and not CARD_LINE.match(lines[at]): at += 1
    seen = set()
    while at < len(lines):
        hit = CARD_LINE.match(lines[at])
        if not hit: break
        key = hit.group(1).upper().replace('Ö', 'OE').replace('Ä', 'AE')
        if key in seen: return None
        seen.add(key)
        at += 1
    if not all(k in seen for k in CARD_REQUIRED) or not seen & {'ROLLE', 'KLASSE'}: return None
    rest = lines[at:]
    start = next((i for i, line in enumerate(rest) if line.strip()), -1)
    if start < 0: return None
    stop = next((i for i, line in enumerate(rest) if i > start and not line.strip()), len(rest))
    return ' '.join(rest[start:stop]).strip()
def card_suspect(text):
    # A header run that reaches end-of-text is a truncation cut, not the half header that stays
    # prose: the program-execution projection clips row text (~200 bytes), so the tail keys
    # (VERIFY, DONE) may be gone. Prose after the run keeps the first-line reading.
    lines = text.split('\n')
    at = 0
    while at < len(lines) and not lines[at].strip(): at += 1
    if at < len(lines) and lines[at].lstrip().startswith('[') and not CARD_LINE.match(lines[at]): at += 1
    seen = 0
    while at < len(lines) and CARD_LINE.match(lines[at]):
        seen += 1
        at += 1
    return seen > 0 and not any(line.strip() for line in lines[at:])
def row_title(text, task_id=None):
    if not text: return 'unknown'
    goal = card_goal(text)
    if goal is None and task_id and card_suspect(text):
        full = read(f'/api/self/tasks/{task_id}')  # full row text; the projection clips at ~200 bytes
        if isinstance(full, dict) and isinstance(full.get('task'), dict):
            goal = card_goal(full['task'].get('text') or '')
    return goal or text.splitlines()[0]
def after(value):
    if not isinstance(value, list): return 'unknown'
    return compact(value[:3]) + (f'+{len(value)-3}' if len(value) > 3 else '')
def boundary_door(row):
    if row.get('kind') in ('start', 'audit'): return f"./ctl.sh task {row.get('id')}"
    return 'GET /api/operational-view'
def operational(view):
    if view is None: return
    if view.get('schema') != schema or view.get('scope') != 'owner-metadata':
        emit('unknown source /api/operational-view reason=unsupported-schema; full diagnosis: ./state.sh --full')
        return
    emit(f"{schema} scope=owner-metadata freshness={view.get('freshness', 'unknown')} full: ./state.sh --full", door="GET /api/operational-view")
    emit(f"boot={view.get('bootEpoch')} computedAt={view.get('computedAt')} revision={view.get('revision')}", door='GET /api/operational-view')
    emit(f"observedRevision={view.get('observedRevision')} pending={view.get('pending')} inflight={view.get('inflight')} failed={view.get('failed')}", door='GET /api/operational-view')
    disk = view.get('diskSpace')
    if isinstance(disk, dict):
        emit(f"host-disk {disk.get('state', 'unknown')} freeBytes={disk.get('freeBytes')} minimumFreeBytes={disk.get('minimumFreeBytes')} reservedBytes={disk.get('reservedBytes')} path={disk.get('path')} measuredAt={disk.get('measuredAt')} reason={disk.get('reason')}", door='GET /api/operational-view')
    else:
        emit('unknown host-disk reason=missing-sensor; detail: GET /api/operational-view')
    sources = view.get('sources')
    group('source-state', [{'id': k, **v} for k, v in sources.items()] if isinstance(sources, dict) else None,
          'GET /api/operational-view', lambda r: f"{r.get('id')} state={r.get('state', 'unknown')} door=GET /api/operational-view revision={r.get('revision')} basis={r.get('basis', 'unknown')}")
    group('unknown', view.get('unknown'), 'GET /api/operational-view', lambda r: f"door=GET /api/operational-view {r.get('id')} reason={r.get('reason')}")
    data = view.get('data')
    if not isinstance(data, dict):
        emit('unknown operational data reason=missing-or-unreadable; detail: GET /api/operational-view')
        return
    group('program', data.get('bindings'), 'GET /api/operational-view', lambda r:
          f"{r.get('programId')} status={r.get('status', 'unknown')} binding={r.get('state', 'unknown')} slot={r.get('slot')} openedAt={r.get('openedAt')} sessionId={r.get('sessionId')} door=GET /api/operational-view title={title(r.get('title', 'unknown'))} basis={r.get('titleBasis', 'unknown')}", accept=lambda r: r.get('status', 'unknown') in ('active', 'unknown'))
    group('boundary', data.get('exceptions'), 'GET /api/operational-view', lambda r:
          f"{r.get('kind')} {r.get('id')} phase={r.get('phase', 'unknown')} door={boundary_door(r)} reason={r.get('reason', 'unknown')} title={title(r.get('title', 'unknown'))} related={compact(r.get('related', r.get('relatedIds', [])))} basis={r.get('titleBasis', 'unknown')}")
    group('row', data.get('rows'), 'GET /api/operational-view', lambda r:
          f"{r.get('id')} status={r.get('status', 'unknown')} held={r.get('held')} door=./ctl.sh task {r.get('id')} program={r.get('programId')} after={after(r.get('after'))} title={title(r.get('title', 'unknown'))} basis={r.get('titleBasis', 'unknown: missing-title-source')}")
    group('startable', data.get('startable'), 'GET /api/operational-view', lambda r:
          f"{r.get('id')} by={r.get('by')} phase=STARTABLE door=./ctl.sh task {r.get('id')} (action door rechecks)")
    group('message', data.get('messages'), 'GET /api/operational-view', accept=lambda r: r.get('unread') is not False)
    group('audit', data.get('audits'), './ctl.sh audits')
    snapshot = data.get('snapshot')
    if isinstance(snapshot, dict):
        # ctl.sh knows no `lane` verb; a lane's door is its queue row (ctl.sh#task), and a lane
        # without one has no row to open
        group('lane', snapshot.get('lanes'), './ctl.sh task <id>', lambda r:
              f"door={'./ctl.sh task ' + r['taskId'] if isinstance(r.get('taskId'), str) and r['taskId'] else 'GET /api/operational-view'} {compact(r)}")
    else:
        emit('unknown snapshot reason=missing-or-unreadable')
def seat(value):
    identity = value.get('position', value)
    return (value.get('slot'), identity.get('openedAt'), identity.get('sessionId'))
def own(self):
    position = self['position']
    emit(f"start role={position.get('role')} slot={self.get('slot')} openedAt={position.get('openedAt')} sessionId={position.get('sessionId')} program={position.get('programId')} task={position.get('taskId')} receiver={compact(position.get('receiver'))}")
    if position.get('receiver') is None:
        emit('unknown receiver reason=no-proven-receiver; detail: GET /api/self')
    lineage = self.get('lineage')
    if lineage is None:
        emit('unknown lineage reason=no-record; detail: GET /api/self (lineage)')
    else:
        emit(f"lineage state={lineage.get('state', 'unknown')} id={lineage.get('lineageId')} losses={lineage.get('losses')} lost={compact(lineage.get('handoverLost'))}")
        record = lineage.get('record')
        if lineage.get('state') == 'present' and isinstance(record, dict):
            intent = record.get('intent')
            if isinstance(intent, str) and len(intent) > INTENT_MAX:
                intent = intent[:INTENT_MAX] + '... [shortened; GET /api/self (lineage.record)]'
            lines.append({'record': f"intent={compact(intent)} pointer={short(compact(record.get('pointer')))} detail: GET /api/self (lineage.record)"})
            # newest first, then the obligations that carry their re-arm body (target) ahead of the ids
            group('line-obligation', record.get('obligations'), 'GET /api/self (lineage.record)', limit=RECORD_ROWS,
                  width=RECORD_WIDTH, record=True, rank=lambda r: not (isinstance(r, dict) and r.get('target')))
        else:
            emit('unknown lineage record reason=lost-or-unreadable; detail: GET /api/self')
    # a waiting MESSAGE is an id here; its payload is behind the filtered message view, never the whole
    # rail (136 427 B for 4 unread payloads on 2026-10-09). The other kinds keep their own door.
    unread_messages = 'GET /api/self/messages?unread=1'
    group('waiting', position.get('waitingOnMe'), f'{unread_messages} (kind message); GET /api/self', lambda r:
          f"door={unread_messages if isinstance(r, dict) and r.get('kind') == 'message' else 'GET /api/self'} {compact(r)}")
    messages = position.get('messages')
    if isinstance(messages, dict):
        unread = messages.get('unread', 'unknown') if not messages.get('unknown') else f"unknown (retainedUnread={messages.get('unread', 'unknown')})"
        emit(f"own-messages unread={unread} droppedFleetWide={messages.get('droppedFleetWide', 'unknown')} reason={messages.get('reason')} detail: GET /api/self/messages?unread=1; POST /api/self/messages/<id>/read after reading")
        group('message-unknown', messages.get('unknown'), 'GET /api/self/messages')
        group('message-history', messages.get('history', []), 'GET /api/self/messages')
    else:
        emit('unknown own-messages reason=missing-status; detail: GET /api/self/messages')
    group('attention', position.get('attention'), 'GET /api/self/attention', accept=lambda r: r.get('status', 'unknown') in ('open', 'send-uncertain', 'unknown'))
    for name in ('watches', 'autos', 'events'): group(name, self.get(name), 'GET /api/self')
def execution(view, self):
    if view is None: return
    if seat(view.get('session', {})) != seat(self):
        raise ValueError('execution-occupant-mismatch')
    programs = view.get('programs')
    position = self['position']
    program_ids = [position['programId']] if position.get('programId') is not None else position.get('programIds')
    if not isinstance(program_ids, list) or not program_ids or not isinstance(programs, list) or not programs:
        raise ValueError('unproven-own-program')
    if any(p.get('program', {}).get('id') not in program_ids for p in programs) or (position.get('programId') is not None and len(programs) != 1):
        raise ValueError('unproven-own-program')
    for p in programs:
        emit(f"program authority={compact(p.get('authority'))} {compact(p.get('program'))} detail: GET /api/self/program-execution", door='GET /api/self/program-execution')
        if p.get('authority', {}).get('sessionIdMatch') != 'exact':
            emit('unknown MAIN binding reason=unproven-session-id; detail: GET /api/self/program-execution')
        emit(f"program-status {compact(p.get('status'))} detail: GET /api/self/inbox; GET /api/self/messages; GET /api/self/attention", door='GET /api/self/program-execution')
        inbox = p.get('inbox', {})
        if inbox.get('lost'):
            emit(f"unknown inbox reason=record-lost {compact(inbox['lost'])}; detail: GET /api/self/inbox")
        else:
            group('inbox', inbox.get('unread'), 'GET /api/self/inbox; POST /api/self/inbox/<id>/read after reading')
        emit(f"inbox dropped={p.get('inbox', {}).get('dropped', 'unknown')}; loss: see execution-unknown")
        handover = p.get('handover')
        if handover is None:
            emit('handover record=null; absence or loss: see execution-unknown')
        elif isinstance(handover, dict):
            emit(f"handover from={compact(handover.get('from'))} to={compact(handover.get('to'))} lost={compact(handover.get('lost'))} dropped={handover.get('dropped')} detail: GET /api/self/program-execution (handover)", door='GET /api/self/program-execution')
            group('historical-obligation', handover.get('obligations'), 'GET /api/self/program-execution')
        else:
            emit('unknown handover reason=unreadable-record')
        group('execution-unknown', p.get('unknown'), 'GET /api/self/program-execution', limit=2)
        group('task', p.get('tasks', {}).get('rows'), 'GET /api/self/program-execution', lambda r:
              f"{r.get('id')} status={r.get('status', 'unknown')} phase={r.get('phase', 'unknown')} door={r.get('nextAction') or 'none; observe the named phase'} title={title(row_title(r.get('text'), r.get('id')))} basis={compact(r.get('phaseBasis'))} note={compact(r.get('note'))}")
        group('clarifications', p.get('clarifications'), 'GET /api/self/clarifications')
try:
    if not os.environ.get('FLEET_SELF_TOKEN'):
        emit('unknown self reason=no-self-credential; legacy owner metadata only')
        operational(read('/api/operational-view'))
    else:
        self = read('/api/self')
        if self is None:
            raise ValueError('self-unavailable')
        if not all(seat(self)) or not isinstance(self.get('position'), dict):
            raise ValueError('unsupported-self-identity')
        role = self['position'].get('role')
        if role == 'orchestrator':
            view = read('/api/operational-view')
        elif role == 'program-main':
            view = read('/api/self/program-execution')
        else:
            view = None
        last = read('/api/self')
        if last is None or seat(last) != seat(self) or any(last.get('position', {}).get(k) != self['position'].get(k) for k in ('role', 'programId', 'taskId', 'receiver')):
            raise ValueError('occupant-or-role-changed-after-await')
        own(self)
        if role == 'orchestrator':
            operational(view)
            emit('inbox not-applicable: Orchestratorin has role messages, no Program inbox')
        elif role == 'program-main':
            execution(view, self)
        else:
            emit('unknown role-start reason=unsupported-role; retain the role-specific entry contract')
except (ValueError, TypeError, KeyError, AttributeError):
    lines = ['unknown start reason=identity-or-source-not-proven; stale role/Program data discarded; detail: GET /api/self']
output()
PYBRIEF
  exit $? ;;
*) echo "state.sh: unbekanntes Flag '$1' — gueltig: (kein Flag) | --full | --brief | --since <ref>" >&2
   exit 2 ;;
esac

# CLAUDE.md tells every LANE to run this script, but the things it senses — the running server, the
# gitignored ledgers — live in the MAIN checkout, and from a lane $PWD is the worktree. So anchor
# once, here, on the canonical main checkout: the common git dir is shared by every worktree, so
# its parent is the same path from anywhere. Symlinks resolved, because lsof reports the real path
# (and createWorktree stores a realpath'd toplevel too). Outside a repo this degrades to $PWD.
rp() { [ -n "${1:-}" ] && (cd "$1" 2>/dev/null && pwd -P) || printf '%s\n' "${1:-}"; }
MAIN_CHECKOUT=$(rp "$(dirname "$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null)")")
# ...unless this is a CLONE lane, where that anchor lands on the lane's OWN .git and the whole
# sensor would report on the clone while claiming to report on the fleet. A clone is self-contained
# by design, so the common dir cannot lead home — `origin` is what still points there.
if [ ! -f "$MAIN_CHECKOUT/server.ts" ]; then
  ORIGIN=$(rp "$(git config --get remote.origin.url 2>/dev/null)")
  [ -f "$ORIGIN/server.ts" ] && MAIN_CHECKOUT=$ORIGIN
fi
export MAIN_CHECKOUT
# the main checkout's STATE FOLDER (server/state-dir.ts): fleet.json, .env and every ledger read below live there,
# outside the checkout once ./zustand-umzug.sh moved them, in it before. Without bun or the module: the checkout.
MAIN_STATE=$(SS_MOD="$PWD/server/state-dir.ts" && cd "$MAIN_CHECKOUT" && bun "$SS_MOD" "$MAIN_CHECKOUT" 2>/dev/null) || MAIN_STATE=""
[ -n "$MAIN_STATE" ] || MAIN_STATE=$MAIN_CHECKOUT
export MAIN_STATE

SINCE=${2:-$(git log --format=%H -1 --grep='docs(handoff)' 2>/dev/null)}
[ -n "${SINCE:-}" ] || SINCE=$(git log --format=%H -1)

echo "=== HEAD ==="
git log --oneline -1
echo
echo "=== landed since the last handoff ($(git log --oneline -1 "$SINCE" | cut -c1-50)) ==="
git log --oneline "$SINCE"..HEAD | sed 's/^/  /'
echo "  (read the BODIES, not just the subjects: git log $SINCE..HEAD)"
echo
echo "=== lanes on disk ==="
git worktree list | tail -n +2 | sed 's/^/  /'
# A CLONE lane is its own repository, so `git worktree list` cannot see it and this section would
# under-report by exactly the lanes whose whole point is that they are separate. Same directory
# convention, so the same glob finds them; the discriminator is that their .git is a directory.
for d in "$MAIN_CHECKOUT".worktrees/*/; do
  [ -d "${d}.git" ] || continue
  echo "  ${d%/}  [clone: $(git -C "$d" rev-parse --abbrev-ref HEAD 2>/dev/null)]"
done
# THE LANE'S NAME NEXT TO ITS SLOT (S5). `4A` is how the Leiste shows a lane and what ctl.sh and the
# /api/slots routes take: band (the anchor's slot, 0 without one) plus the letter persisted on the
# ref — server.ts#laneNameOf, read here off fleet.json because that is where the letter lives. A
# lane older than the letter field has no name and says so; an unreadable fleet.json is UNKNOWN,
# never "no lanes". Every repo's lanes, not only this one's: the worktree list above is per repo.
python3 - <<'PY'
import json, os
fp = os.path.join(os.environ.get('MAIN_STATE') or '.', 'fleet.json')
try:
    slots = json.load(open(fp)).get('slots') or {}
except (OSError, ValueError) as e:
    print(f"  lane slots UNKNOWN — {fp} unreadable ({type(e).__name__}), not the same as none")
    raise SystemExit
lanes = sorted((int(k), v) for k, v in slots.items() if (v or {}).get('worktree'))
for sid, v in lanes:
    w = v['worktree']
    band = w['anchor']['slot'] if w.get('anchor') else 0
    name = f"{band}{w['letter']}" if w.get('letter') else "(no name: a lane from before the letter field)"
    print(f"  slot {sid}  {name}  {w.get('branch') or '?'}  {v.get('cwd') or '-'}")
if not lanes:
    print("  lane slots 0 — no slot holds a lane")
PY
echo "  a worktree with no slot is an orphan: land it or discard it"
echo
echo "=== ledgers (fleet-wide, gitignored — they exist only in the main checkout) ==="
python3 - <<'PY'
import json, glob, os
from collections import Counter
# Read from the MAIN checkout, not the cwd: a lane has none of these files, and the old code
# turned that into zeros — "post-land audits 0 | {}" reads like "no audit ever ran" instead of
# "I cannot see them". So absence returns None and prints UNKNOWN; only a file that exists and
# is empty may print 0. Same rule the rest of this codebase follows for wouldConflict/verify.ok.
MAIN = os.environ.get('MAIN_CHECKOUT') or '.'
STATE = os.environ.get('MAIN_STATE') or MAIN
def rows(p):
    fp = os.path.join(STATE, p)
    if not os.path.isfile(fp):
        return None
    return [json.loads(l) for l in open(fp) if l.strip()]
o = rows('lane-outcomes.jsonl')
if o is None:
    print("  outcomes UNKNOWN — lane-outcomes.jsonl absent (not the same as none)")
else:
    md = [r for r in o if r.get('origin') == 'main-direct']
    lanes = [r for r in o if r.get('origin') != 'main-direct']
    s = [r for r in lanes if r.get('cleanReviewShadow')]
    ws = sum(1 for r in s if (r.get('cleanReviewShadow') or {}).get('verdict') == 'would_stop')
    print(f"  outcomes {len(lanes)} | shadow {len(s)} | would_stop EVER {ws}")
    print(f"  main-direct {len(md)} | {dict(Counter(r.get('result') for r in md))}")
a = rows('post-land-audits.jsonl')
if a is None:
    print("  post-land audits UNKNOWN — post-land-audits.jsonl absent (not the same as none)")
else:
    print(f"  post-land audits {len(a)} | {dict(Counter(r.get('result') for r in a))}")
    if a:
        last = a[-1]
        # The word alone is not the verdict. 613faa3 truncated e2e-isolated.sh so it exited 0
        # without ever starting the runner, and this line reported "green" to the next session
        # twice. What separates a measurement from a phantom is the duration and the check count:
        # a real run is ~680-700s with PASS lines; `checks` exists only since 54ea616, so absent
        # is "old row", never zero. Printed next to the word so nobody has to know that story.
        # TWO CLOCKS, NAMED. `ms` is WALL CLOCK — the queue in front of the suite mutex is inside
        # it, and holding it against FLEET_POSTLAND_AUDIT_TIMEOUT_MS compares two different
        # quantities. Measured 2026-09-07 on the row covering 61156ac5: ms 5 149 164 (85.8 min)
        # against a 75-min ceiling, and GREEN with 3885/0 — because waitMs 2 561 000 of it was
        # queueing. `workMs` is what that ceiling actually binds. ABSENT IS UNKNOWN, never 0: a
        # row from before the field, a remote row, a run that never spawned a child. Same rule
        # as everything else in this section — absence is not a measurement.
        ms = last.get('ms')
        wk = last.get('workMs')
        wt = last.get('waitMs')
        ck = last.get('checks')
        shape = f" {round(ms/1000)}s wall" if isinstance(ms, (int, float)) else " ?s wall"
        if isinstance(wk, (int, float)):
            q = f"queue {round(wt/1000)}s" if isinstance(wt, (int, float)) else "queue not reported"
            shape += f" (work {round(wk/1000)}s · {q})"
        else:
            shape += " (work UNKNOWN — this row carries no workMs, so the wall figure is all"
            shape += " there is and it contains the mutex queue)"
        if isinstance(ck, dict):
            shape += f" · checks {ck.get('ran')}/{ck.get('failed')} failed"
        elif ck is None:
            shape += " · checks not recorded (row predates 54ea616)"
        # …and since 2026-09-04 the duration only means that for a run of the FULL suite. A
        # docs-only entry is audited by the short chain (install+pins) and finishes in seconds BY
        # DESIGN, stamped `proportional` — without this the cheap case would raise the alarm that
        # exists for the phantom case, on every docs land.
        prop = last.get('proportional') is True
        if prop:
            shape += f" · proportional [{','.join(last.get('steps') or [])}]"
        # …and the phantom test asks the WORK clock when there is one. A run that queued 40 min and
        # then exited instantly has a large `ms` and no measurement in it at all — the exact shape
        # the wall figure hides. Falls back to `ms` for a row without `workMs`, which is the old
        # behaviour for old rows and is weaker rather than wrong.
        dur = wk if isinstance(wk, (int, float)) else ms
        suspect = not prop and isinstance(dur, (int, float)) and dur < 60_000
        print(f"  newest audit: {last.get('result')} on {str(last.get('mainSha'))[:8]}{shape}"
              f" covering {[c.get('branch','').removeprefix('fleet/') for c in last.get('covers',[])]}")
        if suspect:
            print("    ^ under a minute of WORK: a full isolated run is ~11 min. This may be a"
                  " suite that never ran — read the row's out, do not trust the colour")
td = os.path.join(STATE, 'e2e-trail')
tail = "  — audits write to $TMPDIR/fleet-e2e-trail instead; see docs/e2e-trail.md"
if not os.path.isdir(td):
    print("  check-trail runs UNKNOWN — e2e-trail/ absent" + tail)
else:
    # nur Dateien mit dem Laufnamen-Muster zählen (trail-emit.ts#TRAIL_RUN_FILE): seit der Spur-Hüter
    # (Schritt 11) liegt auch reap.jsonl hier — es ist ein Ledger, kein Lauf (Prüfung 1, D4)
    run_re = re.compile(r'^[a-z0-9-]+-\d{8}T\d{6}Z-\d+\.jsonl$')
    runs = [p for p in glob.glob(os.path.join(td, '*.jsonl')) if run_re.match(os.path.basename(p))]
    print(f"  check-trail runs (main checkout) {len(sorted(runs))}" + tail)
PY
echo
# TUEREN — der Block steht HIER, an der Naht, an der die Gewohnheit entsteht: direkt ueber den
# Zaehlern, die eine Lane als UNKNOWN sieht, weil die Ledger nur im Haupt-Checkout liegen. Ueber
# die Route sieht sie dieselben Zeilen trotzdem. Gemessen (docs/messungen/2026-09-17-worktrail-
# bash-datenschichten-strategisch.md §4.2): fuenf Ledger mit Leseroute wurden in 14 Tagen 1.480-mal
# roh gelesen und 131-mal ueber ihre Route; vier Aggregate hatte in dem Fenster KEIN Agent gelesen.
# Hoechstens zwoelf Zeilen, und der Deckel ist der Punkt: eine Tuerenliste, die zur Routenreferenz
# waechst, wird wieder nicht gelesen. Fuer die Vollstaendigkeit gilt der Code (`rg -n '"/api/' server.ts`).
echo "=== Tueren (eine Schicht ueber ihre Route lesen, nicht roh — ctl.sh get loest das Credential auf) ==="
echo "  ./ctl.sh get <pfad> [--keys]    GET unter /api/ mit dem Token, das die Route will (fuer /api/self das Self-Token);"
echo "                                  --keys druckt die Feldform der obersten zwei Ebenen statt des Koerpers"
echo "  /api/audit?limit=N              audit.jsonl, neueste zuerst   (als Slot-Gesundheit: /api/slot-stats)"
echo "  /api/lane-outcomes?limit=N      lane-outcomes.jsonl, neueste zuerst"
echo "  /api/post-land-audits?limit=N   post-land-audits.jsonl, mit Adjudikation und Artefakt gejoint"
echo "  /api/context-receipts           context-receipts.jsonl, alle Zeilen ungefiltert"
echo "  /api/lane?branch=<branch>       Lane-Dossier: sechs Quellen zu EINER Lane plus die fleet/land-Notiz"
echo "  /api/lane                       ohne branch der Index: jede Ledger-Lane und die offenen zuerst"
echo "  /api/post-land-audits/artifact?at=<at>   das suite.log einer Audit-Zeile (text/plain; 410 = Zeile da, Bytes geprunt)"
echo "  (in 14 Tagen 1.480 Rohlesungen gegen 131 Routenlesungen — deshalb steht diese Liste hier)"
echo
echo "=== land health (derived; the ledgers already carried all of this, nobody read it) ==="
python3 - <<'PY'
import json, os, subprocess
from collections import Counter
MAIN = os.environ.get('MAIN_CHECKOUT') or '.'
STATE = os.environ.get('MAIN_STATE') or MAIN
def rows(p):
    fp = os.path.join(STATE, p)
    return [json.loads(l) for l in open(fp) if l.strip()] if os.path.isfile(fp) else None

o = rows('lane-outcomes.jsonl')
if o is None:
    print("  outcomes UNKNOWN — lane-outcomes.jsonl absent (not the same as none)")
elif not o:
    print("  outcomes 0 — the file exists and is empty")
else:
    o = [r for r in o if r.get('origin') != 'main-direct']
    if not o:
        print("  lanes 0 — main-direct rows are reported separately above")
    disp = Counter(r.get('disposition') for r in o)
    landed = disp.get('landed', 0)
    never = len(o) - landed
    if o:
        print(f"  lanes {len(o)}: " + " · ".join(f"{k} {v}" for k, v in disp.most_common()))
    # the denominator is the point: a land-success rate over lands only is a rate over survivors
    if o:
        print(f"    landed {landed}/{len(o)} = {landed*100//len(o)}% of ALL lanes — {never} never reached a merge")
    res = sum(1 for r in o if r.get('resolvedConflict'))
    rr = Counter(r.get('repairRounds') for r in o)
    worst = max((k for k in rr if isinstance(k, int)), default=None)
    if o:
        print(f"    conflict resolver ran {res}/{len(o)} · repair rounds: max {worst}"
              f" — the loop arms only on !clean AND verify red (server.ts, MERGE_REPAIR_ROUNDS)")
    # R4 becomes scorable only on landed rows that kept their original fork (LaneOutcome.forkSha).
    # Under 10 such rows a precision/recall is noise, so the count stands alone until then.
    fk = [r for r in o if r.get('forkSha')]
    fl = [r for r in fk if r.get('disposition') == 'landed' and r.get('mainAfter')]
    line = f"    forkSha on {len(fk)}/{len(o)} rows, {len(fl)} landed with mainAfter"
    if len(fl) < 10:
        line += " — R4 precision/recall from 10 on (land-collision-stats.ts)"
    else:
        try:
            p = subprocess.run(['bun', 'land-collision-stats.ts', '--ledger', os.path.join(STATE, 'lane-outcomes.jsonl'),
                                '--forked-only', '--table'], capture_output=True, text=True, timeout=300)
            line += f" · {p.stdout.strip()}" if p.returncode == 0 and p.stdout.strip() \
                else f" · R4 score UNKNOWN — land-collision-stats.ts exited {p.returncode}: {p.stderr.strip()[:120]}"
        except (OSError, subprocess.TimeoutExpired) as e:
            line += f" · R4 score UNKNOWN — {type(e).__name__}"
    print(line)

# did the lands HOLD — line rework and audit red per land (docs/verify-tiering.md §6.3). Read off the
# written ledger, never recomputed here: the blame pass is `bun tools/land-quality.ts --since 14d`'s job.
try:
    p = subprocess.run(['bun', 'tools/land-quality.ts', '--summary', '--since', '14d', '--root', MAIN],
                       capture_output=True, text=True, timeout=60)
    print(p.stdout.rstrip() if p.returncode == 0 else
          f"  land-quality UNKNOWN — {p.stderr.strip()[:140]} (run: bun tools/land-quality.ts --since 14d)")
except (OSError, subprocess.TimeoutExpired) as e:
    print(f"  land-quality UNKNOWN — {type(e).__name__}")

# the gate's two budgets live on the land notes, not in the outcome rows. One cat-file --batch
# reads every note in one process; GIT_OPTIONAL_LOCKS=0 keeps these read-only calls off .git/index.lock
env = {**os.environ, 'GIT_OPTIONAL_LOCKS': '0'}
def git(*a):
    return subprocess.run(['git', '-C', MAIN, *a], capture_output=True, text=True, env=env)
lst = git('notes', '--ref=fleet/land', 'list')
if lst.returncode != 0:
    print("  land notes UNKNOWN — `git notes --ref=fleet/land` failed (not the same as none)")
else:
    ids = [ln.split()[0] for ln in lst.stdout.splitlines() if ln.strip()]
    p = subprocess.run(['git', '-C', MAIN, 'cat-file', '--batch'], input="\n".join(ids) + "\n",
                       capture_output=True, text=True, env=env)
    notes = []
    for ln in p.stdout.split('\n'):
        ln = ln.strip()
        if ln.startswith('{'):
            try: notes.append(json.loads(ln))
            except Exception: pass
    ok = Counter((n.get('verify') or {}).get('ok') for n in notes)
    work = sorted(v for n in notes if isinstance((v := (n.get('verify') or {}).get('ms')), int))
    wait = sorted(v for n in notes if isinstance((v := (n.get('verify') or {}).get('waitMs')), int))
    def pct(a, q): return a[min(len(a) - 1, int(len(a) * q))] if a else None
    print(f"  land notes {len(notes)} of {len(ids)} readable · verify.ok "
          f"true {ok.get(True,0)} · skipped {ok.get(None,0)} · FAILED {ok.get(False,0)}")
    if work:
        print(f"    gate WORK  p50 {pct(work,.5)//1000}s p90 {pct(work,.9)//1000}s max {work[-1]//1000}s  (n={len(work)})")
    if wait:
        free = sum(1 for w in wait if w == 0)
        print(f"    gate WAIT  p50 {pct(wait,.5)//1000}s p90 {pct(wait,.9)//1000}s max {wait[-1]//1000}s"
              f"  — {free}/{len(wait)} waited 0s (suite mutex free)")
    if not work and not wait:
        print("    gate timing UNKNOWN — no note carries ms/waitMs yet (the fields postdate 08dc17a)")
    # THE CONFLICT RESOLVER'S OWN COST, which no ledger could state before 2026-09-06: the note
    # carried THAT a conflict was agent-resolved and never which agent, how it answered, or how
    # long it took. One `resolverRuns` row per worker SPAWN (resolver first, then each repair
    # round), so `runs` is spawns and not lands. `first-try` is the strictest reading on purpose:
    # the job's first spawn answered `rebased` AND no repair round followed it — a resolution that
    # needed a repair round is not a first-try success however green it ended.
    runs = [r for n in notes for r in (n.get('resolverRuns') or []) if isinstance(r, dict)]
    jobs = [n.get('resolverRuns') for n in notes if n.get('resolverRuns')]
    if not runs:
        print("    resolver UNKNOWN — no land note carries resolverRuns yet (the field postdates"
              " 2026-09-06; a clean rebase spawns no resolver and correctly has none)")
    else:
        # backend rides in the key: a codex-exec run of the same model name is not the same run,
        # and a histogram that hid that would answer the model question with two things in one bar
        hist = Counter(f"{r.get('model')}{'/' + r['backend'] if r.get('backend') else ''}" for r in runs)
        first = sum(1 for j in jobs if len(j) == 1 and j[0].get('status') == 'rebased')
        st = Counter(r.get('status') for r in runs)
        print(f"    resolver: {len(runs)} runs over {len(jobs)} conflict lands · "
              + " ".join(f"{m} {c}" for m, c in hist.most_common())
              + f" · first-try {first}/{len(jobs)} = {first*100//len(jobs)}%")
        print("      statuses: " + " ".join(f"{k} {v}" for k, v in st.most_common())
              + "  — unparseable/error are the model failing its contract or its clock, not git")

# M1 · EVERY merge verdict, not only the ones that landed. A land note exists only for a land and
# fleet.json keeps only the LAST verdict per slot, so until `merge_verdict` (2026-09-06) the deaths
# were the one class this whole section could not see. Both generations, because audit.jsonl
# rotates and a single-file reader would report the history as young rather than truncated.
# Read directly rather than through rows(): audit.jsonl is appended to constantly, a torn
# mid-append line is the documented hazard (server/persist.ts#readLedger counts them), and a
# json.loads that throws would take this whole section down with it. A hole is REPORTED.
mv, torn = [], 0
for gen in ('audit.jsonl.1', 'audit.jsonl'):
    fp = os.path.join(STATE, gen)
    if not os.path.isfile(fp):
        continue
    for line in open(fp):
        if not line.strip():
            continue
        try:
            r = json.loads(line)
        except Exception:
            torn += 1
            continue
        if r.get('event') == 'merge_verdict':
            mv.append(r)
if torn:
    print(f"  audit.jsonl: {torn} torn line(s) — the counts below are over what parsed, not over the file")
if not mv:
    print("  merge verdicts UNKNOWN — no merge_verdict row in audit.jsonl yet (the event postdates"
          " 2026-09-06; absence is not 'no verdicts happened')")
else:
    waited = sum(1 for r in mv if r.get('waitedOut'))
    timed = sum(1 for r in mv if r.get('timedOut'))
    st = Counter(f"{r.get('status')}{'' if r.get('landed') else '/kept'}" for r in mv)
    print(f"  merge verdicts {len(mv)}: " + " · ".join(f"{k} {v}" for k, v in st.most_common())
          + f"  — {waited} never started (suite mutex), {timed} timed out")
    why = Counter(r.get('errorReason') for r in mv if r.get('status') == 'error')
    if why:
        print("    error verdicts by reason: "
              + " ".join(f"{k or 'UNNAMED'} {v}" for k, v in why.most_common())
              + "  — UNNAMED is an error the writer could not type, not one nobody looked at")
PY
echo
echo "=== is the running server the code on disk?  (main checkout: $MAIN_CHECKOUT) ==="
for p in $(pgrep -f 'bun server.ts' 2>/dev/null); do
  cwd=$(lsof -a -p "$p" -d cwd -Fn 2>/dev/null | grep '^n' | cut -c2-)
  if [ "$(rp "$cwd")" = "$MAIN_CHECKOUT" ]; then
    echo "  LIVE  pid $p  up since $(LC_ALL=C ps -o lstart= -p "$p" | xargs)"
  else
    echo "  stray pid $p  cwd $cwd   <- not the fleet; a leaked e2e server if it is in TMPDIR"
  fi
done
echo "  deploy gap = commits above newer than that start time (server code only;"
echo "  client changes go live on 'bun run build' alone)"
echo
# Three answers, never a silent green: equal · a measured distance · UNKNOWN with its reason. The
# remote name follows server.ts#HUB_REMOTE when this shell carries FLEET_HUB_REMOTE, else `hub`.
HUB=${FLEET_HUB_REMOTE:-hub}
echo "=== hub vs local main  (remote: $HUB) ==="
hub_sensor() {
  local_sha=$(git -C "$MAIN_CHECKOUT" rev-parse --verify -q refs/heads/main) \
    || { echo "  UNKNOWN: no local refs/heads/main"; return; }
  git -C "$MAIN_CHECKOUT" config --get "remote.$HUB.url" >/dev/null \
    || { echo "  UNKNOWN: no remote '$HUB' configured"; return; }
  err=$(mktemp "${TMPDIR:-/tmp}/state-hub.XXXXXX")
  # BatchMode: a key prompt fails fast instead of waiting; macOS has no `timeout` to cut a hang.
  out=$(GIT_TERMINAL_PROMPT=0 GIT_SSH_COMMAND='ssh -o BatchMode=yes -o ConnectTimeout=5' \
    git -C "$MAIN_CHECKOUT" ls-remote "$HUB" refs/heads/main 2>"$err")
  rc=$?
  first=$(head -1 "$err" | cut -c1-120); rm -f "$err"
  [ "$rc" -eq 0 ] || { echo "  UNKNOWN: ls-remote failed (exit $rc): $first"; return; }
  hub_sha=$(printf '%s\n' "$out" | awk '$2=="refs/heads/main"{print $1}')
  [ -n "$hub_sha" ] || { echo "  UNKNOWN: hub has no refs/heads/main"; return; }
  h8=$(printf '%.8s' "$hub_sha"); l8=$(printf '%.8s' "$local_sha")
  if [ "$hub_sha" = "$local_sha" ]; then echo "  hub main = $h8 = local main"; return; fi
  git -C "$MAIN_CHECKOUT" cat-file -e "$hub_sha^{commit}" 2>/dev/null \
    || { echo "  hub main $h8 · local main $l8 · distance UNKNOWN: hub sha not in local objects"; return; }
  set -- $(git -C "$MAIN_CHECKOUT" rev-list --left-right --count "$hub_sha...$local_sha")
  if [ "$1" -eq 0 ]; then
    oldest=$(git -C "$MAIN_CHECKOUT" log --reverse --format='%ct %cI' "$hub_sha..$local_sha" | head -1)
    age_h=$(( ($(date +%s) - ${oldest%% *}) / 3600 ))
    echo "  hub main $h8 · local main $l8 · hub BEHIND $2 commit(s), oldest unpushed ${oldest#* } (${age_h}h)"
  elif [ "$2" -eq 0 ]; then
    echo "  hub main $h8 · local main $l8 · hub AHEAD $1 commit(s)"
  else
    echo "  hub main $h8 · local main $l8 · DIVERGED $1/$2 (hub-only/local-only)"
  fi
}
hub_sensor
echo "  (a direct commit in the main checkout never calls server.ts#recordLand, so"
echo "   server.ts#pushLandToHub never pushes it — only the NEXT land closes this gap)"
echo
echo "=== machine hygiene (read-only: this block never kills or deletes — reaping is its own cut) ==="
# Counting socket NAMES listed the live `claudefleet` as a leak and a dead file like a process holding
# RAM (docs/messungen/2026-09-14-ram-optimierung-astra.md §F6). So: production is named and skipped
# (no tmux call reaches it), every other fleet socket is probed — live, dead (the file answers
# "no server running"/"Connection refused"), or unknown (anything else, a 2 s timeout included).
# A live one's owner is its tmux server's cwd; unreadable is unknown, never dead.
hy_sockdir="${TMUX_TMPDIR:-/tmp}/tmux-$(id -u)"
hy_live=0; hy_dead=0; hy_unknown=0; hy_dead_names=""; hy_lines=""
for hy_sock in "$hy_sockdir"/*fleet*; do
  [ -S "$hy_sock" ] || continue
  hy_name=${hy_sock##*/}
  case $hy_name in claudefleet) continue ;; esac
  hy_err=$(perl -e 'alarm 2; exec @ARGV' tmux -S "$hy_sock" list-sessions 2>&1 >/dev/null) && hy_rc=0 || hy_rc=$?
  if [ "$hy_rc" -eq 0 ]; then
    hy_live=$((hy_live + 1))
    hy_pid=$(perl -e 'alarm 2; exec @ARGV' tmux -S "$hy_sock" display-message -p '#{pid}' 2>/dev/null)
    hy_cwd=$([ -n "$hy_pid" ] && lsof -a -p "$hy_pid" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p' | head -1)
    case $hy_cwd in
      "") hy_owner="unknown (server cwd not readable)" ;;
      */fleet-e2e-instance-*) hy_owner="e2e instance ${hy_cwd##*/}" ;;
      "$MAIN_CHECKOUT") hy_owner="main checkout" ;;
      *) hy_owner="cwd ${hy_cwd#"$HOME"/}" ;;
    esac
    hy_lines="$hy_lines    live     $hy_name — owner: $hy_owner
"
  elif printf '%s' "$hy_err" | grep -Eq 'no server running|Connection refused'; then
    hy_dead=$((hy_dead + 1)); hy_dead_names="$hy_dead_names $hy_name"
  else
    hy_unknown=$((hy_unknown + 1))
    hy_lines="$hy_lines    unknown  $hy_name — tmux exit $hy_rc: $(printf '%s' "$hy_err" | head -1 | cut -c1-60)
"
  fi
done
echo "  production socket claudefleet: not probed, never counted"
echo "  e2e tmux sockets: $hy_live live · $hy_dead dead · $hy_unknown unknown"
printf '%s' "$hy_lines"
[ "$hy_dead" -gt 0 ] && echo "    dead     socket file, no server, no process RAM:$(printf '%s' "$hy_dead_names" | cut -c1-120)"
# The glob above sees only *fleet* names, and the 2026-09-15 RAM census (Slot 14) measured what that
# blindness cost: 17 dead probe sockets (mcpprobe*, seamprobe*, wraprepro*, race*) and ~20 orphaned
# codex processes (ppid 1, cwd in a fleet-e2e-instance dir, ~630 MB with their node pairs) that no
# line here counted. Both sensors below, READ-ONLY, NUMBERS ONLY — no PIDs, no command lines (pane
# argv carries credentials). Same live/dead rule as above: rc 0 = alive, "no server running" or
# "Connection refused" = dead, anything else (2 s timeout included) = unknown, never guessed.
hy_other_live=0; hy_other_dead=0; hy_other_unknown=0
for hy_sock in "$hy_sockdir"/*; do
  [ -S "$hy_sock" ] || continue
  hy_name=${hy_sock##*/}
  case $hy_name in claudefleet|fleettest*) continue ;; esac
  hy_err=$(perl -e 'alarm 2; exec @ARGV' tmux -S "$hy_sock" list-sessions 2>&1 >/dev/null) && hy_rc=0 || hy_rc=$?
  if [ "$hy_rc" -eq 0 ]; then
    hy_other_live=$((hy_other_live + 1))
  elif printf '%s' "$hy_err" | grep -Eq 'no server running|Connection refused'; then
    hy_other_dead=$((hy_other_dead + 1))
  else
    hy_other_unknown=$((hy_other_unknown + 1))
  fi
done
echo "  other tmux sockets (not production, not fleettest*): $hy_other_live live · $hy_other_dead dead · $hy_other_unknown unknown"
# Orphaned codex: reparented to init (parent pane died), still cwd'd in an e2e instance dir, and
# that instance's own fleettest<pid> socket no longer serves — the exact population a teardown
# kill-server leaves behind. The live-socket exclusion is the one case where the wrapper could
# still come back and reap; a dead or missing socket means nobody ever will.
hy_orphan_codex=0
for hy_opid in $(ps -eo pid=,ppid=,comm= | awk '$3 ~ /codex$/ && $2 == 1 { print $1 }'); do
  hy_ocwd=$(lsof -a -d cwd -p "$hy_opid" -Fn 2>/dev/null | sed -n 's/^n//p' | head -1)
  case $hy_ocwd in */fleet-e2e-instance-*) ;; *) continue ;; esac
  hy_inst=${hy_ocwd##*/fleet-e2e-instance-}
  case $hy_inst in ''|*[!0-9]*) continue ;; esac
  hy_sock="$hy_sockdir/fleettest$hy_inst"
  perl -e 'alarm 2; exec @ARGV' tmux -S "$hy_sock" list-sessions >/dev/null 2>&1 && continue
  hy_orphan_codex=$((hy_orphan_codex + 1))
done
echo "  orphaned codex in e2e instances (ppid 1, no live fleettest socket): $hy_orphan_codex"
# Scratch is DISK: allocated (du -sk) and logical (du -Ak) differ ~2x here, and neither is resident RAM.
# Both walks run side by side — each costs seconds over a few hundred thousand files.
set -- "${TMPDIR:-/tmp}"/fleet-e2e-instance-*
if [ -e "$1" ]; then
  hy_fs=$(df -Y "${TMPDIR:-/tmp}" 2>/dev/null | awk 'NR == 2 { print $2 }')
  [ -n "$hy_fs" ] || hy_fs=$(df -T "${TMPDIR:-/tmp}" 2>/dev/null | awk 'NR == 2 { print $2 }')
  hy_sizes=$( { du -skc "$@" 2>/dev/null | tail -1 | awk '{ printf "a %d\n", $1 }' & du -Akc "$@" 2>/dev/null | tail -1 | awk '{ printf "l %d\n", $1 }'; wait; } )
  hy_mib() { printf '%s\n' "$hy_sizes" | awk -v k="$1" '$1 == k { printf "%.0f MiB", $2 / 1024; f = 1 } END { if (!f) printf "UNKNOWN" }'; }
  echo "  TMPDIR e2e scratch: $# dirs · $(hy_mib a) allocated (du -sk) · $(hy_mib l) logical (du -Ak) · filesystem ${hy_fs:-UNKNOWN} — disk, not RAM"
  # WHAT THAT LINE DOES NOT COUNT, so nobody reads it as the whole heap: `fleet-e2e-instance-*` is
  # e2e-isolated.sh's family ALONE. The six other wrappers carry their own infix and were invisible
  # here until 2026-09-17 (measured that day: 21 dirs, 58 MiB, against 47/1775 for the isolated
  # family). Only the isolated family has an owner — scratch-reap.sh, called from that wrapper's
  # start; everything on the second line is still unowned. docs/verify-tiering.md §15.
  hy_other=0
  for hy_p in gate harness unprobed cleanreview postland security; do
    set -- "${TMPDIR:-/tmp}"/fleet-e2e-$hy_p-instance-*
    [ -e "$1" ] && hy_other=$((hy_other + $#))
  done
  set -- "${TMPDIR:-/tmp}"/fleet-e2e-standin-*; [ -e "$1" ] && hy_standin=$# || hy_standin=0
  set -- "${TMPDIR:-/tmp}"/fleet-e2e-stagelock-*; [ -e "$1" ] && hy_tickets=$# || hy_tickets=0
  echo "    unowned beside it: $hy_other dirs in the six other wrapper families · $hy_standin standin · $hy_tickets stagelock tickets"
else
  echo "  TMPDIR e2e scratch: 0 dirs"
fi
echo "  suites running now: $(ps -eo command | grep -c '^/bin/sh ./e2e-isolated.sh')"
# silent at or below the threshold; tools/handoff-rotate.ts#HANDOFF_WARN_KB is the same number (e2e/pins.ts)
if [ -f "$MAIN_CHECKOUT/HANDOFF.md" ]; then
  handoff_bytes=$(wc -c < "$MAIN_CHECKOUT/HANDOFF.md" | tr -d ' ')
  [ "$handoff_bytes" -gt $((64 * 1024)) ] && echo "  HANDOFF.md $((handoff_bytes / 1024)) KB — rotieren (bun tools/handoff-rotate.ts --dry-run)"
else
  echo "  HANDOFF.md UNKNOWN — not found in $MAIN_CHECKOUT"
fi
echo
echo "=== config sensor (Wert+Quelle je FLEET_*, und ob ein Repo-Overlay den env-Wert schlaegt) ==="
python3 - <<'PY'
import subprocess, re, os, json
def sh(cmd):
    try: return subprocess.run(cmd, shell=True, capture_output=True, text=True, timeout=10).stdout
    except Exception: return ''
def clip(v): return (v[:44] + '…') if len(v) > 44 else v
# Same anchor as the section above — from a lane, $PWD is the worktree and this sensor went blind.
main_checkout = os.path.realpath(os.environ.get('MAIN_CHECKOUT') or '.')
live = {}
for p in sh("pgrep -f 'bun server.ts'").split():
    c = [l[1:] for l in sh(f'lsof -a -p {p} -d cwd -Fn').splitlines() if l.startswith('n')]
    if c and os.path.realpath(c[0]) == main_checkout:
        # ps eww hängt die Env an die Kommandozeile; mehrteilige Werte (die *_CMD) erscheinen
        # nur bis zum ersten Leerzeichen — für den Sensor reicht Existenz + Präfix
        for m in re.finditer(r'(FLEET_[A-Z_]+)=(\S*)', sh(f'ps eww -p {p}')):
            live[m.group(1)] = m.group(2)
tmx = dict(re.findall(r'^(FLEET_[A-Z_]+)=(.*)$', sh('tmux -L claudefleet show-environment -g 2>/dev/null'), re.M))
env = {}
env_file = os.path.join(os.environ.get('MAIN_STATE') or '.', '.env')
if not os.path.isfile(env_file): env_file = '.env'
try: env = dict(re.findall(r'^(FLEET_[A-Z_]+)=(.*)$', open(env_file).read(), re.M))
except FileNotFoundError: pass
wd = {}
try:
    for m in re.finditer(r'(FLEET_[A-Z_]+)=', open('watchdog.sh').read()): wd.setdefault(m.group(1), True)
except FileNotFoundError: pass
# ── Ring 1.2a: die Schicht ÜBER dem Env ───────────────────────────────────────────────────
# Ring 1.1 gab jedem FLEET_* Wert+Quelle (vorher hatten 31/42 Werte gar keinen Sensor). Der Fehler,
# den das übrig ließ: die vier Quellen oben sind ALLE dieselbe Schicht. Darüber liegt eine zweite, die sie SCHLÄGT:
# ein in fleet.json persistierter Repo-Eintrag (server.ts#repoLaneCap, #workerCmdFor — beide
# kommentiert mit "entry beats env") und die env-getragene Pro-Repo-Karte FLEET_VERIFY_CMD_REPOS
# (server.ts#verifyCmdFor). Bis 2026-09-08 war dieser Sensor dafür strukturell blind: er druckte
# FLEET_DISPATCH_MAX_LANES=1 aus `ps eww`, effektiv sind es 3 (repoLaneCaps-Eintrag), und zwei
# Sessions haben aus der 1 falsche Wartevorhersagen abgeleitet.
# ENUMERIERT AM CODE, nicht abgeschrieben: die repo-geschlüsselten Karten in server.ts#saveState
# (`repoBases, repoWorkers, repoLaneCaps`) plus `grep -n '_REPOS' server.ts`. repoBases steht
# NICHT in der Tabelle — es überlagert kein FLEET_*, sondern den HEAD des Haupt-Checkouts
# (server.ts#integrationBranch), macht also keine Zeile hier falsch.
# UND: ein Sensor, der nicht messen konnte, scheitert als ER SELBST — fehlt fleet.json, sagt die
# Zeile UNBEKANNT und nennt die Route. Nie ein stilles Zurückfallen auf den env-Wert.
FLEET_JSON = os.path.join(os.environ.get('MAIN_STATE') or main_checkout, 'fleet.json')
state, state_err = None, None
try:
    with open(FLEET_JSON) as f: state = json.load(f)
except Exception as e:
    state_err = type(e).__name__
# (env-Variable, Karte in fleet.json, Unterschlüssel, Route für den, der die Datei nicht hat)
PERSISTED_OVERLAYS = [
    ('FLEET_DISPATCH_MAX_LANES', 'repoLaneCaps', None,        'GET /api/repo-lane-caps'),
    ('FLEET_COMMIT_CMD',         'repoWorkers',  'commitMsg', 'GET /api/repo-workers'),
    ('FLEET_POSTLAND_AUDIT_CMD', 'repoWorkers',  'audit',     'GET /api/repo-workers'),
]
def entries_for(mapname, sub):
    m = state.get(mapname) if isinstance(state, dict) else None
    if not isinstance(m, dict): return {}
    out = {}
    for repo, v in m.items():
        if sub is None:
            if isinstance(v, (int, float, str)): out[repo] = v
        elif isinstance(v, dict) and sub in v: out[repo] = v[sub]
    return out
def verify_repos():
    """FLEET_VERIFY_CMD_REPOS ist selbst env — die EXISTENZ sieht der Sensor immer, den INHALT nur
    aus einer ungekürzten Quelle (`ps eww` schneidet am ersten Leerzeichen). Kein Inhalt heißt hier
    unbekannt, nicht leer."""
    raw = next((d['FLEET_VERIFY_CMD_REPOS'] for d in (env, tmx) if 'FLEET_VERIFY_CMD_REPOS' in d), None)
    if raw is None:
        return ({}, 'nur gekürzt aus `ps eww` lesbar') if 'FLEET_VERIFY_CMD_REPOS' in live else (None, None)
    v = raw.strip()
    if len(v) >= 2 and v[0] == v[-1] and v[0] in "'\"": v = v[1:-1]
    try: d = json.loads(v)
    except Exception: return {}, 'unparsbar'
    return (d, None) if isinstance(d, dict) else ({}, 'kein JSON-Objekt')
def others(e):
    n = len(e) - (1 if main_checkout in e else 0)
    return f'; +{n} andere Repo(s)' if n else ''
def overlay_lines(k):
    out = []
    for var, mapname, sub, route in PERSISTED_OVERLAYS:
        if var != k: continue
        where = f'fleet.json {mapname}' + (f'[…].{sub}' if sub else '')
        if state is None:
            out.append(f"↳ hat Repo-Overlay ({where}) — UNBEKANNT: fleet.json nicht lesbar "
                       f"({state_err}). Env ist NICHT die Antwort, frag {route}")
            continue
        e = entries_for(mapname, sub)
        if main_checkout in e:
            out.append(f"↳ Repo-Overlay {where}: EFFEKTIV {clip(str(e[main_checkout]))} — "
                       f"Quelle 'repo entry', schlägt env{others(e)}")
        elif e:
            out.append(f"↳ Repo-Overlay {where}: {len(e)} Eintrag/Einträge, keiner für diesen "
                       f"Checkout — hier gilt der env-Wert ({clip(', '.join(sorted(e)))})")
        else:
            out.append(f"↳ Repo-Overlay {where} gelesen: kein Eintrag — env gilt")
    if k == 'FLEET_VERIFY_CMD':
        d, why = verify_repos()
        if d is None: pass
        elif why:
            out.append(f"↳ hat Repo-Overlay (env FLEET_VERIFY_CMD_REPOS) — UNBEKANNT: {why}. "
                       f"Env ist NICHT die Antwort")
        elif main_checkout in d:
            out.append(f"↳ Repo-Overlay FLEET_VERIFY_CMD_REPOS: EFFEKTIV {clip(str(d[main_checkout]))} — "
                       f"Quelle 'repo entry', schlägt env{others(d)}")
        elif d:
            out.append(f"↳ Repo-Overlay FLEET_VERIFY_CMD_REPOS: {len(d)} Eintrag/Einträge, keiner für "
                       f"diesen Checkout — hier gilt der env-Wert")
    return out
# Eine Variable, die NUR ein Overlay hat und in keiner der vier Quellen steht, hätte sonst gar
# keine Zeile — genau der Fall, in dem die Überlagerung am unsichtbarsten ist.
ov_keys = {var for var, mapname, sub, _ in PERSISTED_OVERLAYS
           if state is None or entries_for(mapname, sub)}
if verify_repos()[0] is not None: ov_keys.add('FLEET_VERIFY_CMD')
srcs = [('live', live), ('tmux-global', tmx), ('.env', env)]
for k in sorted(set(live) | set(tmx) | set(env) | set(wd) | ov_keys):
    parts = [f"{n}={clip(d[k])}" for n, d in srcs if k in d]
    if k in wd: parts.append('watchdog.sh')
    print(f"  {k:32s} {' | '.join(parts) if parts else '(in keiner der vier Env-Quellen)'}")
    for ln in overlay_lines(k): print(f"  {'':32s}   {ln}")
for k, v in tmx.items():
    if k in live and live[k] != v and not k.endswith('_CMD'):
        print(f"  ⚠ {k}: tmux-global={clip(v)} != live={clip(live[k])}")
for k, v in env.items():
    if k in tmx and tmx[k] != v:
        print(f"  ⚠ {k}: .env={clip(v)} liegt UNTER tmux-global={clip(tmx[k])} (echte Env gewinnt)")
if not live: print('  (kein LIVE-Server im Haupt-Checkout — live-Spalte leer)')
PY
echo "  (watchdog.sh-Spalte = kommt in der Spawn-Zeile vor, eingefroren bis launchctl kickstart;"
echo "   Werte, die NUR in server.ts-Defaults leben, haben weiterhin keinen Sensor — Ring 1.2.)"
echo "  (eine Zeile OHNE ↳ hat keinen bekannten Repo-Overlay; ein ↳ UNBEKANNT heisst NICHT 'kein"
echo "   Overlay', sondern 'diese Maschine konnte die zweite Schicht nicht lesen' — dann gilt die Route.)"
echo
echo "Health check (the server binds ONLY the Tailscale IP; 127.0.0.1 never answers):"
echo "  curl http://100.64.0.1:8790/"
