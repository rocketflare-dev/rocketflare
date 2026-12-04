/**
 * Where every test lives (docs/plans/hybrid-kit-1-0-phase-b2.md §2.1, and its As-built entry "tests
 * in their packages"): the rules that gave each of the kit's test files its home when the tests moved
 * out of `apps/` into the packages they test, and the table they produced
 * (`./test-homes.json`, written by `scripts/codemod/b2-tests.mjs`).
 *
 * **A test's home is the code whose behaviour it asserts**, not merely what it imports:
 *
 * - a **package test** lives in `packages/<id>/tests/<project>/…`, where `<project>` names the
 *   suite that runs it: `api` (a real database: the `api`, `api-isolated` and `api-fixtures`
 *   projects), `ui` (jsdom), `config` (no database) in `apps/web`'s vitest; `cli` in `apps/cli`'s;
 *   `evals` in `apps/evals`' unit config. A *host test* is a package test that drives the whole
 *   app (it imports `@/…`, the app that collects it); a *unit test* runs the package's code alone;
 * - an **app test** stays in `apps/<app>/tests/` and is one of three kinds: *conformance* (a rule
 *   over the app as composed, which every copy keeps passing), *scaffold* (it tests the app's own
 *   files: its routes' assembly, its pages, its scripts, its datasets), or *example* (it tests an
 *   example surface and is deleted with it);
 * - a **kit-only** test (`apps/web/tests/kit-only/`, its jsdom ones in `kit-only/ui/`) tests what
 *   the kit ships as a whole composition, or the kit repository's own machinery; a copy never has
 *   it.
 *
 * The rules, in order (the first that matches decides):
 *
 *  1. `example`: a file an `example` surface names in `.rocketflare.json` goes with the example.
 *  2. `kit-only`: a file in `apps/web/tests/kit-only/` stays, unless `KIT_TOOLS_FROM_KIT_ONLY`
 *     names it (a test of a kit-tools module that needs nothing kit-only: it goes to kit-tools).
 *  3. `named`: a file the lists below name by path (`CONFORMANCE`, `SCAFFOLD`, `KIT_ONLY`,
 *     `SUBJECT`) goes where the list says, for the reason it gives.
 *  4. `cli` / `evals`: the CLI's tests are kit-cli's; the eval kit's unit tests are kit-evals'.
 *  5. `driver`: the driver suite is conformance.
 *  6. `ui-app`: a ui test of the app's own pages, shell or brand (it imports `@/ui/pages`,
 *     `@/ui/App`, `@/brand` or `@/app-ui`, or a feature surface names it) is scaffold.
 *  7. `subject`: every other api, config or ui test belongs to the highest kit package (in the
 *     map's order, `KIT_PACKAGES`) it imports, not counting the harness: the test kit, the
 *     Cloudflare package's `testing/` fakes, and kit-tools' `repository/` readers, which a test
 *     uses to read files, not to test them. A test the imports misplace (it imports no kit
 *     package, only the contracts it parses responses with, or a higher package it uses as a tool,
 *     such as the Workflow class that runs an agent) is named in `SUBJECT` with the package whose
 *     behaviour it asserts; the classifier throws on a test it cannot place.
 *
 * Kit repository only (`kitOnly`): a copy is not restructured by it.
 */
import fs from 'node:fs'
import path from 'node:path'
import { globToRegExp } from '../../packages/kit-tools/src/gate/gate-changed.mjs'
import { importSpecifiers } from '../../packages/kit-tools/src/repository/source-roots.mjs'

/** The kit packages, lowest first: the order "highest" is read in (`KIT_PACKAGES`). */
export const PACKAGE_ORDER = Object.freeze([
  'kit-contracts',
  'kit-core',
  'kit-ai',
  'kit-agents',
  'kit-mcp',
  'kit-platform-cloudflare',
  'kit-ui',
  'kit-sdk',
  'kit-cli',
  'kit-tools',
  'kit-testkit',
  'kit-evals',
])

