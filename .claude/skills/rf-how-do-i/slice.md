# The layers of a slice: where each goes

Contents: [The order to build in](#the-order-to-build-in) ·
[One row per layer](#one-row-per-layer) · [Adding an agent](#adding-an-agent) ·
[An upload an agent reads](#an-upload-an-agent-reads) ·
[Chat that uses your records](#chat-that-uses-your-records)

Where a domain's files live, and the five app lists that name it: `.claude/rules/kit/domains.md`, "Declaring one"; an
example file per layer, "One example file per need" there. A plugin is a package of its own: `apps/web/src/plugins/KIT.md`
and `packages/plugin-example-feature/README.md`.

## The order to build in

Building it splits these steps between you and subagents: `pnpm map next` hands them out. Each layer is green
before the next.

1. **Contract**: zod schemas for the record, its create and update bodies, and the list query
2. **Schema**: the table, with `tenantId: tenantRef(tenants)` and `tenantIsolation('<table>')`. Then `pnpm db:generate`, read the SQL,
   `pnpm db:migrate` (`.claude/rules/kit/database.md`)
3. **Route**: validated with the contract, guarded by the domain's own subject, filtered by tenant. Test that another
   organisation cannot read, list or delete the row (`.claude/rules/kit/api.md`)
4. **Hook**: queries keyed from the domain's `queryKeys`. A service that changes a record nudges that same key, and the page
   refreshes
5. **Page**: from `@rocketflare/kit-ui/components/shared`, lazy-loaded, behind the same guard as its nav item
   (`.claude/rules/kit/ui.md`). A card on Home is the domain's `homeCards`
6. **Command**, if it needs one (`apps/cli/README.md`)

Work over 30 seconds never runs in a route: use a job, or an agent run.

## One row per layer

A domain and a plugin fill the same slots. The last column is for something that belongs to no unit.

| Layer | Slot | In the app's scaffold |
|---|---|---|
| job type and handler | `jobs`, `jobHandlers` | a domain's |
| subject, and who may do what | `subjects`, `grants` | the kit's subjects and your own roles: [roles.md](roles.md) |
| feature flag | `features` | a domain's |
| `[vars]` | `config` | `appConfig` in `apps/web/src/config.ts`; and both tomls |
| route | `mounts`; `publicMounts` and `outsideMounts` without a session | `apps/web/src/api/routes/`, mounted in `apps/web/src/api/index.ts` |
| agent | `agentKeys`, `agents`, `prompts` | `apps/web/src/api/services/agents/registry.ts` |
| tool for chat, agents and MCP | `tools` (`.claude/rules/kit/tools.md`) | a domain's |
| chat about what a page shows | `chatContexts`, and `<ChatPanel>` on the page (`.claude/rules/kit/tools.md`, "A chat on a page") | a domain's |
| starting work when something happens | `events`, `eventHandlers` | a domain's |
| cron | `scheduledTasks`, under an expression both tomls hold | a domain's |
| upload | `uploadTargets` | a domain's |
| facts read from documents | `knowledgeEntityTypes`, in `server/entity-types.ts` (`.claude/rules/kit/knowledge-facts.md`) | a domain's |
| rows hidden from some members | `visibilityResources` | a domain's |
| new organisation, demo data | `hooks.onTenantCreated`, `hooks.seed`, `hooks.seedDemo` | `apps/web/scripts/seed.ts` |
| page | `routes` (lazy) | `apps/web/src/ui/App.tsx` |
| nav item, count on it | `nav`, `navBadges` | `apps/web/src/ui/nav.ts` |
| account menu link, query keys | `userMenu`, `queryKeys` | `createKitUi` in `apps/web/src/ui/kit.ts` |
| settings tab | `settingsTabs` | `apps/web/src/ui/pages/settings/tabs.ts`, and its component in `SettingsLayout.tsx` beside it |
| agent's form | `agentForms` | `apps/web/src/ui/pages/agents/forms/index.ts`; its output, `outputs/index.ts` beside it |
| response header | `responseHeaders` | `apps/web/src/api/response-headers.ts` |
| another site's script, frame or connection | `cspSources` | `apps/web/src/api/csp-sources.ts` |
| command | `CliPlugin.register` | `apps/cli/src/app.ts` |
| cross-tenant query | `unscopedAllowlist` | `apps/web/src/kit-checks.ts` |
| table with no tenant | `rlsExcludedTables` | a domain's |

## Adding an agent

`apps/web/src/api/services/agents/KIT.md` has the steps for the app's own list; a domain declares `agentKeys`, `agents` and
`prompts`. What a `run()` may do: `.claude/rules/kit/agents.md`.

- **If it does anything consequential, ask a person first**: `ctx.interrupt({ key, spec })` for a step the code takes
  (`packages/kit-examples/src/example-agents/web/server/summarize-text.ts`), `Tool.requiresApproval` for a tool the
  model calls (`research-topic.ts` beside it)
- A run page, timeline and approval panel are there already. Without a form of its own the page builds one from the input schema
- Test it with a scripted model (`.claude/rules/kit/testing-api.md`). If it asks, also test that answering it leaves one question
  and one copy of what it wrote: `packages/kit-agents/tests/api/agent-interrupts.test.ts` is the model

## An upload an agent reads

A file goes in, an agent reads it, a record comes out and is searchable.

1. **The upload target** (`uploadTargets`, a `PluginUploadTarget`): its contract is the module comment of
   `packages/kit-sdk/src/uploads.ts`.
   `confirm` is handed the request's `ctx`: read the stored object, start the agent with `ctx.startAgentRun`, answer
   the `runId`. The page sends the file with `api.upload(target, file)` (`@rocketflare/kit-sdk/ui-kit`)
2. **The page follows the run**: `useAgentRun(runId)` and `runOwesAnswer` (`@rocketflare/kit-sdk/ui-runs`). A failed
   run is not "nothing found": say so in the page's own words, never `run.error` (`.claude/rules/kit/agents.md`).
   A run can fail after its save: the run calls `ctx.committed({ … })` once the record is saved, and the page reads
   `run.committed` on a failed run to say what was kept (null: nothing was)
3. **The run saves, then indexes**: `ctx.ingestDocument` (`AgentCtx`, `@rocketflare/kit-sdk/ai`) inside `ctx.once`, with
   an `externalId` per record. Who reads it: `.claude/rules/kit/plugin-server.md`, "Files and knowledge"
4. **Test the chain**: `directUpload`, then the Workflow with a scripted model (`.claude/rules/kit/testing-api.md`)

## Chat that uses your records

Chat answers from general knowledge unless it is told where the organisation's records are.

1. **Make them findable**: a tool in the domain's `tools` that searches its table (`.claude/rules/kit/tools.md`),
   and, for meaning rather than words, the record indexed with `ingestDocument` (step 3 above)
2. **Declare the sentence**: `knowledgeDescription` on the domain, one sentence saying what the indexed records are
   and which questions they answer ("Leases for each property this organisation manages: rent, dates, break
   clauses, tenants."). The kit adds it to chat's prompt whenever search is offered, for people who may open the
   domain. Your own search tool's `promptHint` tells chat when to call it
3. **Put a chat on the record's page**, if people will ask while looking at it: a chat context names the record and the
   few tools its assistant has (`.claude/rules/kit/tools.md`, "A chat on a page")
4. **Test it** with a scripted model: assert the chat turn's request carries the tool, and the sentence

