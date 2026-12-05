import { AsyncLocalStorage } from "node:async_hooks";
import { appendEvent } from "./persist";
import type { AuditActor } from "./auth";
import { STATE_DIR } from "./state-dir";

// next to STATE_FILE and the other ledgers (server/state-dir.ts)
export const AUDIT_FILE = `${STATE_DIR}/audit.jsonl`;

// --- audit log: append-only, own write chain + mode 600 (same discipline as saveHistory/
// saveState in server.ts), deliberately NOT routed through console.log — watchdog.sh redirects
// stdout to server.log at the shell's default umask, so anything security-sensitive needs
// its own explicit chmod. One compact line per event, never free prose: guest passwords
// (including failed attempts), share secrets, the owner token, and prompt text must NEVER
// appear here — only lengths/references, same rule PROMPT_LOG follows for prompt content.
// Fire-and-forget like its neighbors: a wedged disk must never block the request path.
type AuditEvent =
  | "slot_open" | "slot_kill"
  // a seat's pane started without its self token (its file was gone) and exited before its agent; the next start books it (server/selbst-zeile.ts)
  | "self_token_missing"
  // the same, TOKEN_MISS_LIMIT starts in a row: Fleet stopped starting the seat until a new open, a restart or a wake
  | "self_token_stopped"
  | "share_create" | "share_revoke"
  | "share_auth_ok" | "share_auth_fail" | "share_auth_lock"
  | "guest_ws_connect" | "guest_ws_disconnect"
  | "auto_fire" | "auto_skip"
  | "task_dispatch" // the manual start button — an owner act, distinct from the tick's spawns
  // a detached founding-brief tail failed AFTER a land finished with its lane (the row is `done` or
  // `archived`, or a land is still running) — the requeue writes nothing, and
  // this row is the only trace that it wanted to (server.ts#briefAndSend, requeue)
  | "dispatch_requeue_skipped"
  // the same tail DID requeue: every owned row went back to `queued` and the lane was torn down or
  // kept. Detail names the rows, branch and reason; `taskId` and `reason` ride as fields
  | "dispatch_requeued"
  // …and the requeue that did NOT happen: the same blocking screen refused the row DISPATCH_PARK_AFTER
  // times in a row, so it went to `pending` instead (server.ts#dispatchScreenStreak). `taskId`,
  // `screen`, `repo` and `attempts` ride as fields
  | "dispatch_parked"
  // pending → queued through the Program-MAIN door (releaseTaskForMain). Recorded SEPARATELY from
  // the row's own `releasedBy`, because that field is overwritable: server.ts stamps it to "owner"
  // the moment someone later presses ▸ start, since it answers the LANE question ("was the run
  // attended") and not the RELEASE question ("who released it"). This row is the only carrier of
  // the second answer that a later attended click cannot erase.
  | "task_release"
  // a Program-MAIN held a row against its program's release policy, or a release lifted a hold on a
  // row that was already queued (server.ts#holdTaskForMain, #releaseTaskForMain)
  | "task_hold"
  // a kill that names {archiveTask:true} made its lane's `sent` rows terminal BEFORE the teardown's
  // requeue could hand them back — detail records the archived row ids (server.ts, the kill route)
  | "task_kill_archive"
  | "task_kind" // owner changed a task's category; detail records id and both values
  | "task_review" // Task.review set or cleared; detail records id, both values and which door (owner|main)
  | "task_spawn" // owner replaced an open auftrag's worker (Task.spawn); detail records id and old->new
  // E4 · the variant group's three acts (server.ts): a group filed with its n variant rows, all n
  // started together from one base, and the one decision which variant lands (who, winner, shelved)
  | "variant_group" | "variant_group_start" | "variant_decide"
  // …and the fourth act nobody watching a group can otherwise see: the tick parked the next freeing
  // lane of a scope for a group held ONLY by capacity (`hold`), or gave that place back to the
  // queue after FLEET_VARIANT_RESERVE_MS without the group assembling (`yield`). Without the pair
  // in the ledger, a queue that paused for one tick and a group that starved for an hour read the
  // same from outside (server.ts#variantReserveSet)
  | "variant_reserve"
  // T4 (68a45516): the comparator measured a group and appended its ONE line to
  // variant-compare.jsonl (detail: group, n, winner, deciding stage); the companion row records a
  // 409 from the T5 decision that follows — a winner whose lane no longer holds its work leaves
  // the group undecided for the owner, and without this row the refusal would be invisible
  // (server.ts#compareVariantGroup)
  | "variant_compare" | "variant_compare_decide_refused"
  // the owner released a task the queue analyst had flagged. Recorded because the analyst is
  // advisory: without a trace, an override is indistinguishable from an ordinary promote, and
  // nothing could ever be calibrated against how often its objections were right
  | "task_override"
  // the clarify lane's propose/promote pair, both sides recorded: who drafted the anchor and
  // when the owner made it theirs (the boundary this whole path is built around)
  | "criterion_proposed" | "criterion_confirmed"
  // W2 · the FILE SURFACE of an existing row, the same propose/promote pair once more: a lane or
  // MAIN parks a proposal (task_files_propose, with the proposing slot), and the owner either
  // confirms a surface onto the row (task_files_confirm) or drops the proposal
  // (task_files_dismiss). The confirm's detail names how many paths, whether they came from the
  // owner's own body or from a named proposal, and — decisively — which of them the target repo
  // does not track: that finding never gates, so the ledger is where "he could see it" is recorded.
  | "task_files_propose" | "task_files_confirm" | "task_files_dismiss"
  // S5 · the bound Program-MAIN confirms, in ONE act, the surfaces the VALID cards of its own rows
  // name (POST /api/self/tasks/confirm-cards). One line per batch that confirmed anything; the
  // fields carry slot, programId, the confirmed ids and their count.
  | "task_cards_confirm"
  // THE NOTE LIFECYCLE (N2). A lane reports a verdict on a note its own founding brief delivered
  // (note_verdict, detail: note id, verdict, branch) and a land makes an `erledigt` one wirksam by
  // closing the row (note_closed_by_land, detail: note id and the branch that claimed it). Booked
  // separately on purpose: the claim and the act that makes it true are days apart, and a lane that
  // died between them leaves only the first line — which is exactly the state to be able to read.
  | "note_verdict" | "note_closed_by_land"
  // …and N3's ASSIGNMENT, which is the act that decides what a lane is even shown as a source:
  // task_note_attach / task_note_detach, detail `<taskId> ← <noteId> (owner|main)`. Two events, not
  // one with a flag, because a detach is the act that can silently un-assign work and it must be
  // greppable on its own. A DETACH IS NOT A DELETE: the note row survives it untouched, and the
  // ledger line is the only record that the assignment ever existed.
  | "task_note_attach" | "task_note_detach"
  // an `unarchive` of a row capTasks had already retired: its youngest tasks-archive.jsonl line came
  // back as pending. Detail `<taskId> (was done|archived)` — the only record the row was ever gone.
  | "task_archive_restore"
  // …and what a land does to an ASSIGNED source: it settles the USAGE, never the source row.
  // note_usage_settled, detail `<noteId> <branch> task=<taskId>`. Its own event and deliberately
  // NOT note_closed_by_land, because it is not a close: the note keeps its row and every other
  // assignment of it. A reader who conflated the two would read "A is finished with this source"
  // as "this source is finished", which is the global closure N3 exists to end.
  | "note_usage_settled"
  // W3 · ▸ start wave — n queue rows founded into ONE lane that will land ONCE. Its own event and
  // not a task_dispatch per row, because the fact being recorded is the BUNDLE: the detail names
  // every id in the sensor's fixed order, the class the gate will run, and the seconds the avoided
  // lands were priced at, so a later reader of a red post-land audit can see which rows shared it.
  | "task_wave_dispatch"
  // ...and the tick's sibling of it since Schnitt 2: the dispatcher started a start-plan wave of n > 1
  // on its own. Same detail shape plus `by=tick`, and its own event, so an owner's bundle and a
  // machine's bundle never count as each other in the ledger.
  | "task_wave_start"
  // ...and the lane's own answer to it: k of n kept, n-k handed back to `queued` with the lane's
  // reason. Recorded separately from every abort, because a split is a JUDGEMENT about the surface
  // the wave was bundled on — the one piece of evidence that says the bundling criterion did not
  // reach, and the only place the returned rows' reason survives the note being overwritten.
  | "task_wave_split"
  | "owner_auth_fail"
  | "self_heal_recreate"
  // before a claude pane starts with `--resume`, Fleet hung entries whose predecessor never reached the transcript on the entry before
  // them (server/transkript-kette.ts) — detail `session=<id> repaired=<n>`; the old file stays as `<id>.jsonl.vor-kettenheilung`
  | "transcript_chain_healed"
  | "codex_bind" | "codex_bind_ambiguous" | "codex_owner_bind" | "codex_resume_lost"
  // agy's discovery seam bound the seat's own conversation id (server.ts#tickAgyBind,
  // server/agy-gespraech.ts §A) — detail `conversation=<id>`; ambiguity binds nothing and writes no row. A rebind: the
  // pane's own agy holds another conversation of its folder, no longer the bound one (`from=<id> to=<id>`)
  | "agy_bind" | "agy_rebind"
  // a claude pane's conversation went on in a new transcript file and the record followed Claude
  // Code's own continued-in link (`from=<id> to=<id>`), or could not follow it without a guess
  // (`from=<id> candidates=<ids> reason=<why>`, once per occupation and session) — server.ts#tickSessionRollover
  | "session_rollover" | "session_rollover_unknown"
  // ② the conflict went to the lane's OWN session instead of the throwaway resolver — the durable
  // half of `resolvedBy`, recorded at the moment of the decision rather than reconstructed at land
  | "merge_wake_author"
  // the terminal verdict of a merge run going back to whoever asked for it — the lane on an owner
  // ⏫, the Program-MAIN that drove a self-land — and the refusal when the delivery gate was closed.
  // Both on the trail because this is the server typing prose into a session's pane: what it sent,
  // and what it decided not to send, are the same class of fact as merge_wake_author one line up.
  // The THIRD is its own word on purpose: a gate refusal is temporary and capped, while an
  // undeliverable verdict says the occupant that asked is GONE — and that one is never re-aimed at
  // the lane, so the trail is the only place the disappearance is written down.
  | "merge_verdict_sent" | "merge_verdict_skip" | "merge_verdict_undeliverable"
  // ACP-23 · a bound Program-MAIN filed a row of its own Program through POST /api/self/tasks.
  // Named after its PRODUCER, and separate from task_release for the same reason
  // that pair is separate: filing and releasing are two acts, and a trail that could not tell them
  // apart would make "the machine wrote itself work" and "the machine started work" one line.
  | "main_task"
  // …and the same MAIN sharpening the brief of a row of its own Program (POST
  // /api/self/tasks/:id/brief). Its own event beside main_task for that pair's reason: filing a row
  // and rewriting the bytes a lane will be founded on are two acts, and the one thing a reader
  // needs from this trail is WHICH of them moved. It is also the only trail record of an authorship
  // that used to be unrecordable — before 2026-09-11 this act went through the owner door and left
  // a row that said the owner wrote it.
  | "main_brief"
  // the owner granted or revoked a Program's self-land permission (POST /api/programs/:id/promotion).
  // On the trail because it is the one act that widens WHO may move an integration branch, and the
  // record it writes is otherwise only visible by reading the Program row.
  | "program_promotion"
  // the owner granted or cleared a Program's execution profile (POST /api/programs/:id/profile).
  // Beside program_promotion for the same reason: it is an owner act that changes what a future
  // MAIN is founded into, and the record it writes is otherwise only visible by reading the row.
  | "program_profile"
  // the owner granted or revoked a Program's PROGRAM-SCOPED DISPATCH permission
  // (POST /api/programs/:id/dispatch) — whether the tick may start THIS program's released rows
  // while the global dispatcher is stopped, and how many at once. Its own event beside the two
  // above because it is the only one of the three that widens what the machine may start
  // UNATTENDED; a ledger that merged it into program_promotion could not say whether the owner
  // opened landing or opened starting.
  | "program_dispatch"
  // the owner set or cleared a Program's RELEASE POLICY (POST /api/programs/:id/release) — which pending
  // rows count as released without a per-row act. Its own event beside program_dispatch: that one
  // opens starting under a stopped fleet, this one widens the set of rows a start may pick.
  | "program_release"
  // the owner released named pending rows of ONE program through POST /api/programs/:id/release-valid
  // (server.ts#releaseValidForOwner) — a one-time act over a previewed selection, not a policy. Its
  // own event beside program_release: that one widens every future tick, this one moved these ids.
  | "program_release_valid"
  // the owner attached a pending auftrag without a program to one (POST /api/tasks/:id/program)
  | "task_program"
  | "program_founding_recover"
  // a bound Program-MAIN started a land through POST /api/self/tasks/:id/land. Recorded at the
  // START rather than only at the outcome: the outcome has its own rails (merge verdict, land note,
  // outcome row), and what none of them can state is that a MAIN ASKED — including the attempts
  // that ended in a red gate and landed nothing.
  | "self_land_start"
  // WHO landed. Written at recordLand — the one choke point every main-MOVING land funnels through
  // — beside the provenance note that carries the same fact. Two carriers on purpose: the note
  // lives in the repo and travels with the commit, this row lives in the fleet's own trail and
  // survives a repo that was never cloned anywhere.
  | "land_actor"
  // a charge land through server/branch-land.ts#landCharge (W3b): whose „passt“ carried it — owner, seat <slot> (the right branch.passt),
  // the repo's standing word, or none (the owner's own door)
  | "charge_land"
  | "land_pruefung_rot" | "land_pruefung_aus" | "land_pruefung_keine_liste" // server/land-pruefung.ts: nie ein Wort, nur Zahlen und Art
  // a seat with the right branch.passt set „passt“ on the tip of a seat it opened (POST /api/self/seats/<n>/passt)
  | "branch_passt"
  // a test instance a seat brought up for acceptance (POST /api/self/testinstanz) ended with a „passt“ on its branch or its seat's end (server/abnahme-instanz.ts)
  | "abnahme_instanz_ended"
  // the `bun install --frozen-lockfile` Fleet ran in a fresh branch worktree (server/branch-install.ts): ok, or failed with bun's reason
  | "branch_install"
  // a land in a repo that has no remote under FLEET_HUB_REMOTE's name (5857e934): the variable is
  // fleetwide, the remote is per repo, and such a repo lands locally with no hub. Written at the
  // same choke point as land_actor, beside the `hubSkipped` field on the note that says the same.
  | "hub_skip"
  // 9e587653: the hub ACCEPTED a land and this host's own fast-forward then failed — the hub holds
  // the lane tip, local main does not. A repair case for a human; detail names both shas, because
  // the merge verdict that also names them dies with the lane.
  | "land_hub_only"
  // an owner-token merge arriving over bearer/query on a lane whose task belongs to a Program with
  // a LIVE bound MAIN — i.e. the shape a session reaching for fleet.json's token produces. The land
  // PROCEEDS (the owner's own scripts use Bearer); this row is what makes the actor class countable
  // at all. Prevention is UNSUPPORTED and documented as such — see docs/self-api.md.
  | "owner_token_ambient_use"
  // the owner landed a lane whose work a receiving MAIN had REJECTED, by passing the explicit
  // `overrideRejectedReport` flag (server.ts#rejectedReportForLand). The land PROCEEDS — a rejection
  // can never be re-decided, so without an override a wrongly-refused branch would be unlandable by
  // anyone — and this row is the only place that says the refusal was seen and overruled rather than
  // never asked about. The ordinary land carries no flag and is refused, so an absent row here means
  // no override happened, not that one was unrecorded.
  | "land_rejected_report_override"
  // the owner gave or took back his STANDING WORD for a repo (POST /api/branches/zusage,
  // server/land-zusage.ts): from then on a session lands after its green check without a „[Zitat entfernt]“ on
  // every tip. Detail names the repo and `zusage=true|false`, the same pair the state file holds —
  // the trail is what says WHEN it stood, which the state's `at` alone cannot answer for a repo
  // whose word was taken back and given again.
  | "land_zusage"
  | "slot_shelve"
  // the board editor wrote a file into a session's working directory. This server's only
  // owner-driven write to a path outside its own state files, so it is on the trail by the same
  // rule as slot_open: what changed the machine is recorded, and the detail names the FILE, never
  // its contents (the trail is read by people who are not entitled to the file's text).
  | "file_write"
  // the owner dropped/pasted a file for a session: it lands in that seat's folder under the state folder's drops/
  // (server/drops.ts). Same rule as file_write: the detail names the file and its size, never a byte of its contents.
  | "file_drop"
  // a branch's end moved the uploads an older server left in its worktree's drops/ into the state folder before the
  // worktree went (server/branch-ende.ts#EndDeps.keepUploads): the worktree, the folder and how many
  | "drops_kept"
  // the owner restarted a pane on purpose (↻ bring session back). Deliberately NOT
  // self_heal_recreate: slotstats reads that event as „[Zitat entfernt]“
  // and divides resumed/heals to measure the durability promise. An owner-triggered rebuild
  // resumes by construction whenever a transcript exists, so booking it as a heal would inflate
  // exactly the rate it is not evidence for. Same detail vocabulary, different question.
  | "slot_restart"
  | "start_geliefert_bewegt"
  | "ueberlast" // the overload guard asked a seat to slow down or ended processes (server/ueberlast.ts, server.ts#tickUeberlast)
  | "einrichten_jetzt" // POST /api/self/einrichten with wann jetzt: the restart after the turn, or why none came (server/einrichten-jetzt.ts)
  // the owner put a session to sleep (server.ts#sleepSlot): its pane is gone ON PURPOSE, occupant and
  // session id kept. Detail names the session id — the conversation a later wake must bring back.
  | "slot_sleep"
  // that pane was rebuilt by a wake (owner door or a delivery). Its own event for the slot_restart
  // reason: a deliberate rebuild is no heal, and slotstats must not count it as one. Detail uses the
  // heal vocabulary (resumed / created:…) so a wake that could NOT resume says so.
  | "slot_wake"
  // the owner rewrote a LIVE slot's model/effort in the record (POST /api/slots/:id/model). No
  // pane is touched; the row is what the next heal, ↻ restart or succession spawns from. Detail
  // carries the resulting pair so the trail says what the next spawn line will say.
  | "slot_model"
  // the opt-in half of the same route successfully typed `/model <id>` into the live pane.
  | "slot_model_push"
  // the owner chose which executable a repo's throwaway worker runs as. On the trail because the
  // value decides where that repo's DIFF is sent — the one setting here whose blast radius is
  // another party's servers rather than this machine. Detail names the repo, worker and path.
  | "repo_worker"
  | "repo_check"
  | "repo_check_proposed"
  // the owner raised or lowered how many lanes the DISPATCHER may hold open in one repo
  // (POST /api/repo-lane-cap). On the trail because it is the only owner setting that widens
  // unattended EXECUTION — every other per-repo entry changes what a lane does, this one changes
  // how many claude sessions the machine starts by itself. Detail names the repo and the number.
  | "repo_lane_cap"
  | "land_note_fail"
  // a land that was interrupted between "main moved" and "the land is recorded", settled at boot:
  // recovered (note + tier-2 audit written late) or unaccountable (audited, dropped)
  | "land_recovered" | "land_recover_fail"
  | "postland_audit"
  // POST /api/repos/audit-tip and its self door: who asked for the tip's audit, and what was queued
  | "audit_tip"
  // THE REMOTE HELPER PORTAL (stage 1). Three events, and each names a boundary the local machine
  // cannot otherwise account for: a job LEFT this machine, a job CAME BACK with a verdict, and a
  // claim DIED without one. The third is the load-bearing one — a helper that vanishes must be a
  // recorded lapse and a job that falls back to the local drain, never a silent green and never a
  // job nobody ever runs again.
  | "helper_claim" | "helper_result" | "helper_claim_expired"
  | "helper_auth_fail"
  // stage A of the device register: the owner set a device's WISH-mode. It is a config write with
  // no dispatch behind it, so this row is the only place the change is ever visible from outside.
  | "helper_device_mode"
  | "helper_update_queued" | "helper_update"
  // …and the ONE row in this ledger for something this box SENT towards a helper rather than
  // answered: a Wake-on-LAN frame (helper-daemon/README.md §The rules, the single named exception
  // to "no push"). The detail says whether the frame left the box — never that the machine woke —
  // and carries neither the MAC nor the broadcast address.
  | "helper_wake"
  // the deploy verb (Verb 2): one row when a build fails, one when a restart is launched, one when
  // the NEXT BOOT judges it. The trio is what makes "was the deploy verified?" answerable at all —
  // the verb kills the process that would otherwise report its own result.
  | "deploy"
  // a merge check that ended without its own verdict: the lost row the server wrote for it (server/check-verlust.ts)
  | "merge_check_lost"
  | "autos_switch"
  // the doneLooking outbound channel (Watch): Watch rows record signal capture/skip; the typed
  // FleetEvent rows below record transport, acknowledgement and terminal receiver loss separately.
  | "watch_fire" | "watch_skip" | "watch_superseded"
  | "fleet_event_delivered" | "fleet_event_send_uncertain" | "fleet_event_held" | "fleet_event_ack" | "fleet_event_owner_ack"
  | "fleet_event_receiver_gone" | "fleet_event_rebound" | "fleet_event_subject_gone" | "fleet_event_prune"
  // the preview rail (server.ts#mintLaneSuiteEvents). `_skipped` is its own word and not a
  // `fleet_event_*` one deliberately: nothing was minted, so a reader counting minted rows must
  // not find it among them — and a red that could NOT be filed is the loudest line this rail has.
  | "lane_suite_event" | "lane_suite_event_skipped"
  // a lane's hook reported a dialog only a human could answer (server.ts#openHarnessBlock). ONE
  // `harness_block` row per report — deny or wait, minted, deduplicated or skipped alike — because
  // the count and the escalation are judged from the reports, not from the rows they minted.
  | "harness_block"
  // a seat's pane stood on Claude Code's permission question and its opener got the mailbox notice (server.ts#tickWarteHinweis)
  | "warte_hinweis"
  // the tick closed the owner's inbox row of such a notice itself: the seat is gone or its pane no longer shows the question (server.ts#schliesseWarteZeilen)
  | "warte_zeile_zu"
  // the waiting tick's look at a seat's screen did not return within its limit: the seat reads `unlesbar` (src/stehen.ts)
  | "warte_unlesbar"
  // a quiet seat's field held a Fleet delivery, and Fleet gave it the one Enter the next send would have (server.ts#fleetRestPruefen)
  | "fleet_rest_enter"
  // a deliberate answer to a waiting permission question through POST /api/self/rueckfrage, typed or refused (server.ts#beantworteRueckfrage)
  | "rueckfrage_antwort"
  // a ③ verdict for a row that asked for one (server.ts#fileLaneReview): minted, deduplicated or
  // skipped alike — one line each, so "the reviewer ran and nobody heard" is readable off the trail
  | "lane_review"
  | "clarification_open" | "clarification_answered" | "clarification_refused" | "clarification_prune" | "clarification_rebound"
  | "clarification_reply_send_uncertain"
  | "fleet_report_open" | "fleet_report_prune"
  // the OWNER half of the report rail. Its self twin writes no trail line on purpose (the row it
  // wrote is the record, readable back by the deciding MAIN); an owner verdict has no session to
  // read it from, so this line and the row are the only places it surfaces.
  | "fleet_report_owner_decision"
  // …and the RULE half (accepted-by-land): no session and no owner took it, so like the owner verdict
  // the row and this line are where it surfaces — one line per closed report, naming the land.
  | "fleet_report_rule_decision"
  // the CARRY of a verdict back to the lane that filed the report, and all three outcomes are named
  // because they are three different facts: the bytes reached the pane, the send did not resolve, or
  // nothing was attempted (the worker occupant is gone or recycled, or canDeliver refused). The row
  // holds the same three states; this is the half that survives a report the retention took, and the
  // only place the verdicts of BOTH doors report their delivery under one word.
  | "fleet_report_decision_delivered" | "fleet_report_decision_send_uncertain"
  | "fleet_report_decision_undelivered"
  // the owner-facing twin: a bound Program-MAIN raised something, and what the owner did about it.
  // `attention_refused` is a RECEIPT that the owner saw it and declined — the silent closure this
  // channel exists to make impossible.
  | "attention_open" | "attention_answered" | "attention_refused" | "attention_prune"
  // the Orchestratorin handed a MAIN's question on to the owner, with its mandatory reason
  | "attention_escalated"
  // an open row of an active Program handed to the MAIN that succeeded its requester (never an owner kill)
  | "attention_rebound"
  // the one criterion row of a task rewritten by a re-proposal (server.ts#openCriterionAttention)
  | "attention_updated"
  | "attention_answer_send_uncertain"
  // FLEET GAVE UP ON A CONVERSATION (Strang D „Das Lagebild stimmt“): the tick found it at the cap after its one
  // hint had had its chance, and it had not handed over. Not booked at the hint's delivery any more — the
  // delivery is handover_hint_delivered; this name means the conversation went over anyway. Once per
  // conversation (server/succession.ts#HintLedger.markGaveUp); the detail names the conversation and the fill.
  | "migrate_gave_up"
  // THE BETWEEN-ORDERS LINE WAS TYPED into a seat (server/succession.ts#betweenOrdersLine, server.ts#zwischenZeileBuchen): at most once per
  // conversation. The detail names the conversation, the path and the fill. The line stands in the paste, not in the slot history.
  | "between_orders_line"
  // THE OFFER AT THE PAUSE WAS TYPED (server/succession.ts#pauseOfferLine): a seat at or above its mark had just answered the person and rested.
  // Written until the handover hint got its own name (Strang D): pause deliveries now stand as
  // handover_hint_delivered with path=pause; old logs keep this row and stay readable.
  | "pause_offer"
  // THE HANDOVER HINT WAS DELIVERED (Strang D „Das Lagebild stimmt“): the one hint of the conversation
  // (server/succession.ts#MAX_NUDGES), whichever line went out — the detail names the conversation, the fill,
  // the nudge count and the path (pause, resting, threshold). Whether the conversation gave up anyway
  // reads migrate_gave_up, booked only once the hint has had its chance.
  | "handover_hint_delivered"
  // FLEET ACTED AT A SESSION'S THRESHOLD (K9 S3b, server.ts#tickMigrate): its choice was Compact or a new
  // session, the action was due, and the session rested. The detail names the act, the conversation, the
  // fill against base and cap, and what came of it.
  | "threshold_act"
  // A LANE HANDED ITS BATON TO A FRESH SESSION ON THE SAME WORKTREE (server.ts#succeedLane). Its
  // own word rather than slot_open's, because slot_open says a session started and this says the
  // WORK continued across a session boundary: the branch is unchanged, the queue rows are
  // unchanged, and nothing landed. The detail carries the branch and the running count, since the
  // slot id is recycled and the count is the only thing that says a lane spanned n sessions —
  // sessionMs on the outcome row measures the LAST one alone.
  | "lane_succession"
  // the owner moved a LIVE lane to another harness/model (POST /api/slots/:id/lane-harness): same
  // worktree, branch, slot and rows, a new session on the new executor. One row per switch, written
  // by the shared lane restart; detail names branch, from -> to, the bound task and how many
  // uncommitted paths rode along, or `brief-undelivered: <reason>` when the session stands unbriefed.
  | "lane_harness"
  // A MAIN LINE HANDED OVER IN PLACE (server.ts#respawnInPlace): the generic and
  // Program-MAIN rails end the predecessor and open the successor on the SAME slot, like the lane
  // baton. The detail names the rail and, when it did not go through, the reason and what the slot
  // holds now — the predecessor is already gone at that point, so this row is the only account.
  | "main_succession"
  // A SESSION'S HANDOVER SETTING CHANGED (server.ts#patchHandover, PATCH /api/slots/:id/handover): who set it is the row's actor (the owner,
  // or the seat that called with the owner's credential), the slot and occupant are on the row, and `thresholdBefore`/`thresholdAfter`
  // carry the session's own threshold before and after ("fleet" where none is set, 0 is off). The detail names every field the call changed.
  | "handover_setting"
  // A LANE'S ANCHOR FOLLOWED ITS MAIN'S LINE (server.ts#rebindLaneAnchors): after an in-place
  // succession, or at load when a recorded line (Program lineage or role line) ties the anchored
  // occupation to the slot's live occupant. The detail names old and new openedAt and the evidence.
  | "lane_anchor_rebound"
  // …and what such a handover still OWES when it could not finish (server.ts#recordSuccessionDebt):
  // the brief held for a resend, a line record held for the next owner open, and how it was paid.
  | "succession_debt"
  | "dispatch_switch"
  | "guest_action"
  // a lane's own account of a verify-suite run: one line per phase change, so a run that dies
  // without a verdict leaves a timeline behind instead of nothing (see the verify GATE region)
  | "verify_intent"
  // a lane asked GET /api/self/drift and got a FRESH answer (cache miss). The one record that
  // makes "do lanes check how far main moved past them, and how early?" answerable at all —
  // detail carries the branch, because slot ids are recycled and the join is to lane-outcomes
  | "self_drift"
  | "autos_quiet"
  // an owner-capable send exhausted the bounded fresh-pane readiness wait and was delivered
  // anyway. The row makes the possible loss visible without turning it into a refusal.
  | "send_boot_timeout"
  // a send found a Fleet-headed rest in the field and submitted it (server.ts#sendText): one row per
  // rest, with both hashes and whether it WAS the new message — then nothing is typed a second time
  | "send_residue"
  // the chat took a prompt back with Esc or ↑, or sent the queue now (server/recall.ts): kind, result,
  // and how many characters left Claude's field — never the text
  | "slot_recall"
  | "slot_question"
  // the field still held text after the acceptance window, but the session's transcript already had
  // the turn (server.ts#transcriptTookTurn) — a stale frame, booked observed instead of not accepted
  | "send_turn_in_transcript"
  // a bootstrap call overwrote a STALE Program-MAIN binding. The one row that separates "this
  // Program was rebound" from "it was bootstrapped for the first time" after the fact — the
  // response says it once, to one caller. Detail names the program and the REPLACED occupation
  // (slot + openedAt), never a line of the Program's content or of the founding brief.
  | "program_main_rebound"
  // the owner bound an active Program to a MAIN that already runs for other Programs of its project
  // (bootstrap-main with `slot`, server.ts#attachProgramToLiveMain). Detail names the program, the
  // Programs it joins and a replaced stale occupation if there was one — never Program content.
  | "program_main_attach"
  // the recorded MAIN binding learned the session id its pane discovered AFTER the bind
  // (backfillProgramMainSessionId). Detail names the program and the id that filled the `null`;
  // there is no row for the no-op case, because "nothing to fill" is not an event.
  | "program_main_session_backfill"
  // a persisted Program-MAIN lineage record could not be read and was loaded as ABSENT — the
  // default-deny reading of a history, reported rather than repaired. Detail names the program
  // and the parse error, never an entry.
  | "program_lineage_unreadable"
  // a persisted Program INBOX could not be read and was loaded as ABSENT — the same default-deny
  // reading of a record the lineage row above states, and reported for the same reason: silently
  // losing pointers to rows a MAIN still owes an answer to is the failure the inbox exists to end.
  // Detail names the program and the parse error, never an entry.
  | "program_inbox_unreadable"
  | "program_inbox_loss_unreadable"
  | "program_handover_unreadable"
  | "program_handover_loss_unreadable"
  // one pointer was appended to a Program's inbox (appendProgramInbox, the one writer). Detail
  // names the program, the kind and the `ref` it points at — never a line of the referenced row's
  // text, because the entry itself copies none.
  | "program_inbox_append"
  // ACP-17 · an `ambient-land` pointer was OWED and not written: the Program the land-door named as
  // bypassed was gone or no longer active by the time recordLand ran. Detail names the landed sha
  // and the program's state, because the alternative to this row is a MAIN that is never told and
  // a trail on which nothing says it should have been.
  | "program_inbox_skip"
  // the bound MAIN stamped its receipt on one inbox entry. Detail names the program and the entry
  // id; there is no row for a REPEATED read, because a receipt that already exists is not an event.
  | "program_inbox_read"
  // ACP-18 · the addressed message rail. `message_append` is the ONE writer's row and names the two
  // ADDRESSES plus the message id — never the body, which is the caller's text and not the trail's.
  // `message_read` is the receipt, and like the inbox there is no row for a repeated read.
  // `messages_unreadable` is the record-level degradation: the rail loaded EMPTY, which reads
  // exactly like "nobody ever sent anything", so the trail is one of the two places that can still
  // say otherwise (the other is the persisted scar on the rail's own reader).
  | "message_append"
  // a seat wrote or removed its line's page for the person (server/seiten.ts); his answer is a message_append from the owner
  | "seite_geschrieben" | "seite_geloescht"
  // …and a file of the line beside it (server/seiten-dateien.ts)
  | "seite_datei_geschrieben" | "seite_datei_geloescht"
  | "message_read"
  | "messages_unreadable"
  // the counter BESIDE the rail (messagesDroppedUnread, W1) was unreadable: the post is whole, only the count of lost unread mail fell to its worst case
  | "messages_counter_unreadable"
  // an edge the Orchestratorin granted or closed early (server/kanten.ts): the two slots, the end, the edge id — never the reason
  | "kante_grant"
  // FERNPOST (server/nachbar-tuer.ts): what the neighbour door took or turned away — fleet name, slots, message id; never a badge
  | "nachbar_nachricht" | "nachbar_paar_abgewiesen" | "nachbar_ausweis_abgewiesen"
  // the owner granted server rights to one seat (server.ts, POST /api/slots/:id/rechte); detail names the
  // granted ids and the effective set, so a later reader can see what changed without re-deriving it
  | "rechte_grant"
  // the owner took back a right he had granted to a seat (POST /api/slots/<n>/rechte { revoke }, W3 Auftrag 14); the role bundle stays
  | "rechte_revoke"
  // the opener's line or the owner took a pack the opener named out of a seat's next start (server/pack-zuruecknehmen.ts); detail names the ids and who
  | "pack_taken_back"
  | "kante_close"
  // a terminal land armed the merge subscription its bound Program-MAIN never made
  // (armProgramMainLandWatch), or declined to because that MAIN's return path is full. The second
  // row is the one that matters: a MAIN told nothing must not be told nothing SILENTLY.
  | "program_main_land_watch" | "program_main_land_event_skipped"
  // M1 · ONE row per terminal merge verdict, written where mergeJob records it (its `record`).
  // Not prose and not a delivery record: `merge_verdict_sent` above says a verdict REACHED a pane,
  // and said nothing about what the verdict was. The measured hole this fills: `MergeLast` lives
  // only as the LAST verdict per slot in fleet.json, `lane-outcomes.jsonl` carries no merge field,
  // and a land note exists only for a land — so the 14 `error` and 6 `waited` deaths of 2026-09-02
  // …-06 could be counted but never explained (docs/messungen/2026-09-06-merge-prozess-robust.md
  // §1.3). Machine-readable fields, no free prose, nothing about the tree's content.
  | "merge_verdict"
  // B3 · THE SEND LEDGER. One row per sendText call, whatever the channel — the owner /send, a
  // founding brief, a tick's nudge, a watch event. Written by sendText ITSELF, so a
  // new caller cannot forget it; what a caller supplies is the `path` field naming its channel.
  // Fields: `path` (the channel), `bytes` (UTF-8 bytes actually PASTED into the pane — 0 when the
  // send was refused before the paste), `acceptance` (the observed verdict, or the throw's own
  // word: SendRefused / SendNotAccepted / send-failed), and `ctxPct` ONLY when Fleet can measure
  // the receiver's context fill — an absent key is "not measurable", never 0.
  // This obeys the no-prompt-text rule above exactly as logPrompt does: a LENGTH, never the text.
  | "send"
  // a text over server.ts#PASTE_MAX_BYTES was STORED instead of pasted; the `send` row beside it
  // counts the one pointer line that was typed. Fields: `bytes` and `sha256` of the stored text,
  // `file` (where it is), `sendPath` (the channel) — a reference, never the text.
  | "pane_inbox_stored"
  // an owner /send parked behind an occupied composer (server.ts, THE PARKED SEND). `phase` entry =
  // parked (`deadlineAt`), end = settled (`delivery` delivered/dropped/uncertain, `holds`, `heldMs`);
  // the detail names the sendId and the draft's LENGTH — never the text, never the draft.
  | "send_parked"
  | "delivery_bundle_queued" | "delivery_bundle_sent" | "delivery_bundle_refused"
  | "delivery_bundle_uncertain" | "delivery_bundle_dropped" | "delivery_bundle_rerouted"
  // a landed branch ended by itself (server/branch-ende.ts): `repo`, `branch`, `head`, `path`, `land` ride as
  // fields; the whole record, notepad included, stands in branch-ends.jsonl and the head under refs/fleet/ended/<branch>
  | "branch_ended"
  // a test instance ended with its branch, or because its worktree was shelved (server.ts#stopTestinstanz): `path`
  | "testinstanz_ended"
  // a round's instance was built anew, set up again or ended (server/runde.ts#tickRounds): the detail is its line
  | "testinstanz_round";
// `fields` — machine-readable columns for the rows that need them, beside (not instead of) the
// prose `detail` every other event uses. Identity keys are RESERVED: a caller cannot
// overwrite what row this is, which is why they are filtered rather than merely documented.
const AUDIT_RESERVED = new Set(["ts", "event", "slot", "detail", "actor"]);
export const auditActorScope = new AsyncLocalStorage<AuditActor>();
export function withAuditActor<T>(actor: AuditActor, fn: () => T): T {
  return auditActorScope.run(actor, fn);
}
export function audit(event: AuditEvent, slot?: number, detail?: string,
  fields?: Record<string, string | number | boolean>): void {
  appendEvent(AUDIT_FILE, {
    ts: Date.now(), event, actor: auditActorScope.getStore() ?? { kind: "unknown", why: "no-credential" },
    ...(slot !== undefined ? { slot } : {}),
    ...(detail !== undefined ? { detail } : {}),
    ...(fields ? Object.fromEntries(Object.entries(fields).filter(([k]) => !AUDIT_RESERVED.has(k))) : {}),
  });
}
