# Rocketflare 1.0 hybrid kit proposal: a domain-driven design review

Reviewed 1 December 2026. The proposal is `docs/plans/hybrid-kit-1-0.md` in the Rocketflare kit
repository. Its claims were checked against `main` at `fb8575a6` (release 0.51.4). Section numbers
(§) and line numbers refer to the proposal unless a file is named.

## Summary

The proposal splits the kit into sealed packages ("blocks") that are swapped whole on upgrade, and
copied routes and pages ("examples") that each app owns.

The work on dependency direction is sound: thin routes (§8.1), narrow explicit dependencies (§8.3),
the inversion of the shared contracts (§8.4), and the principle that security-relevant logic lives
in the blocks.

The model has three structural faults, findings 1 to 3 below. They should be fixed before the two
spikes in §18, because they change what the spikes test.

Two observations run through the findings:

- The proposal cuts packages by technical layer (contracts, services, UI, CLI) and then finds
  import cycles between `ai`, `knowledge`, `agents` and budgets. Those cycles mean the context
  boundaries are in the wrong place. Merging packages would not fix that.
- `docs/CONCEPTS.md` §20 already has rules for how app domains couple: an event when something
  happened, `public.ts` for a call, `dependsOn` for the edge. The proposal invents separate
  mechanisms (hooks, enqueue by job name) for the kit's own contexts.

## Blocking findings

### 1. "Domain" is redefined without saying so, and collides with the units check

- `docs/CONCEPTS.md:3356` says a domain "holds this app's own concepts and logic". §15 (line 543)
  makes `plugin add` scaffold a domain that holds a plugin's routes and pages.
- Line 805 promotes a domain by moving its services, tables and components into
  `packages/plugin-<id>`. What stays behind as the "domain" is routes and pages only, so the term
  now means a presentation shell.
- Three rules in CONCEPTS §20 conflict with this as written:
  - "A plugin and a domain never share an id", but the scaffold lands at `apps/web/src/<id>/`.
  - A domain may not declare `loginMethods`, `ssoPolicy`, `publicSites` or `apiPrefixes`, but
    line 549 says routes arrive through the domain. The `sso` and `sites` plugins cannot be
    expressed.
  - The boundary check warns on direct use of another unit's tables, and every scaffolded route
    would trigger it.
- The proposal does not say which id carries grants, the kill switch and the `agent_runs.domain`
  stamp: the engine's or the domain's.

**Recommendation.** Keep one unit per id, with two parts: an engine (model, tables, invariants)
and a surface (routes, pages, nav). A plugin is a unit whose engine is sealed. A domain is a unit
whose engine is app-owned. This also makes "promote" and "export" one operation on the engine.

### 2. The package order in §6 contradicts its own rule

§6 says each package may depend only on packages above it in the list.

- `kit-platform-cloudflare` is listed lowest but implements the `Platform` interface from
  `kit-core` (line 154). Its workflow class factory must also drive the run body in `kit-agents`.
  As an adapter it belongs at the top, or it receives the run body through the host.
- `kit-observability` sits below `kit-core` but owns the `ai_spans` table, which calls
  `tenantIsolation()` at `apps/web/src/db/schema/ai-spans.ts:66`. Row-level security is in
  `kit-core`.
- `kit-sdk` is "the plugin facade over everything above" (line 162), while §10 says the plugin API
  and the app API are one surface and `kit-sdk` "stops being a special case" (line 452). Either the
  package or the sentence should go.

**Recommendation.** Add an "owns tables" column to §6 and classify each package as kernel, context
or adapter. The boundary lint needs that classification anyway.

### 3. The ai / knowledge / agents / budgets crossings are a boundary error

- `kit-ai` is given "documents and files, evals, feedback, prompts, AI configs" (line 158).
  `documents` and `chunks` are the Knowledge aggregate. `kit-ai` holds them only because of today's
  folder layout.
- "Enqueue by job name" (line 185) keeps the dependency and hides it from the lint: the lower
  package still knows the upper one's job type.
- Knowledge needs embedding and conversion ports. Workers AI is used in `services/ai/convert.ts`,
  `chunking.ts`, `rerank.ts` and `ingest.ts`, and the `Platform` list at line 409 omits it.

**Recommendation.** Re-cut the contexts:

| Context | Holds |
|---|---|
| Inference | model resolution, egress guard, AG-UI streaming, AI configs |
| Knowledge | documents, chunks, ingest, retrieval, facts |
| Conversation | threads and `chat-turn`, taking its tools from units |
| Feedback and evals | above Agents, because `feedback.ts:98` and `evals.ts:171` read `agentRuns` |
| Spend | budgets, as its own low context (the proposal already half-proposes this) |

