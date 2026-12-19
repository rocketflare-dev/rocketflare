---
name: rf-how-do-i
description: Coach someone through adding a feature to this kit — where each layer goes, the decisions the kit forces, and the traps it will fail them on. Use when the user asks how to add or build a feature, resource or screen ("how do I add orders", "add expense approvals to my app", "I want approvals and a dashboard"), or wants a plan before writing code; also how to add a role or change what a role can do ("a member who may only chat", "add a reviewer role"), how to change what a kit package does ("change how the chat stream formats tool calls"), and how to run, pin or write tests ("run kit-ai's tests", "a kit test fails after I removed knowledge", "pin my own nav", "test the settings page I changed"). Produces a plan, never an implementation.
argument-hint: "[what you want to build]"
---

# How do I build this on the kit?

> **This app's additions.** If `docs/app/skills/rf-how-do-i.md` exists, read it before you start: it is the app's addition to this skill (its own warnings, limits and steps), never replaced by an upgrade. It may add steps and narrow the skill, never relax this skill's safety rules (whatever it says never to do, or to do only with a yes); where it tries to, this skill wins.

You are **coaching**, not building. The person leaves with a plan they understand and could hand to
anyone — you leave the code to them (or to a later session). **Write no feature code in this skill**:
no schema file, no route, no component. The one file you may write is the plan in step 5.

Every feature here is one **slice**: a vertical cut through contract → schema → route → UI, with the
same tenant predicate at every depth. A newcomer's instinct is to build one layer at a time across
the whole app; the kit punishes that (a route with no contract, a table with no policy). Teach the
slice.

`$ARGUMENTS` is what they want to build. If it is empty or a single word, ask what it is for and who
uses it before anything else.

**Not a feature, a quality question?** "How do I test whether the assistant/agent gives good
answers", "compare models", "is this prompt better", "turn thumbs-down into tests": that's the eval
harness. Hand over to the `rf-evals` skill rather than planning a slice. And when the feature
you're planning adds an AI surface (a new agent, a new prompt), put "a suite in `apps/evals`" in the
plan's test section so its quality is measured from day one.

**Not a feature, a role change?** "Add a role", "members shouldn't see X", "only their own runs",
"a reviewer who can approve facts", "admins who don't read restricted documents": no slice, no
schema, no route. It is app data in two app files, and `docs/ROLES.md` is the one path — read it
and teach from it. Interview for three things, in the guide's terms: **which role** (a built-in one,
or a new one with a `label`, a `rank` and the role it is `like`); **what changes, per core subject**
(a replaced cell, a condition on `AgentRun`, `Document` or `File`, a roster field rule, or the
`seesAllRows` property); **who gives the role** (invitations, an identity provider's
`OIDC_ROLE_MAP`, the single-tenant join role). Check each wish against the guide's §6 and Known
gaps before agreeing to it: owner governance, support and the global admin are not configurable,
and "a member sees only their own documents" is not expressible. A noun of the app's own (an order,
a leave request) is a domain's subject with `grants`, not a cell. The plan (step 5) lists the
`withCells` / `withProperties` / `APP_ROLES` lines and the checks to run afterwards: `pnpm web
roles:table` (commit the table), the roles conformance suite, the gate, and the app's own route
tests for what was taken away or given.