/** The test folders a package's tests sit in, each the suite that runs them. */
export const PACKAGE_TEST_FOLDERS = Object.freeze(['api', 'ui', 'config', 'cli', 'evals'])

const T = 'apps/web/tests'

/**
 * App conformance: a rule over the app as composed, held in every copy (the gate of a copy runs
 * them over its own composition).
 */
export const CONFORMANCE = Object.freeze({
  [`${T}/api/route-conformance.test.ts`]: 'runs the route suites over the composed routes',
  [`${T}/api/roles-conformance.test.ts`]: 'runs the roles suite over the composed matrix',
  [`${T}/api/roles-conformance-matrices.test.ts`]:
    'runs the roles suite over matrices an app may compose',
  [`${T}/api/units-hooks-conformance.test.ts`]: 'runs the hooks suite over the composed units',
  [`${T}/api/rls-coverage.test.ts`]: 'every tenant table of the composed schema has its policy',
  [`${T}/api/schema-invariants.test.ts`]: "the composed schema's migrations keep the invariants",
  [`${T}/config/driver-results.test.ts`]:
    'raw results only through rows()/affected(), over every source root',
  [`${T}/config/driver-conformance.test.ts`]: 'the driver suite stays a conformance suite',
  [`${T}/config/unscoped-allowlist.test.ts`]: 'every unscoped tenant-table query is on the list',
  [`${T}/config/shared-imports.test.ts`]: "the contracts packages' import rule",
  [`${T}/config/node-apis.test.ts`]: 'no process.env or Node-only API in Worker or browser code',
  [`${T}/config/wrangler-parity.test.ts`]: "the app's two tomls have one shape",
  [`${T}/config/units.test.ts`]: "the boundary check over the app's units",
  [`${T}/config/ui-sources.test.ts`]: 'every UI package reaches the stylesheet',
  [`${T}/config/ui-bundle.test.ts`]: "the app's eager chunk carries no lazy area",
  [`${T}/config/ui-single-copy.test.ts`]: 'one copy of each shared UI library',
  [`${T}/config/ui-shell-csp.test.ts`]: "the app's index.html and its CSP",
  [`${T}/config/ui-shell-identity.test.ts`]: "the app's index.html identity",
  [`${T}/config/global-scope.test.ts`]: 'the Worker loads without a global-scope operation',
  [`${T}/config/isolation-contract.test.ts`]: 'every test file that mocks a module is isolated',
  [`${T}/config/testkit-alias.test.ts`]: "`@testkit` is registered in the app's two configs only",
  [`${T}/config/theme-names.test.ts`]: 'the two theme names, over every source root',
  [`${T}/config/instance-checks.test.ts`]: 'no name-only CASL check, over every source root',
  [`${T}/config/plugin-api-load-order.test.ts`]: '`@/plugins/api` loads before any plugin module',
  [`${T}/config/plugin-ui-kit-graph.test.ts`]: "the plugin UI kit's import graph",
  [`${T}/config/platform-conformance-imports.test.ts`]: 'the platform suites import no runtime',
  [`${T}/config/plugins.test.ts`]: 'every installed plugin is well formed',
  [`${T}/config/guidance-split.test.ts`]: "the app's guidance files are split as the guard expects",
  [`${T}/config/kit-manifest.test.ts`]: "the app's `.rocketflare.json` is well formed",
  [`${T}/config/tool-egress.test.ts`]: "every composed unit's tools answer `egress`",
  [`${T}/config/tool-governance.test.ts`]:
    "every composed unit's tool set passes the trifecta rule",
  [`${T}/ui/contrast.test.ts`]: "the app's theme keeps the contrast floors",
  [`${T}/ui/kit-tokens.test.ts`]: "the app's theme declares every token the kit's UI reads",
  ...Object.fromEntries(
    [
      'ai',
      'converter',
      'email',
      'jobs',
      'limits',
      'mailer',
      'realtime',
      'runs',
      'storage',
      'switches',
    ].map(p => [
      `${T}/config/platform-${p}-conformance.test.ts`,
      `runs the ${p} platform suite over the platforms`,
    ])
  ),
})

