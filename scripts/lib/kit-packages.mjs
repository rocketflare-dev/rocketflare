/**
 * The package map: which files each `packages/kit-*` package holds, and which stay in the app's
 * shell. Data only; the checker that
 * enforces it is `./kit-boundaries.mjs`, driven by `pnpm kit:boundaries`.
 *
 * **Order is the rule.** `KIT_PACKAGES` is listed lowest first. A package may import itself and
 * any package EARLIER in the list; importing a later one is an upward dependency, and importing
 * the shell is never allowed.
 *
 * **Every file classifies exactly once.** A file in scope (`SCOPE`) is in one package, in the
 * shell, or in an installed plugin's tree or an app domain's tree (both discovered, not listed —
 * see `../kit-boundaries.mjs`). A file no glob claims, or two groups claim, is an error, so a new
 * file is placed on purpose. Globs are anchored repo paths: `*` stays inside one segment, `**`
 * spans any depth (`globToRegExp` in `./gate-changed.mjs`). A `!glob` in a group's list removes
 * what that group's own positive globs matched; it never hands the file to another group, so the
 * file still has to be claimed by exactly one other entry.
 *
 * **Placement.** Where a file's package is not obvious, the choice is commented at the glob. A file that must be SPLIT before the move — part
 * of it belongs to another package or to the shell — is classified by where it sits today and
 * listed in `SPLIT` with the reason, so the report can show the work.
 *
 * **Contexts inside a package.** A package may list `contexts`: ordered sub-groups, lowest first,
 * each claiming folders (and root files) of the package's tree after the move (`folders`, paths
 * under `src/`). Every file of the package must fall in exactly one, and a file importing a LATER
 * context of its own package is a `context` crossing, ratcheted in its own baseline. Only `kit-ai`
 * has them: the boundary is held without the cost of another package.
 *
 * **Entries.** Where each package's files go (`LAYOUT` and `PACKAGE_ROOTS`, a file's subpath) and what
 * each package offers outside itself: its public modules (`PACKAGE_ENTRIES`) and the ones only
 * other kit packages may import (`INTERNAL_ENTRIES`). `packageEntries(id)` reads them back with
 * each module's tier and file, for the ledger and the Phase B codemod.
 *
 * Kit repository only (`kitOnly` in `packages/kit-tools/kit.json`): a copy is not restructured by this map.
 */

import fs from 'node:fs'
import path from 'node:path'
import { globToRegExp } from '../../packages/kit-tools/src/gate/gate-changed.mjs'
import { readKitLists } from '../../packages/kit-tools/src/repository/internal/kit-lists.mjs'
import { besideDestination, LAYOUT, layoutDestination, layoutSubpath } from './kit-layout.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '../..')

/**
 * The folders outside `packages/` whose files must all classify (each workspace package's folder is
 * added per checkout, `checkoutScope`). Anything else is out of scope: the kit repository's own
 * tooling under `scripts/` (`MAINTAINER`) and the 0.x upgrader's copies of its libraries beside
 * it, which no package holds.
 */
export const SCOPE = Object.freeze([
  'apps/web/src/',
  'apps/cli/src/',
  // The contracts the kit and the app share: not a kit package's folder, so listed.
  'packages/shared/src/',
  // The app's eval suites over the eval kit: in scope, so what they import of it is seen.
  'apps/evals/suites/',
  // The app's test setup beside the test kit's, and its hand-in to the test kit (shell): in
  // scope, so an import of either from the kit is seen.
  'apps/web/tests/api-fixtures-setup.ts',
  'apps/web/tests/test-app.ts',
  // The app's own script entries, which hand its database and units to kit-tools.
  'apps/web/scripts/',
])

/**
 * The kit repository's own tooling under `scripts/`, which no package holds: every `kitOnly`
 * file there (the release, the codemod, the ledger, the boundary lint, the nudges…; the rename
 * deletes them), and `scripts/upgrade.mjs`, the 0.x upgrader, whose path an older copy's upgrader
 * runs (`tests/kit-only/upgrade-replant.test.ts`). Once kit-tools has moved, `scripts/` holds only
 * these (and the upgrader's libraries beside it), and the scope drops the folder.
 */
export const MAINTAINER = Object.freeze([
  ...readKitLists(REPO_ROOT).kitOnly.filter(g => g.startsWith('scripts/')),
  'scripts/upgrade.mjs',
])

/**
 * Never classified: guidance travels separately, build output is not source, and the
 * kit repository's maintainer tooling is in no package (`MAINTAINER`).
 */
