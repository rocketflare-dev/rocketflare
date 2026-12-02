/**
 * The package map: which of today's files each future `packages/kit-*` package will hold, and
 * which stay in the app's shell (docs/plans/hybrid-kit-1-0.md §6, §7). Data only; the checker that
 * enforces it is `./kit-boundaries.mjs`, driven by `pnpm kit:boundaries`.
 *
 * **Order is the rule.** `KIT_PACKAGES` is listed lowest first. A package may import itself and
 * any package EARLIER in the list; importing a later one is an upward dependency, and importing
 * the shell is never allowed. Nothing has moved yet: this map describes where each file is going,
 * so the lint can hold every new import to the boundaries the move will need.
 *
 * **Every file classifies exactly once.** A file in scope (`SCOPE`) is in one package, in the
 * shell, or in an installed plugin's tree or an app domain's tree (both discovered, not listed —
 * see `../kit-boundaries.mjs`). A file no glob claims, or two groups claim, is an error, so a new
 * file is placed on purpose. Globs are anchored repo paths: `*` stays inside one segment, `**`
 * spans any depth (`globToRegExp` in `./gate-changed.mjs`). A `!glob` in a group's list removes
 * what that group's own positive globs matched; it never hands the file to another group, so the
 * file still has to be claimed by exactly one other entry.
 *
 * **Placement follows the plan's "Comes from" column**, then the code. Where the plan is silent or
 * ambiguous the choice is commented at the glob. A file that must be SPLIT before the move — part
 * of it belongs to another package or to the shell — is classified by where it sits today and
 * listed in `SPLIT` with the reason, so the report can show the work.
 *
 * **Contexts inside a package.** A package may list `contexts`: ordered sub-groups by path, with
 * the same glob rules, lowest first. Every file of the package must fall in exactly one, and a file
 * importing a LATER context of its own package is a `context` crossing, ratcheted in its own
 * baseline. Only `kit-ai` has them (plan §17, decision 24): the boundary is held without the cost
 * of another package.
 *
 * Kit repository only (`kitOnly` in `.rocketflare.json`): a copy is not restructured by this map.
 */

/** The folders whose files must all classify. Anything else is out of scope. */
export const SCOPE = Object.freeze([
  'apps/web/src/',
  'apps/cli/src/',
  'packages/shared/src/',
  'apps/evals/kit/',
  // The test support that becomes `kit-testkit`: `@testkit/*`, helpers, mocks, setup files.
  'apps/web/tests/kit/',
  'apps/web/tests/helpers/',
  'apps/web/tests/mocks/',
  'apps/web/tests/setup.ts',
  'apps/web/tests/api-setup.ts',
  'apps/web/tests/api-fixtures-setup.ts',
  // The app's hand-in to the test kit (shell): in scope, so an import of it from the kit is seen.
  'apps/web/tests/test-app.ts',
  'scripts/',
  'apps/web/scripts/',
])

/** Never classified: guidance travels separately (plan §13), and build output is not source. */
export const IGNORED = Object.freeze([
  '**/*.md',
  '**/node_modules/**',
  '**/dist/**',
  '**/.wrangler/**',
  '**/.DS_Store',
])

const W = 'apps/web/src'
const API = `${W}/api`
const SVC = `${API}/services`
const SCHEMA = `${W}/db/schema`
const CLI = 'apps/cli/src'
const SHARED = 'packages/shared/src'

/** `<dir>/<name>.ts` for each name: a package's tables are listed by file. */
const files = (dir, names, ext = '.ts') => names.map(n => `${dir}/${n}${ext}`)

/**
 * The app's side of `packages/shared/src` beyond its unit lists (plan step 6, §1): the five
 * composers, which publish the names they always did from the app's contracts object
 * (`units.ts`), the timeline file and the two barrels, which only re-export them. None holds kit
 * logic: the builders, the generic schemas and the registered types are `kit/<module>`, which is
 * what kit code imports. Shell, and published plugins keep importing them at these paths.
 */
export const APP_CONTRACT_FILES = Object.freeze(
  files(SHARED, [
    'ai/agents',
    'jobs',
    'permissions',
    'features',
    'realtime',
    'ai/agent-timeline',
    'index',
    'ai/index',
  ])
)

/**
 * The routers an outside specification fixes (plan §8.12). They sit in `routes/` but are package
 * code, and the shell's `routes/**` glob excludes them by name.
 */
