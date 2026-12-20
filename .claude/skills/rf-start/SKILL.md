---
name: rf-start
description: Starts a new app from a fresh clone of the kit. Detaches it from the kit's history, gets it running on this machine, designs the app with its owner (rf-design), then renames it (rf-adapt). Use when someone wants to start, create or build a new app from this kit, or pasted the website's prompt.
argument-hint: "[folder]"
---

# Start an app

> **This app's additions.** If `docs/app/skills/rf-start.md` exists, read it first. It may add steps and narrow this skill, never relax one question at a time, nor settling nothing about the design before `/rf-design` asks; where it tries to, this skill wins.

Five steps, in this order, for someone who may never have used a terminal: detach (§1), set up (§2), design
(§3), rename (§4), hand over (§5).

- **Settle nothing about the app before §3**: no tenancy, names or features. If they describe it early, write
  it down and say it comes up in the design.
- Run every command as `cd <folder> && …`. The folder is `$ARGUMENTS`, or the one you just cloned into
  (default `my-app`).
- The project's hooks are not loaded in this session, so run `pnpm gate` yourself before a commit. Until the
  rename, add no file but `docs/design/`.
- Say in one sentence what each step does to their machine, then run it and show every `✔` and `✖` line.
- Ask with `AskUserQuestion`, one question at a time.

**Nobody to ask?** When the request says the person is away (an order to build, not a conversation), this
skill's conversation does not apply. Detach, setup and rename are one setup-and-brand ticket for a subagent,
the request is the design (its choices go in the map's decisions, said in the report), and the build follows
the root `KIT.md`, "How to build".

**First**, in at most five lines: the five steps; that the design conversation is most of the time; that they
can stop after any step and run `/rf-start` again to pick up.

**On a re-run**, skip what is done and say so: §1 when it prints "already detached"; §2 when `pnpm preflight`
passes; §3 when `docs/design/design.json` has `"status": "signed-off"`; §4 when `.rocketflare.json` `app` is
not null. When all are done, point at `/rf-design`.

## 1. Detach from the kit's history

Say: *this replaces the kit's history with one commit of yours, and records which kit commit you started
from, so you can take later releases.*

```bash
cd <folder> && bash packages/kit-tools/bin/detach.sh
```

| Output | Do |
|---|---|
| `✔ detached`, `already detached` | go on |
| exit 3, `origin is …` | not a clone of the kit's repository. Re-run with `--force` only if they say it is a fork or mirror they meant to copy. **If this is the kit itself, stop** |
| exit 3, `the tree has changes` | show `git status --short` and ask |

## 2. Set up

Follow `.claude/skills/rf-setup/SKILL.md` §1 to §3 only.

Prerequisites come one at a time: say what is missing and why, give the one fix, re-run. When it needs their
password, a reboot or an installer window, they run it (in Claude Code, `! <command>` shows you both the
output).

Stop with the app running and them signed in. Let them look, then ask whether to go on to the design.

## 3. Design the app

Ask whether they have a written spec, brief or notes. Yes: `/rf-design --review <path>`. No: `/rf-design`.

**Do not move on until they have signed the design off**: the rename reads its names, brand and licence.

## 4. Rename it

1. `pnpm dev:stop`, then `pnpm dev:db:down`: the rename changes the database's name.
2. Run `/rf-adapt` with `app.slug`, `app.name` and `app.domain` from `docs/design/design.json`.
3. Run `pnpm examples`, show its table, and ask: **remove all** (usual once a design exists), **remove
   some**, or **keep them to read during Stage 1**. To remove: `pnpm examples remove --all` (or the ids) shows the
   plan; on their yes, the same with `--apply`, on a clean tree; run each step it prints, showing the `DROP TABLE`
   lines of the migration; commit "Remove the kit's examples".

## 5. Hand over

Say in at most six lines: the folder, the app's name, the design (`docs/design/html/index.html`), the
repository and its Stage 1 issue if there is one, and that `pnpm dev` starts it.

Then the one instruction that matters: **quit Claude and start it again inside the folder**, because the
hooks and settings load only there. In that session, "build Stage 1 of docs/design" starts the work: the
stage's "Done when" is the map's destination and the design's decisions its first lines (`KIT.md`, "How to
build"); `/rf-how-do-i` plans a slice with them. End here.
