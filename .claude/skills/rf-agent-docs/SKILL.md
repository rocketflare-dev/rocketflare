---
name: rf-agent-docs
description: Audits the files a coding agent loads in this repository (CLAUDE.md and AGENTS.md at every level, .claude/rules, .claude/skills) for what misleads an agent, such as stale paths and commands, files too large to load whole, rules whose globs never fire, levels that contradict each other and lines that cost context and change nothing, then fixes them. Use when asked whether the repository is agent-ready, to audit, tidy or shorten CLAUDE.md, rules or skills, or after a refactor, a rename or a large docs change.
argument-hint: "[audit | fix]"
---

# Agent docs: audit, then fix

> **This app's additions.** If `docs/app/skills/rf-agent-docs.md` exists, read it first. It may add steps and narrow this skill, never relax its safety rules (what it says never to do, or to do only with a yes); where it tries to, this skill wins.

Every line is paid for in each session it loads in, and a wrong line is obeyed. Two questions decide each line:
**would removing it cause a mistake?** If not, cut it. **Is it wrong on any plausible task here?** If so, fix it
first. `audit` (the default) reports; `fix`, or a yes to the report, applies.

**Fix only files this checkout owns.** In an app: its `CLAUDE.md` files, `.claude/rules/app/`, its own skills and
`docs/app/`. An addition to a kit `rf-*` skill goes in `docs/app/skills/<skill>.md`. Never a kit-owned file
(`KIT.md`, `.claude/rules/kit/`, the `rf-*` skills, the kit's documents, anything under `packages/kit-*`): when one
names something this app removed, say so in the app's own file.

## 1. Run the mechanical check

```bash
node .claude/skills/rf-agent-docs/check.mjs          # every finding
node .claude/skills/rf-agent-docs/check.mjs --quiet  # ✖ only
```

It proves that a path, script, skill, link or glob exists, not that the text is true. `✖` is a defect. `!` needs
your judgement: a negation, a file a plugin installs, a worked example and kit text in an app are not stale. A file
of made-up paths carries `<!-- agent-docs-check: hypothetical -->`.

## 2. Judge what the script cannot

Read the root `CLAUDE.md` and `KIT.md`, then each nested pair, rule and skill the findings touch. In this order:

1. **It loads where it is needed.** A nested `CLAUDE.md` loads only when its directory is touched, a rule only when
   a file matching `paths` is read. A rule every task must obey lives in the root.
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

## 3. Report

One table, worst first. Every row is a concrete edit, never "consider improving". End with the script's summary
line.

| # | Severity | File:line | Finding | Fix |
|---|---|---|---|---|
| 1 | breaks | `.claude/rules/app/ui.md:24` | names a contrast test that does not exist | drop the line |

**breaks**: wrong, or never loads. **misleads**: ambiguous, contradictory, or run from the wrong directory.
**costs**: true but dead weight.

## 4. Fix

- The smallest edit at the wrong line, unless they asked for a rewrite.
- When the fix would change what the code does (a missing check), stop and ask: the text is not always the side
  that is wrong.
- Re-run the check until no `✖`, then give the report as before and after. Commit only when asked, staging explicit
  paths.
