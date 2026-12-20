---
paths:
  - "**/KIT.md"
  - "**/CLAUDE.md"
  - "**/README.md"
  - .claude/rules/**/*.md
  - .claude/skills/**/*.md
  - docs/**/*.md
  - SETUP.md
  - CONTRIBUTING.md
---

# Writing the kit's guidance

Kit-only. Every line an agent loads costs each session that loads it, so a fact is written once, where its
reader is when they need it.

## Who reads what

| File | Reader | Loads | Holds | Never holds |
|---|---|---|---|---|
| root `KIT.md` | builder | every session | where code goes, the commands, the non-negotiables, which skill starts which job | how a subsystem works, a procedure, one folder's facts |
| a folder's `KIT.md` | builder | with a file in that folder | what the folder holds, its own traps | a rule that applies outside it |
| `.claude/rules/kit/*.md` | builder | with a file its `paths:` match | "do X, never Y, because Z breaks", a line each | how the kit implements it, a long procedure, operator text |
| a package's `README.md`, its area guides | someone editing the package | with a file of that package | what it promises, where a new thing goes, the traps inside | a rule app code must follow: the builder never loads it |
| `rf-*` `SKILL.md` | builder on one job | when run | the steps in order, each stop for a person's yes, the commands | look-up tables, background, what a rule already loads |
| a skill's side file | builder, mid-job | when the skill says so | look-up text for that job | anything every run needs |
| `SETUP.md`, `docs/DEPLOY.md`, `docs/RLS.md` | a person operating the app | never by itself | accounts, secrets, cost, incidents | rules for writing code |
| `docs/CONCEPTS.md` | builder asking "does this exist?" | when pointed to | an index: what exists, where the detail is, known gaps | rules, procedures, var lists |
| `kit-maintainer.md` | maintainer | every session here | what must be known before any kit edit | commands with their flags |
| `CONTRIBUTING.md`, `docs/upgrades/`, `docs/plans/` | maintainer | never by itself | the procedures, the notes, plans not yet done | anything an app needs |

A `CLAUDE.md` beside a `KIT.md` is the stub a copy starts with: the `@KIT.md` import and the ownership
comment, nothing else. A new folder's guidance is a `KIT.md` and a copy of a stub.

## What to write

- **Only what helps an agent act and the code does not show.** Present tense: no history, past decisions,
  issue numbers, dated measurements or plans
- **Say it once, and point to it elsewhere.** A repeat stays only when its reader would not have the other
  copy loaded at that moment and getting it wrong does real harm: lost data, a leak between organisations,
  weaker sign-in, money, a broken deploy
- Where a rule and a package README both load, the rule holds the rule, and the README only what is inside
  the package
- Plain words, short sentences. Say what breaks, not that something is important
- Aim for 8 KB in a rule or an area guide, 200 lines in the root `KIT.md`, 500 in a `SKILL.md`, 32 KB in
  `docs/CONCEPTS.md`. When one grows past it, move or cut something before you add
- In `docs/CONCEPTS.md` the section numbers, and the titles in quotes, stay: code and messages cite them

## What breaks

- **A shipped file never cites a kit-only one.** The list is `kitOnly` in `packages/kit-tools/kit.json`
- A rule's `paths:` use only `*` and `**`: brackets do not mean what they do in a shell. Each must match a
  file here, and a pattern that stops matching fails nothing else: the rule just stops loading
- Before you cut a line, find where its fact survives, and add it there first when it does not
- A file you move: search its old path in code, tests, skills and workflows
- **No test asserts the wording of guidance**, only its paths, commands and flags
- Then run `node .claude/skills/rf-agent-docs/check.mjs` and `pnpm test kit-only`
