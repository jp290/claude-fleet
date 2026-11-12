# Working inside Fleet's fence

Read this when a step fails in a way that smells like the environment: a fixture asking for `~/claude-fleet`, a missing
`/var`, a chmod or a mount, nowhere to put a USB device, or a `fleet.json` that looks like an empty character device.

## What the fence is

A pi seat (`pi-zai`, `pi-deepseek`) runs behind bwrap — owner decision 2026-10-26: the base configuration stays the
bwrap sandbox. Inside it: `/` is a read-only tmpfs, `/dev` is fresh (so no `/dev/bus/usb`), `$HOME` is a per-session
temp dir, and the only writable bind is the repository — or the one worktree, if you sit on a board branch. Owner
secrets, other sessions, their process environments and the live tmux socket are denied; the network is open.

## What that costs, and what it does not

- **Fine inside the fence:** `bun test`, typecheck, build, git in your own worktree, your branch's ref, `tmux`,
  `chromium`, playwright — a fenced seat can run the repo's own suite.
- **Fleet's own merge check no longer fails on the fence's HOME.** `ci/merge-check.ts` spawns `e2e-isolated.sh`, whose
  base fixture opens `POST /api/slots/1/open` with a throwaway repository the runner makes and removes again, naming
  nothing from `$HOME` (`e2e/base-fixture.ts`). Before that it opened `{ cwd: "~/claude-fleet" }`: behind the fence
  the door answered 400, the shard died in five seconds and the verdict read as a red gate (measured 2026-10-28:
  three of four audit shards failed this way while `local`, `gate` and `review` were green). The server's own door
  (`POST /api/self/branches/check`) starts the check with the host's HOME.
- **Out of reach:** the owner's home (`~/ci`, `~/.claude`, `~/seat-home`), other sessions' panes, the live tmux socket,
  USB and the owner's `fleet.json`/`.env` (they show up as a character device `1,3` — that is `denied for you`, not
  `broken`). A step that needs one of those is not yours: say so in one sentence and name the exact step for the owner.

## The trap

A red run from inside the fence looks like a broken gate, and it costs an hour if you believe it. Before you trust any
e2e verdict, check `echo $HOME` and whether `~/claude-fleet` exists. If it does not, the verdict is about your sandbox,
not about the branch — and the honest sentence to the owner is that you can't measure that from here.