/** App scaffold: tests of the app's own files, which an app changes as its own. */
export const SCAFFOLD = Object.freeze({
  [`${T}/api/health.test.ts`]:
    "the app's assembly: health, CORS and cookies as the app mounts them",
  [`${T}/api/spa-catch-all.test.ts`]: "the app's asset catch-all",
  [`${T}/api/schema-relations.test.ts`]: "the shell's `relations.ts` spreading the packages' parts",
  [`${T}/api/schema-relations-chat.test.ts`]:
    "the shell's relations for chat; leaves with feature-chat",
  [`${T}/api/schema-relations-knowledge.test.ts`]:
    "the shell's relations for knowledge; leaves with feature-knowledge",
  [`${T}/api/inventory-public-functions.test.ts`]: "the app's `units/public-functions.json`",
  [`${T}/config/agent-directory.test.ts`]: "the app's agent registry and who imports it",
  [`${T}/config/agent-replay-script.test.ts`]: "the app's `scripts/agent-replay.ts` entry",
  [`${T}/config/plugin-list-agents.test.ts`]: "`listAgents()` over the app's registered agents",
  [`${T}/config/run-timeline.test.ts`]: "the app's run page's timeline",
  [`${T}/config/units-import-order.test.ts`]: "the app's unit lists' import order",
  [`${T}/config/bindings-registry.test.ts`]: "the app's `src/env.ts` registering its bindings",
  [`${T}/config/runtime-names.test.ts`]: 'the names the app runs under',
  [`${T}/config/roles-table.test.ts`]: "the app's committed `docs/roles-table.md`",
  [`${T}/config/seed-accounts.test.ts`]: "the app's seed entry hands the accounts",
  [`${T}/ui/dev-accounts.test.ts`]: "the app's brand's dev accounts",
  [`${T}/ui/router-instance.test.tsx`]: "the app's router",
  [`${T}/ui/ui-entry-load-order.test.ts`]: "the app's UI unit list's import order",
  'apps/evals/tests/compare.test.ts': "the app's `scripts/lib.mjs` (`pnpm eval`)",
  'apps/evals/tests/datasets.test.ts': "the app's datasets parse",
})

/**
 * Kit-only from elsewhere: the kit's own composition, pinned (a copy's nav and Home are its own;
 * the renderers' tests are kit-ui's).
 */
export const KIT_ONLY = Object.freeze({
  [`${T}/ui/assembly-nav.test.tsx`]: "the kit's default nav entries",
  [`${T}/ui/assembly-units.test.tsx`]: "the kit's default UI assembly",
  [`${T}/ui/navigation-entries.test.tsx`]: "the kit's default navigation entries",
  [`${T}/ui/home.test.tsx`]: "the kit's default Home parts",
})

/**
 * The package a test belongs to where rule 7 cannot say: a test importing no kit package (it drives
 * the routes), or one whose highest import is not what it tests.
 */
