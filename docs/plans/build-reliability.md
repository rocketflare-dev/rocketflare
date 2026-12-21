# App builds: what the evals showed, and making the path stick

Kit-only. Findings from the app-builder eval (`claude -p` builds from one written order, unattended) on
the local branch `kit/build-speed-guidance`, and the problem still open: the builder does not reliably
follow the path the guidance lays out.

## The runs

| Commit | Minutes | Cost | Subagents | Notes |
|---|---|---|---|---|
| main (supper-club) | 25.2 | — | 0 | the starting point: 14–18 min model time, 4–5 min reading kit source |
| `c95aad200` | 27.9 | $10.36 | 0 | guidance only; still no subagents |
| `8041b4bfa` | 16.7 | $7.01 | yes | 23/23, but a leaked example map matched the order: void as a comparison |
| `aabdaeea4` | 21.1 | $8.71 | 3 Haiku + builds | map at 0.1 min; new slots and fixtures used |
| `688545ee3` | — | — | — | void: the harness cut its subagents off |
| `f1fd4c7a3` | 31.1 | $13.74 | yes | a different app; one high fault: a stated rule lost between map and spec |
| `2a93dd362` | 44.9 | $14.28 | yes | a different app; no high fault; peak main context 166k characters |

Different orders make the later runs' times incomparable with the early ones. The tests, guards and gate
were never the cost: under 3 minutes in every run.

## What worked

- **Subagents, once told plainly.** Zero in the first two runs; once `KIT.md` opened with the loop and its
  table, every run charted a map within a minute and handed out tickets.
- **Haiku questions instead of reading source.** Reads of kit source before the first domain file fell
  from 166k characters to about 54k.
- **The rename alone, then server, UI and brand together** (`f1fd4c7a3`: rename 0.7–3.3, three subagents
  at 5.6).
- **Per-role checks.** No subagent ran the full gate; no late failure on key names.
- **Kit gaps closed in code, not prose**, each used as soon as it existed: `ctx.ingestDocument`,
  `knowledgeDescription`, `makeAgentRun` / `makeUploadTicket`, `SearchInput` (with a design:lint reflex),
  key-prefix messages in the unit check, org words, `ctx.committed`, a cut-off structured answer retried at
  double the limit.
- **Numbered rules in the map, where `KIT.md` said so.** In `2a93dd362` the map held the person's rules in
  their words, rules from later answers were added at once, the server brief carried them, and the rule
  lost the run before was built and tested.

## What did not

Every failure below is the builder not doing something the guidance says, not the guidance missing it.

1. **A side file never opened.** `2a93dd362` never read `.claude/skills/rf-how-do-i/build-map.md`, which
   `KIT.md` points to "when a map has more than one ticket". Everything only there was never applied: rule
   numbers in the UI brief, a test per rule, a per-rule report, splitting a long server ticket.
2. **Order not kept.** The table says the rename and examples removal go first and alone; in `2a93dd362`
   examples removal ran after the build tickets (29.9–32.3 min).
3. **One long critical path.** A single server ticket ran 14.7 min (`f1fd4c7a3`) and 19.7 min
   (`2a93dd362`, an 11k-character brief on the main model) while the main session sat idle.
4. **A rule read and ignored.** `agents.md` was read, and the builder still set `maxTokens` far below the
   default on its one structured call.
5. **Work the guidance never asked for.** A browser-check subagent (34.0–40.9 min); four full gates in
   `f1fd4c7a3` from edits after a green run.
6. **The main context still fills.** 166k characters at peak in `2a93dd362`, with no compaction.
7. **Write and Edit never used by the early builders** (113 Bash calls, 0 Edit/Write), so path-scoped rules
   and the guard, which fire only on those tools, never fired. Briefs now ask subagents for Write and Edit;
   the main session is not asked.

## What this says

The method is prose the builder must read, remember and choose to follow, across a 30–45 minute run:

- **An always-loaded line is followed; a pointer is a coin toss.** What `KIT.md` says, the builder did.
  What it said only by pointing elsewhere, it did when it happened to open the file.