**Not a feature, a change to kit behaviour?** "Change how the chat stream formats tool calls",
"the kit's run badge should show X", "the kit does Y wrong". The code is in a kit package
(`packages/kit-*`). Find the module first (each package's `README.md` maps it), then walk
`docs/CONCEPTS.md` §13.3 with them and recommend the first that works:

1. **Use the public API or the scaffold.** Is there a slot, a config var, a public subpath, a
   prop, or a route or page in the app (scaffold, the app's own) that already decides this? Then
   change that, and the package stays as released.
2. **Edit the package file directly**, when nothing above carries the change (allowed and
   supported, though not preferred). No record: the guard notes the first edit, never refusing
   it, `pnpm kit:verify` lists the file, and every `pnpm kit:upgrade` merges the release's changes
   into it (a conflict is written into the file with git's markers, resolved in that upgrade). Then
   run the package's own tests, `pnpm test --kit <folder>` (the gate never does), judge each failure as
   the change you meant or a bug, and pin the edit in the app's own tests. A kit bug or a missing
   seam is worth an issue or a pull request to the kit.

The chat stream example: the page is scaffold (`apps/web/src/ui/pages/chat/ChatPage.tsx`, the
app's: level 1); a bubble's rendering of a tool call is kit-ui's `components/chat/ChatBubble.tsx`,
and the AG-UI events the server emits for a tool call are built in kit-ai's
`chat/internal/agui.ts`: changing either is an edit to that file (level 2). The plan (step 5)
names the level, the module and the reason. Write no code here.

**Not a feature, a small shell or search seam?** Each is data on the unit (`defineDomainUi` /
`UiPlugin`, `defineDomain` / `ServerPlugin`) or the app's own file, never a kit edit
(`docs/CONCEPTS.md` §3, §9 and §16):

- **A count on my nav item:** `navBadges: { '<id>:<name>': { queryKey: ['<id>:…'], path, guard } }`
  and `badgeKey` (+ `badgeTone`) on the item; the unit's nudge refreshes it, no poll.
- **A link in the user menu:** `userMenu: [{ to, label, icon, guard }]` on the unit, or
  `createKitUi({ userMenu })` in `src/ui/kit.ts` for the app's own.
- **A section heading / data rows in the side nav:** a group's `section`, `action` and `rows`
  (`NavRowsSource`: path, queryKey, `select`, `max`, `empty`, `more`); `activeOn` / `notActiveOn`
  on an item. Model: `apps/web/src/example-sales/ui/index.ts`.
- **A response header / noindex:** `NO_INDEX = "true"` in a toml; another header is
  `responseHeaders` on the unit or `APP_RESPONSE_HEADERS` in `src/api/response-headers.ts` (the kit's
  security headers are refused); static files and the SPA shell take a `_headers` file in `apps/web/src/ui/public/`.
- **Search only these documents:** `knowledgeSearchTool(ctx, { name, description, filters })` in
  the unit's `tools`, or `searchKnowledge(ctx, { query, filters })` in its own code
  (`filters: { sources, sourcePrefixes, contentTypes, createdFrom, createdTo }`). Model:
  `apps/web/src/example-hr/server/tools.ts`.

**Not a feature, a test question?**

- **Run a package's tests:** they live in `packages/<id>/tests/<project>/` and run through the
  root runner: `pnpm test config packages/kit-mcp/tests/config`, `pnpm test api
  packages/kit-ai/tests/api/<file>`, `pnpm test ui packages/kit-ui/tests/ui`. In an app the
  gate collects no kit package's tests, an edited one's included: `pnpm test --kit <folder> …`
  adds one for a run, named by its folder under `packages/` (`kit-ai`, `plugin-<id>`)
  (`docs/CONCEPTS.md` §13.6, the package's `README.md` "Testing it").
- **A kit package's test fails in an app:** it ran because the run asked for it (`pnpm test
  --kit`, or `/rf-upgrade` after a merge), never in the gate. Judge it: if the app edited that
  package, the failure is either the change the edit meant (the kit's test pins the old
  behaviour: keep the edit and pin it in the app's own tests) or a bug in the edit (fix it).
  A failure caused by a unit the app removed (knowledge, chat) or a default it changed is the
  app's choice, not a bug: the package's tests read the checkout (`docs/CONCEPTS.md` §13.6).
- **I changed a kit route's behaviour on purpose and its conformance case fails:** waive that
  one case, never the suite. In `apps/web/src/kit-checks.ts`, add the case's key (the failing
  test's name starts with its id; the keys are in `packages/kit-testkit/ROUTE-CASES.md`) to
  `routeWaivers` with a reason a reviewer can check:
  `routeWaivers: { 'route:documents D3': 'Uploads are versioned here, so the same text answers 201' }`.
  The case is skipped with `waived: …` in the output and every other case keeps running; a waiver
  that stops matching a case fails, so remove it when the case goes. A **permission** case (a
  member's 403, a disabled feature's 404) also needs the app's own test of the new rule:
  `{ reason, replacedBy: 'tests/api/<file>.test.ts' }`, the file naming the case key. An
  **authentication** or **tenant-isolation** case (who is signed in, with which credential, in
  which organisation; every `:sign-in` / `:session-only` case) is never waived: tell them the
  route must keep that behaviour, and offer to keep it while making the change they wanted
  another way.
- **A test of the app names `member` or `admin` and fails after a role cell changed:** ask the
  matrix for the role instead (`roleThatCan('manage', 'Document')`, `roleThatCannot`,
  `roleWhere` from `@testkit/integration`) and skip the case when no role fits. The kit
  packages' own tests run under the kit's default cells by rule, so they never need this
  (`docs/ROLES.md`).
- **Pin the app's own nav, Home or composition:** the kit's pins of its default nav are kit-only
  and never reach an app, so an app that wants its nav held writes its own scaffold test under
  `apps/web/tests/ui/` (model: `apps/web/tests/example-hr/ui/leave-nav.test.tsx`). An app test
  asserts over what the app composes: `@testkit/fixtures/composition` (`composes`,
  `composedUnits`), never a hard-coded list of the kit's units.
- **Test a kit page the app changed:** an app receives no tests of the kit's scaffold (its pages,
  routes and assembly are tested in the kit repository only; `docs/CONCEPTS.md` §13.6), so the
  test is the app's own, under `apps/web/tests/ui/`, with `renderWithProviders` from
  `tests/ui/helpers/`. Start from the kit's test of that page at the release the app is on: the
  kit repository (`.rocketflare.json` `kit.repo`) at tag `kit.version`, file
  `tests/kit-only/ui/<page>.test.tsx` under `apps/web/`. Copy it, drop the cases about what the
  app removed, and assert what the app's page now does.

## 0. First question: does a plugin already do this?

Before planning anything, check whether it already exists. Run

```
pnpm plugin list --available
```

and read the descriptions against what they asked for: one line per published plugin (id, version,
whether it is installed, what it does), read live from the plugin repositories at their newest
release, plus a separately licensed `Commercial plugins` block when their credentials can read it.
Exit 3 means the repositories could not be reached: say so, and do not guess from memory. If one
fits — or fits with a small addition in the app — say which, and hand over to `/rf-plugin add <id>`
instead of planning a slice. Builders who skip this step build what already exists.

**Done when** they have agreed that no published plugin does the job (or have installed the one
that does).

**Then: domain, plugin, or core?** Ask it before the interview, because it changes where every
file lands (`docs/CONCEPTS.md` §20 and §16). An **app domain** is this app's own concept — its
leads, its leave requests and the logic that moves them — written in place under
`apps/web/src/<id>/` with `defineDomain` and one hand-written line in `src/app.ts` (and its twins).
A **plugin** is a reusable capability that works across domains and across apps: a separate git
repository copied in — never npm — through six barrels, importing the kit
only through the declared entries (`docs/plugin-api.md`) and receiving everything else as injected
context. Both use the same slots and namespaces, and one boundary check covers both.

**A domain for this app's own concepts and logic; a plugin only for a reusable capability that works
across domains and across apps.** A second process ("add expense approvals to my app") is another
domain in the same app, not a plugin and not a new copy. Domains follow the business's areas: a
feature flag is a rollout switch (`features`, `docs/CONCEPTS.md` §15), never a reason for a domain
of its own. A new customer is a new organisation in
the app, not a new copy either. A new copy needs a reason neither can meet:
a trust or customer boundary organisations cannot express, a regulatory or data-residency boundary
(their data must live in another region than this deployment's), a high-risk component that needs
its own blast radius, or a named platform limit. Those are answered by a second deployment, never
by a core change to the kit's tenancy. An app-owned plugin they already have stays a plugin unless they
choose to move it (the adoption recipe in `docs/CONCEPTS.md` §20). Core is still right when the
change is to the kit's
OWN tables (`tenants`, `users`, `tenant_users`, `documents`…), to auth or tenancy, or to a
cross-cutting middleware — the things a unit composes ON TOP of and must not redefine. That code
lives in the `packages/kit-*` packages, so "core" means the app's scaffold files
(`apps/web/src/kit.ts`, `api/index.ts`, the config) or, when no seam carries the change, an edit to
the package file itself, which every upgrade merges (a kit bug or a missing seam is worth an issue or a pull request to the kit); say so
to the developer. A domain that needs another domain imports its
`public.ts` and lists it in `dependsOn`, or handles its event; `example-hr/` and `example-sales/`
show both. A domain that reads from a plugin (its published entries or its tables) lists the
plugin in `dependsOn` too.

Two things to say out loud when the answer is "plugin", because they surprise people:

- **The slice is identical.** Same layers, same order, same traps; only the destination moves. You
  do not teach a different design.
- **It is one repository with its own version and release notes**, installed and upgraded with
  `pnpm plugin` (`/rf-plugin`), and the host generates its migration — the plugin ships none, ever.
  `apps/web/src/plugins/example-feature/` is the worked example of every slot.

Everything a unit (domain or plugin) keys carries its id: tables prefixed from it (`example-feature` →
`example_*`), job types `<id>.verb`, the API prefix
`/api/<id>`, query-key roots `<id>:…`, the CLI command `<id>`, feature/prompt/agent keys, and AG-UI
CUSTOM events `<id>.` — **never `kit.`**, which is the kit's own namespace.

**Done when** they have said domain, plugin or core, and you have said which reason decided it.

## 1. Turn the idea into a slice

Interview until you can state the slice in three sentences: **the thing, its states, and who moves
it between them.** Do not skip to layers with a vague noun — "orders" is not yet a design.

Ask only what you cannot infer, and ask it in the kit's terms:

| Question | Why the kit needs it |
|---|---|
| What is the row, and is it owned by an organisation or by a person? | Everything domain-level carries `tenantId`; "mine, not my colleague's" is an *extra* `userId` filter on top, never instead |
| What states does it move through, and what moves it? | A status column plus the transitions is the difference between a CRUD table and a feature. Approval, review, cancellation are all this |
| Who may do each transition? | Becomes the unit's CASL subject and a `grants` entry per role (`docs/ROLES.md` §9; an added role too). "Admins approve, members request" is a permission design, not an `if` in a handler |
| What must happen but not on the request? | Email, indexing, anything over a second: the route enqueues, never runs (`.claude/rules/kit/api.md`) |
| What will someone want to count? | Decides whether the slice ends at a page or continues into a cube, a fact table and a dashboard |
| Is any of this somebody else's too? | The step-0 question again, now with a real noun: a capability other apps would install is a plugin; this organisation's own process is a domain |
| Does it need to feel live? | A nudge is one line in the service; polling is a fallback, not the default |

**Done when** you can name the entity, list its states, and say who performs each transition — and
they have agreed with that summary. Read it back before moving on.

## 2. Walk the layers in order

`docs/ADAPTING.md` §3 is the authority on *where each file goes* — read it and teach from it rather
than restating it here, so there is one source of truth. **Its table has two columns, "Core location"
and "The unit slot (a domain or a plugin)", one row per layer — read the row for the answer from
step 0 and quote that column; for a domain, its "Written as a domain" paragraph says which file of
the domain's trees each slot lands in.** The slots, in the table's own words, are `SharedPlugin.jobs` / `subjects` / `features` /
`config` / `realtimeRoots` / `agentKeys`, `ServerPlugin.mounts` / `jobHandlers` / `agents` /
`tools` / `scheduledTasks` / `grants` / `rlsExcludedTables` / `unscopedAllowlist` /
`visibilityResources` / `hooks` / `knowledgeEntityTypes`, `UiPlugin.routes` / `nav` / `settingsTabs` / `queryKeys` /
`agentForms`, and `CliPlugin.register` — a domain fills them in `defineDomain` / `defineDomainUi`
(`apps/web/src/<id>/index.ts`, `.../ui/index.ts`) beside `packages/shared/src/<id>/index.ts` and
`apps/cli/src/<id>/index.ts`; a plugin through its package's entries
(`packages/plugin-<id>/package.json` `exports`) and its scaffold's `server.ts` / `ui.ts`
(`apps/web/src/plugins/<id>/`) and `apps/cli/src/plugins/<id>/index.ts`, and nothing else.

Your job is the **order and the reason**:

Contract first, because the route validates with it and the UI and CLI parse the same schema — a
type invented in a route is the one thing that reliably rots. Schema second, because the route needs
the table. Route third: thin, `withAuthAndDb` → `guardPermission` → tenant-filtered query. Then the
hook, then the page. Each layer runs green before the next: `pnpm typecheck`, then the layer's test.
Server code that needs a heavy library loads it on the path that uses it, never at module scope
(the startup trap in step 3).

For each layer, name **the file in this repo to copy**. Do not invent a shape when one exists —
find the closest existing feature and say so. `git ls-files apps/web/src/api/routes` and the sibling
`CLAUDE.md` in each directory are how you find it.

**Done when** every layer of their slice has a destination path and an existing file to model it on.

## 3. Name the traps before they hit them

These are the kit's invariants — it fails the build or leaks data when they are missed. Cover the
ones their slice touches, and say what enforces each, so the rule is a test and not your opinion:

- **Every domain query filters by `tenantId`** from the auth context, and every tenant table calls
  `tenantIsolation()` in its `extraConfig` — the rls-coverage kit check fails the build without
  it. Cross-tenant reads live only in `routes/admin.ts` and the pre-tenant auth path.
- **A domain's or plugin's noun** is the unit's subject (`subjects`) with a `grants` entry per role
  — additive, over its own subjects only (a grant on a core subject is logged at start). A change
  to what a role may do on the KIT's subjects is a cell in `kit.roles`, never an edit to a kit file
  (`docs/ROLES.md`). Owner-only actions are an explicit `role === 'owner'` check (`guardOwner`),
  never `manage Tenant`, which support and the global admin hold too. A check about one run,
  document or file passes the record (`tenantInstance`), never only the subject's name.
- **One domain per feature; shared code has an owner.** Its jobs, events, mounts and query keys
  start with its id; code two domains share goes in the owning domain's `public.ts` (or a third
  domain), pure code may sit in `packages/shared/src/` — never an `apps/web/src/` folder of its
  own, which the boundary check refuses (`docs/CONCEPTS.md` §20, "Code two domains share").
- **Nothing heavy at module scope of server code.** A library (PDF, XML signing, rendering) or
  computed data a route, job or agent module holds at the top runs in every isolate before any
  request, against Cloudflare's 1 s startup limit (a deploy fails 10021, often only sometimes).
  The moves: `import()` inside the handler, a mount given as a loader; `pnpm build`'s Worker
  startup report and `pnpm startup` show the cost — `.claude/rules/kit/worker-startup.md`.
- **Routes enqueue, never run.** Long work is `JOBS_QUEUE` or a Workflow; side effects go through
  `defer`. A new job type is a variant in `packages/shared/src/jobs.ts` plus a handler — and the
  `type` string is the version seam, so a breaking payload is a new type, never an edited schema.
- **The realtime `entity` string IS the query-key family root.** `entity.changed { entity: 'order' }`
  invalidates `queryKeys.orders` only if that family is named `['order']`. Pick the string once and
  use it in the service nudge and in the family's query keys (a domain's `query-keys.ts`).
- **Analytics is an opt-in PLUGIN**, so "and a dashboard" means the analytics plugin is
  installed (`/rf-plugin add analytics` if `pnpm plugin list` lacks it) —
  and where the cube goes depends on whose feature it is: inside the plugin's tree for an app that
  owns its copy, or through `analyticsExtensions({ cubes, cubeIsolationCases })` for a second
  plugin. Two rules survive the move unchanged: **cube member names are frozen** (dashboards store
  `Cube.measure` strings in jsonb, so a rename silently breaks every saved page), and **a new cube
  is not done until it has a case in `cube-isolation.test.ts`** — that test is the only thing
  enforcing tenant scoping in the cube layer.
- **The gate** — `pnpm gate` (lint, typecheck, test, build) — passes before every commit, and a
  behaviour change updates `docs/CONCEPTS.md` in the same PR. Raw SQL goes through the driver
  seam (`packages/kit-core/src/db/README.md`): `rows()`, `isUniqueViolation()`, session state only inside a
  transaction.
- **An agent that classifies, routes, screens or picks uses `ctx.decide`, not a prompt**.
  When their feature has a step like "is this relevant?", "which team?", "how severe?", "which of
  these records is the customer?", coach it as a typed question (`noul` / `choice` / `score`, or
  `ctx.decide.sift` / `.pick`) whose answer and `confidence` their CODE branches on — the threshold
  is a number they can test, and every answer is a row in `agent_run_decisions` an eval can score
  without a model call (`DecisionJudge`). Copy `examples/triage-research.ts`. Two traps it fails
  them on: the decision key must be stable across attempts (a reused key with different questions
  FAILS the run), and the items a decision is about must be frozen behind `ctx.once` first. Without
  a TypeSafe key the chat model answers, uncalibrated — tell them before they tune a threshold.
- **Reasoning is a level, set where the work needs it.** Ask which steps need careful thought (a
  judgement, a plan, a hard extraction) and which are routine (a summary, a lookup). Coach
  `meta.modelCall: { reasoning: 'standard' }` on the agent, and a step's own `reasoning: 'deep'` or
  `'light'` on its call (`ctx.ai.structured`, a tool loop, `ctx.decide`), which wins for that call.
  Each model maps the level to its own control and a model without one ignores it, so they never
  name a vendor's field. Deeper costs more: reasoning bills as output, which matters at volume.
- **Volume: when the agent runs per case, many times a day**. Ask how many cases a day, and
  whether two of them may ever run at once for one organisation. The answers pick three things:
  - **`exclusive`** — `true` only when two runs would step on each other (one shared document, one
    mailbox). A per-case agent is `exclusive: false`, like `triage-research`; only a non-exclusive
    agent can be batched (`POST /api/agents/runs/batch`, ≤ 100 inputs, or `rocketflare agents run
    <key> --batch cases.jsonl`), and every enqueue counts against
    `AGENT_MAX_ACTIVE_RUNS_PER_TENANT` (50 — a 429, not a queue: the caller retries).
  - **Fan-out inside one run is `ctx.map`, never `Promise.all` over `ctx`.** Two items calling
    `ctx.decide('relevant', …)` collide on one key and the second silently gets the first's answer;
    `ctx.map('screen', items, (item, scope) => …)` gives each item its own scope (`screen[3]/relevant`)
    and replays finished items on a retry. At most six in flight. Freeze the items behind `ctx.once`
    first, return ids and scalars from the item, and expect one park for every ask the items raise.
  - **A budget, before they ship it.** At volume a bad prompt is a bill: set `meta.budget`
    (`maxTokens`, `maxCostUsd` per run; `dailyCostUsd`, `maxActiveRuns` across its runs) on the
    agent, `defineDomain({ budget })` on a domain so one runaway domain cannot starve the rest, and
    `AGENT_TENANT_DAILY_COST_USD` in both tomls. A tenant admin may lower an agent's or a domain's
    cap in Settings → Domains, never raise it. Every
    call through `ctx.chat.client` and `ctx.decide` is already one `ai_usage` row with the run id —
    so they must NOT write usage themselves (it double-counts); `ctx.recordUsage` is only for a
    client they built. `GET /api/agents/runs/:id` shows what a run cost.
  Then point them at `/rf-agent-replay` to prove a threshold change against yesterday's cases before
  it runs on today's.
- **"Start an agent when X happens"** — a form is submitted, a note is created, a sync
  finds a new record. Do not coach a job that calls `startAgentRun`, and never a route that starts
  the run inline: X is a declared plugin EVENT and the agent subscribes to it. Ask one question
  first — **does the event alone decide, or does a person choose the agent per subject?** (A
  domain declares and handles events exactly as a plugin does; "plugin" below means either.)
  - **The event decides** → `triggers: [eventTrigger('<id>.<thing>.<happened>', { where?, input })]`
    on the agent definition. `where` filters the payload, `input` builds the agent's input (its
    `inputSchema` validates it; invalid input is logged and dropped, not retried). One run per
    (event, agent), however often the delivery repeats; the run shows the event as who started it.
  - **A person picks** ("On submit, start …" on a form block) → the agent opts in with
    `bindable: [eventBinding(event, { input })]`; the editor's dropdown reads
    `GET /api/agents/bindable?event=`; the subject's own `eventHandlers` entry reads the STORED
    choice and calls `eventCtx(ctx).startBoundAgent(key)`, which re-checks the opt-in, so a forged
    key starts nothing. Never take the agent key from the visitor's submission.
  - **The emitter**: declare the event in the plugin's shared `events` (zod payload, `<id>.` names,
    listed in `plugin.json` `"events"`), then `await ctx.emit(name, { payload, idempotencyKey:
    '<thing>:<id>' })` after the row is stored. Keep the payload to ids and what subscribers need —
    it is kept 7 days (`EVENTS_RETENTION_DAYS`) and may hold personal data; never log it.
  - A domain subscribes with its own `eventHandlers`; code outside any unit becomes a domain to
    subscribe (`docs/CONCEPTS.md` §20). Worked examples: `example-hr` emits
    `example-hr.leave.approved` and `example-sales` handles it; `example-feature` (`POST /notes`
    emits, `events/note-created.ts` handles, `agents/note-stats.ts` is triggered).
    `docs/CONCEPTS.md` §16 "Plugin events".
  - **A person presses a button** ("Qualify this lead" on the record's page) → the domain's own
    route calls `ctx.startAgentRun({ agentKey, input, subject })` (`RequestCtx`): the run is
    theirs, and the kit's run route's checks apply. Their domain starts its own agents, the core
    ones and those of a unit in its `dependsOn`. Never import `enqueueRun`.

- **"Let Claude / ChatGPT use our app" / "expose this to MCP"** — do not coach a new route, an API
  key for the client, or a tool that takes a `tenantId`. The kit's MCP server (`docs/CONCEPTS.md`
  §19) already signs the person in with the app's own login and acts as them in one organisation.
  Connecting a client is configuration (`mcp` in `FEATURES_ENABLED`, then Settings → MCP);
  exposing their own data is a TOOL, declared once for chat, agents and MCP, under
  `.claude/rules/kit/tools.md`, with `callMcpTool` tests. Run `/rf-mcp` for the steps, the local
  tunnel test and troubleshooting.

- **"The knowledge base should know facts about my customers / orders / suppliers"** — do
  not coach a new extraction job, a prompt or a column the model fills in. **Register an entity
  type** and the kit's `knowledge.extract` job does the rest: in the domain that owns the thing
  (or a plugin), its `knowledgeEntityTypes` slot, type `<id>.<name>` — a bare name is refused
  (the header of `packages/kit-ai/src/knowledge/facts/types.ts` is the template; a plugin's worked
  example is `packages/plugin-example-feature/src/knowledge/entity-types.ts`). Settle with them:
  - **The type and its table.** `table` + `labelColumn` (+ `aliasColumns`) when the rows already
    exist, so the default trigram resolver matches a mention to a row; no table when the thing
    lives only in documents (facts sit on staging entities until a person promotes one). A
    mention matched by a NUMBER or code, not a name, needs its own `resolve(name, scope)` — which
    must filter by `scope.access.tenantId`.
  - **The fact keys.** snake_case, a zod value schema each, and a `.describe()` that tells the
    model what to read — that sentence IS the extraction prompt for the key. A date is
    `z.iso.date()`, never `z.date()` (the schema must render as JSON schema). Fewer, sharper keys
    extract better than a mirror of every column.
  - **What it never does.** A fact never writes a domain column: confirming, merging and promoting
    are a person's review actions. If they want the value applied to the row, that is their own
    approval-gated action, not extraction.
  - **Turning it on.** The `knowledge-facts` flag (default off, Admin → Feature flags) per tenant,
    and `KNOWLEDGE_TENANT_DAILY_COST_USD` in both tomls first — extraction is one model call per
    section of every changed document (`SETUP.md` §2.5 "Knowledge facts").
  - **The test that enforces it.** `packages/kit-ai/tests/config/knowledge-entity-types.test.ts` composes the
    registry and fails a bad type; a type with a table needs the tenant case (the resolver never
    finds another tenant's row —
    `packages/plugin-example-feature/tests/api/knowledge-entity-type.test.ts`).
    For quality, `pnpm eval facts` over a corpus of their own documents with a `facts.jsonl` (hand
    over to `rf-evals`).

Two more when the answer to step 0 was "domain", both enforced by `packages/kit-testkit/checks/config/units.test.ts`:

- **Another domain is reached through its `public.ts` only, and only along a `dependsOn` edge.**
  An import past `public.ts`, an edge not declared and a cycle each fail the gate. Using another
  unit's table objects directly passes with a warning; steer to the owner's public functions, so
  its rules apply. Something that *happened* is an event instead, with no import at all. A plugin
  the domain imports belongs in `dependsOn` as well: without it the gate only warns, but the flow
  is missing from Settings → Domains and turning the plugin off does not name the domain.
- **The tables sit in the domain's namespace** (`<first segment of the id>_`, or a declared
  `tablePrefix` / `tables` list), and no two units may define one name.

Four more when the answer to step 0 was "plugin", and every one of them is a test rather than
advice:

- **`packages/kit-testkit/checks/config/plugins.test.ts`** is the structural gate: the id is a namespace and never the
  kit's, query-key roots carry the id, nothing reaches into a plugin except through its
  package's `exports`, and the plugin's `ui.ts` imports only from a small allowlist with every
  page reached as `lazy(() => import(...))` — that file ships in the MAIN bundle, for every reader,
  including the ones who never open the plugin.
- **`packages/kit-testkit/checks/config/shared-imports.test.ts`** pins the leaf rule: nothing under
  `packages/shared/src/plugins/` may import one of the five composers (`ai/agents.ts`, `jobs.ts`,
  `permissions.ts`, `features.ts`, `realtime.ts`) at runtime. They read the plugin barrel, so
  importing one back closes a cycle — and two zod modules in a cycle do not fail to compile, they
  crash at module evaluation with one side `undefined`. A whole-declaration `import type { X } from`
  is fine; `import { type X } from` is not.
- **The tenant-isolation case is required, not optional.** A plugin's own tests live inside its
  directory and run in the host's projects, and the one every plugin with a table must carry is
  "tenant B can neither list, read nor delete tenant A's rows" — plus `tenantIsolation()` in the
  table's `extraConfig`, which `rls-coverage.test.ts` enforces for a plugin table exactly as for a
  kit one.
- **A plugin declares `relations()` for its OWN tables only.** A second `relations()` for a core
  table merges at runtime but not at the type level, and silently strips `with:` from that table's
  query results app-wide. The `one()` side on the plugin's own table expresses the FK fully.

**Done when** you have named every trap their slice actually touches, and skipped the ones it does
not. A slice with no analytics does not need the cube warning.

## 4. Size it honestly

Say which layers are an afternoon and which are not, and name anything the kit does **not** give
them. A status column and an approve route is small; a per-tenant approval *policy* engine is not.
If the feature wants something the kit has no seam for, say so plainly rather than designing around
it — `docs/CONCEPTS.md` "Known gaps" per section is where the honest limits are written down.

## 5. Write the plan down

Write `docs/features/<slug>.md` — the conversation is worthless once the session ends. Keep it to
what was decided, in their vocabulary:

```markdown
# <Feature>

**The slice.** <entity, states, who moves them — the three sentences from step 1>

**Permissions.** <the unit's subject and its `grants` per role; any change to a built-in role's core cells or a new role (`docs/ROLES.md`)>

**Layers.** <each layer: destination path · the file to copy · how you know it works>

**Domain, plugin or core.** <which, and the one reason from step 0 that decided it; the unit id>

**Async / realtime / analytics.** <only the ones this slice needs, or "none">

**Traps that apply.** <from step 3, one line each>

**Open questions.** <what was not settled — never leave this out>
```

**Done when** the file exists and they have read it back. Tell them it is theirs: commit it, or
delete it once the feature ships.

## 6. Hand off — do not start building

Offer the next move with `AskUserQuestion`. The point of the plan file is that a fresh session can
act on it with a clean context window, so the choices are: **build the first layer** (a new session,
opened with the plan file — the contract, since everything else reads it), **walk another part of
the design** (a second slice, or the analytics half if you deferred it), or **stop here**.

**Whichever they pick, you do not write feature code in this skill.** If they ask you to start now,
say why a fresh session is better — this one is full of design conversation that the implementation
does not need — and hand them the plan path to open it with. If they insist, that is their call:
end this skill first, then work from the plan like any other request.

## A worked slice

`example-orders.md` beside this file is one complete slice — orders with an approval step and a
dashboard, **built as a domain**, the answer to step 0 for an app's own process — from the
interview through every layer to the traps. Read it when the person's feature resembles it, or when
you want the shape of a good answer. `docs/ADAPTING.md` §3 has the plugin and core destinations if
the slice turns out to be a reusable capability or a change to the kit itself.