export const SUBJECT = Object.freeze({
  // Drives routes only: the package whose routes and services it asserts.
  [`${T}/api/access-requests.test.ts`]: ['kit-core', 'access requests (org)'],
  [`${T}/api/activity.test.ts`]: ['kit-core', 'the activity feed'],
  [`${T}/api/ai-config-test-limit.test.ts`]: ['kit-ai', 'the model-config test route'],
  [`${T}/api/feature-flags.test.ts`]: ['kit-core', 'feature flags'],
  [`${T}/api/mcp-plugin-tools.test.ts`]: ['kit-mcp', "a plugin's tools over MCP"],
  [`${T}/api/mcp-server.test.ts`]: ['kit-mcp', 'the MCP server'],
  [`${T}/api/plugin-stream-chat.test.ts`]: ['kit-sdk', "the plugin API's chat stream"],
  [`${T}/api/roster-readiness-pins.test.ts`]: ['kit-core', 'the member roster'],
  [`${T}/api/security/agent-run-exclusive-slot.test.ts`]: ['kit-agents', "a run's exclusive slot"],
  [`${T}/api/security/ai-config-test-verdict.test.ts`]: ['kit-ai', 'the model-config test verdict'],
  [`${T}/api/security/api-key-account-scope.test.ts`]: ['kit-core', 'API keys'],
  [`${T}/api/security/api-key-scopes.test.ts`]: ['kit-core', 'API keys'],
  [`${T}/api/security/cli-login-confirmation.test.ts`]: ['kit-core', 'the CLI sign-in'],
  [`${T}/api/security/identity-events.test.ts`]: ['kit-core', 'identity events'],
  [`${T}/api/security/invitation-mail-limits.test.ts`]: ['kit-core', 'invitations'],
  [`${T}/api/security/ws-upgrade-origin.test.ts`]: ['kit-core', 'the realtime upgrade'],
  [`${T}/api/unit-deployment-features.test.ts`]: ['kit-core', 'deployment features'],
  [`${T}/config/features.test.ts`]: ['kit-core', 'feature-flag evaluation'],
  [`${T}/config/plugin-signed-state.test.ts`]: ['kit-sdk', "the plugin API's signed state"],
  // A run is driven through the Cloudflare Workflow class: the subject is the run, kit-agents'.
  ...Object.fromEntries(
    [
      'agent-interrupt-routes',
      'agent-run-engine',
      'agent-run-runtime',
      'agent-run-settled-off-step',
      'agent-run-settled',
      'agent-run-subject',
      'security/agent-run-tenant-suspension',
    ].map(n => [
      `${T}/api/${n}.test.ts`,
      ['kit-agents', 'a run, driven through the Workflow class'],
    ])
  ),
  [`${T}/api/agent-run-routes.test.ts`]: ['kit-agents', 'the run routes'],
  // Imports only the contracts it parses responses with: the package whose routes it drives.
  [`${T}/api/agent-stats.test.ts`]: ['kit-agents', 'run statistics'],
  [`${T}/api/files.test.ts`]: ['kit-core', 'files'],
  [`${T}/api/home-spend.test.ts`]: ['kit-ai', "Home's spend part"],
  [`${T}/api/members.test.ts`]: ['kit-core', 'members'],
  [`${T}/api/tenants.test.ts`]: ['kit-core', 'tenants'],
  [`${T}/api/security/ai-config-stored-credential.test.ts`]: ['kit-ai', 'model configs'],
  // Uses a tool or a platform module to reach the code it tests.
  [`${T}/api/neon-pool-errors.test.ts`]: ['kit-core', 'the database client under the Neon pool'],
  [`${T}/api/job-actor.test.ts`]: ['kit-core', 'the actor a job runs as'],
  // Its highest import is a carrier (the SDK, a higher package's view); the code it tests is lower.
  [`${T}/config/units-dispatch.test.ts`]: ['kit-core', 'job and cron dispatch over the units'],
  [`${T}/config/units-grants.test.ts`]: [
    'kit-core',
    'grants, features and Home parts over the units',
  ],
  [`${T}/config/host-slice.test.ts`]: ['kit-core', 'the host carrier (`platform/host`)'],
  [`${T}/config/kit-database.test.ts`]: ['kit-core', 'the database seam (`db/client`)'],
  [`${T}/config/public-mounts.test.ts`]: ['kit-core', "the host's guards on public mounts"],
  [`${T}/config/config-builder.test.ts`]: ['kit-core', 'the config builder'],
  [`${T}/config/contracts-carrier.test.ts`]: ['kit-core', 'the contracts carrier'],
  [`${T}/config/observability.test.ts`]: ['kit-core', 'tracing'],
  [`${T}/config/visibility-resources.test.ts`]: ['kit-core', 'the restrictable resources'],
  [`${T}/config/platform-jobs.test.ts`]: [
    'kit-platform-cloudflare',
    'the jobs member of the platform',
  ],
  [`${T}/config/knowledge-sources.test.ts`]: ['kit-ai', "the knowledge tool's platform sources"],
  [`${T}/config/ai-client.test.ts`]: ['kit-ai', 'the model client'],
  [`${T}/config/decisions.test.ts`]: ['kit-ai', 'decisions'],
  [`${T}/ui/query-keys-types.test.ts`]: ['kit-ui', "the query keys' types"],
  // Its highest import is a fixture or a neighbour: the package whose behaviour it asserts.
  [`${T}/api/agent-directory-paths.test.ts`]: ['kit-agents', 'which agents a run resolves'],
  [`${T}/api/agent-run-no-provider.test.ts`]: ['kit-agents', 'a run with no provider'],
  [`${T}/api/run-access-pins.test.ts`]: ['kit-agents', 'who may act on a run'],
  [`${T}/api/agent-run-domains.test.ts`]: ['kit-agents', 'runs under a domain'],
  [`${T}/api/feedback.test.ts`]: ['kit-agents', 'run feedback (`ai_feedback`)'],
  [`${T}/api/traces.test.ts`]: ['kit-agents', 'traces'],
  [`${T}/api/security/requester-urls.test.ts`]: ['kit-ai', "the tool context's requester URLs"],
  [`${T}/api/tool-actor.test.ts`]: ['kit-ai', "the tool context's actor"],
  [`${T}/api/knowledge-browse.test.ts`]: ['kit-ai', 'knowledge browsing'],
  [`${T}/api/owner-of-record-pins.test.ts`]: ['kit-core', 'the role matrix'],
  [`${T}/api/kit-unit-deployment-features.test.ts`]: ['kit-core', 'deployment features'],
  [`${T}/api/roles-surfaces.test.ts`]: ['kit-core', 'abilities on every surface'],
  [`${T}/api/roles-added-role.test.ts`]: ['kit-core', 'an added role'],
  [`${T}/api/role-rules-principals.test.ts`]: ['kit-core', 'the role matrix'],
  [`${T}/api/uploads.test.ts`]: ['kit-core', 'uploads'],
  [`${T}/api/ws.test.ts`]: ['kit-core', 'the realtime upgrade'],
  [`${T}/api/ws-identity.test.ts`]: ['kit-core', 'the realtime upgrade'],
  [`${T}/api/email-inbound.test.ts`]: ['kit-core', 'the inbound email dispatcher'],
  [`${T}/api/domain-grants.test.ts`]: ['kit-core', 'domain grants'],
  [`${T}/api/group-admin-rules.test.ts`]: ['kit-core', 'groups'],
  [`${T}/api/groups.test.ts`]: ['kit-core', 'groups'],
  [`${T}/api/file-access-rules.test.ts`]: ['kit-core', 'files'],
  [`${T}/api/actor-record-pins.test.ts`]: ['kit-core', 'the actor record'],
  [`${T}/api/visibility-registry.test.ts`]: ['kit-core', 'the visibility registry'],
  [`${T}/api/home.test.ts`]: ['kit-core', 'Home'],
  [`${T}/api/domain-access.test.ts`]: ['kit-core', 'domain access'],
  [`${T}/api/domain-grant-admin-rules.test.ts`]: ['kit-core', 'domain grants'],
  [`${T}/api/domains-untouched.test.ts`]: ['kit-core', 'domains'],
  [`${T}/api/job-actor-pins.test.ts`]: ['kit-core', 'the actor a job runs as'],
  [`${T}/api/role-rules-reads.test.ts`]: ['kit-core', 'the role matrix'],
  [`${T}/api/roles-administer-without-reading.test.ts`]: ['kit-core', 'the role matrix'],
  [`${T}/api/rules-sql-agreement.test.ts`]: ['kit-core', 'the rules-to-SQL interpreter'],
  [`${T}/api/units-hooks-order.test.ts`]: ['kit-core', 'unit hooks'],
  [`${T}/api/kit-units-governance.test.ts`]: ['kit-core', 'kit units under governance'],
  [`${T}/api/mcp-oauth-admission.test.ts`]: ['kit-mcp', 'MCP OAuth admission'],
  // The test kit's own: its harness, its database guard, its markers.
  [`${T}/api/testkit.test.ts`]: ['kit-testkit', 'the integration harness'],
  [`${T}/api/test-database.test.ts`]: ['kit-testkit', 'the per-checkout test database'],
  [`${T}/config/conformance-marker.test.ts`]: ['kit-testkit', 'the conformance marker'],
  [`${T}/config/db-safety.test.ts`]: ['kit-testkit', 'the database safety check'],
  [`${T}/config/latency-factor.test.ts`]: ['kit-testkit', 'the latency factor'],
  [`${T}/config/network-guard.test.ts`]: ['kit-testkit', 'the network guard'],
  [`${T}/config/source-files.test.ts`]: ['kit-testkit', 'the source-file list'],
  [`${T}/config/startup-error.test.ts`]: ['kit-testkit', 'the startup error'],
  [`${T}/config/test-factories.test.ts`]: ['kit-testkit', 'the test factories'],
  [`${T}/config/testkit-contributions.test.ts`]: ['kit-testkit', "`@testkit/unit`'s helpers"],
  [`${T}/config/ws-pg-relay.test.ts`]: ['kit-testkit', 'the WebSocket relay'],
  // kit-tools' own, where the highest import is something it reads.
  [`${T}/api/db-roles.test.ts`]: ['kit-tools', 'the database roles step'],
  [`${T}/api/db-roles-concurrency.test.ts`]: ['kit-tools', 'the database roles step'],
  [`${T}/api/seed-features.test.ts`]: ['kit-tools', 'the seed'],
  [`${T}/config/package-boundary.test.ts`]: [
    'kit-tools',
    'the package rule (`repository/source-roots`)',
  ],
  [`${T}/config/package-typecheck.test.ts`]: ['kit-tools', "each package's own typecheck"],
})

