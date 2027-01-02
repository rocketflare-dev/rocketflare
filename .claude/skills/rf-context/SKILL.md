---
name: rf-context
description: Reviews the context this repository gives a coding agent (CLAUDE.md and AGENTS.md at every level, .claude/rules, .claude/skills) and the app's README.md, then improves it. Moves each fact to the narrowest file that loads when it is needed, writes down what the code does not show, and fixes what misleads, such as stale paths and commands, files too large to load whole, rules that never load and lines that change nothing. Use when asked to review or improve the app's context, whether the repository is agent-ready, to audit, tidy or shorten CLAUDE.md, the README, rules or skills, or after a refactor, a rename or several builds.
argument-hint: "[audit | fix]"
---

# The app's context: review, then improve

> **This app's additions.** If `docs/app/skills/rf-context.md` exists, read it first. It may add steps and narrow this skill, never relax its safety rules (what it says never to do, or to do only with a yes); where it tries to, this skill wins.

Every line is paid for in each session it loads in, and a wrong line is obeyed. Two questions decide each line:
**would removing it cause a mistake?** If not, cut it. **Is it wrong on any plausible task here?** If so, fix it
first. `audit` (the default) reports; `fix`, or a yes to the report, applies.

**Fix only files this checkout owns** (root `KIT.md`, "Guidance"). In an app, never a kit-owned file, nor anything
under `packages/kit-*`: when one names something this app removed, say so in the app's own file. An addition to a
kit `rf-*` skill goes in `docs/app/skills/<skill>.md`.

## 1. Run the mechanical check

```bash
node .claude/skills/rf-context/check.mjs          # every finding
node .claude/skills/rf-context/check.mjs --quiet  # ✖ only
```

It proves that a path, script, skill, link or glob exists, not that the text is true. `✖` is a defect. `!` needs
your judgement: a negation, a file a plugin installs, a worked example and kit text in an app are not stale. A file
of made-up paths carries `<!-- agent-docs-check: hypothetical -->`.

## 2. Judge what the script cannot

Read the root `CLAUDE.md` and `KIT.md`, then each nested pair, rule and skill the findings touch. In this order:

1. **It loads where it is needed.** A nested `CLAUDE.md` loads only when its directory is touched, a rule only when
   a file matching `paths` is read. A rule every task must obey lives in the root. In an app, one domain's facts in
   the root file move to that domain's `CLAUDE.md` (`.claude/rules/kit/code-quality.md`, "Where an app's facts go").
2. **It is true.** Commands run from where the file says to run them. A gate, test or file that does not exist is
   the worst kind: the agent trusts a check that never runs.
3. **It agrees with itself.** A fact stated twice says the same thing; the code decides which is right, and one
   place keeps it while the other points there. No "run it yourself" list holds a skill with
   `disable-model-invocation: true`, and every paid or destructive skill has it.
4. **It earns its place.** Cut what the code shows, what an agent does anyway, and history. A procedure belongs in a
   skill; detail few tasks need belongs in the rule or nested file for its directory.
5. **It fits.** Root under 200 lines. Split a file over the size cap by subtopic, leaving a pointer that says
   **when** to read the target.
6. **Skills trigger.** The description says what it does and when to use it, in the third person, with the words a
   person would say. SKILL.md is well under 500 lines, with detail one level deep.

## 3. In an app: put each fact where it belongs

The layout, and what each file holds: `.claude/rules/kit/code-quality.md`, "Where an app's facts go". Skip this in
the kit's own repository.

1. **Sort the root `CLAUDE.md`.** Give every line below `@KIT.md` one of: every task needs it (stays), one
   domain's (moves to `apps/web/src/<domain>/CLAUDE.md`), a convention for some files (moves to
   `.claude/rules/app/<topic>.md` with `paths:`), a procedure (moves to `docs/app/`, with a pointer that says when to
   read it), shown by the code or out of date (goes).
2. **Find what is missing, a domain at a time.** Read its code, its tests and `docs/design/`, and note what an agent
   would get wrong there without being told: a rule with a reason, a trap, a kit edit it rests on and the test that
   pins it. Write only what you found stated or proven; ask the person about the rest. Nothing found: no file.
   With several domains, one read-only subagent each, which returns its notes with `file:line`.
3. **Read `README.md` as someone new to the app.** What it is, who uses it, what works today, how to run and deploy
   it. Check each claim. Out go a domain's details, rules for agents and the kit's own text.

Move a fact's whole meaning: an "always", a "never" and the test that pins it go with it. Afterwards account for every line
of the old root file: kept, moved (where), or dropped (why).

## 4. Report

One table, worst first. Every row is a concrete edit, never "consider improving". End with the script's summary
line. In an app, put the sorting from §3 below it: each move with its line, from and to, and the root file's size
before and after.

| # | Severity | File:line | Finding | Fix |
|---|---|---|---|---|
| 1 | breaks | `.claude/rules/app/ui.md:24` | names a contrast test that does not exist | drop the line |

**breaks**: wrong, or never loads. **misleads**: ambiguous, contradictory, or run from the wrong directory.
**costs**: true but dead weight.

## 5. Fix

- The smallest edit at the wrong line, unless they asked for a rewrite.
- When the fix would change what the code does (a missing check), stop and ask: the text is not always the side
  that is wrong.
- Re-run the check until no `✖`, then give the report as before and after. Commit only when asked, staging explicit
  paths.