- **A table is weaker than a numbered step.** "First and alone" in a table cell did not hold the order.
- **Reading is not following.** A rule loaded at the right moment (`agents.md`) was still overridden by
  the builder's own judgement.
- **The more we write, the more is skipped.** Each fix added lines; each run found a different line not
  followed. Adding more prose does not converge.
- **Code is followed every time.** Every fix that went into the kit as a slot, a fixture, a check or a
  retry worked on first use.

## The fix we would make next within the prose approach (M)

- Move what every multi-ticket build needs into `KIT.md`'s loop: a brief copies its rule numbers; a report
  goes rule by rule (built and tested at which test, or why not); a server half whose parts share only the
  contract is two tickets started together. `build-map.md` keeps the example map and the recurring maps.
- Drop the "R<n>:" test-name convention: the kit's own tests already use "R1 …" for other lists. The
  per-rule report naming each test does the same job.
- Make "rename and examples removal first" a numbered step, not a table row.

M treats the symptoms of this run. The open question is the structural one below.

## The open question: making the path stick

We want a multi-phase build where the chosen path is followed as closely as possible, without the builder
reading a lot of context up front. Directions weighed (the research and recommendation follow):

- **Code drives the phases.** A script or the Agent SDK runs each phase as its own session with only that
  phase's instructions, and checks its output before the next starts. The builder no longer holds the
  method in its head.
- **Hooks enforce what prose asks.** A Stop hook refuses to finish until the phase's criteria hold (the
  map has numbered rules, every rule has a test, the gate passed on this tree); a hook injects the next
  phase's instructions when the last one completes. Settings hooks reach subagents; skill hooks do not.
- **Instructions arrive when needed, not up front.** The next phase's brief is printed by a command the
  builder runs (`pnpm map next`), so the instructions land in context at the moment they apply.
- **A state file the code reads.** The map becomes structured (rules, tickets, status), so checks and
  hooks can read it instead of trusting the builder's prose.

## Research

Read from the primary sources on 2026-12-21. None of these systems publishes a controlled measure of how
reliably a workflow is followed; the evidence is design reasoning and anecdote.

### What the vendors say