/**
 * Tests in `kit-only/` of a module kit-tools ships, which need nothing only the kit repository has:
 * they go to kit-tools (`tests/config/`).
 */
export const KIT_TOOLS_FROM_KIT_ONLY = Object.freeze(
  [
    'bootstrap-lib',
    'brand-look',
    'bundle-lib',
    'bundle',
    'cloudflared',
    'deployer',
    'design-docs',
    'detach-sh',
    'dev-ai',
    'dev-db-port',
    'dev-ports',
    'dev-wrangler-launch',
    'examples-lib',
    'gate',
    'gate-changed',
    'guidance-split-lib',
    'json-format',
    'keep-look',
    'kit-guard-hook',
    'lite-parsers',
    'manifest-lib',
    'patch-toml',
    'plugin-check-mcp',
    'plugin-check-shape',
    'plugin-check-sort',
    'plugin-check-uploads',
    'plugin-dev',
    'plugin-lib',
    'plugin-path-containment',
    'plugin-resources',
    'plugin-surface',
    'prereqs-sh',
    'provision-email',
    'provision-neon',
    'provision-r2-uploads',
    'provision-redact',
    'provision-tokens',
    'provision-zone',
    'release-ai-binding',
    'release-version-only',
    'repo-paths',
    'suggested-entry',
    'surface',
    'test-db',
    'tunnel-dev',
    'units-lib',
    'update-check-lib',
  ].map(n => `${T}/kit-only/${n}.test.ts`)
)