export const IGNORED = Object.freeze([
  '**/*.md',
  '**/node_modules/**',
  '**/dist/**',
  '**/.wrangler/**',
  '**/.DS_Store',
  // A package's tests: compiled and run by the app that hosts them, never shipped in the package's
  // build. What they may import is held by their own rule (tests/kit-only/test-imports.test.ts).
  'packages/*/tests/**',
  // An example's CLI half keeps its test beside its command, where its copy lands it
  // (`apps/cli/src/<id>/`): a package test all the same, never shipped in a build.
  'packages/kit-examples/src/*/cli/**/*.test.ts',
  // An example's eval suites, datasets and baselines: copied into an app's `apps/evals` and run
  // there by `pnpm eval`, never compiled, run or shipped in the package.
  'packages/kit-examples/src/*/evals/**',
  ...MAINTAINER,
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
 * The app's side of `packages/shared/src` beyond its unit lists: the five
 * composers, which publish the names they always did from the app's contracts object
 * (`units.ts`), and the timeline file. None holds kit logic: the builders, the generic schemas and
 * the registered types are kit-contracts', which is what kit code and plugins import. Shell.
 */
export const APP_CONTRACT_FILES = Object.freeze(
  files(SHARED, ['ai/agents', 'jobs', 'permissions', 'features', 'realtime', 'ai/agent-timeline'])
)

/**
 * The routers an outside specification fixes. They sit in `routes/` but are package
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
    // The contexts inside kit-ai: named groups, lowest first, held by the lint instead of by more
    // packages. A file may import its own context and earlier ones; an import of a later one is a
    // `context` crossing. Each context claims folders and files of the package's NEW tree (paths
    // under `src/`, a folder ending in `/`), which is the layout's top level: an unmoved file is
    // judged by where `movedPathOf` puts it, so one claim holds before and after the move. Every
    // kit-ai file is in exactly one.
    contexts: [
      {
        // The usage ledger, the budget engine and the token estimate: every context writes the
        // ledger (`recordUsage`), so it sits below them all; and kit-ai's config slice, read by
        // every context.
        id: 'spend',
        folders: ['spend/', 'config.ts'],
      },
      {
        // Models and providers, the prompt engine (knowledge and chat both render prompts), the
        // decision engines and the tool loop with what it checks before each call.
        id: 'inference',
        folders: ['models/', 'prompts/', 'decisions/', 'tool-loop/'],
      },
      {
        // Documents, retrieval and facts, and the built-in knowledge tools.
        id: 'knowledge',
        folders: ['knowledge/'],
      },
      {
        // Chat (with the AG-UI transport and endpoint), and what assembles the whole package: its
        // unit, its schema slice and relations, and its database view, which reach every context,
        // with the registrations its own typecheck compiles against (`registry.test-d.ts`).
        // A lower file importing the slice crosses; importing the table's own file does not.
        id: 'conversation',
        folders: [
          'chat/',
          'unit.ts',
          'schema.ts',
          'relations.ts',
          'internal/',
          'registry.test-d.ts',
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
    // The integrations foundation (`kit:integrations`): installations, connections and their
    // sealed credentials. Born in the packages (no 0.x path), so it claims no old file.
    id: 'kit-integrations',
    files: [],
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
      // Its testing entry: the fakes of the Cloudflare bindings a test env carries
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
      // The kit's stylesheet: structure and primitives, with its own `@source` lines.
      `${W}/ui/styles/**`,
    ],
  },
  {
    id: 'kit-sdk',
    files: [
      `${W}/plugins/api/**`,
      // The three declared entries that read the app's assembled lists or its choice of runtime are
      // the app's: `@/plugins/api` re-exports the SDK's `sdk.ts` and adds
      // `listAgents`, the Cloudflare `workflowCtx` and friends; `peers` reads the unit list; `ui`
      // re-exports `ui-kit.ts` and adds what reads the app's UI assembly.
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
      // Every shipped file under `scripts/` (the maintainer's are ignored, `MAINTAINER`).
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
    // The kit's worked examples, each laid out as the app domain it is copied into (`pnpm
    // examples add`). Born a package, so nothing outside its folder is its; only the fixture app
    // wires it, never an app.
    id: 'kit-examples',
    files: [],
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
 * The kit packages whose source is an app's own code once copied (`pnpm examples add`): an app
 * domain's server, UI and contracts, written against the app's types (`Database`) as a domain is.
 * The package rules about the narrowest view a package function takes do not apply to them.
 */
export const APP_CODE_PACKAGES = Object.freeze(['kit-examples'])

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

/** What stays the app's own. App domains and plugin trees are discovered, not listed. */
export const SHELL = Object.freeze({
  id: 'shell',
  files: [
    // `kit.ts`: the app's assembly of the kit, handed to the entry points (env → config, platform).
    // `app-prompts.ts`: the app's own prompt text, handed to kit-ai's unit by `kit.ts`.
    // `kit-checks.ts`: the app's inputs to the kit checks, handed to the test kit by
    // `tests/test-app.ts`.
    ...files(W, ['app', 'app-ui', 'app-schema', 'app-prompts', 'worker', 'kit', 'kit-checks']),
    // The app's brand: its name, tagline and dev accounts' domain as plain data (the seed reads
    // it too), and its mark and sign-in drawing (`ui/brand/`), handed to `createKitUi`.
    `${W}/brand.ts`,
    `${W}/ui/brand/**`,
    // The app's config: the packages' slices, its own and its units' vars, composed.
    `${W}/config.ts`,
    // The app's binding type and its registration in the kit's type registry: platform-specific,
    // so kit code sees it only as `RegisteredBindings`.
    `${W}/env.ts`,
    `${API}/index.ts`,
    // The headers the app adds to every response, read by `api/index.ts`.
    `${API}/response-headers.ts`,
    // The https origins the app adds to the kit's CSP, read by `api/index.ts`.
    `${API}/csp-sources.ts`,
    `${API}/routes/**`,
    ...Object.keys(PROTOCOL_ROUTERS).map(f => `!${f}`),
    `${SVC}/agents/registry.ts`,
    `${SVC}/agents/examples/**`,
    `${SCHEMA}/index.ts`,
    `${SCHEMA}/relations.ts`,
    // The barrel's value under the type the kit's code compiles against (`env.ts`): what every
    // database opener is handed.
    `${W}/db/registered-schema.ts`,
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
    // The app's UI assembly (`createKitUi`, the UI twin of `kit.ts`) and its nav.
    `${W}/ui/kit.ts`,
    `${W}/ui/nav.ts`,
    `${W}/ui/index.html`,
    // The app's stylesheet entry and its theme tokens; the kit's is `ui/styles/`.
    `${W}/ui/index.css`,
    `${W}/ui/theme.css`,
    // The app's theme list, handed to `createKitUi({ themes })` and written onto `index.html`.
    `${W}/ui/themes.ts`,
    `${W}/ui/pages/**`,
    `${W}/ui/public/**`,
    ...files(CLI, ['cli', 'app']),
    `${CLI}/plugins/index.ts`,
    ...files(SHARED, ['app', 'units', 'contracts']),
    `${SHARED}/ai/example-agents.ts`,
    `${SHARED}/plugins/index.ts`,
    // The composers, the timeline and the barrels: the app's contracts object, published.
    ...APP_CONTRACT_FILES,
    // The test kit's side of the app. `tests/test-app.ts` hands the app to the
    // test kit, as `kit.ts` hands it to the entry points: its kit, schema, Hono app and barrels.
    // `api-fixtures-setup.ts` installs the test kit's fixture agents into the app's barrels for the
    // `api-fixtures` project, before the app is first imported: both are the app's setup files.
    'apps/web/tests/test-app.ts',
    'apps/web/tests/api-fixtures-setup.ts',
    // The app's entries to the seed, the agent replay and the tool egress report : each hands the app's database, units, agents or platform to its kit-tools library. The
    // roles table writes the app's matrix (`kit.roles`) as `docs/roles-table.md`.
    ...files('apps/web/scripts', ['seed', 'agent-replay', 'tool-egress', 'roles-table']),
    // The app's eval suites (its agents', chat's and knowledge's), run by `pnpm eval` over the
    // eval kit, as its tests run over the test kit.
    'apps/evals/suites/**',
  ],
})

/**
 * Files that must be split before the move: each is classified by where it sits today. `into`
 * names where the parts go; `plan` the section that asks for it. Empty: no file in scope is part
 * one package's and part another's or the shell's (the last, `services/prompts.ts`, lost the
 * example agents' prompts to the app's agent registry). A new entry is `{ file, into, plan,
 * reason }`, and the move waits for it.
 */
export const SPLIT = Object.freeze([])

// ---------------------------------------------------------------- where each file goes

/**
 * Where each package's files go when it moves, and so each file's SUBPATH: its name inside the
 * package (`./org/members`, `.` for the root module), the key of the package's `exports`, of the
 * entry lists below and of the ledger's rows.
 *
 * - **`LAYOUT`** (`./kit-layout.mjs`) places every package file by file: an old path (a file, or
 *   a folder ending in `/`) → a path under `packages/<id>/src/`, with `internal/` inserted by tier
 *   (rule 3 of the layout: a kit-internal module sits in its area's `internal/`); kit-tools'
 *   commands go beside `src/`, in `bin/` (`LAYOUT[id].beside`), and have no subpath.
 * - **`PACKAGE_ROOTS`** is for fixtures: a fixture's package is placed by folder roots, `[from,
 *   to]` pairs (a folder and the folder under the package's `src/` it becomes, `''` for `src/`
 *   itself; the longest matching `from` wins). No real package uses it since all twelve moved.
 *
 * A subpath is the path under `src/` without the extension and without a trailing `/index`; a
 * module at the package root (`index.ts` under `''`) is `.`. The Phase B codemod moves each file
 * to `packages/<id>/src/<path>` and writes `exports` from the lists, which is the entry rule
 * `./source-roots.mjs` resolves (`@rocketflare/kit-x/y` → `src/y.ts` or `src/y/index.ts`).
 * `kit-boundaries.test.ts` holds it to one subpath per file.
 *
 * **A subpath is the module's public name after the move, not an import path today.** Nothing
 * imports a kit package by name until it moves; today's source imports by today's paths (`@/…`,
 * `@rocketflare/shared/…`), and the map, the ledger and `../lib/kit-files.mjs` name a module by
 * the subpath it will have.
 */
export const PACKAGE_ROOTS = Object.freeze({})

const MODULE_EXTENSION = /\.(?:d\.[cm]?ts|tsx?|mts|cts|mjs|cjs|jsx?)$/

/** A path under a package's `src/` as a subpath: no extension, no trailing `/index`; `.` is the root. */
function moduleSubpath(rel) {
  const bare = rel.replace(MODULE_EXTENSION, '')
  const module = (bare === 'index' ? '' : bare.replace(/\/index$/, '')).replace(/\/$/, '')
  return module === '' ? '.' : `./${module}`
}

/**
 * Where `LAYOUT` puts a file of package `id`, under `src/`, or null when no rule places it. The
 * tier inserts `internal/`, and the tier is read from the lists, which are written in subpaths:
 * the module is kit-internal when the subpath it would have in `internal/` is on
 * `INTERNAL_ENTRIES`, and placed where its rule names otherwise. So the tier never depends on the
 * place it decides.
 */
function layoutPlace(id, oldPath, lists) {
  const placed = layoutDestination(id, oldPath, null)
  if (placed === null) return null
  const inner = layoutDestination(id, oldPath, 'kit-internal')
  return subpathTier(id, layoutSubpath(inner), lists) === 'kit-internal' ? inner : placed
}

/**
 * Where a file of package `id` at an OLD path (today's checkout) goes when the package moves:
 * `packages/<id>/src/<path>`, or null when the package cannot place it. A package with `roots`
 * is placed by its folder roots; a package in `LAYOUT` by its rules.
 *
 * **This is the one seam.** `subpathOf`, `entryTier`, `packageEntries`, the boundary lint's stub
 * check and contexts, and the codemod's `destinationOf` all go through it, so the layout is
 * decided in one place. A context of a package is a claim on folders of its NEW tree (`contexts`
 * above), so a moved and an unmoved file are judged by the same claim.
 */
export function movedPathOf(id, oldPath, roots = PACKAGE_ROOTS) {
  const beside = besideDestination(id, oldPath)
  if (beside !== null) return `${packageFolder(id)}${beside}`
  if (roots[id]) {
    const sorted = [...roots[id]].sort((a, b) => b[0].length - a[0].length)
    const root = sorted.find(([from]) => oldPath.startsWith(from))
    return root ? `${packageSrc(id)}${root[1]}${oldPath.slice(root[0].length)}` : null
  }
  if (!LAYOUT[id]) return null
  const place = layoutPlace(id, oldPath, {})
  return place === null ? null : `${packageSrc(id)}${place}`
}

/**
 * A file's subpath in package `id` (`./org/members`, `.`), or null when the package cannot
 * hold it. Two states, one answer: a file already moved is read from where it sits under
 * `packages/<id>/src/`; a file not yet moved is read from where `movedPathOf` would put it. So a
 * ledger row, an entry and a baseline keep the same key before and after the move. It does not
 * check that the package claims the file; `classifyFile` does.
 */
export function subpathOf(id, file, roots = PACKAGE_ROOTS) {
  const src = packageSrc(id)
  if (file.startsWith(src)) return moduleSubpath(file.slice(src.length))
  const moved = movedPathOf(id, file, roots)
  return moved?.startsWith(src) ? moduleSubpath(moved.slice(src.length)) : null
}

/**
 * A file's path under its package's `src/` (`org/members.ts`), moved or not, or null. What a
 * context's folder claim is matched against.
 */
export function placeInPackage(id, file, roots = PACKAGE_ROOTS) {
  const src = packageSrc(id)
  if (file.startsWith(src)) return file.slice(src.length)
  const moved = movedPathOf(id, file, roots)
  return moved?.startsWith(src) ? moved.slice(src.length) : null
}

/** Where kit-ui's files sit today; an entry below is a module path under it, without extension. */
export const KIT_UI_ROOT = `${W}/ui`

/**
 * kit-ui's public modules: what a page, the app's shell, a domain, a plugin's UI or
 * another package may import. Each becomes one subpath of `@rocketflare/kit-ui` in Phase B
 * (`./components/shared`, `./hooks/useAuth`…), listed one for one in `exports`: no `./*` wildcard,
 * so a module missing here is not importable from outside. An area barrel is one entry
 * (`components/shared` is its `index.ts`); a module two folders deep is listed by its own path.
 * Any other kit-ui file is internal, and an import of one from outside kit-ui is an `internal`
 * crossing (`./kit-boundaries.mjs`), ratcheted in its own baseline.
 *
 * Grouped by AREA, one comment line each. The areas are not barrels: as measured in 1.0, a barrel
 * per area pulled lazy pages' code into the start-up set or Home's view (`settings`, `auth`,
 * `shared`, `agents`, `chat`, `documents`) while kit-ui has no `sideEffects` declaration; a page
 * keeps importing the module itself. Each module exports only what something outside kit-ui
 * names, or what a public signature refers to.
 */
export const KIT_UI_ENTRIES = Object.freeze([
  // nav: the assembly the app builds (`createKitUi`), the nav model, the guards, the slot types a
  // unit fills and the readers of the assembled lists.
  'kit-ui',
  'navigation/kit-nav',
  // Reached only by the SDK, but public: `ui-wiring` and `ui-kit` publish their names to every
  // plugin, and a published UI entry re-exports only public kit-ui modules.
  'navigation/nav-config',
  'navigation/settings-path',
  'components/plugins/plugin-extensions',
  'navigation/feature-guards',
  'components/plugins/plugin-slots',
  'components/shell/SideNav',
  'hooks/useNavBadges',
  'hooks/useNavigationEntries',
  'hooks/useNavGuard',

  // frame: what `App.tsx` mounts: providers, route guards, the header's parts, the query client.
  'components/shell/BrandFavicon',
  'components/shell/ConnectionBanner',
  'components/shell/EnvironmentBadge',
  'components/shell/ErrorBoundary',
  'components/shell/Layout',
  'components/shell/LoadingIndicator',
  'components/shell/NotificationsBell',
  'components/shell/OrgSwitcher',
  'components/shell/PendingInvitationsBanner',
  'components/plugins/PluginHeaderSlot',
  'components/plugins/PluginHomeCards',
  'components/plugins/UnitSections',
  'components/guards/ProtectedRoute',
  'components/guards/RequireGuard',
  'components/shell/ScrollToTop',
  'components/shell/ThemeToggle',
  'components/shell/UpdateBanner',
  'components/shell/UserMenu',
  'components/shell/WebSocketProvider',
  'components/shell/WebSocketStatus',
  'hooks/useEnvironmentTitle',
  'components/permissions/AbilityContext',
  'api/queryClient',
  'api/app-version',
  'navigation/navigation',
  'navigation/route-preload',

  // shared: the primitives every page is built from: the eager barrel and the small helpers.
  'components/shared',
  'components/permissions/RoleBadge',
  'components/identity/ProviderIcons',
  'api/api-client',
  'components/documents/highlight',
  'styles/stacked-table',

  // format: dates, numbers, sizes and durations as the kit writes them.
  'display/format',

  // auth: the card the sign-in pages share, the dev accounts (the seed reads them too), the
  // deployment's name and branding (an app's own `brand.AuthFrame` draws its header from it) and
  // the session hooks.
  'components/identity/AuthCard',
  'components/identity/MagicLinkSentCard',
  'components/identity/dev-accounts',
  'components/identity/dev-account-label',
  'hooks/useAppInfo',
  'hooks/useAuth',
  'hooks/useAuthMethods',
  'hooks/useSignIn',
  'hooks/useCliSignIn',
  'hooks/useNativeSignIn',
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
  'hooks/useHomeConnections',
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
  'display/activity-words',
  'display/domain-flows',
  'display/group-in-use',
  'display/integrations',
  'display/mcp',
  'display/words',
  'navigation/notificationLink',

  // hooks/forms: the form and page plumbing a settings or admin page composes with.
  'hooks/useDebounce',
  'hooks/useDraft',
  'hooks/useFlash',
  'hooks/useInUseDelete',
  'hooks/useIntegrations',
  'hooks/useManageableIntegrations',
  'hooks/useManageableMcpServers',
  'hooks/useMyConnections',
  'hooks/useFollowLog',
  'hooks/useMcpServers',

  // agents: the run modal and its form lookup (the app owns the registry), the run workspace's
  // timeline and its model, the runs table and badges, and the hooks over runs.
  'components/agents/RunAgentModal',
  'components/agents/RunCommitted',
  'components/agents/RunInputSummary',
  'components/agents/RunStatusBadge',
  'components/agents/RunsTable',
  'components/agents/agentMetrics',
  'components/agents/rowLink',
  'components/agents/forms/SchemaForm',
  'components/agents/forms/registry',
  'components/agents/forms/types',
  'components/agents/interrupts/ActionRequiredPanel',
  'components/agents/outputs/types',
  'components/agents/timeline/RunTimeline',
  'components/agents/timeline/timelineModel',
  'components/agents/timeline/toolResults',
  'hooks/useAgentModels',
  'hooks/useAgents',
  'hooks/useLiveRun',
  'hooks/useMayAnswer',
  'components/agents/home-runs',

  // ai: the answer's markdown, the inspectors' rows, feedback, model settings, usage, prompts.
  'components/chat/ChatStatsPanel',
  'components/chat/FeedbackThumbs',
  'components/chat/Markdown',
  'components/chat/StatRows',
  'hooks/useAiConfig',
  'hooks/useAiConfigForm',
  'hooks/useAiUsage',
  'hooks/useKnowledgeSettings',
  'hooks/useFeedback',
  'hooks/usePrompts',

  // chat: one conversation and the panel a page puts beside its content, the bubble, the units' cards under an answer, the conversation hooks, the stream,
  // citations and the hand-over.
  'components/chat/ChatBubble',
  'components/chat/ChatNotConfigured',
  'components/chat/ChatPanel',
  'components/chat/ChatThread',
  'components/chat/NewChat',
  'components/chat/UnitChatCards',
  'hooks/useChat',
  'hooks/useChatPanel',
  'hooks/useCitationSources',
  'hooks/useHandOver',
  'streams/aguiStream',

  // knowledge: facts and entities, their review, and search.
  'components/knowledge/EntityFactsCard',
  'components/knowledge/EntityConnections',
  'components/knowledge/KindsMap',
  'components/knowledge/FactChange',
  'components/knowledge/FactOverview',
  'components/knowledge/FactParts',
  'components/knowledge/PossibleMatch',
  'components/knowledge/ReviewItem',
  'components/knowledge/kinds-layout',
  'components/knowledge/fact-rows',
  'hooks/useKnowledge',
  'components/documents/knowledge-search',

  // search: the box in the top bar, the page, and the commands a unit adds.
  'components/search/SearchTrigger',
  'components/search/SearchView',
  'components/search/destinations',
  'hooks/useSearchEverything',

  // documents: the upload and ingest forms and the document hooks.
  'components/documents/DocumentProgress',
  'components/documents/DocumentsList',
  'components/documents/DocumentsMaintenance',
  'components/documents/DocumentWritten',
  'components/documents/IngestTextForm',
  'components/documents/documents-view',
  'components/documents/UploadDocumentForm',
  'hooks/useDocuments',

  // mcp: the connections table and the MCP settings hooks.
  'components/integrations/IntegrationCards',
  'components/integrations/MyConnectionsView',
  'components/integrations/McpOverview',
  'components/integrations/McpServerCard',
  'components/integrations/OutstandingConnectionsBadge',
  'components/mcp/McpConnectionsTable',
  'hooks/useMcp',
])

/** kit-ui's stylesheet, imported by the app's `index.css`; Phase B exports it as `./styles.css`. */
export const KIT_UI_STYLESHEET = 'styles/kit.css'

// ---------------------------------------------------------------- what each package offers

/*
 * Two lists per package, both written as subpaths (`movedPathOf`, no `./`; `.` is the
 * package root). Taken from what was imported from outside each package when the lists were
 * written: a module the app's shell, a domain, the vendored plugin, the eval suites
 * or a published plugin imported is public; a module only another kit package imported is
 * kit-internal; a module nobody outside imports is on neither list and is private. The blocks
 * were then narrowed to what an outside caller needs.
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
  'identity/access-requests',
  'activity',
  'admin',
  'identity/api-keys',
  'identity/auth',
  'org/domain-grants',
  'org/groups',
  'home',
  'search',
  'notifications',
  'org/tenant-settings',
  'org/tenants',
  'identity/user-settings',
  // Cross-cutting: the error envelope, pagination, branding, files and uploads, budgets, the build.
  'app-build',
  'branding',
  'budgets',
  'errors',
  'files',
  'pagination',
  'uploads',
  // MCP and the OAuth server.
  'mcp',
  'oauth',
  // Integrations: installations, connections, their states and policy.
  'integrations',
  // AI: chat, configs and agent models, prompts, usage and pricing, knowledge, evals.
  'ai/agent-models',
  'ai/chat',
  'ai/config',
  'ai/embeddings',
  'ai/evals',
  'ai/knowledge-facts',
  'ai/knowledge-settings',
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
  'registry/agent-timeline',
  'registry/agents',
  'registry/contracts',
  'registry/features',
  'registry/jobs',
  'registry/permissions',
  'registry/realtime',
  'registry/registry',
  'registry/roles',
  'registry/subjects',
  'registry/units',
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
  'routes/search',
  'routes/integrations',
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
  // The app's inputs to the kit's checks (`apps/web/src/kit-checks.ts`, `defineKitChecks`).
  'checks',
])

/** kit-core's public modules. */
const CORE_ENTRIES = Object.freeze([
  // The host: the context types, the unit types and kit-core's own unit.
  'http/types',
  'units/units',
  // A unit's handler loaded on its first call (worker-startup plan §2.4, behaviour).
  'units/lazy-handler',
  'unit',
  // The platform: the interface the app builds, its host and the job sender over the contracts.
  'platform/host',
  'platform/types',
  // The check every runtime's `Mailer` runs before it sends.
  'email/outgoing',
  'jobs/validated-jobs',
  // Config: the builder, kit-core's slice and the registry the app's `env.ts` augments.
  'config/build',
  'config',
  'config/registry',
  // The database: the client (augmented by the app), kit-core's schema slice and relations, and
  // the two tables every other table references.
  'db/client',
  'schema',
  'relations',
  // The SQL supplements a unit declares beside its tables and the migrator applies.
  'db/supplements',
  'org/tables/tenants',
  'identity/tables/users',
  // Middleware: each one the app's `api/index.ts` mounts.
  'http/middleware/app-build',
  'http/middleware/auth',
  'http/middleware/body-limit',
  'http/middleware/config',
  'http/middleware/contracts',
  'http/middleware/cors',
  'http/middleware/csrf',
  'http/middleware/database',
  'http/middleware/error-handler',
  'http/middleware/feature',
  'http/middleware/host',
  'http/middleware/platform',
  'http/middleware/public-mounts',
  'http/middleware/public-sites',
  'http/middleware/rate-limit',
  'http/middleware/request-logger',
  'http/middleware/response-headers',
  'http/middleware/security-headers',
  'http/middleware/tracing',
  'http/middleware/units',
  // Routes: the helpers the app's routes are made of, and the protocol routers it mounts.
  'http/api-prefixes',
  'http/lazy-router',
  'http/outside-mounts',
  'http/pagination',
  'http/route-helpers',
  'http/router',
  'http/validate',
  'identity/idp/identity-events-router',
  'realtime/ws-router',
  // Errors and logging: the typed errors a route throws, the logger, a record's live updates.
  'http/errors',
  'units/live-record',
  'observability/logger',
  // The app's own telemetry beside the kit's: a span sink per tracer, a log transmit.
  'observability/telemetry',
  // Auth: signing in, as the app's auth routes call it.
  'identity/sign-in/cli-login',
  'identity/sessions/cookies',
  'identity/sign-in/dev-login',
  'identity/sign-in/login',
  'identity/sign-in/magic-link-sign-in',
  'identity/sign-in/native-apps',
  'identity/sign-in/native-sign-in',
  'identity/providers/oauth-providers',
  'identity/sign-in/oauth-sign-in',
  'identity/providers',
  'identity/sessions/session-actions',
  'identity/sign-in/sso-policy',
  // Permissions: the role matrix the app composes, its table for `roles:table`, and unit grants.
  'permissions/roles',
  'permissions/roles-table',
  'permissions/unit-grants',
  // Services, the organisation: admin, people, groups, invitations, grants, tenants, keys, profile.
  'admin/admin-console',
  'identity/api-keys/api-key-admin',
  'identity/admission',
  'org/domain-grant-admin',
  'org/group-admin',
  'org/invitation-admin',
  'org/invitations',
  'org/members',
  'identity/profile',
  'org/tenant-admin',
  // The tenancy mode as a check a service or a route makes (`requireMultiTenant`): its one home.
  'org/tenancy',
  // Services, what people see: activity, notifications, Home.
  'activity/activity',
  'home/home',
  'search/match',
  'search/search',
  'notifications/notifications',
  // Services, uploads: the upload service and its targets.
  'files/uploads',
  'files/upload-targets',
  'files/files',
])

/** kit-ai's public modules. */
const AI_ENTRIES = Object.freeze([
  // The AI base unit, its config slice, the whole package's schema and relations, and the usage
  // table.
  'unit',
  'config',
  'schema',
  'relations',
  // Each unit's own schema slice and relation part (the AI base's in `models/`), and the chat and
  // knowledge units: what the app lists one line per registered unit.
  'models/schema',
  'models/relations',
  'chat/unit',
  'chat/schema',
  'chat/relations',
  'knowledge/unit',
  'knowledge/schema',
  'knowledge/relations',
  'spend/tables/ai-usage',
  // The AG-UI protocol router.
  'chat/agui-router',
  // Chat: a turn, conversations, the model types and the tool loop.
  'chat/chat-turn',
  'chat/conversations',
  'models/types',
  'tool-loop/agent-loop',
  // Tools: the one list for chat, agent runs and MCP, and the knowledge search tool.
  'knowledge/tools',
  'knowledge/tools/search-knowledge',
  // Documents and files: the knowledge base as a person acts on it, and ingest.
  'knowledge/documents/documents',
  'knowledge/documents/ingest',
  // Knowledge facts: review and entity types.
  'knowledge/facts/facts-admin',
  // Settings → Knowledge.
  'knowledge/settings',
  'knowledge/facts/types',
  // Models and prompts: provider configs, per-prompt models, prompt overrides.
  'models/configs',
  'models/agent-models',
  'prompts/prompt-admin',
  // Spend: usage rows, the usage summary and the budget reads.
  'spend/usage',
])

/** kit-agents' public modules. */
const AGENTS_ENTRIES = Object.freeze([
  // The unit, its config slice, its schema slice and relations.
  'unit',
  'config',
  'schema',
  'relations',
  // What an agent is, and fan-out.
  'definition',
  'runtime/fanout',
  // Runs: start, steer and cancel, read, stream, and their asks.
  'runs/run-actions',
  'runs/run-reads',
  'runs/run-stream',
  'interrupts/asks',
  // A tool call chat asked a person about: the card's read and the answer that runs it.
  'interrupts/chat-approvals',
  // Governance: the audit record, autonomy limits, the inventory, budgets.
  'governance/audit',
  'governance/autonomy-limits',
  'governance/inventory',
  'budgets/budgets',
  // Quality: stats, feedback, eval cases, traces.
  'runs/stats',
  'evals/feedback',
  'evals/evals',
  'evals/traces',
])

/** kit-integrations' public modules. */
const INTEGRATIONS_ENTRIES = Object.freeze([
  // The unit, its config slice and its schema slice.
  'unit',
  'config',
  'schema',
  // What a provider declares, and the registry of what the units declared.
  'define',
  'registry',
  // The installation and connection services the app's routes call.
  'installations',
  'connections',
  // Starting an API-key connection and testing one.
  'management',
  // The connect flows and the consent to act as a person the routes call, and what the app's own
  // jobs use to call a vendor: the client, whose errors and URL guard (also the MCP server's) it shares.
  'connect',
  'callback',
  'probe',
  'client/acting',
  'client/client',
  'client/context',
  'client/errors',
  'client/url-guard',
  // Health states and the probe, the notices a state change sends (the function a caller hands the
  // client as `onStateChange`), and the platform admin's counts.
  'health',
  'notices',
  'admin',
  // Remote MCP servers: the services the routes call (and the client metadata document), and
  // connecting to one.
  'mcp',
  'mcp-connect',
  // Receiving webhooks: the service and its handler the app's routes call (and a vendor-fixed
  // path's router), and Standard Webhooks for the SDK and the test kit.
  'webhooks-receive',
  'webhooks-router',
  'webhook-deliveries',
  'webhook-endpoints',
  'standard-webhooks',
  // Outbound webhooks: the admin's services the routes call, and the job the tests run and the app's
  // own tests pin (`processOutbound`).
  'outbound',
  'outbound-job',
  // A person's own, stricter choices for the tools of their own connection.
  'mcp-personal',
])

/** kit-mcp's public modules. */
const MCP_ENTRIES = Object.freeze([
  // The two protocol routers: the MCP server and its OAuth authorization server.
  'mcp-router',
  'oauth-router',
  // The unit, its config slice and its schema slice.
  'unit',
  'config',
  'schema',
  // Connections and settings, as the Example settings routes administer them.
  'admin',
])

/** kit-platform-cloudflare's public modules: what the app's `worker.ts` and `kit.ts` assemble. */
const PLATFORM_ENTRIES = Object.freeze([
  // The platform and database the app's `kit.ts` builds, and its step and storage adapters.
  'database',
  'platform',
  'step',
  'storage',
  // The Worker's exports: the queue and cron handlers, inbound email, the hub, the Workflow class,
  // and the relay's route in front of `fetch`.
  'dispatch',
  'email',
  'notifications-hub',
  'queue',
  'scheduled',
  'agent-run',
])

/** kit-sdk's public modules: the plugin facade. */
const SDK_ENTRIES = Object.freeze([
  // The declared plugin entries it holds (`LEDGER_ENTRIES` in `./surface.mjs`): the UI wiring, the
  // plugin types and the schema symbols a plugin's tables are built from.
  'ui-wiring',
  'plugin-types',
  'schema-symbols',
  // What a plugin's scaffold assembly calls to put its engine together with its routes and pages
  // (`withRoutes`, `withPages`; the UI one is also re-exported by `ui-wiring`).
  'assembly',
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
  'integrations',
  'jobs',
  'knowledge',
  'observability',
  'public',
  'realtime-step',
  'secrets',
  'types',
  'ui-chat',
  'ui-kit',
  'ui-runs',
  'units',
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
  'logger',
  'output',
  'report',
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
  'commands/integration-choices',
  'commands/integrations',
  'commands/keys',
  'commands/login',
  'commands/logout',
  'commands/members',
  'commands/status',
  'commands/traces',
  'commands/whoami',
])

/**
 * kit-tools' public modules: the libraries the app's own files import by name. The app's three
 * script entries call the seed, the agent replay and the tool egress report; the app's configs
 * (`vite.config.ts`, `vitest.config.ts`, the eval configs) read the port, the Worker plugin's
 * options, the page identity and the theme list, the plugins' dev wiring, the UI and Worker build reports, the source roots, kit files, this checkout's test
 * database and which packages' tests it collects; the eval kit's global setup migrates. Its commands (`bin/`, run by path from
 * `package.json`) are not imported, so they are on no list.
 */
const TOOLS_ENTRIES = Object.freeze([
  // The scanners the kit checks (`packages/kit-testkit/checks/config/`) run over a checkout.
  'checks/driver-results',
  'checks/instance-checks',
  'checks/node-apis',
  'checks/shared-imports',
  'checks/staff-queries',
  'checks/unscoped',
  'database/db-roles',
  'database/migrate',
  'deploy/worker-build-report',
  'design/page-identity',
  'design/theme-list',
  'design/ui-build-report',
  'dev/agent-replay',
  'dev/job-payloads',
  'dev/tool-egress',
  'gate/run-report',
  'gate/test-db',
  'gate/test-tiers',
  'plugins/plugin-dev',
  'repository/kit-files',
  // The kit-or-app switch the test kit's checks take their severity from (`checkSeverity`).
  'repository/kit-repository',
  'repository/source-roots',
  'seed/seed',
  'setup/dev-ports',
  'setup/dev-worker',
])

/**
 * kit-testkit's public modules: the two declared entries, the conformance suites, the fixtures
 * the app's own tests build on, and the setup files the app's vitest config runs.
 */
const TESTKIT_ENTRIES = Object.freeze([
  // The declared entries (`@testkit/integration`, `@testkit/unit`): what a plugin's tests import.
  'integration',
  'integrations',
  'unit',
  // The database driver's suites, which the driver checks (`checks/driver/`) run.
  'conformance/database',
  // The platform capabilities' suites, which the kit's platform conformance tests run, and the
  // platform check (`checks/platform/`) over an app's own platform.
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
  'conformance/routes/search',
  'conformance/routes/host',
  'conformance/routes/integrations',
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
  // What the app's own tests build on: the app
  // under test as the setup files hand it in, the harness and every fixture they import.
  'fixtures/agent-runs',
  'fixtures/ai',
  'fixtures/auth',
  'fixtures/bindings',
  'fixtures/cli',
  'fixtures/composition',
  'fixtures/db',
  'fixtures/entry-points',
  'fixtures/fixture-agents',
  'fixtures/kit-checks',
  'fixtures/kit-name',
  'fixtures/knowledge-facts',
  'fixtures/mcp',
  'fixtures/outbound-vendor',
  'fixtures/per-app-vendor',
  'fixtures/platform',
  'fixtures/plugins',
  'fixtures/request',
  'fixtures/roles',
  'fixtures/server-plugins',
  'fixtures/source-files',
  'fixtures/sse',
  'fixtures/statements',
  'fixtures/test-app',
  'fixtures/theme',
  'fixtures/ui',
  'fixtures/units',
  'fixtures/upload-routes',
  'fixtures/visitors',
  // What the app's vitest config runs around the tests, and reads to split its projects.
  'setup/api-setup',
  'setup/isolation',
  'setup/latency',
  'setup/network-guard',
  'setup/setup',
])

/**
 * kit-examples' modules the test kit's fixture app wires (each example's server, UI and shared
 * halves and its tables), and the ones its own tests reach by name across an example's roots
 * (`EXAMPLE_SPECIFIER_TABLE`, kit-tools' `plugins/examples-copy.mjs`). Public as kit
 * packages go, but no app imports them: an app takes an example by copying it.
 */
const EXAMPLES_ENTRIES = Object.freeze([
  'example-agents/shared',
  'example-agents/web',
  'example-agents/web/server/summarize-text',
  'example-agents/web/server/triage-research',
  'example-agents/web/ui',
  'example-agents/web/ui/outputs/research-topic',
  'example-hr/shared',
  'example-hr/web',
  'example-hr/web/db/schema',
  'example-hr/web/public',
  'example-hr/web/server/tools',
  'example-hr/web/ui',
  'example-hr/web/ui/query-keys',
  'example-sales/shared',
  'example-sales/web',
  'example-sales/web/db/schema',
  'example-sales/web/server/leads',
  'example-sales/web/server/tools',
  'example-sales/web/ui',
  'example-sales/web/ui/board',
  'example-sales/web/ui/hooks/useLeadForm',
  'example-sales/web/ui/hooks/useLeadRights',
  'example-sales/web/ui/pages/LeadPage',
  'example-sales/web/ui/pages/LeadsPage',
  'example-sales/web/ui/query-keys',
])

/** kit-evals' public modules: what the app's eval suites import. */
const EVALS_ENTRIES = Object.freeze(['.', 'conflict-chat', 'decisions', 'facts'])

/**
 * Each package's public modules, as future subpaths: an app's shell, its domains and its plugins
 * may import these and only these (a plugin, further, only the declared plugin entries).
 */
export const PACKAGE_ENTRIES = Object.freeze({
  'kit-contracts': CONTRACTS_ENTRIES,
  'kit-core': CORE_ENTRIES,
  'kit-ai': AI_ENTRIES,
  'kit-agents': AGENTS_ENTRIES,
  'kit-integrations': INTEGRATIONS_ENTRIES,
  'kit-mcp': MCP_ENTRIES,
  'kit-platform-cloudflare': PLATFORM_ENTRIES,
  'kit-ui': KIT_UI_ENTRIES,
  'kit-sdk': SDK_ENTRIES,
  'kit-cli': CLI_ENTRIES,
  'kit-tools': TOOLS_ENTRIES,
  'kit-examples': EXAMPLES_ENTRIES,
  'kit-testkit': TESTKIT_ENTRIES,
  'kit-evals': EVALS_ENTRIES,
})

/**
 * The public modules no measured consumer imports, kept public on purpose (decision 9 of the 1.0
 * plan: the public API is the measured USED SET plus this list). The used set is what the
 * scaffold (`apps/*`, `packages/shared`), the example domains, the reference plugin and the
 * published plugins import from `@rocketflare/kit-*` and `@testkit/*`, measured by
 * `node scripts/kit-used-set.mjs --plugins <dir>…`, which fails a public module that is neither
 * used nor listed here. Keys are entries as `PACKAGE_ENTRIES` writes them; a key ending `/*`
 * covers every entry under it. One line of reason each.
 *
 * Promoting a module later is free; taking one back is a removal of its ledger rows, so a module
 * real app code plainly needs stays public even before something imports it.
 */
export const DELIBERATE_PUBLIC = Object.freeze({
  'kit-contracts': Object.freeze({
    'routes/*':
      "the kit's HTTP API: an app's own page, CLI command or script that calls a kit route parses with its contract, and each route conformance suite is keyed by one",
  }),
  'kit-ui': Object.freeze({
    'navigation/nav-config':
      "kit-sdk's `ui-wiring` and `plugin-types` re-export it to every plugin's UI, and a published UI entry re-exports only public kit-ui modules",
    'components/plugins/plugin-extensions':
      "kit-sdk's `ui-kit` re-exports it to every plugin's UI, and a published UI entry re-exports only public kit-ui modules",
    'components/plugins/UnitSections':
      "kit-sdk's `ui-kit` re-exports it to every domain's and plugin's UI, and a published UI entry re-exports only public kit-ui modules",
    'hooks/useNavigationEntries':
      "kit-sdk's `ui-kit` re-exports it to every plugin's UI, and a published UI entry re-exports only public kit-ui modules",
    'components/shell/ThemeToggle':
      "an app's own `brand.AuthFrame` rebuilds the sign-in header (the kit frame's theme switch) through public entries, never an edit to `AuthCard`",
    'hooks/useAppInfo':
      "an app's own `brand.AuthFrame` reads the deployment's name, tagline and panel art as the kit frame does, never an edit to `AuthCard`",
    'components/shell/EnvironmentBadge':
      "an app that rebuilds its top bar from public entries shows the kit's dev / staging badge, never an edit to `Layout`",
    'components/shell/UpdateBanner':
      'an app that rebuilds its shell from public entries offers the reload into a new build as `Layout` does, never an edit to `Layout`',
    'api/app-version':
      "an app's own shell, error boundary or fetch reads and feeds the deploy-skew state the kit's do (`useAppStale`, `isChunkLoadError`, `noteServerBuild`), never an edit to kit-ui",
    'hooks/useEnvironmentTitle':
      'an app that rebuilds its shell from public entries keeps the `[dev] ` / `[staging] ` title prefix `Layout` applies, never an edit to `Layout`',
    'hooks/useNavBadges':
      "an app's own nav or top bar reads the counts `SideNav` shows beside an item (`NavItem.badgeKey`), never an edit to `SideNav`",
    'components/chat/UnitChatCards':
      "an app's own chat surface renders the cards units' tools put in a turn as the kit's chat page does, never an edit to the kit's chat",
  }),
  'kit-core': Object.freeze({
    'observability/telemetry':
      "the documented seam for the app's own telemetry vendor (`platform.telemetry` in `src/kit.ts`, CONCEPTS §9): typed by the app, with nothing to import until it adds one",
    'db/supplements':
      "a domain's SQL supplements (`sqlSupplements`: a view, a trigger, a function) beside its tables: no SDK door carries them",
  }),
})

/** True when `entry` of package `id` is on `DELIBERATE_PUBLIC`, by name or by a `/*` key. */
export function isDeliberatePublic(id, entry, deliberate = DELIBERATE_PUBLIC) {
  return Object.keys(deliberate[id] ?? {}).some(key =>
    key.endsWith('/*') ? entry.startsWith(key.slice(0, -1)) : entry === key
  )
}

/**
 * Each package's kit-internal modules, as future subpaths: only another kit package may import
 * these. An N slice may promote one to public on purpose, or drop it once no package needs it.
 */
export const INTERNAL_ENTRIES = Object.freeze({
  'kit-contracts': Object.freeze([
    // The IdP event contracts kit-core's identity webhook and the SDK's identity half read, and
    // the kit's name for the OTLP exporter.
    'identity/internal/idp',
    'registry/internal/name',
    // What only the sealed packages parse: a run's decisions (kit-agents, kit-ai, kit-ui, the eval
    // kit), the per-model request rules (kit-ai, kit-ui) and the trace contracts (kit-core,
    // kit-agents, kit-cli). The linked sign-in providers' schema is private: only
    // `routes/auth` reads it.
    'ai/internal/decisions',
    'ai/internal/approval-card',
    'ai/internal/models',
    'ai/internal/traces',
    // What the kit's own tests reach across packages, and the app's conformance and scaffold
    // tests: kit-internal rather than private, never public (tests in their packages).
    'internal/gate',
  ]),
  'kit-core': Object.freeze([
    // Sessions, keys, secrets and abilities for the packages that authenticate, seal or check.
    'identity/api-keys/internal/api-key-session',
    'identity/api-keys/internal/api-keys',
    'identity/sign-in/internal/login-redirects',
    'identity/providers/internal/oauth-encryption',
    'identity/providers/internal/keyring',
    // Signed state, which kit-sdk re-exports and kit-integrations' connect flows sign with.
    'identity/providers/internal/signed-state',
    // Standard Webhooks: identity's events verify with it here; kit-integrations re-exports it.
    'identity/idp/internal/standard-webhooks',
    'identity/sign-in/internal/plugin-login-methods',
    // The session resolver the database conformance suite reads through the driver.
    'identity/sessions/internal/sessions',
    // A visitor's session on a public site host, which kit-testkit's `visitorAs` mints.
    'identity/sessions/internal/site-sessions',
    // The suspension the units' hooks conformance suite drives (`setTenantSuspended`).
    'admin/internal/admin',
    'http/middleware/internal/permissions',
    'http/middleware/internal/public-types',
    // A public site host's binding: the SDK hands it to plugins, and provisioning reads the same entries.
    'http/internal/public-site-hosts',
    'http/middleware/internal/public-site-binding',
    // Its visitor: `publicCtx(c).visitor` and an invitation's caller in kit-sdk.
    'http/middleware/internal/public-site-visitor',
    // The paths the kit keeps on such a host, which the plugin checks refuse to a form.
    'http/middleware/internal/public-site-paths',
    'org/internal/public-site-tenant',
    // An external person's registration and invitation: `identityFor(c, id)` in kit-sdk.
    'identity/sign-in/internal/site-access',
    'identity/internal/former-external',
    'permissions/internal',
    'permissions/internal/abilities',
    'permissions/internal/domains',
    'features/internal/resolve',
    'permissions/internal/subjects',
    // Who a piece of work acts for: the actor type (an app and a plugin reach it through the SDK)
    // and the system actor, built only by the dispatchers (the agent run's among them).
    'permissions/internal/actor',
    'permissions/internal/system-actor',
    'permissions/internal/assert-can',
    // Reached from outside only through kit-sdk's re-exports (the used set, C2): kit-internal.
    'features/internal/flags',
    'events/internal/registry',
    // The schema helpers, the row-level security builder and the tables other packages reference.
    // The kit units' ids alone, for a schema barrel's supplements: a schema reaches only leaves.
    'units/internal/kit-unit-ids',
    'db/internal/columns',
    'db/internal/rls',
    'activity/internal/tables/activity-events',
    'files/internal/tables/files',
    'org/internal/tables/groups',
    'events/internal/tables/plugin-events',
    'org/internal/tables/tenant-users',
    'db/internal/tenant-scope',
    'db/internal/like',
    'db/internal/request-memo',
    'db/internal/in-order',
    'db/internal/lent-clients',
    'db/internal/read-only',
    'db/internal/ended-transactions',
    'db/internal/order',
    'org/internal/tenant-creation',
    // Dispatch: jobs, crons, events, email, realtime, storage, flags, the per-tenant task runner.
    'email/internal/inbound',
    'email/internal/email-address',
    'email/internal/layout',
    'email/internal/outbox',
    'jobs/internal/consumer',
    'jobs/internal/scheduled',
    'events/internal/notification-events',
    'events/internal/emit',
    'events/internal/subscribers',
    'events/internal/types',
    'features/internal/features',
    'jobs/internal/job-actor',
    'jobs/internal/producer',
    'realtime/internal/realtime',
    'files/internal/storage',
    'jobs/internal/tenant-tasks',
    'platform/internal/deferred',
    // The organisation as other packages read it: access, grants, settings, groups, abilities.
    'permissions/internal/access',
    'permissions/internal/access-sql',
    'activity/internal/activity-writer',
    'org/internal/domain-grants',
    'org/internal/domain-settings',
    'org/internal/domain-switch',
    'org/internal/tenant-status',
    'org/internal/groups',
    'identity/idp/internal/idp-tenancy',
    'permissions/internal/member-ability',
    'permissions/internal/rules-sql',
    // Observability: the tracer, its context, the span store and the attribute names.
    'observability/internal/context',
    'observability/internal/genai-attributes',
    'observability/internal/span-store',
    'observability/internal/trace-ids',
    'observability/internal/tracer',
    'observability/internal/tracing',
    // Small utilities: hashing, ids, stable JSON, text, the kit's config vars.
    'crypto/internal/hash',
    'crypto/internal/ids',
    'crypto/internal/stable-stringify',
    'db/internal/text',
    'config/internal/vars',
    // The neutral platform fakes the test kit and the Cloudflare fakes build on.
    'testing/internal/email',
    'testing/internal/jobs-queue',
    'testing/internal/limits',
    'testing/internal/models',
    'testing/internal/realtime-hub',
    'testing/internal/runs',
    'testing/internal/storage',
    // What the kit's own tests reach across packages, and the app's conformance and scaffold
    // tests: kit-internal rather than private, never public (tests in their packages).
    'observability/internal/recorder',
    'org/internal/public-site-switch',
    'testing/internal/public-site-switches',
  ]),
  'kit-ai': Object.freeze([
    // The context database views kit-agents and the eval and test kits type against.
    'internal/database',
    'models/internal/database',
    'knowledge/internal/database',
    'spend/internal/database',
    // Inference for the agent runtime, MCP and the SDK: models, AG-UI, tracing, prompts, errors,
    // the budget engine, the egress guard and the tool plumbing.
    'chat/internal/agui',
    // Chat's asks: the digest and the input as the card shows it, read by kit-agents' answer.
    'chat/internal/approvals',
    'chat/internal/contexts',
    'spend/internal/budgets',
    'models/internal/client',
    'tool-loop/internal/egress-guard',
    'models/internal/errors',
    'models/internal/images',
    'models/internal/rerank',
    'models/internal/resolve',
    'models/internal/tracing',
    'prompts/internal/registry',
    'tool-loop/internal/context',
    'tool-loop/internal/egress',
    'tool-loop/internal/egress-required',
    'knowledge/tools/internal/event-summary',
    'tool-loop/internal/governance',
    'tool-loop/internal/requester-urls',
    'tool-loop/internal/question',
    'tool-loop/internal/surfaces',
    'tool-loop/internal/surface-limits',
    'tool-loop/internal/untrusted',
    'tool-loop/internal/tool-person',
    'tool-loop/internal/chat-person',
    'tool-loop/internal/read-only-platform',
    'chat/internal/approval-card',
    'knowledge/tools/internal/tool-units',
    // Knowledge for the SDK, the seed and the eval kit: retrieval, chunking, contextualising,
    // embeddings, extraction, the entity-type registry.
    'knowledge/documents/internal/chunking',
    'knowledge/documents/internal/contextualize',
    'models/internal/deterministic-embedding',
    'knowledge/internal/fusion',
    'knowledge/documents/internal/platform-documents',
    'knowledge/internal/retrieval',
    'knowledge/facts/internal/extract',
    'knowledge/facts/internal/judge',
    'knowledge/facts/internal/registry',
    // Reached from outside only through kit-sdk's re-exports (the used set, C2): kit-internal.
    'knowledge/facts/internal/resolve',
    // What the kit's own tests reach across packages, and the app's conformance and scaffold
    // tests: kit-internal rather than private, never public (tests in their packages).
    'chat/internal/home-sections',
    'decisions/internal/ask-each',
    'decisions/internal/llm',
    'knowledge/documents/internal/convert',
    'knowledge/documents/internal/upload-target',
    'knowledge/facts/internal/enqueue',
    'knowledge/facts/internal/facts-read',
    'knowledge/facts/internal/lookup',
    'knowledge/facts/internal/notify',
    'knowledge/facts/internal/review',
  ]),
  'kit-agents': Object.freeze([
    // What a tool says about the call it runs (an integration's connection and whom it acted as):
    // kit-integrations' tools say it, the run's audit row and timeline read it.
    'governance/internal/tool-notes',
    // The runtime the Workflow class, the SDK, the replay tool and the test and eval kits drive.
    'internal/database',
    'runtime/internal/decisions',
    'runtime/internal/replay',
    'budgets/internal/run-spend',
    'runs/internal/runs',
    'runtime/internal/runtime',
    'runs/internal/settled',
    'runtime/internal/agent-run-body',
    // Reached from outside only through kit-sdk's re-exports (the used set, C2): kit-internal.
    'runs/internal/triggers',
    // An agent's flag on a background start: kit-sdk's `startAgentRun` in a job or an event.
    'runs/internal/feature-gate',
    // A unit's door to its own agents' runs: kit-sdk's `RequestCtx`, the test kit's `makeRequestCtx`.
    'runs/internal/unit-door',
    'governance/internal/loop-admission',
    // What the kit's own tests reach across packages, and the app's conformance and scaffold
    // tests: kit-internal rather than private, never public (tests in their packages).
    'budgets/internal/meter',
    'interrupts/internal/hitl',
    'interrupts/internal/interrupts',
    'runs/internal/artifacts',
    'runs/internal/subject',
    'runs/internal/visibility',
  ]),
  'kit-integrations': Object.freeze([
    // What the test kit's fixtures seed and the app's checks read.
    'internal/database',
    // The vault's seal and open, bound to the row, with no actor: the client, the connect flows and
    // the test kit's `connectAs` reach it here, never a plugin or domain.
    'internal/credentials',
  ]),
  'kit-mcp': Object.freeze([
    // What the test kit's MCP and OAuth helpers seed.
    'internal/database',
    'internal/settings',
    'internal/tokens',
    // What the kit's own tests reach across packages, and the app's conformance and scaffold
    // tests: kit-internal rather than private, never public (tests in their packages).
    'internal/caller',
    'internal/tools',
  ]),
  'kit-platform-cloudflare': Object.freeze([
    // The test kit's entry points and binding fakes.
    'internal/invocation',
    'testing/internal/bindings',
    'testing/internal/cloudflare-workers',
    // What the kit's own tests reach across packages, and the app's conformance and scaffold
    // tests: kit-internal rather than private, never public (tests in their packages).
    'internal/hub-headers',
    'internal/rate-limits',
    'internal/sigv4',
  ]),
  'kit-ui': Object.freeze([
    // What the kit's own tests reach across packages, and the app's conformance and scaffold
    // tests: kit-internal rather than private, never public (tests in their packages).
    'components/agents/fields/internal/schemaFields',
    'streams/internal/websocketClient',
    'streams/internal/websocketStore',
    'styles/internal/tokens',
  ]),
  'kit-sdk': Object.freeze([]),
  'kit-cli': Object.freeze([]),
  'kit-tools': Object.freeze([
    // The SQL helpers and the plugin rules the test kit runs (one definition with
    // `pnpm plugin check`).
    'database/internal/sql',
    // The foreign-key order check the test kit's `migration-order` check runs (one definition with
    // `pnpm db:generate` and `kit:upgrade`).
    'database/internal/statement-order',
    'plugins/internal/plugin-lib',
    'plugins/internal/installed-rules',
    'plugins/internal/surface',
    // What a plugin may import from the kit, by name: `kit:upgrade` reads a release's ledger.
    'plugins/internal/kit-names',
    // What the kit's own tests reach across packages, and the app's conformance and scaffold
    // tests: kit-internal rather than private, never public (tests in their packages).
    'design/internal/contrast',
    'gate/internal/test-db-history',
    'gate/internal/test-plan',
    'guard/internal/kit-guard-rules',
    'plugins/internal/examples-lib',
    'plugins/internal/units',
    'provision/internal/plugin-resources',
    // The kit's lists the manifest reader folds in (`kit.json`), with their older-tree fallback.
    'repository/internal/kit-lists',
    'repository/internal/manifest',
    'repository/internal/toml-lite',
    'setup/internal/rename-lib',
    'upgrade/internal/upgrade-lib',
  ]),
  'kit-examples': Object.freeze([]),
  'kit-testkit': Object.freeze([
    // The helpers the kit's own tests use and an app's do not: kit-internal, so a package's tests may import them and an app's may not.
    'internal/agent-directory',
    'internal/agent-keys',
    'internal/agent-runs',
    'internal/db-safety',
    'internal/events',
    // The fixture plugin the kit's own event-seam tests install (kit-sdk's): no app test uses it.
    'internal/fixture-events',
    'internal/oauth',
    'internal/pins',
    'internal/notification-listener',
    'internal/sweeps',
    'internal/uploads',
    'internal/ws-pg-relay',
  ]),
  'kit-evals': Object.freeze([
    // What the kit's own tests reach across packages, and the app's conformance and scaffold
    // tests: kit-internal rather than private, never public (tests in their packages).
  ]),
})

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
  // Folder pairs `[from, to]` an entry is looked for under: the package's own folder once moved,
  // its roots, or the layout's rules read backwards (a file rule is a pair of its own).
  const places = moved
    ? [[src, '']]
    : roots[id]
      ? roots[id]
      : (LAYOUT[id]?.rules ?? []).map(([from, to]) => [from, to])
  const fileOf = entry => {
    const found = new Set()
    // The entry as written, and without the `internal/` its tier inserted: the rule names the area.
    const segments = entry.split('/')
    const bares = [
      entry,
      ...segments.flatMap((s, i) =>
        s === 'internal' ? [segments.filter((_, j) => j !== i).join('/')] : []
      ),
    ]
    for (const [from, to] of places) {
      for (const bare of bares) {
        let bases
        if (!from.endsWith('/')) {
          bases = layoutSubpath(to) === entrySubpath(bare) ? [from] : []
        } else {
          const rel = bare === '.' ? '' : `${bare}/`.startsWith(to) ? bare.slice(to.length) : null
          if (rel === null) continue
          const base = `${from}${rel}`.replace(/\/$/, '')
          const probes = rel === '' ? ENTRY_PROBES.filter(p => p.startsWith('/')) : ENTRY_PROBES
          bases = probes.map(probe => `${base}${probe}`)
        }
        for (const f of bases) {
          // A module's hand-written types (`x.d.mts` beside `x.mjs`) share its subpath; the
          // module is the entry, and TypeScript finds the types beside it.
          if (/\.d\.mts$/.test(f)) continue
          if (!claims(f) || !fs.existsSync(path.join(repoRoot, f))) continue
          if (subpathOf(id, f, roots) === entrySubpath(entry)) found.add(f)
        }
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