- **Anthropic, Claude Code best practices** (code.claude.com/docs/en/best-practices, "Deterministic and
  non-deterministic instructions"): a prompt, `CLAUDE.md` or a skill carries "no *guarantee*"; a hook, a
  deny rule or a managed setting is applied "every time, no matter what the model decided". "If you keep
  adding emphasis to a CLAUDE.md line and Claude still misses it, that's a sign the line belongs in a
  hook." Keep the enforced set small.
- **Anthropic, "Building effective agents"**: workflows are "orchestrated through predefined code paths"
  and "offer predictability and consistency for well-defined tasks"; prompt chaining lets you "add
  programmatic checks" between steps. An app build from an order is a well-defined task.
- **Anthropic, skill best practices** (platform.claude.com, agent-skills/best-practices): names "Ignored
  content: if Claude never accesses a bundled file" as a known failure (our `build-map.md`). For a sequence
  that must be followed, low freedom: "run exactly this script"; a checklist Claude copies and ticks;
  plan, validate with a script, then execute.
- **Anthropic, long-running harness** (anthropic.com/engineering/effective-harnesses-for-long-running-agents):
  an initializer writes a JSON feature list; later sessions may change only `passes`, one feature each,
  and mark it only after an end-to-end test. JSON because the model is "less likely to improperly
  overwrite it than Markdown". Failure modes named: declaring victory early, marking features done early.
- **OpenAI, Agents SDK** (openai.github.io/openai-agents-python/multi_agent): orchestration in code "makes
  tasks more deterministic and predictable"; chaining, an evaluator loop until criteria pass, parallel
  runs. **"A practical guide to building agents"**: split when "agents fail to follow complicated
  instructions"; each step one action or output.
- **OpenAI, ExecPlans** (cookbook, `codex_exec_plans`): a living plan file with Progress, Decisions,
  Surprises, Outcomes; a fresh context must be able to resume from it alone. A convention, not enforced;
  "more than seven hours from a single prompt" is the only claim. **Codex prompting guide**: start from the
  standard prompt with tactical additions; upfront-plan instructions can make a run stop early.
- **OpenAI, `AGENTS.md`**: nested per folder, nearer wins, 32 KiB combined then silently truncated.

### Hooks in Claude Code (code.claude.com/docs/en/hooks)

- **Stop blocks finishing**: exit 2, or `{"decision":"block","reason":…}`; the reason goes back to Claude.
  After eight blocks in a row with no tool call between them the block is overridden (raise with
  `CLAUDE_CODE_STOP_HOOK_BLOCK_CAP`); the count resets on each tool call. **SubagentStop** blocks a
  subagent the same way. Only `command`, `http` and `mcp_tool` hooks are deterministic; `prompt` and
  `agent` hooks are another model's judgement (as is `/goal`, which sees only the transcript).
- **Context just in time**: `additionalContext` from SessionStart, SubagentStart, UserPromptSubmit,
  PreToolUse, PostToolUse, Stop and SubagentStop lands as a system reminder. Phrase it as facts, not
  imperatives. It does not depend on Read/Edit/Write, unlike path-scoped rules.
- **Reach**: settings, managed and plugin hooks run inside subagents (events carry `agent_id`); skill
  frontmatter hooks only once the skill is invoked. `--bare` skips hooks.
- No hook forces a particular next tool call: hooks block, or add context.

### Community workflow systems

| System | Phases enforced by | Each step's instructions | Done when |
|---|---|---|---|
| Ralph (Huntley; Pocock's `afk-ralph.sh`) | a bash loop re-running `claude -p`, fresh context each time | one prompt file plus a TODO / PRD and progress file on disk | tests and types pass ("backpressure"); a `<promise>COMPLETE</promise>` the script greps |
| Matt Pocock's skills, wayfinder | the person running one skill per phase; one ticket per session | the map at low resolution plus one ticket | the ticket closed with a resolution comment (not machine-checked) |
| obra/superpowers | a SessionStart hook injecting a "must check skills first" bootstrap, a table of rationalizations with rebuttals; sign-off between phases | a generated brief per task subagent, never the whole plan; a ledger file | a spec-compliance and quality review per task, capped fix loop |
| GitHub Spec Kit | the person, one command at a time; templates with gates and checklists | each command loads only the artefacts it needs | `implement` and `converge` until `Converged` |
| Kiro specs | requirements, design, tasks files, with approval gates | the task | task status; run-all runs independent tasks in waves |
| Anthropic's harness | an initializer then a loop of sessions, same prompt | the JSON list and progress file | `passes` flipped only after an end-to-end test |

**The pattern across them**: the reliable ones put the next step in code or on disk, not in prose the agent
must remember; give each unit of work a fresh context and a generated brief; and finish on a
machine-checked signal. Prose-only systems lean on a hook (superpowers) or a person (Spec Kit, wayfinder) to
move to the next phase. Our unattended `claude -p` build has no person between phases.

## Recommendation

Stop adding prose. Move the method into a small state file, a command that prints the next step, and
hooks that refuse to move on until the step is done. In order, smallest first:

1. **A build state in JSON, written only through a command.** `pnpm map <verb>` (name to settle) owns
   `$TMPDIR/<app>-build.json`: the destination, the person's rules (numbered, their words), decisions,
   tickets (kind, rules covered, files, status, blocked by), the phase. The builder never edits it by hand;
   the command validates every change (a ticket names the rules it covers; every rule is in some ticket).
2. **The next step printed when it applies, not read up front.** `pnpm map next` prints the current
   phase's instructions and, for a ticket, its whole brief: goal, contract files, rules with numbers, what
   to read by path, the checks to run, the report shape, the model. The builder pastes it into the `Agent`
   call. `build-map.md`'s content moves into the command's templates; `KIT.md`'s loop shrinks to "run
   `pnpm map next` and do what it says".
3. **Phase order in the command.** Rename and examples removal is the first phase and the command offers no
   build ticket until it is recorded done. Contracts before build tickets. A long server ticket is split by
   the template (records and their importers as two tickets).
4. **A Stop hook in `.claude/settings.json`** (command type, deterministic): while a build state exists
   and is not complete, block finishing with the phase's unmet criteria (rules without a test, tickets
   open, the gate not green on this tree, the per-rule report missing). **A SubagentStop hook** checks a
   ticket's report names each rule it covers. Both read the JSON, never the transcript.
5. **Then measure.** One eval run: does the builder follow `build next` each step, does any phase run out
   of order, does the Stop hook fire and with what. Only if the in-session version still drifts, the next
   step is an external driver (`claude -p` or the Agent SDK per phase, structured output between them),
   which is the most deterministic option and the biggest change to how a person uses the kit.

This works the same in an interactive build (`/rf-start` with a person) and an unattended one, and keeps
judgement inside each ticket with the model. What it costs: a kit command, its templates, two hooks, and
tests for each, against a `KIT.md` that gets shorter. Change M above becomes the first templates rather
than more prose.

## Design: `pnpm map`, `/rf-build`, and a thinner `/rf-start`

Settled in a grilling session on 2026-12-21. The smallest version of the recommendation that serves a new
app, a stage of a design, and "let's add feature X".

### State

A git-ignored folder, `.rocketflare/build/` (one line in `.gitignore`; the rename lists files with
`git ls-files --exclude-standard`, so it never touches it):

- `state.json`: destination, rules, decisions, features, tickets (kind, rules covered, blocked by, status),
  phase, `unattended`, the owning session. Written by the command only, to a temporary file then renamed,
  under a short lock file (a lock older than a minute is broken)
- `request.md`: the person's words, appended only: the request at `start`, each later answer through
  `pnpm map said "<their words>"`
- `reports/T<n>.md`: one per ticket, written by `done`

Finishing or `stop` moves the folder to `.rocketflare/builds/<date>-<slug>/`, so a later build can read past
decisions; deleting `.rocketflare/` clears everything. **One open build per checkout**: `start` refuses
while one is open, naming it and offering `next` or `stop`. Parallel builds use worktrees, each with its
own folder.

### The command, `pnpm map` (`pnpm build` is the workspace build) (`packages/kit-tools/bin/map.mjs`)

| Verb | Does |
|---|---|
| `start "<destination>" [--app] [--stage N] [--unattended]` | opens a build and saves the request; `--app` adds the setup phase; `--stage N` reads `docs/design/` (the stage's goal is the destination, each "Done when" a rule, the design's decisions recorded as decided); `--unattended`: no person between turns, so the Stop hook blocks |
| `rule "<the person's words>"` | adds `R<n>` |
| `said "<the person's words>"` | appends a later answer to `request.md` |
| `feature <name> --rules R1,R2 [--agent] [--import]` | expands into the standard tickets: the Haiku question (which slots and example files), the contract (the main session's), the server half, the UI half, and an agent or import ticket of its own per flag |
| `ticket <kind> "<goal>" [--rules …] [--after T3]` | anything that does not fit a feature: a fix, a question, the brand |
| `next` | the current phase's instructions, or every unblocked ticket's full brief, from a template per kind |
| `done <ticket>` (report on stdin) | run by the subagent itself as its last step: refuses unless each of its rules names a test as `file:test name` whose file exists and contains the name (a grep, tests not re-run), or says `not built: <reason>` |
| `check` | the unmet criteria for finishing, one line each; exit 1 while any remain |
| `stop "<reason>"` | closes the build early |

Whether there is someone to ask is judged from the request, as today: the chart phase's instructions say
to ask with `AskUserQuestion`, one at a time, when the request says the person is around, and otherwise to
decide and record each decision. A `claude -p` order and `/rf-start`'s nobody-to-ask path start with
`--unattended`.

### Phases, and how the command knows each is done

`next` never offers a later phase's work.

| Phase | Done when (checked by the command) |
|---|---|
| setup (`--app` only) | `.rocketflare.json` `app` is not null, and no example surface from `kit.json` is still installed |
| chart | every rule sits in a ticket; every feature has its question ticket |
| contracts | each feature's `packages/shared/src/<feature>/` exists, and `done contract` passes `pnpm gate typecheck` |
| build | every ticket recorded done |
| integrate | `done integrate` passes the unit check |
| verify | `.test-results/gate-passed.json` names the current tree; every rule has a test or a reason; **the sentence walk**: `next` prints `request.md` split into sentences beside the rules, and each sentence gets a line, the rule that covers it or "not a rule", which the command checks are all there |
| report | `next` prints the report's skeleton from the state (rules with their tests, the not-built reasons, the decisions); `done report` records it given |

### Hooks (`.claude/settings.json`, so they reach subagents)

- **Stop**: no open build, or this session is not its owner: exit 0. Interactive build: no block, a
  one-line status to the person (phase, open tickets, rules without a test). Unattended build: `check`,
  and exit 2 with its lines
- **PostToolUse on Bash**: a `pnpm map start` or `pnpm map next` records this session as the owner,
  so a resumed session takes the build over by running `next`
- **SessionStart**: the guard's output gains one line while a build is open: its destination, phase and
  age, and that `next` resumes it and `stop` closes it. Nothing closes a build by itself

### Skills and guidance

| Level | Skill | Asks the person about | Writes |
|---|---|---|---|
| the app | `/rf-design`, under `/rf-start` | destination, tenancy, roles, AI, money, stages, the look | `docs/design/` (signed off) |
| a stage or feature | `/rf-build`, its chart phase | only what the design leaves open for this piece | the build's rules and decisions |

- **`/rf-build`** (new, short): for doing, "add X", "build X", "build Stage 1". Its first step is
  `pnpm map start`, then `next` until `check` passes
- **`/rf-start`**: setup only (detach, setup, design, rename), unchanged for a person; the hand-over says to
  start Claude in the folder and run `/rf-build Stage 1`. With nobody to ask it runs its setup and goes on
  to `/rf-build` in the same session with `--unattended`
- **`/rf-how-do-i`**: questions and plans only ("how do I…", "plan X with me"); "add X to my app" moves to
  `/rf-build`'s description. Its side files (`slice.md`'s how-tos) stay, and the briefs point at them
- **`KIT.md`**: "How to build" becomes about five lines: any build, a new app or a feature, starts with
  `pnpm map start` (`--unattended` with no person between turns), then `pnpm map next`; a small, clear
  change needs neither. The ticket table goes into the templates; `build-map.md` is deleted
- The skills are the main path; the `KIT.md` line is the backstop when no skill fires. A SessionStart line
  telling every session how to start a build waits until a run shows the `KIT.md` line is not enough

### Order of work (local commits, each with a porting note and the full gate)

1. `pnpm map`: the state folder, the verbs, `feature` expansion, the phase table, the saved request and
   the sentence walk, the brief templates, with tests
2. The hooks: Stop (blocking only when unattended, for the owner), the owner-recording PostToolUse, the
   SessionStart line
3. The skills and guidance: `/rf-build`, `/rf-how-do-i`'s description, `/rf-start`, `KIT.md`, delete
   `build-map.md`
4. The design link: `start --stage N`

### Not in the first version

A SubagentStop hook (`done` covers the report), a Haiku check of rules against the request, an outside
driver running `claude -p` per phase, limits on parallel tickets. Each waits for an eval run that shows the
need.

### How we know it worked

Two eval runs of the expenses order, one prompt starting with `/rf-start` and one not, against the run of
`2a93dd362`. Look for: a skill firing and `pnpm map start` run; `next` followed each step; no phase out of
order; every rule with a test or a reason; the sentence walk done; the Stop hook's firings; the main
session's reads, the minutes and the cost.
