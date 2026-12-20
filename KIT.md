# Rocketflare

The kit for agentic business applications: one multi-tenant app holding every process as a domain, with
agents acting on its records under each user's permissions. A **pnpm workspace**: a Hono API and React UI
in one Cloudflare Worker (`apps/web`), a CLI (`apps/cli`), private zod contracts (`packages/shared`).

## How to build: chart a map, hand out the tickets

Your context is the scarce thing: reading guides, examples and kit source yourself fills it before the
work starts. Whatever the request (a new app, a domain, a change, a bug, an upgrade), work as a loop, and
hand each ticket to a subagent (the `Agent` tool, also listed as `Task`). **Read nothing past this section
until the map file exists**, and never the rules a subagent's ticket will read:

1. **Chart the map** in a scratch file outside the repository: the destination (what done looks like),
   **the person's rules, one numbered line each in their words**, decisions so far, what is not yet
   clear, and what is out of scope. A small, clear request is a one-ticket map: do it
2. **Make tickets of what you can state precisely now**, each one subagent's work. Leave the rest as
   "not yet clear": it becomes tickets as answers arrive, never sliced up front. **The first tickets are
   usually questions about the kit**, one per feature the request names ("which slots and example files
   does a feature like this use?"): send them to Haiku at once. While they run, write the contract from
   the request (in your scratch folder while a rename runs: it rewrites names); don't read the rules yourself
3. **Run the frontier**: start every unblocked ticket together, in one message
4. **Record and re-chart**: one line per answer under decisions, new tickets, things ruled out of scope.
   An answer from the person that states a rule is a new numbered rule, in their words, at once; tell
   any running ticket it touches
5. **Stop** when nothing is unclear or open and `pnpm gate` is green. Read the person's request and every
   numbered rule again, line by line: each is built and tested, or the report says what differs. Report
   the decisions you made

| Ticket | Who | Reads |
|---|---|---|
| a question about the kit | a subagent on Haiku, answering in a few lines with `file:line` | `docs/kit-sdk/llms.txt`, the rules, the example files |
| a decision | the person; with nobody to ask, you decide and record it | — |
| a contract: schemas, tables, a migration | you, before the work that depends on it | `domains.md`, `database.md` |
| build: server, UI, an agent, a fix | a subagent on Sonnet; your model for judgement | the rules its paths need |
| rename and examples removal | a subagent, first and alone: everything waits on it | `.claude/skills/rf-adapt/SKILL.md` |
| brand: colours, logo, wording | a subagent, beside the rest: nothing waits on it | `.claude/skills/rf-adapt/SKILL.md` |
| integrate and check | you | the app's lists and the unit check (`domains.md`), then `pnpm gate` |

Keep for yourself the map, the contracts between tickets and the integration. **A subagent checks its own
work** with its tests, `pnpm gate lint typecheck` and the unit check, never the full gate: you run
`pnpm gate` once, at the end. Never read kit source to
answer a question: ask it. How to write a brief, and the maps that recur:
`.claude/skills/rf-how-do-i/build-map.md`, read when a map has more than one ticket.

Tenant isolation is proven by each domain's API tests and the kit checks, not in a browser.

## Skills and where to start

What exists, and its known gaps: `docs/CONCEPTS.md`, one entry per subsystem; read it before assuming a
capability. A new app `/rf-start` (settle nothing about its design before it asks); setup only `/rf-setup`;
the rename `/rf-adapt <slug>`; planning a feature with a person `/rf-how-do-i`; a later release
`/rf-upgrade`; a plugin `/rf-plugin` (`pnpm plugin list --available` before building one). **`/rf-provision`
is the user's to run**: asked to deploy, tell them. **`/rf-security` only when asked**, mode and budget agreed.

## Where code goes

```
apps/web/src/<domain>/    an app domain: the app's own concepts and logic (defineDomain)
apps/web/src/plugins/     the plugin seam and each plugin's scaffold
apps/web/src/api/         index.ts (middleware order, mounts), routes/, services/agents/
apps/web/src/ui/          the React app: App.tsx, kit.ts, nav.ts, pages/, theme.css
apps/web/src/kit.ts       the assembly: config, platform, units, roles
packages/shared/src/      the app's contracts, each domain's under <domain>/
packages/kit-*/           the kit's code; each README.md says where a new thing goes
```

- **A new business process is a domain**; a plugin is a capability several apps or domains reuse. Reach
  another domain through its `public.ts` along a `dependsOn` edge, or by its event, never its tables
- **Import only a kit package's public subpaths**, never `/internal/`. Packages import only earlier ones:
  contracts, core, ai, agents, mcp, platform-cloudflare, ui, sdk, cli, tools, testkit, evals

<!-- BEGIN:kit-sdk-index -->
The names units import and the guides name, by package and subpath (generated). Every export, the test kit's included, with its lines: `grep -w <Name> docs/kit-sdk/llms.txt docs/kit-testkit/llms.txt`

```
|root: docs/kit-sdk (@rocketflare/kit-sdk)
|access:{sharedWithMyGroups}
|agent-runs:{eventBinding,eventTrigger,settleAgentRun}
|ai:{agentCtx,AgentCtx,AgentToolContext,defineTool,PluginAgent,Tool,toolCtx,ToolCtx}
|assembly:{withPages,withRoutes}
|auth:{AbilityCheck,definePublic,definePublicSql,DomainUnavailableError,hasFeature,isOwnerLevel,requireFeature,seesAllRows,User}
|chat:{streamChat}
|db:{affected,allTables,containsPattern,escapeLike,forgetForRequest,HookCtx,isUniqueViolation,pgErrorCode,prefixPattern,rememberForRequest,rows,SeedCtx,Tenant}
|domain:{defineDomain,defineDomainUi}
|email:{emailButton,emailShell,enqueueEmail,escapeHtml,queueEmail,writeEmail}
|emit:{DeliveredEvent,eventCtx,EventCtx,EventHandler}
|errors:{ApiError,ForbiddenError}
|events:{recordActivityAs}
|http:{cookieJar,createRouter,rateLimit,requestCtx,RequestCtx,setFlowCookie,validate}
|identity:{identityFor,IdpAppRole,provisionFor,resolveOwnerTenant,SsoRequirement}
|jobs:{jobCtx,JobCtx,JobHandler,perTenantTask}
|knowledge:{EntityTypeRegistration,ingestDocument,ingestDocumentFile,ingestPlatformDocument,knowledgeSearchTool,searchKnowledge}
|plugin-types:{AnyServerDomain,AnyServerPlugin,AnyUiDomain,AnyUiPlugin,PluginRouteTier,ServerPlugin,ServerUnit,UiPlugin,UiUnit}
|public:{memberCan,PUBLIC_MOUNT_ROOT,publicCtx,PublicCtx}
|schema-symbols:{activityEvents,agentRuns,documents,groups,tenantIsolation,tenantRef,tenants,tenantUsers,timestamps,users}
|secrets:{openSecret,sealSecret,signState,verifyState}
|types:{Database,KitConfig,KitSchema,PluginConfig,PluginContext}
|ui-kit:{AccessBadge,AccessPicker,api,ApiError,Avatar,ChatCardProps,ConfirmModal,EmptyState,FieldError,formatDateTime,Modal,notifyUnauthorized,PageHeader,PaginationControls,SearchInput,SectionPanel,SectionPanelSkeleton,showToast,SideNav,SkeletonRows,timeAgo,UnitSectionProps,UnitSections,UpdateBanner,useAuth,useFeature,useNavigationEntries,usePermissions,useRoleLabel,useTenancyMode,useUiExtensions,VisibilityModal}
|ui-runs:{runOwesAnswer,RunStatusBadge,RunTimeline,useAgentRun,useLiveRun}
|ui-wiring:{defineDomainUi,NavGuard,UiPlugin,withPages}
|units:{extensions,lazyHandler}
|upload-targets:{adaptPluginUploadTarget}
|uploads:{PluginUploadTarget,recordStoredFile,storeUploadedFile}
```
<!-- END:kit-sdk-index -->

## Commands (from the workspace root)

```bash
pnpm preflight                            # read-only check; its `checkout` line names ports and databases
pnpm dev · pnpm dev:stop                  # the app on :3000; stop it with dev:stop, never by killing a pid
pnpm db:generate · pnpm db:migrate        # DDL from the table files / role → migrations → grants
pnpm test api|ui|config|driver [file…]    # the inner loop · pnpm test --failed after a full run
pnpm gate lint typecheck · pnpm gate      # some steps (`--list` names them) / THE gate, before a push
```

The rest (`pnpm seed`, `pnpm cli`, `pnpm kit:upgrade`, `pnpm eval`…): `SETUP.md`. Wrangler lives in
`apps/web`. No credentials are needed locally: magic links are logged, and chat answers 503 without a model.

## Config

Both tomls' `[vars]` follow one schema, each var documented in its package's `src/config.ts`. Read config
through `c.get('config')` or `loadConfig(env)`, never `c.env`. `APP_ENV` is the environment;
`DATABASE_DRIVER` missing means `postgres`; `FEATURES_ENABLED` is fail-closed.

## Non-Negotiables

- **The gate**: `pnpm gate` passes before every push
- **Tenant isolation**: every query filters by `tenantId` from the auth context; every tenant table calls
  `tenantIsolation()`; each domain's API tests show another organisation cannot read its rows
- **A security check lives in the service**, never only in a route
- **Contracts first**: a zod schema, the route's `validate()`, the UI and CLI parse the same schema.
  Errors are `{ error, statusCode, code?, details? }`
- **Routes enqueue, never run**: long work is a job or an agent run, a side effect goes through `defer`,
  concurrency is a claim row, never a `Map`
- **No `process.env` and no Node-only API** in `apps/web/src/` or a package's `src/`
- **Two tomls, one shape** (`apps/web/wrangler{,.staging}.toml`); **one driver seam**
  (`packages/kit-core/src/db/client.ts`); **secrets** never in a toml, git, a log or a response
- **A plugin composes, never redefines**: everything carries its id, no migration, no toml edit
- **Docs in sync** in the same change (`.claude/rules/kit/code-quality.md`). **Release = root version**,
  and released history is never rewritten

## The kit's code and its guidance

`packages/kit-*` is the kit's code; everything else is the app's. Prefer a unit slot, the SDK, config, the
role matrix or theme tokens; when none carries the change, edit the package file, run
`pnpm test --kit <folder>` (the gate does not), pin it in the app's tests and tell the user. A guard
pauses the first edit to some kit files and refuses generated ones.

This file, every `KIT.md`, `.claude/rules/kit/`, the `rf-*` skills and the kit's documents belong to the
kit, and an upgrade replaces them. The app's conventions go in its own: `CLAUDE.md` (below the `@KIT.md`
line), `.claude/rules/app/`, `docs/app/`. An app keeps its own `CHANGELOG.md` and writes no porting note.
