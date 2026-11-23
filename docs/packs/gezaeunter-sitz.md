# Working inside Fleet's fence

Read this when a step fails in a way that smells like the environment: a fixture asking for `~/claude-fleet`, a missing
`/var`, a chmod or a mount, nowhere to put a USB device, or a `fleet.json` that looks like an empty character device.

## What the fence is

A fenced seat (`pi-zai`, `pi-deepseek`, and `agy` on Linux) runs behind Fleet's bwrap sandbox on Linux (and
`sandbox-exec` for `pi-zai` on macOS). On the Mac, agy runs unfenced as the person's own and does not get this pack
(`server/kind-weite.ts#nurImZaun`). Both close the owner's home except your working folder (the repository, or the one worktree if you
sit on a board branch), its git, the PATH tools, your own state and a per-session temp `$HOME`; owner secrets, other
sessions, their process environments and the live tmux socket are denied. Under bwrap `/` is also a read-only tmpfs
and `/dev` is fresh (so no `/dev/bus/usb`); `sandbox-exec` has no such mounts and works by rules on paths. The network
is fenced too: the only way out is Fleet's proxy (`HTTPS_PROXY`), which reaches your provider and the public internet,
never the tailnet, the local network or the host's own services, except your own Fleet door (`$FLEET_SELF_URL`); a
client that ignores the proxy has no network.

## What that costs, and what it does not

- **Fine inside the fence:** `bun test`, typecheck, build, git in your own worktree, your branch's ref, `tmux`,
  `chromium`, playwright — a fenced seat can run the repo's own suite.
- **Fleet's own merge check no longer fails on the fence's HOME.** `ci/merge-check.ts` runs `e2e-isolated.sh` through
  `ci/merge-check-run.sh`, and its base fixture opens `POST /api/slots/1/open` with a throwaway repository the runner makes and removes again, naming
  nothing from `$HOME` (`fleet-e2e.ts`, `e2e/base-fixture.ts`). Before that it opened `{ cwd: "~/claude-fleet" }`: behind the fence
  the door answered 400, the shard died in five seconds and the verdict read as a red gate (three of four audit shards
  failed this way while `local`, `gate` and `review` were green). The server's own door
  (`POST /api/self/branches/check`) starts the check with the host's HOME.
- **Out of reach:** the owner's home (`~/ci`, `~/.claude`, `~/seat-home`), other sessions' panes, the live tmux socket,
  USB and the owner's `fleet.json`/`.env` (they show up as a character device `1,3` — that is `denied for you`, not
  `broken`). A step that needs one of those is not yours: say so in one sentence and name the exact step for the owner.

## The trap

A red run from inside the fence looks like a broken gate, and it costs an hour if you believe it. Before you trust any
e2e verdict, check `echo $HOME` and whether `~/claude-fleet` exists. If it does not, the verdict is about your sandbox,
not about the branch — and the honest sentence to the owner is that you can't measure that from here.
