# Rocketflare

The kit for agentic business applications: one multi-tenant app holding every process as a domain, with
agents acting on its records under each user's permissions. A **pnpm workspace**: a Hono API and React UI
in one Cloudflare Worker (`apps/web`), a CLI (`apps/cli`), private zod contracts (`packages/shared`).

## How to build: `pnpm map`, one step at a time

Any build, a new app, a stage or a feature, starts with **`pnpm map start "<what done looks like>"`**
(`--app` on a fresh copy of the kit, which puts the rename first; `--unattended`
when no person is there between turns, as in a `claude -p` order), then
**`pnpm map next`**, and do what it prints until `pnpm map check` passes. It holds the order, the person's
rules and every ticket's brief, and hands the work to subagents (the `Agent` tool, also listed as `Task`):
read nothing it does not name. `/rf-build` runs it with a person. A small, clear change (a one-line
fix, a question) needs neither.

Tenant isolation is proven by each domain's API tests and the kit checks, not in a browser.

## Skills and where to start

What exists, and its known gaps: `docs/CONCEPTS.md`, one entry per subsystem; read it before assuming a
capability. A new app `/rf-start` (settle nothing about its design before it asks); setup only `/rf-setup`;
the rename `/rf-adapt <slug>`; building a stage or a feature `/rf-build`; a question or a plan, no code,
`/rf-how-do-i`; a later release `/rf-upgrade`; a plugin `/rf-plugin` (`pnpm plugin list --available` before building one). **`/rf-provision`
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
  contracts, core, ai, agents, integrations, mcp, platform-cloudflare, ui, sdk, cli, tools, examples, testkit, evals

<!-- BEGIN:kit-sdk-index -->
The names units import and the guides name, by package and subpath (generated). Every export, the test kit's included, with its lines: `grep -w <Name> docs/kit-sdk/llms.txt docs/kit-testkit/llms.txt`

```
|root: docs/kit-sdk (@rocketflare/kit-sdk)
|access:{sharedWithMyGroups}
|agent-runs:{eventBinding,eventTrigger,settleAgentRun}
|ai:{AgentContext,agentCtx,AgentCtx,AgentToolContext,ChatContextInput,ChatMessage,defineChatContext,defineTool,isolateName,LOAD_TOOLS,PersonCtx,PluginAgent,sameApprovalState,Tool,toolCtx,ToolCtx}
|assembly:{withPages,withRoutes}
|auth:{AbilityCheck,definePublic,definePublicSql,DomainUnavailableError,hasFeature,isExternalRole,isOwnerLevel,requireFeature,seesAllRows,staffOnly,User}
|chat:{streamChat}
|db:{affected,allTables,asDatabaseOwner,containsPattern,escapeLike,forgetForRequest,HookCtx,isUniqueViolation,newestFirst,pgErrorCode,prefixPattern,rememberForRequest,rows,SeedCtx,Tenant,tenantDatabase}
|domain:{defineDomain,defineDomainUi}
|email:{emailButton,emailShell,enqueueEmail,escapeHtml,queueEmail,writeEmail}
|emit:{DeliveredEvent,eventCtx,EventCtx,EventHandler,EventName}
|errors:{ApiError,ForbiddenError}
|events:{recordActivityAs}
|http:{cookieJar,createRouter,PersonCtx,RATE_LIMITS_PER_MINUTE,rateLimit,requestCtx,RequestCtx,setFlowCookie,validate}
|identity:{identityFor,IdpAppRole,provisionFor,resolveOwnerTenant,SsoRequirement}
|integrations:{apiKeyAuth,defineIntegration,integrationWebhookRouter,oauth2Auth}
|jobs:{jobCtx,JobCtx,JobHandler,perTenantTask}
|knowledge:{EntityTypeRegistration,ingestDocument,ingestDocumentFile,ingestPlatformDocument,knowledgeSearchTool,searchKnowledge}
|observability:{traceStep,withAgentTrace}
|plugin-types:{AnyServerDomain,AnyServerPlugin,AnyUiDomain,AnyUiPlugin,PluginRouteTier,ServerPlugin,ServerUnit,UiPlugin,UiUnit}
|public:{memberCan,PUBLIC_MOUNT_ROOT,PUBLIC_SITE_BY_VISITOR_HEADER,publicCtx,PublicCtx,publicSiteHosts,resolvePublicSiteTenant}
|schema-symbols:{activityEvents,agentRuns,documents,groups,integrationConnections,tenantIsolation,tenantRef,tenants,tenantUsers,timestamps,users}
|secrets:{openSecret,sealSecret,signState,verifyState}
|types:{Database,KitConfig,KitSchema,PluginConfig,PluginContext}
|ui-chat:{ChatPanel,ChatPanelProps,useChatPanel}
|ui-kit:{AccessBadge,AccessPicker,api,ApiError,Avatar,ChatCardProps,ConfirmModal,EmptyState,FieldError,fieldErrorFor,formatDateTime,Markdown,Modal,notifyUnauthorized,PageHeader,PaginationControls,Provenance,SearchInput,SectionPanel,SectionPanelSkeleton,showToast,SideNav,SkeletonRows,timeAgo,UnitSectionProps,UnitSections,UpdateBanner,useAuth,useCitationSources,useFeature,useNavigationEntries,usePermissions,useRoleLabel,useTenancyMode,useUiExtensions,VisibilityModal}
|ui-runs:{runOwesAnswer,RunStatusBadge,RunTimeline,useAgentRun,useLiveRun}
|ui-wiring:{AgentForm,AgentFormProps,AgentOutput,AgentOutputProps,defineDomainUi,NavGuard,UiPlugin,withPages}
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
pnpm gate --changed                       # while you work: lint, typecheck, the tests a change reaches
pnpm gate lint typecheck · pnpm gate      # only some steps (`--list` names them) / THE gate, before a push
```

The rest (`pnpm seed`, `pnpm cli`, `pnpm kit:upgrade`, `pnpm eval`…): `SETUP.md`. Wrangler lives in
`apps/web`. No credentials are needed locally: magic links are logged, and chat answers 503 without a model.

## Config

Both tomls' `[vars]` follow one schema, each var documented in its package's `src/config.ts`. Read config
through `c.get('config')` or `loadConfig(env)`, never `c.env`. `APP_ENV` is the environment;
`DATABASE_DRIVER` missing means `postgres`; `FEATURES_ENABLED` is fail-closed.

## Non-Negotiables

- **The gate**: `pnpm gate` passes before a push, unless `pnpm gate --changed` ends with "you can push" (only
  documents changed)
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
kit, and an upgrade replaces them. The app's facts go in its own: `CLAUDE.md` (below the `@KIT.md`
line) for what every task needs, `apps/web/src/<domain>/CLAUDE.md` for a domain's, `.claude/rules/app/`,
`docs/app/` (`.claude/rules/kit/code-quality.md`, "Where an app's facts go"). An app keeps its own `CHANGELOG.md` and writes no porting note.
