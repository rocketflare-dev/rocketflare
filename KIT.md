# Rocketflare

The kit for agentic business applications: one multi-tenant app holding every process as a domain, with
agents acting on its records under each user's permissions. A **pnpm workspace**: a Hono API and React UI
in one Cloudflare Worker (`apps/web`), a CLI (`apps/cli`), private zod contracts (`packages/shared`).

## Start here

- **What the kit has, and its known gaps**: `docs/CONCEPTS.md`, an index with one entry per subsystem. Read
  the entry before assuming a capability exists; it names the rule or skill that holds the detail
- **Where the app stands and what comes next**: a new app `/rf-start`; only the setup `/rf-setup` (by hand,
  `SETUP.md`); only the rename `/rf-adapt <slug>`. Settle nothing about the app's design before
  `/rf-start` asks
- **"How do I add…"**: `/rf-how-do-i`. A later kit release: `/rf-upgrade`. A plugin: `/rf-plugin`
- **`/rf-provision` is the user's to run** (it creates paid resources and asks for tokens): asked to
  deploy, tell them to run it. **Run `/rf-security` only when asked**, with the mode and budget agreed
  first

## Commands (from the workspace root)

```bash
pnpm bootstrap · pnpm preflight           # first run in one go / read-only check; its `checkout` line names this checkout's ports and databases
pnpm dev · pnpm dev:stop · pnpm dev:status  # the app on :3000; stop it with dev:stop, never by killing a pid
pnpm dev:db:up && pnpm db:migrate         # local Postgres, then role → migrations → grants
pnpm db:generate · pnpm seed [--demo]     # DDL from the table files / tenant, users, key (and demo data)
pnpm gate --changed · pnpm gate           # each step over what changed / THE gate, before a push
pnpm gate --failed · pnpm test --failed   # only what the last full run left failing
pnpm test api|ui|config|driver [file…]    # the inner loop, with the test database up
pnpm test --kit <folder>                  # a kit package's own tests, after editing it
pnpm cli <command> · pnpm web <script>    # the CLI / any apps/web script
pnpm plugin list --available              # published plugins: look before you build one
pnpm kit:verify · pnpm kit:upgrade        # kit files the app edited / plan a later release
pnpm eval [suite] · pnpm startup          # real-model evals (never in the gate) / Worker start-up time
```

Wrangler lives in `apps/web`: `pnpm --filter @rocketflare/web exec wrangler …`. No credentials are needed
locally: without an email sender, magic links are logged; without a model, chat answers 503.

## Where code goes

```
apps/web/src/<domain>/    an app domain: the app's own concepts and logic (defineDomain)
apps/web/src/plugins/     the plugin seam and each plugin's scaffold
apps/web/src/api/         index.ts (middleware order, mounts), routes/, services/agents/
apps/web/src/ui/          the React app: App.tsx, kit.ts, nav.ts, pages/, theme.css
apps/web/src/kit.ts       the assembly: config, platform, units, roles
apps/web/src/config.ts    the app's own typed vars (appConfig)
apps/cli/src/             the CLI assembly and the domains' commands
apps/evals/               eval suites, datasets and baselines (/rf-evals)
packages/shared/src/      the app's contracts, each domain's under <domain>/
packages/kit-*/           the kit's code; each README.md says where a new thing goes
```

- **Domain or plugin?** A new business process is a **domain**. A **plugin** is a capability that several
  apps or domains reuse. Both are units with the same slots and namespaces
  (`.claude/rules/kit/domains.md`). `example-hr` and `example-sales` are the example domains
- Reach another domain through its `public.ts` (a page: `ui/public.ts`) along a `dependsOn` edge, or by
  its event, never through its tables
- **Import only a kit package's public subpaths**, `@rocketflare/kit-<name>/<subpath>`: a path with
  `/internal/` is the kit's own and may change in any release. A public name goes only after a release
  marked it `@deprecated`, at least one minor later. Packages import only earlier ones: contracts, core,
  ai, agents, mcp, platform-cloudflare, ui, sdk, cli, tools, testkit, evals
- Contracts import only `zod`, siblings and type-only `@casl/ability`; `packages/shared` never imports an
  app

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

## Config

Both tomls' `[vars]` follow one schema; each var is documented in its package's `src/config.ts`. Read it
from `c.get('config')` or `loadConfig(env)`, never `c.env` or `process.env`. `APP_ENV` is the
environment. `DATABASE_DRIVER` missing means `postgres`. `FEATURES_ENABLED` is fail-closed: an
`environmentGated` flag not named there is off in this deployment, whatever its rollout.

## Changing the kit's code

`packages/kit-*` is the kit's code; everything else is the app's: edit it directly. To change kit behaviour,
prefer a unit slot, `@rocketflare/kit-sdk`, config, the role matrix, theme tokens or the scaffold that
calls it. When none carries the change, edit the package file:

1. Run `pnpm test --kit <folder>` (the gate does not) and judge each failure: the change you meant, or a
   bug. Never weaken the kit's test
2. Pin the change in the app's own tests
3. Tell the user what you changed and why. `pnpm kit:upgrade` merges later releases into the edit, and
   writes a conflict into the file with git's markers

A guard pauses the first edit to some kit files and names the seam that fits; the retry goes through. It
refuses generated files: run the command it names.

**Guidance:** this file, every `KIT.md`, `.claude/rules/kit/`, the `rf-*` skills and the kit's documents
belong to the kit, and an upgrade replaces them. Put the app's conventions, corrections and removals in its
own: `CLAUDE.md` (below the `@KIT.md` line), `.claude/rules/app/`, `docs/app/`. Rules load by path.

An app keeps its own `CHANGELOG.md` and writes no porting note.

## Non-Negotiables

- **The gate**: `pnpm gate` passes before every push
- **Tenant isolation**: every query filters by `tenantId` from the auth context, and every tenant table
  calls `tenantIsolation()`. A plugin or a domain proves its own with a second organisation's test
- **A security check lives in the service**, never only in a route
- **Contracts first**: a zod schema, then the route's `validate()`, then the UI and CLI parse the same
  schema. Errors are `{ error, statusCode, code?, details? }`
- **Routes enqueue, never run**: long work is a job or an agent run, a side effect goes through `defer`,
  and concurrency is a claim row, never a `Map`
- **One driver seam**: only `packages/kit-core/src/db/client.ts` knows `postgres` from `neon`
- **Two tomls, one shape**: bindings, class names, limits and crons are identical in
  `apps/web/wrangler{,.staging}.toml`; account-scoped names differ
- **Secrets** never go in a toml, git, a log or a response
- **No `process.env` and no Node-only API** in `apps/web/src/` or a package's `src/`
- **A plugin composes, never redefines**: everything carries its id, it ships no migration and edits no
  toml
- **Docs in sync**: a behaviour change updates its doc in the same PR
  (`.claude/rules/kit/code-quality.md`)
- **Release = root version**: the git tag equals the root `package.json` `version`. Released history is
  never rewritten: every copy pins a commit of it
