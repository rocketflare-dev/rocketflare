# Rocketflare

The kit for agentic business applications: one multi-tenant app holding every process as a domain, with
agents acting on its records under each user's permissions. A **pnpm workspace**: a Hono API and React UI
in one Cloudflare Worker (`apps/web`), a CLI (`apps/cli`), private zod contracts (`packages/shared`).

## How to build: keep your context for the contract

Your context is the scarce thing. Reading the guides, examples and kit source yourself fills it before the
app's first line is written. Hand the reading to subagents (the `Agent` tool, also listed as `Task`) and
keep the contract and the integration for yourself:

1. **Questions about the kit** ("which slot", "what does X take", "how does Y work"): a subagent answers
   in a few lines with `file:line`, from `docs/kit-sdk/llms.txt`, `.claude/rules/kit/` and the example
   files (`.claude/rules/kit/domains.md`, "One example file per need"). Never read kit source yourself
2. **Setup, rename and brand**: one subagent runs them (`/rf-setup`, `.claude/skills/rf-adapt/SKILL.md`)
   and reports the names, ports and anything left for a person
3. **The contract, yours**: zod schemas in `packages/shared/src/<domain>/`, tables in
   `apps/web/src/<domain>/db/schema.ts`, `pnpm db:generate`, `pnpm db:migrate`, `pnpm typecheck` green.
   Read `.claude/rules/kit/domains.md` and `database.md`, nothing else
4. **Fan out: two subagents, started in one message.** The server half (routes, services, agents, tools
   and their API tests; `api.md`, `agents.md`, `tools.md`, `testing-api.md`) and the UI half (hooks,
   pages, nav, `homeCards` and their UI tests; `ui.md`, `nav.md`, `testing.md`)
5. **Integrate, yours**: the five app lists (`domains.md`), the unit check at once
   (`pnpm test config packages/kit-testkit/checks/config/units.test.ts`), then `pnpm gate`

**Each brief** names the contract files, the rule files to read and only those, the example file for each
need, and asks it to write files with Write/Edit (never shell heredocs: the rules for a path and the guard
load only then), run its own tests, and report in under 200 words. **Pick the model by the work**: Haiku for
a lookup, Sonnet for a half whose contract is complete, your own model for a judgement or a hard part.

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
The names units and their tests import and the guides name, by package and subpath (generated). Every export, with its lines: `grep -w <Name> docs/kit-sdk/llms.txt docs/kit-testkit/llms.txt`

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
|ui-kit:{AccessBadge,AccessPicker,api,ApiError,Avatar,ChatCardProps,ConfirmModal,EmptyState,FieldError,formatDateTime,Modal,notifyUnauthorized,PageHeader,PaginationControls,SectionPanel,SectionPanelSkeleton,showToast,SideNav,SkeletonRows,timeAgo,UnitSectionProps,UnitSections,UpdateBanner,useAuth,useFeature,useNavigationEntries,usePermissions,useRoleLabel,useTenancyMode,useUiExtensions,VisibilityModal}
|ui-runs:{runOwesAnswer,RunStatusBadge,RunTimeline,useAgentRun,useLiveRun}
|ui-wiring:{defineDomainUi,NavGuard,UiPlugin,withPages}
|units:{extensions,lazyHandler}
|upload-targets:{adaptPluginUploadTarget}
|uploads:{PluginUploadTarget,recordStoredFile,storeUploadedFile}
|root: docs/kit-testkit (@rocketflare/kit-testkit, @testkit)
|conformance/routes/host:{once}
|fixtures/agent-runs:{answerRun,continueRun,decideWithShapes,listReplayableRuns,liveReplayWarnings,readRun,replayRun,startRun}
|fixtures/ai:{AiError,DecisionAnswers,DecisionRequest,FakeChatClient,FakeScript,scriptChatClient,scriptDecisions,sseResponse}
|fixtures/auth:{createTestTenantWithUser,setTestFeature}
|fixtures/bindings:{createExecutionContext,FakeWorkflowStepOptions,RecordingAi,TestEnv}
|fixtures/composition:{composes}
|fixtures/db:{safetyCheck}
|fixtures/entry-points:{testHost}
|fixtures/fixture-agents:{fixtureServer,fixtureShared}
|fixtures/knowledge-facts:{searchOrganisation}
|fixtures/platform:{testPlatform}
|fixtures/server-plugins:{withServerPlugins}
|fixtures/sse:{aguiRun,hangingSseResponse,sseResponse}
|fixtures/test-app:{loadTestApp,needTestKitUi,preloadTestApp,provideTestApp,testAppKitUi}
|fixtures/theme:{stripComments}
|fixtures/ui:{createTestQueryClient,FetchLike,notFoundResponse,ProviderOptions,sessionPermissions,stubSessionFetch}
|integration:{aguiFrames,aguiTypes,bearerHeader,callMcpTool,createFakeWorkflowStep,createTestApiKey,createTestEnv,createTestSession,createTestTenant,createTestUser,deliverEvents,directUpload,errorResponse,IDS,json,linkUserToTenant,makeSession,makeTenant,makeUser,paged,renderWithProviders,request,requestBody,roleThatCan,roleThatCannot,roleWhere,RouteTable,runAgent,runCron,scriptPlatformChat,sessionCookieHeader,setupTestDatabase,stubFetch,stubs,testKitUi,uniqueId,waitOnExecutionContext,withAppRoleMatrix,withKitDefaultRoles,withRoleMatrix}
|setup/latency:{BASE_ASYNC_UTIL_TIMEOUT_MS,latencyFactor,scanTimeout}
|setup/network-guard:{installNetworkGuard,OutboundNetworkError}
|unit:{buildAgentTools,expectOwnContributions,makeAgentToolContext,makeCronCtx,makeJobCtx,makeRequestCtx,makeToolCtx,testContracts}
```
<!-- END:kit-sdk-index -->

## Commands (from the workspace root)

```bash
pnpm preflight                            # read-only check; its `checkout` line names ports and databases
pnpm dev · pnpm dev:stop                  # the app on :3000; stop it with dev:stop, never by killing a pid
pnpm db:generate · pnpm db:migrate        # DDL from the table files / role → migrations → grants
pnpm test api|ui|config|driver [file…]    # the inner loop · pnpm test --failed after a full run
pnpm gate --changed · pnpm gate           # each step over what changed / THE gate, before a push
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