export const PROTOCOL_ROUTERS = Object.freeze({
  [`${API}/routes/mcp.ts`]: 'kit-mcp',
  [`${API}/routes/oauth.ts`]: 'kit-mcp',
  [`${API}/routes/agui.ts`]: 'kit-ai',
  [`${API}/routes/identity-events.ts`]: 'kit-core',
  [`${API}/routes/ws.ts`]: 'kit-core',
})

const routersOf = id =>
  Object.entries(PROTOCOL_ROUTERS)
    .filter(([, pkg]) => pkg === id)
    .map(([file]) => file)

/**
 * The packages, lowest first; `files` claims today's paths. Twelve, deliberately coarse: every
 * import that crosses a package line becomes a public export someone has to keep, so a package is
 * as large as the code that is always used together. `kit-core` therefore holds what no app runs
 * without (observability, identity, org, uploads beside the core proper), `kit-ai` holds chat and
 * knowledge (they import each other), and `kit-agents` stays separate because it is the block a
 * copy edits, so a patch or eject of it stays small. Inside the merged packages the globs stay
 * grouped under the sub-area they came from, so a later re-split is a cut along those comments.
 * `pnpm kit:boundaries --matrix` shows the import counts the order rests on.
 */
export const KIT_PACKAGES = Object.freeze([
  {
    id: 'kit-contracts',
    // Not `**`: an app domain's contracts (`packages/shared/src/<domain>/`) and a plugin's must
    // stay unclaimed here, so they fall to their own groups.
    files: [
      `${SHARED}/*.ts`,
      `${SHARED}/ai/**`,
      // The kit's generic contract builders and registry: they import nothing app-owned.
      `${SHARED}/kit/**`,
      `${SHARED}/plugins/api.ts`,
      `${SHARED}/plugins/types.ts`,
      `!${SHARED}/app.ts`,
      `!${SHARED}/units.ts`,
      // The app's contracts object, built from its units: the app's, like `units.ts`.
      `!${SHARED}/contracts.ts`,
      // The example agents' keys are a unit the app owns, like a domain's contracts.
      `!${SHARED}/ai/example-agents.ts`,
      // The app's composers and what only re-exports them: see `APP_CONTRACT_FILES`.
      ...APP_CONTRACT_FILES.map(f => `!${f}`),
    ],
  },
  {
    id: 'kit-core',
    files: [
      // core: the config builder and kit-core's slice, the platform interface, permissions, the
      // database, middleware, dispatch. The app's composition, `config.ts`, is the shell's.
      `${W}/kit-config/**`,
      `${W}/platform/**`,
      // The Cloudflare implementation of the interface sits beside it until the move.
      `!${W}/platform/cloudflare/**`,
      `${W}/permissions/**`,
      `${W}/db/client.ts`,
      `${W}/db/tenant-scope.ts`,
      ...files(SCHEMA, [
        '_helpers',
        'rls',
        'users',
        'tenants',
        'tenant-users',
        'feature-flags',
        'plugin-events',
      ]),
      // Each package's schema slice (`pkg/<package>.ts`): the entry its files import tables from;
      // and kit-core's fields on `users` and `tenants`, which the shell's `relations()` calls spread.
      ...files(`${SCHEMA}/pkg`, ['core', 'core-relations']),
      `${API}/middleware/**`,
      `${API}/utils/**`,
      `${API}/types.ts`,
      `${API}/scheduled.ts`,
      // The unit types every dispatch reads, and kit-core's own unit (its jobs and crons). The other
      // kit packages' units sit in their own folders (`services/{ai,agents,mcp}/kit-unit.ts`).
      `${API}/units.ts`,
      `${API}/kit-unit.ts`,
      // Inbound email dispatch, the `email` handler: dispatch like cron's, so core. It is a
      // Cloudflare-only capability (Email Routing) and the platform rule shows where it touches it.
      `${API}/email.ts`,
      `${API}/email-address.ts`,
      `${API}/queues/jobs.ts`,
      `${API}/queues/handlers/email-send.ts`,
      `${API}/queues/handlers/event-deliver.ts`,
      ...files(SVC, [
        'email',
        'features',
        'jobs',
        'realtime',
        'storage',
        // The public-site cache's kill switch, read by `middleware/public-sites.ts`.
        'public-site-switch',
      ]),
      `${SVC}/events/*.ts`,

      // observability: tracing and the span store
      `${API}/observability/**`,
      `${SCHEMA}/ai-spans.ts`,

      // org: tenants, members, groups, invitations, grants, activity, notifications
      ...files(SVC, [
        'access',
        'access-sql',
        'activity',
        'admin',
        'admin-console',
        'domain-grant-admin',
        'domain-grants',
        'domain-settings',
        'domain-switch',
        'group-admin',
        'groups',
        'home',
        'invitation-admin',
        'invitations',
        'member-ability',
        'members',
        'notifications',
        // the role matrix's conditions as SQL, beside the visibility predicates
        'rules-sql',
        'tenant-admin',
        'tenant-tasks',
        'tenants',
        'unit-hooks',
      ]),
      `${API}/queues/handlers/activity-record.ts`,
      `${API}/queues/handlers/tenant-purge.ts`,
      ...files(SCHEMA, [
        'access-requests',
        'activity-events',
        'domain-grants',
        'domain-settings',
        'groups',
        'invitation-send-counters',
        'notifications',
        'team-invitations',
        'tenant-creation-counters',
        'tenant-settings',
        'tenant-user-settings',
      ]),

      // identity: sessions, API keys, magic links, OIDC, IdP-managed tenancy
      `${API}/auth/**`,
      ...files(SVC, ['api-keys', 'auth', 'idp-tenancy', 'profile']),
      ...files(SCHEMA, ['api-keys', 'user-sessions', 'magic-link-tokens', 'oauth-providers']),

      // uploads: presign, confirm, the upload targets, and the index of stored objects (`files`:
      // avatars and uploads are core's; a knowledge document's original is a `files` row too)
      `${SVC}/uploads/**`,
      ...files(SCHEMA, ['files', 'pending-uploads']),

      ...routersOf('kit-core'),

      // testing: the neutral fakes of the `Platform` interface kit-core declares (a recording jobs
      // queue, hub and run engine; memory storage, rate limiter and locks; a recording model
      // runtime). A fake ships with the interface it fakes, so the Cloudflare binding fakes above
      // kit-core and the test kit can both build on them (Phase B: kit-core's testing entry).
      ...files('apps/web/tests/mocks', [
        'jobs-queue',
        'limits',
        'models',
        'realtime-hub',
        'runs',
        'storage',
      ]),
    ],
  },
  {
    id: 'kit-ai',
    files: [
      // ai: model resolution, chat, prompts; tools, the tool loop and the budget engine (`ai/tools/`,
      // `ai/agent-loop.ts`, `ai/budgets.ts`): chat, agents and MCP share them
      `${SVC}/ai/**`,
      ...files(SVC, ['prompts', 'prompt-visibility']),
      ...files(`${API}/queues/handlers`, [
        'chat-compact',
        'document-contextualize',
        'document-convert',
        'document-index',
        'document-reembed',
      ]),
      ...files(SCHEMA, [
        'agent-models',
        'ai-configs',
        'ai-usage',
        // The organisation's autonomy limits: read by the tool surfaces (`ai/tools/surface-limits.ts`)
        // and by the agent runtime above them.
        'autonomy-limits',
        'chunks',
        'conversations',
        'document-groups',
        'documents',
        'messages',
        'prompt-overrides',
      ]),
      // The slice, its database views (the package's and one per context below the top one), and
      // the fields kit-ai adds to the shell's `relations()` calls.
      ...files(`${SCHEMA}/pkg`, [
        'ai',
        'ai-database',
        'ai-inference-database',
        'ai-knowledge-database',
        'ai-relations',
        'ai-spend-database',
      ]),

      // knowledge: facts and entities (retrieval, chunking, rerank, fusion and the knowledge part of
      // Home live in `services/ai/` today and are matched above)
      `${SVC}/knowledge/**`,
      `${API}/queues/handlers/knowledge-extract.ts`,
      ...files(SCHEMA, ['knowledge-entities', 'knowledge-facts', 'knowledge-value-judgements']),

      ...routersOf('kit-ai'),
    ],
    // The contexts inside kit-ai (plan §17, decision 24): named groups, lowest first, held by the
    // lint instead of by more packages. A file may import its own context and earlier ones; an
    // import of a later one is a `context` crossing. Every kit-ai file is in exactly one.
    contexts: [
      {
        // The neutral budget engine and the usage ledger it reads. Every context writes the
        // ledger (`recordUsage`), so it sits below them all.
        id: 'spend',
        files: [
          `${SVC}/ai/budgets.ts`,
          // kit-ai's config slice: its keys, read by every context, so it sits below them all.
          `${SVC}/ai/config.ts`,
          // Home's spend part reads the ledger alone; the unit's Home sections carry it.
          `${SVC}/ai/home-spend.ts`,
          `${SVC}/ai/tokens.ts`,
          `${SVC}/ai/usage.ts`,
          `${SCHEMA}/ai-usage.ts`,
          // The context's database view: kit-core's tables and the ledger.
          `${SCHEMA}/pkg/ai-spend-database.ts`,
        ],
      },
      {
        // Models and providers, the tool loop and its plumbing, AG-UI, tracing, the prompt engine
        // (knowledge and chat both render prompts) and the decision engines.
        id: 'inference',
        files: [
          ...files(`${SVC}/ai`, [
            'agent-loop',
            'agent-models',
            'agui',
            'client',
            'configs',
            'connection-test',
            'deterministic-embedding',
            'egress-guard',
            'errors',
            'prompt-admin',
            'providers',
            'rerank',
            'resolve',
            'tracing',
            'types',
            'usage-tap',
          ]),
          `${SVC}/ai/decisions/**`,
          ...files(`${SVC}/ai/tools`, [
            'context',
            'egress',
            'egress-required',
            'governance',
            'requester-urls',
            'surface-limits',
            'surfaces',
          ]),
          ...files(SVC, ['prompts', 'prompt-visibility']),
          ...files(SCHEMA, ['agent-models', 'ai-configs', 'autonomy-limits', 'prompt-overrides']),
          `${SCHEMA}/pkg/ai-inference-database.ts`,
        ],
      },
      {
        // Documents, chunks, files, ingest and retrieval, facts, and the knowledge tools. The
        // built-in tool list (`tools/index.ts`) is those tools, so it is here.
        id: 'knowledge',
        files: [
          ...files(`${SVC}/ai`, [
            'chunking',
            'contextualize',
            'convert',
            'document-content',
            'document-visibility',
            'documents',
            'files',
            'fusion',
            'home-knowledge',
            'ingest',
            'platform-documents',
            'reindex',
            'retrieval',
            'upload-target',
          ]),
          ...files(`${SVC}/ai/tools`, [
            'event-summary',
            'get-document',
            'index',
            'list-documents',
            'lookup-facts',
            'search-knowledge',
            'tool-units',
          ]),
          `${SVC}/knowledge/**`,
          ...files(`${API}/queues/handlers`, [
            'document-contextualize',
            'document-convert',
            'document-index',
            'document-reembed',
            'knowledge-extract',
          ]),
          ...files(SCHEMA, [
            'chunks',
            'document-groups',
            'documents',
            'knowledge-entities',
            'knowledge-facts',
            'knowledge-value-judgements',
          ]),
          `${SCHEMA}/pkg/ai-knowledge-database.ts`,
        ],
      },
      {
        // Chat, and what assembles the whole package: its unit, its Home sections (chat and
        // knowledge together) and its schema slice, which re-export every context. A lower file
        // importing the slice crosses; importing the table's own file does not.
        id: 'conversation',
        files: [
          ...files(`${SVC}/ai`, [
            'chat-history',
            'chat-stats',
            'chat-turn',
            'conversations',
            'home-sections',
            'kit-unit',
          ]),
          `${API}/queues/handlers/chat-compact.ts`,
          ...files(SCHEMA, ['conversations', 'messages']),
          ...files(`${SCHEMA}/pkg`, ['ai', 'ai-database', 'ai-relations']),
          ...routersOf('kit-ai'),
        ],
      },
    ],
  },
  {
    id: 'kit-agents',
    files: [
      // `definition.ts` (what an agent is, and the `AgentDirectory` the services take) is matched
      // here; the app's list of agents (`registry.ts`) and its examples are the shell's.
      `${SVC}/agents/**`,
      `!${SVC}/agents/registry.ts`,
      `!${SVC}/agents/examples/**`,
      // The run, agent and domain levels of budgets; the neutral engine is kit-ai's `ai/budgets.ts`.
      `${SVC}/budgets.ts`,
      // Feedback and evals read runs and their events beside chat messages: the highest they read.
      ...files(SVC, ['evals', 'feedback']),
      // The trace reader joins spans to runs and chat messages: the highest package it reads.
      `${SVC}/traces.ts`,
      `${API}/workflows/agent-run-body.ts`,
      `${SCHEMA}/agent-run-*.ts`,
      ...files(SCHEMA, ['agent-runs', 'ai-feedback', 'audit-events', 'budget-overrides']),
      ...files(`${SCHEMA}/pkg`, [
        'agents',
        'agents-database',
        'agents-relations',
        'agents-supplements',
      ]),
    ],
  },
  {
    id: 'kit-mcp',
    files: [
      `${SVC}/mcp/**`,
      ...files(SCHEMA, ['mcp', 'oauth']),
      ...files(`${SCHEMA}/pkg`, ['mcp', 'mcp-database']),
      ...routersOf('kit-mcp'),
    ],
  },
  {
    // Above every platform-neutral server package: it IMPLEMENTS kit-core's `Platform` interface
    // and wraps their engines (the run body, the hub), and only the shell (`worker.ts`, `kit.ts`)
    // imports it, so the `upward` rule keeps every neutral package off it.
    id: 'kit-platform-cloudflare',
    files: [
      `${W}/platform/cloudflare/**`,
      `${API}/workflows/agent-run.ts`,
      // Its testing entry (plan step 5, §1): the fakes of the Cloudflare bindings a test env carries
      // (`createTestEnv`, `stubs`, the platform built over them), and the `cloudflare:workers`
      // module the test runner aliases. The test kit's integration entry re-exports them (H8).
      'apps/web/tests/mocks/bindings.ts',
      'apps/web/tests/mocks/cloudflare-workers.ts',
    ],
  },
  {
    id: 'kit-ui',
    files: [
      `${W}/ui/components/**`,
      `${W}/ui/hooks/**`,
      `${W}/ui/lib/**`,
      `${W}/ui/stores/**`,
      // The kit's stylesheet (plan §8.7): structure and primitives, with its own `@source` lines.
      `${W}/ui/styles/**`,
    ],
  },
  {
    id: 'kit-sdk',
    files: [
      `${W}/plugins/api/**`,
      // The three declared entries that read the app's assembled lists or its choice of runtime are
      // the app's (plan step 5, H5): `@/plugins/api` re-exports the SDK's `sdk.ts` and adds
      // `listAgents`, the Cloudflare `workflowCtx` and friends; `peers` reads the unit list; `ui`
      // re-exports `ui-kit.ts` and adds what reads the app's UI assembly (step 7 §1).
      `!${W}/plugins/api/index.ts`,
      `!${W}/plugins/api/peers.ts`,
      `!${W}/plugins/api/ui.ts`,
      `${W}/plugins/types.ts`,
      // The declared entry `@/db/schema/kit`: build-time table symbols for a plugin's schema. Only
      // plugins import it, and it re-exports core and org tables, so it is facade, not core.
      `${SCHEMA}/kit.ts`,
    ],
  },
  {
    id: 'kit-cli',
    files: [
      `${CLI}/*.ts`,
      `!${CLI}/cli.ts`,
      `!${CLI}/app.ts`,
      `${CLI}/commands/**`,
      `${CLI}/utils/**`,
      `${CLI}/plugins/api.ts`,
      `${CLI}/plugins/types.ts`,
    ],
  },
  {
    id: 'kit-tools',
    files: [
      'scripts/**',
      'apps/web/scripts/**',
      // The app's entries to three of its tools: each wires the app in and calls the library half
      // (`apps/web/scripts/lib/{seed,agent-replay,tool-egress}.ts`), which is kit-tools.
      ...files('apps/web/scripts', ['seed', 'agent-replay', 'tool-egress']).map(f => `!${f}`),
    ],
  },
  {
    id: 'kit-testkit',
    files: [
      'apps/web/tests/kit/**',
      'apps/web/tests/helpers/**',
      'apps/web/tests/mocks/**',
      // The binding fakes are the Cloudflare package's testing entry, the neutral fakes kit-core's.
      '!apps/web/tests/mocks/bindings.ts',
      '!apps/web/tests/mocks/cloudflare-workers.ts',
      ...files('apps/web/tests/mocks', [
        'jobs-queue',
        'limits',
        'models',
        'realtime-hub',
        'runs',
        'storage',
      ]).map(f => `!${f}`),
      'apps/web/tests/setup.ts',
      'apps/web/tests/api-setup.ts',
    ],
  },
  {
    id: 'kit-evals',
    files: ['apps/evals/kit/**'],
  },
])

