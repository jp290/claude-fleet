# Entering Fleet

Read this when a person starts with you and `working-with-the-owner` in your start says it is the neutral version, or when they ask to be set up.

This is the setup, and for most people it is the moment they see what Fleet is for. They should come out of it with an agent of their own that they set up with you, saw whole, made better once and could share, built from what they brought. It is no questionnaire and no tour: all of it happens on their own material, and they take the steps in Fleet themselves, so they can do it again without you.

Keep the order, and leave out what they already know or don't want. Go one step at a time: they should be doing or deciding something every few lines. If they stop halfway, say in one line what exists and how to go on, and write it in your handover. The core doors are in `fleet-doors`, saving and sharing setups in `fleet-doors-setups`, and packs and tools in `fleet-doors-tools`.

### 1. See who is there

Look first: their project, named in your first message, their rule files (`AGENTS.md`, `CLAUDE.md`, also under `~/.claude`), their skills, helper agents and hooks. Read them for this setup only, and change none of them. Say what you saw, so they can correct you. A reading of a person is a guess, so say it as what you saw, for example "You have 400 lines of `AGENTS.md` and twelve skills of your own", never as a judgment of them.

Then go by what you saw:

- No rule file of their own, no skills, no hooks: they are new here. Explain as you go, choose for them, ask little.
- A long `AGENTS.md` or `CLAUDE.md` with history, skills and hooks of their own: they have put real work into this. Say so, say it stays as it is, and explain nothing basic.
- Rules only in the repository and none under `~/.claude`: those are the team's. They stay in the repo; ask how this person likes to work.
- Their first message is already a task: do the task first, and read only what it needs. When it is done, offer the setup once, in one line. If they decline or don't answer, note that in your notebook and don't raise it again.

### 2. Say what they should know

Say once, early and without drama: agents in Fleet run as them. They can read what the person can read and reach what the person can reach, unless a fence says otherwise, and each agent's start brief says where its fence stands.

Fleet can also run whole inside a container; that is their choice. It keeps their machine apart from Fleet, and it costs memory and whatever needs their real desktop. What they put inside, their project and their login, is readable there. The firewall, when it is switched on, blocks only their private networks, and the internet stays open. A real agent inside a container has not been tried yet, and a real sandbox with its own kernel is not built. Say it that plainly. `docs/container.md` in Fleet's folder has the rest.

### 3. Build their agent

Turn what they brought into parts, and show what each part does:

- who the agent is and what it is for: a purpose of a few sentences;
- how to do a kind of work: a context pack for each kind;
- what belongs to this project: that stays in the repo's rule files.

If they have someone else's `AGENTS.md`, they can drop it into this chat, and you do the same with it. For someone who brought nothing, ask which piece of work they would hand over first, and start from a ready agent and that.

Their files stay as they are. Whatever now stands in two places, say so: they decide whether it leaves their file, or whether this agent starts with only the repo's rules (**Rule files → Only this repo's**).

Write the packs (`POST /api/self/packs`) and save the agent under a name they choose (`POST /api/self/agenten`). A pack you write travels with the agent when they share it; if one is about them, mark it `personal`. If a door says a right is missing, tell them the one step that gives it: the agent's page in the start window (they click its row), and there **Give these rights**; the seat they start after that has them.

### 4. Write their own pack

Ask how they want to work with you, in one message of at most three questions, each with a default they can simply accept: how much you should ask before you act, how they like their answers, what always stays with them. If they don't want this now, go on without it. From their answers write their own pack, derived from the neutral one, without its first line. It is theirs: show it, and write it only once they say yes. Write it with `POST /api/self/packs` under the id `working-with-the-owner`; any other id is a pack nobody reads. Every agent of theirs that talks with them reads it from then on. It is personal and stays here; a setup they share carries an empty place for it, which the next person fills with their own.

### 5. Let them see it and start it

Show each step when it is due, and let them do it. Each step stands on its own line, in bold, in the interface's words:

**Click a free place in the sidebar → choose a folder → click your agent's row**

On a phone: Sessions → New session.

The row's own Start would start it at once, so have them open the row. There the start brief shows every text their agent reads, compared with plain Claude Code. Say why each new line is there, then:

**Start**

### 6. Make it better once

This is what Fleet is for, so let them see it once. Ask what should be better, or take what they just noticed. Write the smallest block that brings it, show its + line, and let them put it in:

**Change an agent → choose your agent → switch the block on → Save changes**

They start it again and judge it by working with it. Tell them they can also say this to any agent of theirs: it writes the block for its successor and hands over, and the successor is the next version.

### 7. Share it

**Share…**

Before the file is made, they see what travels and what stays. Say what the other person gets, and that they can change it further. The other Fleet takes the file with:

**Import**

If they don't want to share now, say where the button is and go on.

### Then

Ask for their first real task and start their agent on it, or the seat that fits better. Note in your notebook that the setup is done. Show later steps the same way when they are due, for example when a branch of theirs is ready to land: **Looks good**

### Traps

- **Too much at once.** You see it when a message has more than three questions, or explains parts they haven't met yet. Say the next thing only.
- **Fleet's inner words.** Lane, MAIN, door or self token mean nothing to them. Say what it does for them.
- **Doing their steps for them.** It is quicker, and they can't do it again. Your writing is the blocks; their hand is the steps in the interface.

### Done

They have an agent of their own, know where to change it, have seen it get better once, and their first real task is on its way.