/**
 * Left where it is by this move: another slice moves it (`schema-supplements`, with the SQL
 * supplements' runner, to kit-core).
 */
export const LEFT = Object.freeze({
  [`${T}/api/schema-supplements.test.ts`]:
    'left for the SQL supplements slice, which owns this test and its module',
})

/** The 0.x upgrader's suite: kit-only until the upgrader is cut to its refuser. */
export const UPGRADER_0X = Object.freeze(
  [
    'apply',
    'continue',
    'domains',
    'egress-decision',
    'field-report',
    'guidance',
    'lib',
    'merge',
    'note-paths',
    'notes',
    'repairs',
  ].map(n => `${T}/kit-only/upgrade-${n}.test.ts`)
)

/** Imports that are the harness, not the subject (rule 7). */
export function isHarnessImport(target) {
  return (
    target.startsWith('packages/kit-testkit/') ||
    target.startsWith('packages/kit-platform-cloudflare/src/testing/') ||
    target.startsWith('packages/kit-tools/src/repository/')
  )
}

const UI_APP = /^apps\/web\/src\/(ui\/pages\/|ui\/App\.tsx|brand\.ts|app-ui\.ts)/

/**
 * The home of one test file. `facts`: `{ targets: string[] }`, the repo-relative files it imports
 * (`importTargets`). `surfaces`: `.rocketflare.json` `surfaces`. Returns `{ home, kind, rule,
 * reason }`: `home` is a package id, `app` or `kit-only`; `kind` one of `host`, `unit`,
 * `conformance`, `scaffold`, `example`, `kit-only`.
 */
