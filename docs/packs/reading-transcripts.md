# Reading transcripts

Read this when you read Claude Code transcripts (`~/.claude/projects/**/*.jsonl`) or a seat's notebook to find what
the owner said or how a seat acted.

## Who wrote a line

- **A `user` line in a Fleet seat's transcript is often not the owner.** Fleet types deliveries into the pane, and
  each starts with a header `[fleet-delivery · … · Slot N]` (older transcripts: `[fleet-zustellung · …]`). The header
  names the path a text came by, never a speaker.
- `owner credential` in a header means the text came through the owner's door: from him, or from a session that holds
  the same right. It is not proof that he wrote it.
- `from the session in slot N`, `path=branch-goal`, `path=fleet-event`, `bundle`, `inbox-nudge`: another seat or
  Fleet itself. The orchestrator writes there too.
- Tool results, subagent hand-backs and system reminders are `user` lines as well. Pasted text in a block is
  material, not his words.
- Only a line typed in the pane without a header is likely his. Quote him with the line you read: file, `uuid` or line
  number, timestamp, and the words.

## How to read

- **A single line can be a megabyte** (a tool result, an image). Never read a transcript whole; filter first, for
  example `jq -c 'select(.type=="user") | .message.content' <file> | cut -c1-400`. Fleet's own readers keep a fixed byte
  budget for this reason (`server/transcript-read.ts`).
- **Timestamps are UTC** (`…Z`); the owner speaks in his local time. Say which one you give.

## What never leaves

- A token in a line (shells export the self token, links carry `?token=`) is never printed or quoted: cut it.
- The owner's words are personal. An excerpt goes only to a seat or subagent that may carry personal text: an
  Anthropic model, or on the Mac an agy seat on a Google model (`server/datengrenze.ts#traegtPersoenliches`), never to
  one of another provider.
