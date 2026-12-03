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
 * **Entries.** Where each package's files go (`PACKAGE_ROOTS`, a file's future subpath) and what
 * each package offers outside itself: its public modules (`PACKAGE_ENTRIES`) and the ones only
 * other kit packages may import (`INTERNAL_ENTRIES`). `packageEntries(id)` reads them back with
 * each module's tier and file, for the ledger and the Phase B codemod.
 *
 * Kit repository only (`kitOnly` in `.rocketflare.json`): a copy is not restructured by this map.
 */

import fs from 'node:fs'
import path from 'node:path'
import { globToRegExp } from './gate-changed.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '../..')

/** The folders whose files must all classify. Anything else is out of scope. */
export const SCOPE = Object.freeze([
  'apps/web/src/',
  'apps/cli/src/',
  'packages/shared/src/',
  'apps/evals/kit/',
  // The app's eval suites over the eval kit: in scope, so what they import of it is seen.
  'apps/evals/suites/',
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
      // The route contracts the sealed clients call and the app's routes keep.
      `${SHARED}/routes/**`,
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
        // who a job runs as: its envelope's stamp and the lost-access policy
        'job-actor',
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
        'activity-writer',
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
        'email',
        'jobs-queue',
        'limits',
        'models',
        'public-site-switches',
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
      // (`apps/web/scripts/lib/{seed,agent-replay,tool-egress}.ts`), which is kit-tools; and the
      // roles table, which renders the app's matrix through kit-core's `rolesTable`.
      ...files('apps/web/scripts', ['seed', 'agent-replay', 'tool-egress', 'roles-table']).map(
        f => `!${f}`
      ),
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
        'email',
        'jobs-queue',
        'limits',
        'models',
        'public-site-switches',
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
    // S15): each hands the app's database, units, agents or platform to its kit-tools library. The
    // roles table writes the app's matrix (`kit.roles`) as `docs/roles-table.md`.
    ...files('apps/web/scripts', ['seed', 'agent-replay', 'tool-egress', 'roles-table']),
    // The app's eval suites (its agents', chat's and knowledge's), run by `pnpm eval` over the
    // eval kit, as its tests run over the test kit.
    'apps/evals/suites/**',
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

// ---------------------------------------------------------------- where each file goes

/**
 * Where each package's files go in Phase B: `[from, to]` pairs, a folder of today's checkout and
 * the folder under the package's `src/` it becomes (`''` is `src/` itself). A file's FUTURE
 * SUBPATH is `./` + `to` + its path under `from`, without the extension and without a trailing
 * `/index` (`apps/web/src/api/services/jobs.ts` in kit-core is `./services/jobs`); a module at
 * the package root (`index.ts` under a `''` root) is `.`. The longest matching `from` wins. This
 * is the one mapping: the entry lists below are written in it, the ledger keys its rows by it,
 * and the Phase B codemod moves each file to `packages/<id>/src/<subpath>` and writes `exports`
 * from it, which is the entry rule `./source-roots.mjs` resolves (`@rocketflare/kit-x/y` →
 * `src/y.ts` or `src/y/index.ts`). `kit-boundaries.test.ts` holds it to one subpath per file.
 *
 * The folders keep their layout (step 7 §5: `ui/components` → `src/components`), so a subpath
 * reads like today's alias with the package's own folder taken off: kit-core's
 * `@/api/middleware/auth` is `./middleware/auth`, kit-ui's `@/ui/hooks/useAuth` is `./hooks/useAuth`,
 * the test kit's `@testkit/unit` is `./unit`.
 */
const SERVER_ROOTS = [
  [`${API}/`, ''],
  [`${W}/`, ''],
]
export const PACKAGE_ROOTS = Object.freeze({
  'kit-contracts': [[`${SHARED}/`, '']],
  // The neutral platform fakes are its testing entry (`./testing/storage`…).
  'kit-core': [...SERVER_ROOTS, ['apps/web/tests/mocks/', 'testing/']],
  'kit-ai': SERVER_ROOTS,
  'kit-agents': SERVER_ROOTS,
  'kit-mcp': SERVER_ROOTS,
  // `platform/cloudflare/` is the package itself; the Workflow class keeps its folder; the binding
  // fakes are its testing entry.
  'kit-platform-cloudflare': [
    [`${W}/platform/cloudflare/`, ''],
    [`${API}/`, ''],
    ['apps/web/tests/mocks/', 'testing/'],
  ],
  'kit-ui': [[`${W}/ui/`, '']],
  // `@/plugins/api/x` is `./x`; `@/plugins/types` is `./plugins/types` (beside `./types`, the
  // context types); `@/db/schema/kit` is `./db/schema/kit`.
  'kit-sdk': [
    [`${W}/plugins/api/`, ''],
    [`${W}/plugins/`, 'plugins/'],
    [`${W}/`, ''],
  ],
  'kit-cli': [[`${CLI}/`, '']],
  // The web app's scripts keep a folder of their own (`./web/lib/seed`, `./web/migrate`).
  'kit-tools': [
    ['scripts/', ''],
    ['apps/web/scripts/', 'web/'],
  ],
  // `@testkit/x` is `./x`; the helpers, mocks and setup files keep their folders.
  'kit-testkit': [
    ['apps/web/tests/kit/', ''],
    ['apps/web/tests/', ''],
  ],
  'kit-evals': [['apps/evals/kit/', '']],
})

const MODULE_EXTENSION = /\.(?:d\.ts|tsx?|mts|cts|mjs|cjs|jsx?)$/

/** A path under a package's `src/` as a subpath: no extension, no trailing `/index`; `.` is the root. */
function moduleSubpath(rel) {
  const bare = rel.replace(MODULE_EXTENSION, '')
  const module = (bare === 'index' ? '' : bare.replace(/\/index$/, '')).replace(/\/$/, '')
  return module === '' ? '.' : `./${module}`
}

/**
 * Where a file of package `id` at an OLD path (today's checkout) goes when the package moves:
 * `packages/<id>/src/<to><rest>` from the longest `[from, to]` root of `roots[id]` that prefixes
 * it, or null when none does. The same prefix fold works on a glob (`apps/web/src/api/services/ai/**`
 * → `packages/kit-ai/src/services/ai/**`), which is how a moved package's contexts are read.
 *
 * **This is the one seam the layout plugs into.** `subpathOf` and the codemod's `destinationOf`
 * both go through it, so replacing the prefix fold with an explicit old → new path table changes
 * this function's body and nothing that calls it. A glob has no row in such a table: contexts
 * then become folder claims rather than relocated globs. `roots` may also be that table as a
 * function, `(id, oldPath) => path | null` (the codemod's `--layout`, `layoutRoots`).
 */
export function movedPathOf(id, oldPath, roots = PACKAGE_ROOTS) {
  if (typeof roots === 'function') return roots(id, oldPath)
  const sorted = [...(roots[id] ?? [])].sort((a, b) => b[0].length - a[0].length)
  const root = sorted.find(([from]) => oldPath.startsWith(from))
  if (!root) return null
  return `${packageSrc(id)}${root[1]}${oldPath.slice(root[0].length)}`
}

/**
 * A file's subpath in package `id` (`./services/jobs`, `.`), or null when the package cannot
 * hold it. Two states, one answer: a file already moved is read from where it sits under
 * `packages/<id>/src/`; a file not yet moved is read from where `movedPathOf` would put it. So a
 * ledger row, an entry and a baseline keep the same key before and after the move. It does not
 * check that the package claims the file; `classifyFile` does.
 */
export function subpathOf(id, file, roots = PACKAGE_ROOTS) {
  const src = packageSrc(id)
  if (file.startsWith(src)) return moduleSubpath(file.slice(src.length))
  const moved = movedPathOf(id, file, roots)
  return moved === null ? null : moduleSubpath(moved.slice(src.length))
}

/** Where kit-ui's files sit today; an entry below is a module path under it, without extension. */
export const KIT_UI_ROOT = `${W}/ui`

/**
 * kit-ui's public modules (step 7 §5): what a page, the app's shell, a domain, a plugin's UI or
 * another package may import. Each becomes one subpath of `@rocketflare/kit-ui` in Phase B
 * (`./components/shared`, `./hooks/useAuth`…), listed one for one in `exports`: no `./*` wildcard,
 * so a module missing here is not importable from outside. An area barrel is one entry
 * (`components/shared` is its `index.ts`); a module two folders deep is listed by its own path.
 * Any other kit-ui file is internal, and an import of one from outside kit-ui is an `internal`
 * crossing (`./kit-boundaries.mjs`), ratcheted in its own baseline.
 *
 * Grouped by AREA, one comment line each. The areas are not barrels: measured in step 8, a barrel
 * per area pulled lazy pages' code into the start-up set or Home's view (`settings`, `auth`,
 * `shared`, `agents`, `chat`, `documents`) while kit-ui has no `sideEffects` declaration; a page
 * keeps importing the module itself. Each module exports only what something outside kit-ui
 * names, or what a public signature refers to.
 */
export const KIT_UI_ENTRIES = Object.freeze([
  // nav: the assembly the app builds (`createKitUi`), the nav model, the guards, the slot types a
  // unit fills and the readers of the assembled lists.
  'lib/kit-ui',
  'lib/kit-nav',
  // Reached only by the SDK, but public: `ui-wiring` publishes its names to every plugin.
  'lib/nav-config',
  'lib/settings-path',
  'lib/plugin-extensions',
  'lib/feature-guards',
  'components/plugin-slots',
  'components/SideNav',
  'hooks/useNavigationEntries',
  'hooks/useNavGuard',

  // frame: what `App.tsx` mounts: providers, route guards, the header's parts, the query client.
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

  // shared: the primitives every page is built from: the eager barrel and the small helpers.
  'components/shared',
  'components/RoleBadge',
  'components/icons/ProviderIcons',
  'lib/api-client',
  'lib/highlight',
  'lib/stacked-table',

  // format: dates, numbers, sizes and durations as the kit writes them.
  'lib/format',

  // auth: the card the sign-in pages share, the dev accounts (the seed reads them too) and the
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

  // admin: the platform console's tenants, users and access requests.
  'hooks/useAdminAccessRequests',
  'hooks/useAdminTenants',
  'hooks/useAdminUsers',

  // settings: the organisation: people, groups, access, invitations, activity, Home's data.
  'hooks/useAccessRequests',
  'hooks/useActivity',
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
  'hooks/usePendingInvitations',
  'hooks/usePermissions',
  'hooks/useProfile',
  'hooks/useRoleLabel',
  'hooks/useShareableGroups',
  'hooks/useTenant',
  'hooks/useUnitHref',
  'hooks/useUnitInventory',
  'lib/activity-words',
  'lib/domain-flows',
  'lib/group-in-use',
  'lib/notificationLink',

  // hooks/forms: the form and page plumbing a settings or admin page composes with.
  'hooks/useDebounce',
  'hooks/useDraft',
  'hooks/useFlash',
  'hooks/useInUseDelete',

  // agents: the run modal and its form lookup (the app owns the registry), the run workspace's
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

  // ai: the answer's markdown, the inspectors' rows, feedback, model settings, usage, prompts.
  'components/ai/ChatStatsPanel',
  'components/ai/FeedbackThumbs',
  'components/ai/Markdown',
  'components/ai/StatRows',
  'hooks/useAiConfig',
  'hooks/useAiConfigForm',
  'hooks/useAiUsage',
  'hooks/useFeedback',
  'hooks/usePrompts',

  // chat: the bubble, the conversation hooks, the stream, citations and the hand-over.
  'components/ai/ChatBubble',
  'hooks/useChat',
  'hooks/useCitationSources',
  'hooks/useHandOver',
  'lib/aguiStream',

  // knowledge: facts and entities, their review, and search.
  'components/knowledge/EntityFactsCard',
  'components/knowledge/FactParts',
  'components/knowledge/PossibleMatch',
  'components/knowledge/ReviewItem',
  'hooks/useKnowledge',
  'lib/knowledge-search',

  // documents: the upload and ingest forms and the document hooks.
  'components/documents/IngestTextForm',
  'components/documents/UploadDocumentForm',
  'hooks/useDocuments',

  // mcp: the connections table and the MCP settings hooks.
  'components/mcp/McpConnectionsTable',
  'hooks/useMcp',
])

/** kit-ui's stylesheet, imported by the app's `index.css`; Phase B exports it as `./styles.css`. */
export const KIT_UI_STYLESHEET = 'styles/kit.css'

// ---------------------------------------------------------------- what each package offers

/*
 * Two lists per package, both written as future subpaths (`PACKAGE_ROOTS`, no `./`; `.` is the
 * package root). Taken from what was imported from outside each package when the lists were
 * written (step 8, L2): a module the app's shell, a domain, the vendored plugin, the eval suites
 * or a published plugin imported is public; a module only another kit package imported is
 * kit-internal; a module nobody outside imports is on neither list and is private. Step 8's N
 * slices then narrowed each block to what an outside caller needs (plan step 8 §5, "As built").
 *
 * - `PACKAGE_ENTRIES`, public: what an app's shell, its domains and its plugins may import. The
 *   ledger records them with the deprecation rule; Phase B writes each as one key of the
 *   package's `exports`, with no `./*` wildcard.
 * - `INTERNAL_ENTRIES`, kit-internal: what only another kit package may import. Under one
 *   lockstep version they carry no promise: every package ships together.
 *
 * The boundary lint (`./kit-boundaries.mjs`) fails, as an `internal` crossing in its own
 * baseline, an import from outside a package into a module on neither list, and an import from
 * the shell, a domain or a plugin into a kit-internal one. A plugin is held tighter still, to the
 * declared plugin entries (`./surface.mjs`): `@/plugins/api/ai` is public because the app's plugin
 * API barrel imports it, but a plugin imports the barrel. A package's own files reach anything of
 * it; so do its tests, which are outside the lint's scope and move with it.
 *
 * A new module meant for callers joins its list, in its group, in the same commit as its first
 * importer from outside.
 */

/** kit-contracts' public modules: the zod contracts a route validates and a client parses. */
const CONTRACTS_ENTRIES = Object.freeze([
  // The organisation and identity: tenants, members, groups, access, invitations, settings.
  'access-requests',
  'activity',
  'admin',
  'api-keys',
  'auth',
  'domain-grants',
  'groups',
  'home',
  'notifications',
  'tenant-settings',
  'tenants',
  'user-settings',
  // Cross-cutting: the error envelope, pagination, branding, files and uploads, budgets.
  'branding',
  'budgets',
  'errors',
  'files',
  'pagination',
  'uploads',
  // MCP and the OAuth server.
  'mcp',
  'oauth',
  // AI: chat, configs and agent models, prompts, usage and pricing, knowledge, evals.
  'ai/agent-models',
  'ai/chat',
  'ai/config',
  'ai/embeddings',
  'ai/evals',
  'ai/knowledge-facts',
  'ai/pricing',
  'ai/prompts',
  'ai/usage',
  // Agents: the AG-UI wire format, artifacts, interrupts, governance, audit.
  'ai/agui',
  'ai/artifacts',
  'ai/audit',
  'ai/governance',
  'ai/interrupts',
  // The builders the app's composers call, and the registry its `units.ts` and `env.ts` augment.
  'kit/agent-timeline',
  'kit/agents',
  'kit/contracts',
  'kit/features',
  'kit/jobs',
  'kit/permissions',
  'kit/realtime',
  'kit/registry',
  'kit/roles',
  'kit/subjects',
  'kit/units',
  // The plugin contracts: a plugin's shared half (`@rocketflare/shared/plugins/api`, a declared
  // entry) and the unit types the app's lists are made of.
  'plugins/api',
  'plugins/types',
  // The route contracts: one module per area the sealed clients call, and the contract itself.
  'routes/contract',
  'routes/access',
  'routes/activity',
  'routes/admin',
  'routes/agents',
  'routes/agents-stream',
  'routes/ai',
  'routes/auth',
  'routes/budgets',
  'routes/chat',
  'routes/documents',
  'routes/domain-grants',
  'routes/evals',
  'routes/features',
  'routes/feedback',
  'routes/groups',
  'routes/health',
  'routes/home',
  'routes/invitations',
  'routes/keys',
  'routes/knowledge',
  'routes/mcp',
  'routes/me',
  'routes/members',
  'routes/notifications',
  'routes/pending-invitations',
  'routes/session',
  'routes/tenant',
  'routes/traces',
  'routes/uploads',
])

/** kit-core's public modules. */
const CORE_ENTRIES = Object.freeze([
  // The host: the context types, the unit types and kit-core's own unit.
  'types',
  'units',
  'kit-unit',
  // The platform: the interface the app builds, its host and the job sender over the contracts.
  'platform/host',
  'platform/types',
  'platform/validated-jobs',
  // Config: the builder, kit-core's slice and the registry the app's `env.ts` augments.
  'kit-config/build',
  'kit-config/core',
  'kit-config/registry',
  // The database: the client (augmented by the app), kit-core's schema slice and relations, and
  // the two tables every other table references.
  'db/client',
  'db/schema/pkg/core',
  'db/schema/pkg/core-relations',
  'db/schema/tenants',
  'db/schema/users',
  // Middleware: each one the app's `api/index.ts` mounts.
  'middleware/auth',
  'middleware/body-limit',
  'middleware/config',
  'middleware/contracts',
  'middleware/cors',
  'middleware/csrf',
  'middleware/database',
  'middleware/error-handler',
  'middleware/feature',
  'middleware/host',
  'middleware/platform',
  'middleware/public-mounts',
  'middleware/public-sites',
  'middleware/rate-limit',
  'middleware/request-logger',
  'middleware/security-headers',
  'middleware/tracing',
  'middleware/units',
  // Routes: the helpers the app's routes are made of, and the protocol routers it mounts.
  'utils/routes/api-prefixes',
  'utils/routes/pagination',
  'utils/routes/route-helpers',
  'utils/routes/router',
  'utils/routes/validate',
  'routes/identity-events',
  'routes/ws',
  // Errors and logging: the typed errors a route throws, the logger, a record's live updates.
  'utils/core/errors',
  'utils/core/live-record',
  'utils/core/logger',
  // Auth: signing in, as the app's auth routes call it.
  'auth/cli-login',
  'auth/cookies',
  'auth/dev-login',
  'auth/login',
  'auth/magic-link-sign-in',
  'auth/oauth-providers',
  'auth/oauth-sign-in',
  'auth/providers',
  'auth/session-actions',
  'auth/sso-policy',
  // Permissions: the role matrix the app composes, its table for `roles:table`, and unit grants.
  'permissions/roles',
  'permissions/roles-table',
  'permissions/unit-grants',
  // Services, the organisation: admin, people, groups, invitations, grants, tenants, keys, profile.
  'services/admin-console',
  'services/api-keys',
  'services/auth',
  'services/domain-grant-admin',
  'services/group-admin',
  'services/invitation-admin',
  'services/invitations',
  'services/members',
  'services/profile',
  'services/tenant-admin',
  // Services, what people see: activity, notifications, Home and the event registry.
  'services/activity',
  'services/events/registry',
  'services/home',
  'services/notifications',
  // Services, uploads: the upload service and its targets.
  'services/uploads/service',
  'services/uploads/targets',
])

/** kit-ai's public modules. */
const AI_ENTRIES = Object.freeze([
  // The unit, its config slice, its schema slice and relations, and the usage table.
  'services/ai/kit-unit',
  'services/ai/config',
  'db/schema/pkg/ai',
  'db/schema/pkg/ai-relations',
  'db/schema/ai-usage',
  // The AG-UI protocol router.
  'routes/agui',
  // Chat: a turn, conversations, the model types and the tool loop.
  'services/ai/chat-turn',
  'services/ai/conversations',
  'services/ai/types',
  'services/ai/agent-loop',
  // Tools: the one list for chat, agent runs and MCP, and the knowledge search tool.
  'services/ai/tools',
  'services/ai/tools/search-knowledge',
  // Documents and files: the knowledge base as a person acts on it, and ingest.
  'services/ai/documents',
  'services/ai/files',
  'services/ai/ingest',
  // Knowledge facts: review, entity types and their resolvers.
  'services/knowledge/facts-admin',
  'services/knowledge/resolve',
  'services/knowledge/types',
  // Models and prompts: provider configs, per-prompt models, prompt overrides.
  'services/ai/configs',
  'services/ai/agent-models',
  'services/ai/prompt-admin',
  // Spend: usage rows, the usage summary and the budget reads.
  'services/ai/usage',
])

/** kit-agents' public modules. */
const AGENTS_ENTRIES = Object.freeze([
  // The unit, its config slice, its schema slice and relations.
  'services/agents/kit-unit',
  'services/agents/config',
  'db/schema/pkg/agents',
  'db/schema/pkg/agents-relations',
  // What an agent is, and what agents compose: fan-out, triggers, loop admission.
  'services/agents/definition',
  'services/agents/fanout',
  'services/agents/triggers',
  'services/agents/loop-admission',
  // Runs: start, steer and cancel, read, stream, and their asks.
  'services/agents/run-actions',
  'services/agents/run-reads',
  'services/agents/run-stream',
  'services/agents/asks',
  // Governance: the audit record, autonomy limits, the inventory, budgets.
  'services/agents/audit',
  'services/agents/autonomy-limits',
  'services/agents/inventory',
  'services/budgets',
  // Quality: stats, feedback, eval cases, traces.
  'services/agents/stats',
  'services/feedback',
  'services/evals',
  'services/traces',
])

/** kit-mcp's public modules. */
const MCP_ENTRIES = Object.freeze([
  // The two protocol routers: the MCP server and its OAuth authorization server.
  'routes/mcp',
  'routes/oauth',
  // The unit, its config slice and its schema slice.
  'services/mcp/kit-unit',
  'services/mcp/config',
  'db/schema/pkg/mcp',
  // Connections and settings, as the Example settings routes administer them.
  'services/mcp/admin',
])

/** kit-platform-cloudflare's public modules: what the app's `worker.ts` and `kit.ts` assemble. */
const PLATFORM_ENTRIES = Object.freeze([
  // The platform and database the app's `kit.ts` builds, and what the plugin API barrel adds.
  'database',
  'platform',
  'realtime',
  'step',
  'storage',
  // The Worker's exports: the queue and cron handlers, inbound email, the hub, the Workflow class.
  'email',
  'notifications-hub',
  'queue',
  'scheduled',
  'workflows/agent-run',
])

/** kit-sdk's public modules: the plugin facade. */
const SDK_ENTRIES = Object.freeze([
  // The declared plugin entries it holds (`LEDGER_ENTRIES` in `./surface.mjs`): the UI wiring, the
  // plugin types and the schema symbols a plugin's tables are built from.
  'ui-wiring',
  'plugins/types',
  'db/schema/kit',
  // What the app's plugin API barrels (`@/plugins/api`, its `ui`) re-export, and the upload
  // targets the app's server units read. A plugin imports the barrel, never these. `ai` is also
  // a deprecated deep path one published plugin's tests still take a type from (a recorded
  // crossing in `./surface.mjs`); the barrel re-exports every name it holds.
  'access',
  'agent-runs',
  'ai',
  'auth',
  'chat',
  'db',
  'domain',
  'email',
  'emit',
  'errors',
  'events',
  'http',
  'identity',
  'jobs',
  'knowledge',
  'observability',
  'public',
  'realtime-step',
  'secrets',
  'types',
  'ui-kit',
  'upload-targets',
  'uploads',
  'workflow',
])

/** kit-cli's public modules. */
const CLI_ENTRIES = Object.freeze([
  // The declared plugin entries (`'../api'`, `'./types'`): what a plugin's or a domain's commands
  // are built from.
  'plugins/api',
  'plugins/types',
  // The program's parts the app's `cli.ts` assembles: context, config, errors, output, names.
  'cli-names',
  'config',
  'context',
  'errors',
  'utils/logger',
  'utils/output',
  // The generic commands the app registers.
  'commands/activity',
  'commands/agents',
  'commands/agents-audit',
  'commands/config',
  'commands/docs',
  'commands/evals',
  'commands/facts',
  'commands/features',
  'commands/feedback',
  'commands/groups',
  'commands/keys',
  'commands/login',
  'commands/logout',
  'commands/members',
  'commands/status',
  'commands/traces',
  'commands/whoami',
])

/**
 * kit-tools' public modules: the libraries behind the app's three script entries. Its bins
 * (`scripts/*.mjs`, run by path from `package.json`) are not imported, so they are on no list;
 * Phase B names them in `bin`.
 */
const TOOLS_ENTRIES = Object.freeze(['web/lib/agent-replay', 'web/lib/seed', 'web/lib/tool-egress'])

/** kit-testkit's public modules. */
const TESTKIT_ENTRIES = Object.freeze([
  // The declared entries (`@testkit/integration`, `@testkit/unit`): what a plugin's tests import.
  'integration',
  'unit',
  // The conformance marker and the database driver's suites, which the app's `tests/driver/` runs.
  'conformance',
  'conformance/database',
  // The platform capabilities' suites, which the app's platform conformance tests run.
  'conformance/platform/ai',
  'conformance/platform/converter',
  'conformance/platform/email',
  'conformance/platform/jobs',
  'conformance/platform/limits',
  'conformance/platform/mailer',
  'conformance/platform/realtime',
  'conformance/platform/runs',
  'conformance/platform/storage',
  'conformance/platform/switches',
  // The route contracts' suites, which the app's route conformance test runs, and their host.
  'conformance/routes/access',
  'conformance/routes/activity',
  'conformance/routes/admin',
  'conformance/routes/agents',
  'conformance/routes/ai',
  'conformance/routes/auth',
  'conformance/routes/budgets',
  'conformance/routes/chat',
  'conformance/routes/documents',
  'conformance/routes/domain-grants',
  'conformance/routes/evals',
  'conformance/routes/features',
  'conformance/routes/feedback',
  'conformance/routes/groups',
  'conformance/routes/health',
  'conformance/routes/home',
  'conformance/routes/host',
  'conformance/routes/invitations',
  'conformance/routes/keys',
  'conformance/routes/knowledge',
  'conformance/routes/mcp',
  'conformance/routes/me',
  'conformance/routes/members',
  'conformance/routes/notifications',
  'conformance/routes/tenant',
  'conformance/routes/traces',
  'conformance/routes/uploads',
  // The role matrix's suite, which the app's roles conformance test runs over its own matrix.
  'conformance/roles',
  // The units' hooks suite, which the app's hooks conformance test runs over its own units.
  'conformance/units-hooks',
  // What the app's test setup files hand the app to, and the fixture agents they install.
  'helpers/test-app',
  'helpers/fixture-agents',
])

/** kit-evals' public modules: what the app's eval suites import. */
const EVALS_ENTRIES = Object.freeze(['.', 'conflict-chat', 'facts'])

/**
 * Each package's public modules, as future subpaths: an app's shell, its domains and its plugins
 * may import these and only these (a plugin, further, only the declared plugin entries).
 */
export const PACKAGE_ENTRIES = Object.freeze({
  'kit-contracts': CONTRACTS_ENTRIES,
  'kit-core': CORE_ENTRIES,
  'kit-ai': AI_ENTRIES,
  'kit-agents': AGENTS_ENTRIES,
  'kit-mcp': MCP_ENTRIES,
  'kit-platform-cloudflare': PLATFORM_ENTRIES,
  'kit-ui': KIT_UI_ENTRIES,
  'kit-sdk': SDK_ENTRIES,
  'kit-cli': CLI_ENTRIES,
  'kit-tools': TOOLS_ENTRIES,
  'kit-testkit': TESTKIT_ENTRIES,
  'kit-evals': EVALS_ENTRIES,
})

/**
 * Each package's kit-internal modules, as future subpaths: only another kit package may import
 * these. An N slice may promote one to public on purpose, or drop it once no package needs it.
 */
export const INTERNAL_ENTRIES = Object.freeze({
  'kit-contracts': Object.freeze([
    // The IdP event contracts kit-core's identity webhook and the SDK's identity half read, and
    // the kit's name for the OTLP exporter.
    'idp',
    'kit/name',
    // What only the sealed packages parse: a run's decisions (kit-agents, kit-ai, kit-ui, the eval
    // kit), the per-model request rules (kit-ai, kit-ui) and the trace contracts (kit-core,
    // kit-agents, kit-cli). The linked sign-in providers' schema is private: only
    // `routes/auth` reads it.
    'ai/decisions',
    'ai/models',
    'ai/traces',
  ]),
  'kit-core': Object.freeze([
    // Sessions, keys, secrets and abilities for the packages that authenticate, seal or check.
    'auth/api-key-session',
    'auth/api-keys',
    'auth/login-redirects',
    'auth/oauth-encryption',
    'auth/plugin-login-methods',
    // The session resolver the database conformance suite reads through the driver.
    'auth/sessions',
    // The suspension the units' hooks conformance suite drives (`setTenantSuspended`).
    'services/admin',
    'middleware/permissions',
    'middleware/public-types',
    'permissions',
    'permissions/abilities',
    'permissions/domains',
    'permissions/features',
    'permissions/subjects',
    // Who a piece of work acts for: the actor type (an app and a plugin reach it through the SDK)
    // and the system actor, built only by the dispatchers (the agent run's among them).
    'permissions/actor',
    'permissions/system-actor',
    'utils/core/ability',
    // The schema helpers, the row-level security builder and the tables other packages reference.
    'db/schema/_helpers',
    'db/schema/rls',
    'db/schema/activity-events',
    'db/schema/files',
    'db/schema/groups',
    'db/schema/plugin-events',
    'db/schema/tenant-users',
    'db/tenant-scope',
    'utils/db/like',
    'utils/db/tenant-helpers',
    // Dispatch: jobs, crons, events, email, realtime, storage, flags, the per-tenant task runner.
    'email',
    'email-address',
    'queues/jobs',
    'scheduled',
    'services/events/emit',
    'services/events/subscribers',
    'services/events/types',
    'services/features',
    'services/job-actor',
    'services/jobs',
    'services/realtime',
    'services/storage',
    'services/tenant-tasks',
    'platform/deferred',
    // The organisation as other packages read it: access, grants, settings, groups, abilities.
    'services/access',
    'services/access-sql',
    'services/activity-writer',
    'services/domain-grants',
    'services/domain-settings',
    'services/domain-switch',
    'services/groups',
    'services/idp-tenancy',
    'services/member-ability',
    'services/rules-sql',
    // Observability: the tracer, its context, the span store and the attribute names.
    'observability/context',
    'observability/genai-attributes',
    'observability/span-store',
    'observability/trace-ids',
    'observability/tracer',
    'observability/tracing',
    // Small utilities: hashing, ids, stable JSON, text, the kit's config vars.
    'utils/core/hash',
    'utils/core/ids',
    'utils/core/stable-stringify',
    'utils/core/text',
    'kit-config/vars',
    // The neutral platform fakes the test kit and the Cloudflare fakes build on.
    'testing/email',
    'testing/jobs-queue',
    'testing/limits',
    'testing/models',
    'testing/realtime-hub',
    'testing/runs',
    'testing/storage',
  ]),
  'kit-ai': Object.freeze([
    // The context database views kit-agents and the eval and test kits type against.
    'db/schema/pkg/ai-database',
    'db/schema/pkg/ai-inference-database',
    'db/schema/pkg/ai-knowledge-database',
    'db/schema/pkg/ai-spend-database',
    // Inference for the agent runtime, MCP and the SDK: models, AG-UI, tracing, prompts, errors,
    // the budget engine, the egress guard and the tool plumbing.
    'services/ai/agui',
    'services/ai/budgets',
    'services/ai/client',
    'services/ai/egress-guard',
    'services/ai/errors',
    'services/ai/rerank',
    'services/ai/resolve',
    'services/ai/tracing',
    'services/prompts',
    'services/ai/tools/context',
    'services/ai/tools/egress',
    'services/ai/tools/egress-required',
    'services/ai/tools/event-summary',
    'services/ai/tools/governance',
    'services/ai/tools/requester-urls',
    'services/ai/tools/surfaces',
    'services/ai/tools/tool-units',
    // Knowledge for the SDK, the seed and the eval kit: retrieval, chunking, contextualising,
    // embeddings, extraction, the entity-type registry.
    'services/ai/chunking',
    'services/ai/contextualize',
    'services/ai/deterministic-embedding',
    'services/ai/fusion',
    'services/ai/platform-documents',
    'services/ai/retrieval',
    'services/knowledge/extract',
    'services/knowledge/registry',
  ]),
  'kit-agents': Object.freeze([
    // The runtime the Workflow class, the SDK, the replay tool and the test and eval kits drive.
    'db/schema/pkg/agents-database',
    'services/agents/decisions',
    'services/agents/replay',
    'services/agents/run-spend',
    'services/agents/runs',
    'services/agents/runtime',
    'services/agents/settled',
    'workflows/agent-run-body',
  ]),
  'kit-mcp': Object.freeze([
    // What the test kit's MCP and OAuth helpers seed.
    'db/schema/pkg/mcp-database',
    'services/mcp/settings',
    'services/mcp/tokens',
  ]),
  'kit-platform-cloudflare': Object.freeze([
    // The test kit's entry points and binding fakes.
    'invocation',
    'testing/bindings',
    'testing/cloudflare-workers',
  ]),
  'kit-ui': Object.freeze([]),
  'kit-sdk': Object.freeze([]),
  'kit-cli': Object.freeze([]),
  'kit-tools': Object.freeze([
    // The database and source helpers the test kit runs; the plugin import rule its plugin test
    // applies (one definition with `pnpm plugin check`).
    'lib/plugin-lib',
    'lib/source-roots',
    'lib/surface',
    'lib/test-db',
    'web/db-roles',
    'web/lib/sql',
    'web/migrate',
  ]),
  'kit-testkit': Object.freeze([
    // The harness the eval kit runs its targets on.
    'helpers/ai',
    'helpers/auth',
    'helpers/db',
    'helpers/entry-points',
    'helpers/platform',
    'helpers/request',
  ]),
  'kit-evals': Object.freeze([]),
})

/**
 * A published plugin's import past the entries, recorded rather than hidden: the plugin side's
 * baseline. A plugin's crossings are its own repository's business (`pnpm plugin check`, which
 * reports a recorded one and fails any other), so the kit's baseline never holds one;
 * `pnpm kit:boundaries` lists an installed plugin's crossings and marks those recorded. Defined in
 * `./surface.mjs`, which ships to copies with `pnpm plugin check`; this file is the kit's only.
 */
export { PUBLISHED_PLUGIN_CROSSINGS } from './surface.mjs'

/** An entry as a subpath: `'components/shared'` is `'./components/shared'`; `'.'` stays. */
export const entrySubpath = entry => (entry === '.' ? '.' : `./${entry}`)

/**
 * The tier of `file` in package `id`: `public`, `kit-internal`, or null when it is on neither
 * list (private). The lists and roots are injectable, for fixtures.
 */
export function entryTier(
  id,
  file,
  { entries = PACKAGE_ENTRIES, internal = INTERNAL_ENTRIES, roots = PACKAGE_ROOTS } = {}
) {
  const sub = subpathOf(id, file, roots)
  return sub ? subpathTier(id, sub, { entries, internal }) : null
}

/** Probed in order for an entry's file, as `./source-roots.mjs` resolves a package subpath. */
const ENTRY_PROBES = [
  '.ts',
  '.tsx',
  '.mts',
  '.mjs',
  '/index.ts',
  '/index.tsx',
  '/index.mts',
  '/index.mjs',
]

// ---------------------------------------------------------------- a package that has moved

/** Where a moved package lives: `packages/<id>/`, its files under `src/`. */
export const packageFolder = id => `packages/${id}/`
/** A moved package's source root: every subpath is read from under it. */
export const packageSrc = id => `packages/${id}/src/`

/**
 * True when package `id` has moved in the checkout at `repoRoot`: its folder holds a
 * `package.json`. A moved package is claimed by its folder alone (its globs are ignored and may be
 * empty), and its entries are read from there. A folder without a `package.json` is a half-made
 * package: its files are still its own (`classifyFile`), but its globs keep claiming the old paths.
 */
export function isMoved(id, repoRoot) {
  if (typeof repoRoot !== 'string') throw new Error('isMoved: repoRoot is required')
  return fs.existsSync(path.join(repoRoot, packageFolder(id), 'package.json'))
}

/** The ids of `packages` that have moved in the checkout at `repoRoot`. */
export function movedPackages(repoRoot, packages = KIT_PACKAGES) {
  return new Set(packages.map(p => p.id).filter(id => isMoved(id, repoRoot)))
}

/**
 * The tier of subpath `sub` (`./x`, `.`) in package `id`: `public`, `kit-internal`, or null when
 * it is on neither list. What a stub at an old path names is checked with it.
 */
export function subpathTier(
  id,
  sub,
  { entries = PACKAGE_ENTRIES, internal = INTERNAL_ENTRIES } = {}
) {
  if ((entries[id] ?? []).some(e => entrySubpath(e) === sub)) return 'public'
  if ((internal[id] ?? []).some(e => entrySubpath(e) === sub)) return 'kit-internal'
  return null
}

/**
 * Package `id`'s listed modules for the ledger and the Phase B codemod: `{ subpath, tier, file }`
 * each, sorted by subpath. `subpath` is the module's subpath (`./services/jobs`, `.`): the key of
 * the package's `exports` and of the ledger's rows, the same before and after the move. `tier` is
 * `public` or `kit-internal`. `file` is where the module is in the checkout at `repoRoot`,
 * repo-relative: under `packages/<id>/src/` once the package has moved (`isMoved`), at its old
 * path before. Throws when an entry names no file of the package, or more than one, so a stale list
 * stops its reader rather than dropping a row. Every list is injectable, for fixtures.
 *
 * **The lists stay here after the move.** A moved package's `package.json` `exports` is written
 * from them and held equal to them (`exportsDrift`), so there is one source of truth with a
 * generated copy, not two: `exports` cannot say a module's tier, and these lists can.
 */
export function packageEntries(
  id,
  {
    repoRoot = REPO_ROOT,
    packages = KIT_PACKAGES,
    entries = PACKAGE_ENTRIES,
    internal = INTERNAL_ENTRIES,
    roots = PACKAGE_ROOTS,
  } = {}
) {
  const group = packages.find(p => p.id === id)
  if (!group) throw new Error(`packageEntries: no package ${id}`)
  const moved = isMoved(id, repoRoot)
  const src = packageSrc(id)
  const include = group.files.filter(g => !g.startsWith('!')).map(globToRegExp)
  const exclude = group.files.filter(g => g.startsWith('!')).map(g => globToRegExp(g.slice(1)))
  // A moved package's folder is its claim; before the move, its globs are.
  const claims = moved
    ? f => f.startsWith(src)
    : f => include.some(re => re.test(f)) && !exclude.some(re => re.test(f))
  const places = moved ? [[src, '']] : (roots[id] ?? [])
  const fileOf = entry => {
    const found = new Set()
    for (const [from, to] of places) {
      const rel = entry === '.' ? '' : `${entry}/`.startsWith(to) ? entry.slice(to.length) : null
      if (rel === null) continue
      const base = `${from}${rel}`.replace(/\/$/, '')
      for (const probe of rel === '' ? ENTRY_PROBES.filter(p => p.startsWith('/')) : ENTRY_PROBES) {
        const f = `${base}${probe}`
        if (!claims(f) || !fs.existsSync(path.join(repoRoot, f))) continue
        if (subpathOf(id, f, roots) === entrySubpath(entry)) found.add(f)
      }
    }
    if (found.size !== 1) {
      const what = found.size === 0 ? 'no file' : `${found.size} files (${[...found].join(', ')})`
      throw new Error(`packageEntries: ${id} entry ${entry} names ${what}`)
    }
    return [...found][0]
  }
  return [
    ...(entries[id] ?? []).map(entry => ({ entry, tier: 'public' })),
    ...(internal[id] ?? []).map(entry => ({ entry, tier: 'kit-internal' })),
  ]
    .map(({ entry, tier }) => ({ subpath: entrySubpath(entry), tier, file: fileOf(entry) }))
    .sort((a, b) => a.subpath.localeCompare(b.subpath))
}

/**
 * Keys of a moved package's `exports` that are not modules: kit-ui's stylesheet, which the app's
 * `index.css` imports by name. Written by the codemod beside the entries, and held with them.
 */
export const EXTRA_EXPORTS = Object.freeze({
  'kit-ui': Object.freeze({ './styles.css': `./src/${KIT_UI_STYLESHEET}` }),
})

/**
 * What moved package `id`'s `package.json` `exports` must be: one key per listed module, public
 * and kit-internal, each `./src/<file>` relative to the package folder, plus `EXTRA_EXPORTS`.
 * Read from the moved files, so it throws as `packageEntries` does when a list names no file.
 */
export function expectedExports(id, options = {}) {
  const folder = packageFolder(id)
  const out = {}
  for (const e of packageEntries(id, options)) out[e.subpath] = `./${e.file.slice(folder.length)}`
  return { ...out, ...(options.extra ?? EXTRA_EXPORTS)[id] }
}

/**
 * How moved package `id`'s `exports` differs from its lists, one line each (`missing ./x`,
 * `unlisted ./y`, `./z → ./src/a.ts, expected ./src/z.ts`); empty when they agree or the
 * package has not moved. Key order is not compared. A string target and a conditional one
 * (`{ types, default }`) are both read; a condition that differs from `default` is reported.
 */
export function exportsDrift(id, options = {}) {
  const repoRoot = options.repoRoot
  if (!isMoved(id, repoRoot)) return []
  const manifest = JSON.parse(
    fs.readFileSync(path.join(repoRoot, packageFolder(id), 'package.json'), 'utf8')
  )
  let want
  try {
    want = expectedExports(id, options)
  } catch (e) {
    return [e.message]
  }
  const have = manifest.exports ?? {}
  const out = []
  for (const [key, target] of Object.entries(want)) {
    if (!(key in have)) out.push(`missing ${key}`)
    else {
      const got = have[key]
      const targets = typeof got === 'string' ? [got] : Object.values(got ?? {})
      const wrong = targets.find(t => t !== target) ?? (targets.length === 0 ? '(none)' : null)
      if (wrong !== null) out.push(`${key} → ${wrong}, expected ${target}`)
    }
  }
  for (const key of Object.keys(have)) if (!(key in want)) out.push(`unlisted ${key}`)
  return out
}