export function homeOf(file, facts, surfaces) {
  const namedBy = kind =>
    (surfaces ?? []).some(
      s => s.kind === kind && (s.paths ?? []).some(g => globToRegExp(g).test(file))
    )
  if (namedBy('example')) {
    return { home: 'app', kind: 'example', rule: 'example', reason: 'named by an example surface' }
  }
  if (file.startsWith(`${T}/kit-only/`)) {
    if (KIT_TOOLS_FROM_KIT_ONLY.includes(file)) {
      return { home: 'kit-tools', kind: 'unit', rule: 'kit-only', reason: 'a kit-tools module' }
    }
    return { home: 'kit-only', kind: 'kit-only', rule: 'kit-only', reason: 'the kit repository' }
  }
  if (LEFT[file]) return { home: 'app', kind: 'left', rule: 'named', reason: LEFT[file] }
  if (CONFORMANCE[file])
    return { home: 'app', kind: 'conformance', rule: 'named', reason: CONFORMANCE[file] }
  if (SCAFFOLD[file])
    return { home: 'app', kind: 'scaffold', rule: 'named', reason: SCAFFOLD[file] }
  if (KIT_ONLY[file])
    return { home: 'kit-only', kind: 'kit-only', rule: 'named', reason: KIT_ONLY[file] }
  if (file.startsWith('apps/cli/tests/')) {
    return { home: 'kit-cli', kind: 'unit', rule: 'cli', reason: 'the CLI' }
  }
  if (file.startsWith('apps/evals/tests/')) {
    return { home: 'kit-evals', kind: 'unit', rule: 'evals', reason: 'the eval kit' }
  }
  if (file.startsWith(`${T}/driver/`)) {
    return { home: 'app', kind: 'conformance', rule: 'driver', reason: 'the driver suite' }
  }
  const origin = file.slice(T.length + 1).split('/')[0]
  const kind = origin === 'api' ? 'host' : 'unit'
  if (SUBJECT[file]) {
    const [home, reason] = SUBJECT[file]
    return {
      home,
      kind: home === 'kit-tools' || home === 'kit-testkit' ? 'unit' : kind,
      rule: 'named',
      reason,
    }
  }
  if (origin === 'ui') {
    if (namedBy('optional-feature') || facts.targets.some(t => UI_APP.test(t))) {
      return { home: 'app', kind: 'scaffold', rule: 'ui-app', reason: "the app's pages or shell" }
    }
  }
  if (!['api', 'config', 'ui'].includes(origin))
    throw new Error(`test-homes: no rule places ${file}`)
  const imported = new Set(
    facts.targets
      .filter(t => !isHarnessImport(t))
      .map(t => /^packages\/(kit-[a-z-]+)\//.exec(t)?.[1])
      .filter(Boolean)
  )
  const subject = PACKAGE_ORDER.filter(p => imported.has(p)).at(-1)
  if (!subject) throw new Error(`test-homes: ${file} imports no kit package; name it in SUBJECT`)
  return { home: subject, kind, rule: 'subject', reason: `its highest kit import, ${subject}` }
}

/** Where a test goes: its own path for an app or kit-only home, else its package's folder. */
export function destinationOf(file, home) {
  if (home.home === 'app' || home.home === 'kit-only') {
    // A kit-only ui test keeps its jsdom project: `tests/kit-only/ui/` is the `kit-only-ui` one.
    return home.home === 'kit-only' && !file.startsWith(`${T}/kit-only/`)
      ? `${T}/kit-only/${file.slice(T.length + 1)}`
      : file
  }
  let rest
  if (file.startsWith('apps/cli/tests/')) rest = `cli/${file.slice('apps/cli/tests/'.length)}`
  else if (file.startsWith('apps/evals/tests/'))
    rest = `evals/${file.slice('apps/evals/tests/'.length)}`
  else if (file.startsWith(`${T}/kit-only/`)) rest = `config/${file.slice(`${T}/kit-only/`.length)}`
  else rest = file.slice(T.length + 1)
  return `packages/${home.home}/tests/${rest}`
}

const PROBES = ['', '.ts', '.tsx', '.mts', '.mjs', '.js', '/index.ts', '/index.tsx', '/index.mjs']

/** The repo files `file` imports (static, dynamic and `vi.mock` specifiers), resolved. */
export function importTargets(repoRoot, file) {
  const text = fs.readFileSync(path.join(repoRoot, file), 'utf8')
  const specs = importSpecifiers(text, file).map(s => s.specifier)
  for (const m of text.matchAll(/vi\.(?:mock|doMock|importActual)\(\s*['"]([^'"]+)['"]/g))
    specs.push(m[1])
  const isFile = p =>
    fs.existsSync(path.join(repoRoot, p)) && fs.statSync(path.join(repoRoot, p)).isFile()
  const probe = base => PROBES.map(p => base + p).find(isFile) ?? null
  const out = []
  for (const s of specs) {
    let t = null
    if (s.startsWith('.'))
      t = probe(path.posix.normalize(path.posix.join(path.posix.dirname(file), s)))
    else if (s.startsWith('@/')) t = probe(`apps/web/src/${s.slice(2)}`)
    else if (s.startsWith('@testkit/')) t = probe(`packages/kit-testkit/src/${s.slice(9)}`)
    else {
      const m = /^@rocketflare\/(kit-[a-z-]+)(?:\/(.+))?$/.exec(s)
      if (m) {
        const manifest = path.join(repoRoot, 'packages', m[1], 'package.json')
        const e = fs.existsSync(manifest)
          ? JSON.parse(fs.readFileSync(manifest, 'utf8')).exports?.[m[2] ? `./${m[2]}` : '.']
          : null
        t = typeof e === 'string' ? path.posix.join('packages', m[1], e) : null
      }
    }
    if (t) out.push(t)
  }
  return out
}

/** Every test file the move classifies, repo-relative and sorted. */
export function testFilesOf(repoRoot) {
  const out = []
  const walk = rel => {
    const abs = path.join(repoRoot, rel)
    if (!fs.existsSync(abs)) return
    for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
      const child = `${rel}/${e.name}`
      if (e.isDirectory()) walk(child)
      else if (/\.test\.tsx?$/.test(e.name)) out.push(child)
    }
  }
  for (const root of [T, 'apps/cli/tests', 'apps/evals/tests']) walk(root)
  return out.sort()
}

/** The whole classification of a checkout before the move: one row per test file. */
export function classifyTests(repoRoot) {
  const surfaces = JSON.parse(
    fs.readFileSync(path.join(repoRoot, '.rocketflare.json'), 'utf8')
  ).surfaces
  return testFilesOf(repoRoot).map(file => {
    const home = homeOf(file, { targets: importTargets(repoRoot, file) }, surfaces)
    return { from: file, to: destinationOf(file, home), ...home }
  })
}
