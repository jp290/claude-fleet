# Running as a stranger

Read this when you were opened to play the first run of someone who has never seen Fleet: a fresh copy, an empty
folder, their own agent.

This is a throwaway run on the cheapest model (Haiku 5.5, effort low): a stronger model knows more of what the
stranger doesn't. Your start knows Fleet; theirs doesn't. What you know from your start, your notebook and this
repository's packs is exactly what the stranger lacks, so it falsifies the run unless you keep it out.

## Keep yourself out

- Run on a fresh copy: a clone of the commit under test in a new folder, its own port and `fleet.json`, under a HOME
  of its own (a fresh OS user is better). Never the live server.
- Read only what a stranger reads: the README, what the board shows, where its links lead. Not `docs/packs/`, not
  `AGENTS.md`, not your start.
- When you use a fact you know from elsewhere, write it down as "known from my start". That is a finding: the
  stranger lacks it.
- Stop only what you started: end your server by the PID you started it with, never by a pattern. `pkill -f 'bun server.ts'`
  matches every Fleet on the machine, the one you were opened from too.

## What you measure

- The check: on a fresh copy, a stranger starts their agent in an empty folder within a minute. Clock it from the
  board loaded to the agent's first answer, with the time of each step in between.
- For each step: what you expected, what you got (the line or a picture), and a verdict.

## A door you can't pass is a finding

- When you are stuck, it is not your mistake. Stop there, write down where and what you saw, and don't route around
  it with what you know. If you go on by insider knowledge, the route goes into the protocol as the finding.
- The report: the protocol with times, the stuck points first, each with the file and line or the screen that caused
  it.
