---
name: rf-how-do-i
description: Coaches someone through how a feature would be built in this app, naming where each layer goes, the decisions the kit forces and the traps it will fail them on, and writes a plan, never an implementation. Use when someone asks how a feature, resource or screen would be built ("how do I add orders", "what would approvals take?") or wants a plan before any code, not when they ask for it to be built (that is `/rf-build`); how to add a role or change what one can do ("a member who may only chat", "add a reviewer role"); how to change what a kit package does ("change how the chat stream formats tool calls"); and how to run, pin or write tests ("run kit-ai's tests", "a kit test fails after I removed knowledge", "pin my own nav", "test the settings page I changed").
argument-hint: "[what you want to build]"
---

# How do I build this on the kit?

> **This app's additions.** If `docs/app/skills/rf-how-do-i.md` exists, read it first. It may add steps and narrow this skill, never relax its safety rules (what it says never to do, or to do only with a yes); where it tries to, this skill wins.

You are **coaching, not building**. The person leaves with a plan they understand and could hand to anyone.
Write no feature code: no schema, route or component. The one file you may write is the plan in step 5.

Every feature is one **slice**, cut from contract to schema to route to UI, with the same tenant filter at
every depth. Teach the slice, never one layer across the whole app.

`$ARGUMENTS` is what they want. If it is empty or a single word, ask what it is for and who uses it. Run
the steps in order; how you interview is your judgement.

**Not a feature?**

| They ask about | Go to |
|---|---|
| whether answers are good, comparing models or prompts | `/rf-evals` |
| a role, or what a role may do | [other-questions.md](other-questions.md), "A role" |
| changing what the kit does | other-questions.md, "Kit behaviour" |
| a nav count, a menu link, a header, a scoped search | other-questions.md, "A small seam" |
| running, pinning, waiving or writing a test | other-questions.md, "A test" |
| letting Claude or ChatGPT use the app | `/rf-mcp` |
| connecting a vendor ("integrate with X") | `/rf-integrate`; for a plan only, its steps 1 and 2 |
| building it now | `/rf-build` |

## 0. First question: does a plugin already do this?

```bash
pnpm plugin list --available
```

Read each description against what they asked for. When one fits, or fits with a small addition in the app,
say which and hand over to `/rf-plugin add <id>`. The `Commercial plugins` block is licensed separately.
Exit 3 means the list could not be read: say so, and do not guess from memory.

**Then: domain, plugin or core?** Ask before the interview, because it decides where every file goes
(`docs/CONCEPTS.md` §20).