/**
 * The declared plugin API entries that are the app's (shell) files over the SDK: a plugin imports
 * them by design (`docs/plugin-api.md`), so a plugin's edge into one is not a shell crossing. Any
 * other kit package reaching them still is: kit code imports the SDK file itself.
 */
export const PLUGIN_SHELL_ENTRIES = Object.freeze([
  'apps/web/src/plugins/api/index.ts',
  'apps/web/src/plugins/api/peers.ts',
  'apps/web/src/plugins/api/ui.ts',
])

/**
 * Where a plugin's seeded host files live (`hostFiles`, imported as `@/host/<id>/…`;
 * `docs/plugin-api.md`). The developer owns them from the moment they are seeded: an upgrade never
 * touches them and a remove leaves them, so they are the app's (shell), not the plugin's tree. The
 * plugin that seeded a directory may import it, as it imports a declared entry; any other plugin,
 * and every kit package, crosses into the shell.
 */
export const PLUGIN_HOST_DIR = `${W}/host/`

/** True when `file` is in plugin `pluginId`'s own seeded host directory. */
export const isOwnHostFile = (pluginId, file) => file.startsWith(`${PLUGIN_HOST_DIR}${pluginId}/`)

/** What stays the app's own (plan §7). App domains and plugin trees are discovered, not listed. */
export const SHELL = Object.freeze({
  id: 'shell',
  files: [
    // `kit.ts`: the app's assembly of the kit, handed to the entry points (env → config, platform).
    ...files(W, ['app', 'app-ui', 'app-schema', 'worker', 'kit']),
    // The app's brand: its name, tagline and dev accounts' domain as plain data (the seed reads
    // it too), and its mark and sign-in drawing (`ui/brand/`), handed to `createKitUi`.
    `${W}/brand.ts`,
    `${W}/ui/brand/**`,
    // The app's config: the packages' slices, its own and its units' vars, composed (plan step 6).
    `${W}/config.ts`,
    // The app's binding type and its registration in the kit's type registry: platform-specific,
    // so kit code sees it only as `RegisteredBindings`.
    `${W}/env.ts`,
    `${API}/index.ts`,
    `${API}/routes/**`,
    ...Object.keys(PROTOCOL_ROUTERS).map(f => `!${f}`),
    `${SVC}/agents/registry.ts`,
    `${SVC}/agents/examples/**`,
    `${SCHEMA}/index.ts`,
    `${SCHEMA}/relations.ts`,
    ...files(`${W}/plugins`, ['server', 'ui', 'schema', 'worker-exports']),
    // The plugin API's barrel, its peers entry and its UI entry, over the SDK (H5; see kit-sdk).
    `${W}/plugins/api/index.ts`,
    `${W}/plugins/api/peers.ts`,
    `${W}/plugins/api/ui.ts`,
    `${W}/units/**`,
    `${W}/shared/**`,
    // A plugin's seeded host files (`PLUGIN_HOST_DIR`): the developer's from the day they land.
    `${PLUGIN_HOST_DIR}**`,
    `${W}/ui/App.tsx`,
    `${W}/ui/main.tsx`,
    // The app's UI assembly (`createKitUi`, the UI twin of `kit.ts`) and its nav (step 7 §1).
    `${W}/ui/kit.ts`,
    `${W}/ui/nav.ts`,
    `${W}/ui/index.html`,
    // The app's stylesheet entry and its theme tokens (plan §8.7); the kit's is `ui/styles/`.
    `${W}/ui/index.css`,
    `${W}/ui/theme.css`,
    `${W}/ui/pages/**`,
    `${W}/ui/public/**`,
    ...files(CLI, ['cli', 'app']),
    `${CLI}/plugins/index.ts`,
    ...files(SHARED, ['app', 'units', 'contracts']),
    `${SHARED}/ai/example-agents.ts`,
    `${SHARED}/plugins/index.ts`,
    // The composers, the timeline and the barrels: the app's contracts object, published.
    ...APP_CONTRACT_FILES,
    // The test kit's side of the app (plan step 5, S15). `tests/test-app.ts` hands the app to the
    // test kit, as `kit.ts` hands it to the entry points: its kit, schema, Hono app and barrels.
    // `api-fixtures-setup.ts` installs the test kit's fixture agents into the app's barrels for the
    // `api-fixtures` project, before the app is first imported: both are the app's setup files.
    'apps/web/tests/test-app.ts',
    'apps/web/tests/api-fixtures-setup.ts',
    // The app's entries to the seed, the agent replay and the tool egress report (plan step 5,
    // S15): each hands the app's database, units, agents or platform to its kit-tools library.
    ...files('apps/web/scripts', ['seed', 'agent-replay', 'tool-egress']),
  ],
})