Use the CONCEPTS §20 coupling rules between kit contexts: `document.ingested` as an event, and
`job.dropped` as an event in place of an `onDropped` hook. Open question 13 ("which of these
merge") becomes "where is the boundary".

## Significant findings

### 4. Horizontal packages split each context's contracts from its owner

- `kit-contracts` (6.9k lines), `kit-ui` and `kit-cli` hold every context's contracts, components
  and commands.
- Ejecting `kit-agents` leaves its contracts, run timeline and CLI commands sealed elsewhere. That
  undercuts "finer packages make an eject smaller" (line 175).
- Plugins already get the vertical shape: "subpath exports (server, ui, contracts, cli)" at
  line 745.

**Recommendation.** Give kit contexts the same shape (`@rocketflare/kit-agents/contracts`, `/ui`,
`/cli`). Keep `kit-contracts` for the true shared kernel only: errors, pagination and the builders.
The cost is that the lint must enforce browser-safe subpaths, which `shared-imports.test.ts` does
today by package.

### 5. `kit-core` owns the user and tenant data while other packages own the behaviour

"Core tables" (line 154) sit in `kit-core`, and the services over them sit in `kit-identity` and
`kit-org`. The relations for those two tables then stay in the app (line 306).

**Recommendation.** Each context owns its tables. `kit-core` keeps the tenant-scope mechanism and
only the tables every context references by id.

### 6. Vocabulary collisions in §4

| Term | Collision |
|---|---|
| Example | Already means the `kind: "example"` surfaces (`example-hr`). An edited members route is not an example. Consider "starter" or "surface". |
| Shell | Contains the app's domains, which files the app's core domain under the kit's leftovers. |
| `host.ts` | Collides with the declared plugin entry `@/host/<id>/*` (`docs/plugin-api.md:39`). |
| Surface | Means both the `.rocketflare.json` manifest surfaces and the export surface in §10. |
| `kit-org` | Adds a third word beside "tenant" (code) and "organisation" (UI). |
| `kind: 'kit'` | Adds a third unit kind; `plugins/types.ts:666` allows only `'plugin' \| 'domain'`. The proposal should say whether kit units appear in Settings → Domains and whether they take grants and the kill switch. |

### 7. Invariants should be unskippable, not just relocated

§8.1 moves `assertMayStart`, visibility and approvers into blocks, but as predicates that a
rewritten route can forget to call.

**Recommendation.** Add an admission rule to §14: no export touches tenant data without an actor
argument. Export commands on the aggregate (`startRun(actor, …)`) with no unguarded variant. This
also shrinks the export ledger and gives open question 2 ("how is thin routes enforced") a
mechanical answer.

### 8. Sealed callers depend on app-owned routes at runtime (§8.11)

A sealed hook (`useMembers()`) or command (`members list`) calls a route the app may rewrite. The
proposal's conformance test catches accidental divergence, but an app deletes that test when it
diverges on purpose, and the sealed callers then break silently.

**Recommendation.** Tie the two together: a missing conformance test for a contract fails the gate
while its sealed hook or command is still imported or registered.

### 9. The replant contradicts the "plugin born in an app" section

Line 778 turns an app-owned plugin into a plain domain. Lines 789 to 792 say it should be
`packages/plugin-<id>` in the app's scope plus a domain.

### 10. The design test comes last

The replant is called "the design's test" (line 705) but is step 15 of 16.

**Recommendation.**

- During the spikes, run the drift inventory on the busiest copy and classify its six
  `agents/runtime.ts` edits as missing seam, patch or business choice.
- Add a third spike: one context (members) end to end, covering the block, a thin route, a hook, a
  CLI command and a conformance test.

## Stale or inaccurate against `main`

- **Tailwind scanning (§8.7, open question 10).** `apps/web/src/ui/index.css:22` already has
  `@source "../*/ui/**/*.{ts,tsx}"`, and CONCEPTS §20 documents the glob. The Tailwind half is
  fixed. The Vite watch half was not checked.
- **Role name (§11).** `apps/web/src/db/schema/rls.ts:15` is already the literal `rocketflare_app`
  in the kit. The change is that the rename stops rewriting it.
- **Counts.** 28 non-unit files import `units/server` (the proposal says 23). Four code files
  import `cloudflare:workers`; the fifth match is a `CLAUDE.md`.
- **Unreachable references.** `hybrid-kit-1-0-review.md` and `hybrid-kit-future-state.html` are not
  in the repository, so decisions 12 to 15 cannot be traced.
- **Baseline.** The proposal is written against 0.51.2. §2 should be re-read after the 0.51.3 and
  0.51.4 upgrader fixes, to see how much reject pain remains before the big-bang choice
  (decision 6) is locked.

## Suggested next steps

1. Revise §4, §6 and §15 for findings 1 to 3.
2. Add the third spike (finding 10) to §18.
3. Correct the stale items above.