| Answer | When |
|---|---|
| **A domain** of this app | its own concepts and logic: its leads, its leave requests. A second process is another domain in the same app, not a plugin and not a new copy |
| **A plugin** | a reusable capability that works across domains and across apps: a separate git repository, through `/rf-plugin` |
| **Core** | the kit's own tables (`tenants`, `users`, `documents`…), auth, tenancy, or a cross-cutting middleware: the app's scaffold (`apps/web/src/kit.ts`, `api/index.ts`, the config), or an edit to the package file when no seam carries it |
| **A new organisation** in the app | a new customer |
| **A new copy** | only a trust or customer boundary organisations cannot express, a regulatory or data-residency boundary (data in another region than this deployment's), a high-risk component that needs its own blast radius, or a named platform limit |

- Domains follow the business's areas. A feature flag is a rollout switch, never a reason for a domain.
- A second deployment answers the new-copy reasons, never a change to the kit's tenancy.
- A domain that needs another domain imports its `public.ts` and lists it in `dependsOn`, or handles its
  event. One that reads from a plugin lists the plugin too.
- An app-owned plugin they have stays a plugin unless they choose to move it.
- The slice is the same for a domain and a plugin; only the destination moves.

**Done when** they have agreed that no published plugin does the job, have said domain, plugin or core, and
you have said which reason decided it.

## 1. Turn the idea into a slice

Interview until you can state it in three sentences: **the thing, its states, and who moves it between
them.** Ask only what you cannot infer:

| Ask | It decides |
|---|---|
| What is the row, and who owns it? | Everything carries `tenantId`. "Mine, not my colleague's" is an extra `userId` filter, never instead |
| What states does it have, and what moves it? | A status column and its transitions |
| Who may make each move? | The unit's subject and a `grants` entry per role ([roles.md](roles.md) §9), not an `if` in a handler |
| What must happen, but not on the request? | A job or a workflow |
| What will someone want to count? | Whether the slice goes on to analytics |
| Would other apps install this? | Step 0 again, with a real noun |
| Must it feel live? | A nudge from the service |

**Done when** you have read the summary back and they agree with it.

## 2. Walk the layers in order

Read [slice.md](slice.md) and teach from it: "The order to build in", then "One row per layer". A domain and a
plugin fill the slot column; the scaffold column is for what belongs to neither.

The order: contract, schema, route (with its service), hook, page. Each layer is green before the next:
`pnpm typecheck`, then its test. For each, name **the file in this repository to copy**: find the closest
feature (one file per need: `.claude/rules/kit/domains.md`, "One example file per need"; or the app's
own) instead of inventing a shape. To see an example running, `pnpm examples add <id>` copies it into the app.

**Done when** every layer has a destination path and an existing file to model it on.

## 3. Name the traps before they hit them

Cover the ones this slice touches, say what enforces each, and skip the rest.

**Every slice**

- Every query filters by `tenantId`, every tenant table calls `tenantIsolation()`, and a test proves tenant
  B can neither list, read nor delete tenant A's rows.
- Its noun is the unit's own subject with `grants`. What a role may do on the KIT's subjects is a cell in
  `kit.roles` ([roles.md](roles.md)).
- Routes enqueue, never run. A breaking job payload is a new type, never an edited schema.
- The nudge's `entity` string is the query-key root. If they differ, the page never refreshes and nothing
  errors.
- Nothing heavy at module scope of server code: `.claude/rules/kit/worker-startup.md`.
- Expand and contract; never rename a column or an enum value.
- `pnpm gate` passes before every push, and the app's own docs change with the behaviour.

**A domain**

- Another domain only through its `public.ts`, along a `dependsOn` edge with no cycle; something that
  happened is an event. Code two domains share: `.claude/rules/kit/domains.md`.
- Its tables sit in its namespace (`<first segment of the id>_`, or a declared `tablePrefix`).

**A plugin**: `apps/web/src/plugins/KIT.md` and `.claude/rules/kit/testing-plugins.md`. Say aloud that it is
its own repository with its own releases, and that it ships no migration.

**Either**

- Contracts in `packages/shared` never import a composer at run time (`ai/agents.ts`, `jobs.ts`,
  `permissions.ts`, `features.ts`, `realtime.ts`): it crashes at load, not at compile.
- `relations()` for its own tables only: a second one for a core table silently strips `with:` from that
  table's results across the app.
- Pages in the UI entry are `load: () => import('./…')`, never `lazy(…)`: that file ships in the main bundle.

**Analytics** is an opt-in plugin (`/rf-plugin add analytics`). A domain contributes through
`analyticsExtensions({ cubes, cubeIsolationCases })`. **Cube member names are frozen**, because saved
dashboards store them, and **a cube is not done until it has a case in `cube-isolation.test.ts`**, the only
thing that enforces tenant scoping there.

**An agent, a decision, "start an agent when X happens", or facts from documents**: read
[ai-traps.md](ai-traps.md). Put "a suite in `apps/evals`" in the plan's tests for any new agent or prompt.

## 4. Size it honestly

Say which layers are small and which are not, and name what the kit does **not** give them
(`docs/CONCEPTS.md`, "Known gaps" per section). A status column and an approve route is small; an approval
policy per organisation is not. When there is no seam, say so plainly.

## 5. Write the plan down

Write `docs/features/<slug>.md`, in their vocabulary, holding only what was decided:

```markdown
# <Feature>

**The slice.** <entity, states, who moves them>
**Domain, plugin or core.** <which, the one reason, the unit id>
**Permissions.** <the subject and its `grants` per role; any core cell or new role>
**Layers.** <each: destination path · the file to copy · how you know it works>
**Async / realtime / analytics.** <only what this slice needs, or "none">
**Traps that apply.** <one line each>
**Open questions.** <what was not settled: never leave this out>
```

**Done when** they have read it back. It is theirs to commit, or to delete once the feature ships.

## 6. Hand off: do not start building

Ask with `AskUserQuestion`: **build the first layer** (a new session opened with the plan file), **walk
another part of the design**, or **stop here**. If they insist on starting now, end this skill first, then
work from the plan like any other request.

[example-orders.md](example-orders.md) is one complete slice built as a domain: read it when their feature
resembles it, or for the shape of a good answer.