/**
 * Files that must be split before the move: each is classified by where it sits today. `into`
 * names where the parts go; `plan` the section that asks for it.
 */
export const SPLIT = Object.freeze([
  // ---- registries that name feature packages from below them (plan §6, §8.3)
  {
    file: `${W}/permissions/abilities.ts`,
    into: ['kit-core', 'kit-ai', 'kit-agents', 'kit-mcp'],
    plan: '§6',
    reason:
      'the CASL builder hardcodes the ai, agents and mcp subjects; each unit carries its grants',
  },
  {
    file: `${SVC}/prompts.ts`,
    into: ['kit-ai', 'shell'],
    plan: '§7',
    reason: '`CORE_PROMPT_REGISTRY` holds the example agents’ three prompts, which are the app’s',
  },
  // ---- fat routes (plan §8.1): the logic moves down, the route stays an example
  ...[['chat', 'kit-ai', 'list and count queries']].map(([route, pkg, what]) => ({
    file: `${API}/routes/${route}.ts`,
    into: ['shell', pkg],
    plan: '§8.1',
    reason: `fat route: ${what}`,
  })),
  {
    file: `${API}/routes/agui.ts`,
    into: ['kit-ai'],
    plan: '§8.1',
    reason: 'protocol router (package code) that also carries thread resolution to move down',
  },
  {
    file: `${API}/routes/mcp.ts`,
    into: ['kit-mcp'],
    plan: '§8.1',
    reason: 'protocol router; request handling and the deployment gate move into services',
  },
  {
    file: `${API}/routes/oauth.ts`,
    into: ['kit-mcp'],
    plan: '§8.1',
    reason: 'protocol router; authorize, token, discovery and error mapping move into services',
  },
  // ---- pages holding reusable components (plan §8.2)
  ...[
    ['chat/ChatPage.tsx', 'the chat thread'],
    ['documents/FactsBrowser.tsx', 'the knowledge widgets'],
  ].map(([page, what]) => ({
    file: `${W}/ui/pages/${page}`,
    into: ['shell', 'kit-ui'],
    plan: '§8.2',
    reason: `page holds a reusable component: ${what}`,
  })),
])

/** Where kit-ui's files sit today; an entry below is a module path under it, without extension. */
export const KIT_UI_ROOT = `${W}/ui`

/**
 * kit-ui's public modules (step 7 §5): what a page, the app's shell, a domain, a plugin's UI or
 * another package may import. Each becomes one subpath of `@rocketflare/kit-ui` in Phase B
 * (`./components/shared`, `./hooks/useAuth`…), listed one for one in `exports`: no `./*` wildcard,
 * so a module missing here is not importable from outside. An area barrel is one entry
 * (`components/shared` is its `index.ts`); a module two folders deep is listed by its own path.
 * Any other kit-ui file is internal, and an import of one from outside kit-ui is an `internal`
 * crossing (`./kit-boundaries.mjs`), ratcheted in its own baseline. Taken from what was imported
 * from outside when the rule was written, then reviewed file by file; step 8 narrows it.
 */
export const KIT_UI_ENTRIES = Object.freeze([
  // The assembly the app builds (`createKitUi`), the nav model and its guard consts, the slot
  // types a unit fills, and the readers of the assembled lists.
  'lib/kit-ui',
  'lib/kit-nav',
  'lib/nav-config',
  'lib/settings-path',
  'lib/plugin-extensions',
  'lib/feature-guards',
  'components/plugin-slots',
  'components/SideNav',
  'hooks/useNavigationEntries',
  'hooks/useNavGuard',

  // The frame `App.tsx` mounts: providers, guards, the header's parts and the query client.
  'components/BrandFavicon',
  'components/ConnectionBanner',
  'components/ErrorBoundary',
  'components/Layout',
  'components/LoadingIndicator',
  'components/NotificationsBell',
  'components/OrgSwitcher',
  'components/PendingInvitationsBanner',
  'components/PluginHeaderSlot',
  'components/PluginHomeCards',
  'components/ProtectedRoute',
  'components/RequireGuard',
  'components/ScrollToTop',
  'components/UserMenu',
  'components/WebSocketProvider',
  'components/WebSocketStatus',
  'components/permissions/AbilityContext',
  'lib/queryClient',
  'lib/navigation',

  // The primitives every page is built from: the eager barrel and the small shared helpers.
  'components/shared',
  'components/RoleBadge',
  'components/icons/ProviderIcons',
  'lib/api-client',
  'lib/format',
  'lib/highlight',
  'lib/stacked-table',

  // Signing in: the card the auth pages share, the dev accounts (the seed reads them too) and the
  // session hooks.
  'components/AuthCard',
  'components/MagicLinkSentCard',
  'lib/dev-accounts',
  'lib/dev-account-label',
  'hooks/useAuth',
  'hooks/useAuthMethods',
  'hooks/useSignIn',
  'hooks/useCliSignIn',
  'hooks/useOAuthConsent',

  // The organisation: people, groups, access, invitations, activity, Home's data, admin.
  'hooks/useAccessRequests',
  'hooks/useActivity',
  'hooks/useAdminAccessRequests',
  'hooks/useAdminTenants',
  'hooks/useAdminUsers',
  'hooks/useApiKeys',
  'hooks/useArrivals',
  'hooks/useBudgetOverrides',
  'hooks/useDomainGrants',
  'hooks/useFeatureFlags',
  'hooks/useGroups',
  'hooks/useHome',
  'hooks/useInvitations',
  'hooks/useMemberAccess',
  'hooks/useMembers',
  'hooks/useNotifications',
  'hooks/usePermissions',
  'hooks/useProfile',
  'hooks/useShareableGroups',
  'hooks/useTenant',
  'hooks/useUnitHref',
  'hooks/useUnitInventory',
  'lib/activity-words',
  'lib/domain-flows',
  'lib/group-in-use',
  'lib/notificationLink',

  // Form and page plumbing a settings or admin page composes with.
  'hooks/useDebounce',
  'hooks/useDraft',
  'hooks/useFlash',
  'hooks/useInUseDelete',

  // Agents: the run modal and its form lookup (the app owns the registry), the run workspace's
  // timeline and its model, the runs table and badges, and the hooks over runs.
  'components/agents/RunAgentModal',
  'components/agents/RunInputSummary',
  'components/agents/RunStatusBadge',
  'components/agents/RunsTable',
  'components/agents/agentMetrics',
  'components/agents/rowLink',
  'components/agents/forms/SchemaForm',
  'components/agents/forms/registry',
  'components/agents/forms/types',
  'components/agents/interrupts/ActionRequiredPanel',
  'components/agents/timeline/RunTimeline',
  'components/agents/timeline/timelineModel',
  'components/agents/timeline/toolResults',
  'hooks/useAgentModels',
  'hooks/useAgents',
  'hooks/useLiveRun',
  'hooks/useMayAnswer',
  'lib/home-runs',

  // AI: chat, its stream, the inspectors' rows, feedback, model settings, prompts, MCP.
  'components/ai/ChatBubble',
  'components/ai/ChatStatsPanel',
  'components/ai/FeedbackThumbs',
  'components/ai/Markdown',
  'components/ai/StatRows',
  'components/mcp/McpConnectionsTable',
  'hooks/useAiConfig',
  'hooks/useAiConfigForm',
  'hooks/useAiUsage',
  'hooks/useChat',
  'hooks/useCitationSources',
  'hooks/useFeedback',
  'hooks/useHandOver',
  'hooks/useMcp',
  'hooks/usePrompts',
  'lib/aguiStream',

  // Knowledge: documents, the upload and ingest forms, facts and entities, search.
  'components/documents/IngestTextForm',
  'components/documents/UploadDocumentForm',
  'components/knowledge/EntityFactsCard',
  'components/knowledge/FactParts',
  'components/knowledge/PossibleMatch',
  'components/knowledge/ReviewItem',
  'hooks/useDocuments',
  'hooks/useKnowledge',
  'lib/knowledge-search',
])

/** kit-ui's stylesheet, imported by the app's `index.css`; Phase B exports it as `./styles.css`. */
export const KIT_UI_STYLESHEET = 'styles/kit.css'

/**
 * The packages whose public modules are listed: `root` is where the package's files sit today,
 * `entries` its public modules under it. An import from outside the package into any other of its
 * files is an `internal` crossing. Only kit-ui has a list so far.
 */
export const PACKAGE_ENTRIES = Object.freeze({
  'kit-ui': { root: KIT_UI_ROOT, entries: KIT_UI_ENTRIES },
})
