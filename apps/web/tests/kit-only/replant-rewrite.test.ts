/**
 * The replant's import rewriter (`scripts/replant/rewrite.mjs` over `./maps.mjs` and
 * `./rewrite-lib.mjs`, docs/plans/hybrid-kit-1-0-phase-b4.md Part 3) on a git fixture: a small kit
 * whose pin has the 0.x paths and whose 1.0 target moved them into packages (one moved file, one
 * split in two, one member renamed with an equal-shaped deprecation in the ledger, one kit-internal
 * module, one private module, a scaffold file kept, a deprecated stub), and a copy cut from the pin,
 * renamed, whose own code imports each of them, adds a name to a kit module, mocks a sealed module
 * in a test, imports a module whole, imports a type only and reaches a kit file by a relative path.
 *
 * Asserted: the rewritten texts exactly, the items exactly, a second run changes nothing, and
 * nothing outside the replant worktree changes (the copy's checkout and the kit are untouched).
 *
 * Kit-only: the replant is kit tooling.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { parseSync } from 'oxc-parser'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { lsTree } from '../../../../scripts/replant/git-read.mjs'
import {
  chooseEntry,
  directCounts,
  foldersOf,
  placeOwn,
} from '../../../../scripts/replant/maps.mjs'
import { CARRY_SEAMS, pendingPhases, rewriteFileOf } from '../../../../scripts/replant/next-lib.mjs'
import {
  checkWorktree,
  planRewrite,
  pluginPackageOf,
  type RewritePlan,
  renderPlan,
  suggestHome,
} from '../../../../scripts/replant/rewrite.mjs'
import {
  declarationSignature,
  renameBinding,
  reversalFor,
  reverseNames,
} from '../../../../scripts/replant/rewrite-lib.mjs'
import { judgeWrites } from '../../../../scripts/replant/sort-context.mjs'
import { newState, type ReplantState, writeState } from '../../../../scripts/replant/state.mjs'
import {
  checkoutState,
  commitTree,
  git,
  RENAME_LIB,
  type Tree,
  UPGRADE_LIB,
  writeTree,
} from './fixtures/replant-fixture'

const ROOT = mkdtempSync(path.join(tmpdir(), 'replant-rewrite-'))
const KIT = path.join(ROOT, 'kit')
const COPY = path.join(ROOT, 'copy')
const WORKTREE = path.join(ROOT, 'replant')

const S = 'apps/web/src/api/services'
/** The replant's release: not 1.0.0, so a path that names 1.0.0 is found out. */
const VERSION = '1.0.1'

const AGUI =
  "import { EventType } from '@ag-ui/core'\n\nexport { EventType as AguiEventType }\nexport { EventType }\n"

const PIN_TREE: Tree = {
  'scripts/lib/rename-lib.mjs': RENAME_LIB,
  'scripts/lib/upgrade-lib.mjs': UPGRADE_LIB,
  'apps/web/tsconfig.json': JSON.stringify({
    compilerOptions: { paths: { '@/*': ['./src/*'], '@testkit/*': ['./tests/kit/*'] } },
  }),
  'packages/shared/package.json': JSON.stringify({
    name: '@rocketflare/shared',
    exports: { './*': './src/*.ts' },
  }),
  'packages/shared/src/pagination.ts': 'export type Page = { n: number }\n',
  [`${S}/mailbox.ts`]: 'export function sendMail() {}\n',
  [`${S}/split.ts`]: 'export const alpha = 1\nexport const beta = 2\n',
  [`${S}/roles.ts`]: "export function isAdminLevel(role: string) {\n  return role === 'admin'\n}\n",
  [`${S}/jobs.ts`]: 'export function enqueueJob() {}\nexport function drainJobs() {}\n',
  [`${S}/queue.ts`]: 'export const queue = {}\n',
  [`${S}/prompts.ts`]: 'export const PROMPTS = {}\n',
  [`${S}/format.ts`]: 'export const a = 1\nexport const b = 2\n',
  [`${S}/tokens.ts`]: 'export function mint(n: number) {\n  return n\n}\n',
  // A library's name the kit re-exports under its own name and under an alias.
  [`${S}/agui.ts`]: AGUI,
  'apps/web/src/plugins/api/index.ts': 'export const requestCtx = () => null\n',
  'apps/web/src/db/schema/kit.ts': 'export const tenants = {}\n',
  'apps/web/tests/kit/integration.ts': 'export function setupTestDatabase() {}\n',
  'apps/web/src/ui/App.tsx': 'export const App = () => null\n',
  'scripts/release-check.mjs': 'export function gatedDecision() {}\n',
}

const pkg = (name: string, exports: Record<string, string>) =>
  JSON.stringify({ name: `@rocketflare/${name}`, exports })

const TARGET_TREE: Tree = {
  'biome.json': JSON.stringify({
    formatter: { indentStyle: 'space', lineWidth: 100 },
    javascript: {
      formatter: { quoteStyle: 'single', semicolons: 'asNeeded', arrowParentheses: 'asNeeded' },
    },
    assist: { actions: { source: { organizeImports: 'on' } } },
  }),
  'apps/web/tsconfig.json': JSON.stringify({
    compilerOptions: {
      paths: {
        '@/*': ['./src/*'],
        '@testkit/integration': ['../../packages/kit-testkit/src/integration.ts'],
      },
    },
  }),
  'packages/shared/package.json': JSON.stringify({
    name: '@rocketflare/shared',
    exports: { './*': './src/*.ts' },
  }),
  'packages/shared/src/pagination.ts': "export * from '@rocketflare/kit-contracts/pagination'\n",
  'packages/kit-contracts/package.json': pkg('kit-contracts', {
    './pagination': './src/pagination.ts',
    './ai/agui': './src/ai/agui.ts',
  }),
  'packages/kit-contracts/src/ai/agui.ts': AGUI,
  'packages/kit-contracts/src/pagination.ts': 'export type Page = { n: number }\n',
  'packages/kit-core/package.json': pkg('kit-core', {
    './email/mailbox': './src/email/mailbox.ts',
    './split-a': './src/split-a.ts',
    './roles': './src/roles.ts',
    './format': './src/format.ts',
    './jobs/internal/producer': './src/jobs/internal/producer.ts',
    './tracing': './src/tracing.ts',
    './tokens': './src/tokens.ts',
  }),
  'packages/kit-core/src/tokens.ts':
    'export function mint(n: number, opts: { ttl: number }) {\n  return n + opts.ttl\n}\n',
  'packages/kit-core/src/email/mailbox.ts': 'export function sendMail() {}\n',
  'packages/kit-core/src/split-a.ts': 'export const alpha = 1\n',
  'packages/kit-core/src/roles.ts':
    "export function seesAllRows(role: string) {\n  return role === 'admin'\n}\n/** @deprecated use seesAllRows */\nexport const isAdminLevel = seesAllRows\n",
  'packages/kit-core/src/format.ts': 'export const a = 1\nexport const b = 2\n',
  'packages/kit-core/src/jobs/internal/producer.ts':
    'export function enqueueJob() {}\nexport function drainJobs() {}\n',
  'packages/kit-core/src/jobs/queue.ts': 'export const queue = {}\n',
  'packages/kit-core/src/tracing.ts': "export const TENANT_ATTRIBUTE = 'rocketflare.tenant_id'\n",
  'packages/kit-ai/package.json': pkg('kit-ai', {
    './split-b': './src/split-b.ts',
    './prompts/registry': './src/prompts/registry.ts',
  }),
  'packages/kit-ai/src/split-b.ts': 'export const beta = 2\n',
  'packages/kit-ai/src/prompts/registry.ts': 'export const PROMPTS = {}\n',
  'packages/kit-sdk/package.json': pkg('kit-sdk', {
    './schema-symbols': './src/schema-symbols.ts',
  }),
  'packages/kit-sdk/src/schema-symbols.ts': 'export const tenants = {}\n',
  'packages/kit-testkit/package.json': pkg('kit-testkit', {
    './integration': './src/integration.ts',
    './fixtures/ai': './src/fixtures/ai.ts',
  }),
  'packages/kit-testkit/src/fixtures/ai.ts':
    'export class FakeChatClient {\n  constructor(readonly script: string[]) {}\n}\n',
  'packages/kit-testkit/src/integration.ts': 'export function setupTestDatabase() {}\n',
  'apps/web/src/plugins/api/index.ts': 'export const requestCtx = () => null\n',
  'apps/web/src/db/schema/kit.ts': "export * from '@rocketflare/kit-sdk/schema-symbols'\n",
  'apps/web/src/ui/App.tsx': 'export const App = () => null\n',
  'packages/kit-tools/bin/release-check.mjs': 'export function gatedDecision() {}\n',
  'docs/ledger/kit-core.json': JSON.stringify({
    rows: {
      'kit-core/./roles#seesAllRows': { kind: 'function', tier: 'public', hash: 'h1', refs: [] },
      'kit-core/./roles#isAdminLevel': {
        kind: 'function',
        tier: 'public',
        hash: 'h1',
        refs: [],
        deprecated: { use: 'seesAllRows' },
      },
    },
  }),
}

/** The layout's prediction for the fixture: where each moved kit file lands (one split). */
const LAYOUT: Record<string, string | string[]> = {
  [`${S}/mailbox.ts`]: 'packages/kit-core/src/email/mailbox.ts',
  [`${S}/split.ts`]: ['packages/kit-core/src/split-a.ts', 'packages/kit-ai/src/split-b.ts'],
  [`${S}/roles.ts`]: 'packages/kit-core/src/roles.ts',
  [`${S}/jobs.ts`]: 'packages/kit-core/src/jobs/internal/producer.ts',
  [`${S}/queue.ts`]: 'packages/kit-core/src/jobs/queue.ts',
  [`${S}/prompts.ts`]: 'packages/kit-ai/src/prompts/registry.ts',
  [`${S}/format.ts`]: 'packages/kit-core/src/format.ts',
  [`${S}/tokens.ts`]: 'packages/kit-core/src/tokens.ts',
  [`${S}/agui.ts`]: 'packages/kit-contracts/src/ai/agui.ts',
  'packages/shared/src/pagination.ts': 'packages/shared/src/pagination.ts',
  'apps/web/tests/kit/integration.ts': 'packages/kit-testkit/src/integration.ts',
  'scripts/release-check.mjs': 'packages/kit-tools/bin/release-check.mjs',
}

/** The copy's own service: every kind of import a copy's own code makes. */
const BILLING = `import { sendMail } from './mailbox'
import { alpha, beta } from '../services/split'
import { isAdminLevel } from '@/api/services/roles'
import { enqueueJob } from '@/api/services/jobs'
import { IVY_PROMPT, PROMPTS } from '@/api/services/prompts'
import * as format from '@/api/services/format'
import type { Page } from '@ivy/shared/pagination'
import { requestCtx } from '@/plugins/api'
import { tenants } from '@/db/schema/kit'

export const THEME = 'ivy-light'
export const ATTRIBUTE = 'ivy.tenant_id'
export const SITE = 'ivy.example.com'

export function bill(role: string, page: Page) {
  sendMail()
  enqueueJob()
  if (isAdminLevel(role)) return format.a + alpha + beta
  return [PROMPTS, IVY_PROMPT, requestCtx, tenants, page]
}
`

const BILLING_TEST = `import { setupTestDatabase } from '@testkit/integration'
import { expect, it, vi } from 'vitest'
import { bill } from '../../src/api/services/billing'

vi.mock('@/api/services/queue', () => ({ queue: {} }))
vi.mock('@/api/services/mailbox')

it('bills', () => {
  setupTestDatabase()
  expect(bill('admin', { n: 1 })).toBe(4)
})
`

/** The whole-module forms: `export *`, a namespace import of a split module, `import()`, `require`. */
const WHOLE = `export * from '@/api/services/format'
import * as split from '@/api/services/split'

export const both = split.alpha + split.beta
export const lazy = () => import('@/api/services/mailbox')
export const roles = require('@/api/services/jobs')
`

/** A rename the file's own binding makes unsafe. */
const GUARD_TEST = `import { isAdminLevel } from '@/api/services/roles'

const seesAllRows = true

export const check = (role: string) => isAdminLevel(role) && seesAllRows
`

/** The copy's own domain's routes: an own helper in a folder 1.0 empties, a contract it added. */
const LEDGER_ROUTES = `import { LEDGER_PAGE } from '@ivy/shared/pagination'
import { rate } from '@/api/services/rates'

export const ledgerRoutes = () => rate * LEDGER_PAGE
`

function copyTree(pin: string): Tree {
  const tr = (s: string) =>
    s
      .replaceAll('@rocketflare/', '@ivy/')
      .replaceAll('Rocketflare', 'Ivy')
      .replaceAll('rocketflare', 'ivy')
  const tree: Tree = {}
  for (const [rel, body] of Object.entries(PIN_TREE)) {
    tree[rel] = typeof body === 'string' ? tr(body) : body
  }
  // The copy added its own prompt inside the kit's prompts module.
  tree[`${S}/prompts.ts`] = "export const PROMPTS = {}\nexport const IVY_PROMPT = 'ivy'\n"
  // A helper the copy added inside a kit module and used there (part of its edit to that module,
  // which moves into a package's public entry), and a test of the copy's importing it.
  tree[`${S}/mailbox.ts`] =
    "export function mailLabel(to: string) {\n  return to.trim()\n}\nexport function sendMail() {\n  return mailLabel(' x ')\n}\n"
  tree['apps/web/tests/api/mail-label.test.ts'] =
    "import { mailLabel } from '@/api/services/mailbox'\n\nexport const label = mailLabel\n"
  tree[`${S}/billing.ts`] = BILLING
  tree['apps/web/tests/api/billing.test.ts'] = BILLING_TEST
  tree['apps/web/tests/api/guard.test.ts'] = GUARD_TEST
  tree['apps/web/src/api/services/whole.ts'] = WHOLE
  tree['apps/web/migrations/0000_init.sql'] = 'CREATE TABLE invoices (id int);\n'
  // A domain of the copy's own, using an own helper in the folder 1.0 empties and a contract the
  // copy added to a kit module: both belong inside the domain, which imports only its own folder.
  tree['packages/shared/src/pagination.ts'] =
    'export type Page = { n: number }\nexport const LEDGER_PAGE = 50\n'
  tree[`${S}/rates.ts`] = 'export const rate = 2\n'
  // The copy's own helper, re-exported through a kit barrel by one added line, and imported from
  // the barrel: an export line, not code added to the kit (no item).
  tree[`${S}/invoice-format.ts`] = "export function formatInvoice() {\n  return 'INV'\n}\n"
  tree['apps/web/src/plugins/api/index.ts'] =
    "export const requestCtx = () => null\nexport { formatInvoice } from '../../api/services/invoice-format'\n"
  tree[`${S}/invoices.ts`] =
    "import { formatInvoice, requestCtx } from '@/plugins/api'\n\nexport const show = () => [formatInvoice(), requestCtx]\n"
  // An own file that reaches a kit scaffold file by a relative path: moved one folder deeper, its
  // relative specifiers are re-pointed from its new place, a name 1.0 lacks included.
  tree[`${S}/receipts.ts`] =
    "import { App, Shell } from '../../ui/App'\n\nexport const receipts = () => [App, Shell]\n"
  // One import line naming two kit-internal names: one item, not one per name.
  tree[`${S}/queue-admin.ts`] =
    "import { drainJobs, enqueueJob } from '@/api/services/jobs'\n\nexport const admin = [drainJobs, enqueueJob]\n"
  // A test of the app's CI importing a kit script 1.0 moved into a package's bin/.
  tree['apps/web/tests/config/ci.test.ts'] =
    "import { gatedDecision } from '../../../../scripts/release-check.mjs'\n\nexport const gate = gatedDecision\n"
  // An own file importing a library's name through the kit's alias for it, and by its own name.
  tree[`${S}/stream.ts`] =
    "import { AguiEventType, EventType } from '@/api/services/agui'\n\nexport const kinds = [AguiEventType, EventType]\n"
  // A test helper the copy added to the kit's test module, which 1.0's test kit now ships with a
  // signature of its own, imported by an eval suite (outside the web app: no @testkit alias).
  tree['apps/web/tests/kit/integration.ts'] =
    'export function setupTestDatabase() {}\nexport class FakeChatClient {}\n'
  tree['apps/evals/suites/chat.eval.ts'] =
    "import { FakeChatClient, setupTestDatabase } from '../../web/tests/kit/integration'\n\nexport const chat = [FakeChatClient, setupTestDatabase]\n"
  // A kit declaration whose signature the copy changed, and an own caller written against it.
  tree[`${S}/tokens.ts`] = 'export function mint(n: number, scope?: string) {\n  return n\n}\n'
  tree[`${S}/session.ts`] =
    "import { mint } from '@/api/services/tokens'\n\nexport const session = () => mint(1, 'web')\n"
  // A kit name the copy's plugin barrel re-exports from another kit module: the kit's, not own.
  tree['apps/web/src/plugins/api/index.ts'] +=
    "export { PROMPTS } from '../../api/services/prompts'\n"
  tree[`${S}/keys.ts`] = "import { PROMPTS } from '@/plugins/api'\n\nexport const keys = PROMPTS\n"
  // The same changed declaration, imported through a kit barrel that re-exports it (the evals'
  // `agentHarness` through `apps/evals/kit/index.ts`): the barrel declares nothing itself.
  tree['apps/web/src/plugins/api/index.ts'] += "export { mint } from '../../api/services/tokens'\n"
  tree[`${S}/relay.ts`] =
    "import { mint } from '@/plugins/api'\n\nexport const relay = () => mint(2, 'cli')\n"
  tree['apps/web/src/ledger/index.ts'] = "export { ledgerRoutes } from './server/routes'\n"
  tree['apps/web/src/ledger/server/routes.ts'] = LEDGER_ROUTES
  tree['.ivy.json'] = `${JSON.stringify({
    kit: { id: 'rocketflare', version: '0.51.0', commit: pin },
    app: { slug: 'ivy', display: 'Ivy' },
    surfaces: [],
  })}\n`
  return tree
}

let PIN = ''
let STATE: ReplantState
let PLANTED = ''
const run = (apply: boolean) =>
  planRewrite({
    worktree: WORKTREE,
    kitDir: KIT,
    from: 'main',
    apply,
    cache: false,
    layout: (p: string) => LAYOUT[p] ?? null,
  })
let planned: RewritePlan
let applied: RewritePlan
let again: RewritePlan
const before: Record<string, unknown> = {}
const read = (rel: string) => readFileSync(path.join(WORKTREE, rel), 'utf8')

beforeAll(async () => {
  for (const d of [KIT, COPY]) {
    mkdirSync(d)
    git(d, 'init', '-q', '-b', 'main')
  }
  PIN = commitTree(
    KIT,
    { ...PIN_TREE, '.rocketflare.json': JSON.stringify({ kit: { version: '0.51.0' }, app: null }) },
    'Release 0.51.0',
    '0.51.0'
  )
  commitTree(KIT, TARGET_TREE, 'The 1.0 layout', '1.0.0')
  commitTree(COPY, copyTree(PIN), 'Ivy at 0.51.0')
  // The replant worktree: the 1.0 tree on its own branch, as `replant.mjs plant` leaves it.
  git(COPY, 'worktree', 'add', '-q', WORKTREE, '-b', 'replant/1.0.0')
  for (const e of readdirSync(WORKTREE)) {
    if (e !== '.git') rmSync(path.join(WORKTREE, e), { recursive: true, force: true })
  }
  writeTree(WORKTREE, TARGET_TREE)
  git(WORKTREE, 'add', '-A')
  git(WORKTREE, 'commit', '-q', '-m', '1.0.0 planted')
  PLANTED = git(WORKTREE, 'rev-parse', 'HEAD').trim()
  // The state the plant leaves, under `.upgrade/` (which a 1.0 tree's .gitignore ignores).
  writeFileSync(path.join(COPY, '.git/info/exclude'), '.upgrade/\n')
  STATE = newState({
    release: {
      version: VERSION,
      commit: git(KIT, 'rev-parse', '1.0.0').trim(),
      tree: null,
      source: null,
    },
    workbench: KIT,
    copy: {
      root: COPY,
      main: 'main',
      base: git(COPY, 'rev-parse', 'main').trim(),
      pin: '0.51.0',
      app: { slug: 'ivy', display: 'Ivy', domain: 'ivy.example' },
    },
    branch: 'replant/1.0.0',
    worktree: WORKTREE,
    at: '2026-12-08',
  })
  writeState(STATE)
  before.copy = checkoutState(COPY)
  before.kit = checkoutState(KIT)
  before.worktree = checkoutState(WORKTREE)
  before.root = readdirSync(ROOT).sort()
  planned = await run(false)
  before.afterPlan = checkoutState(WORKTREE)
  applied = await run(true)
  again = await run(true)
})

afterAll(() => {
  git(COPY, 'worktree', 'remove', '--force', WORKTREE)
  rmSync(ROOT, { recursive: true, force: true })
})

describe('the rewritten text', () => {
  it("moves the copy's own service out of the folder 1.0 emptied, and rewrites every import", () => {
    expect(existsSync(path.join(WORKTREE, `${S}/billing.ts`))).toBe(false)
    expect(
      read('apps/web/src/ivy/api/services/billing.ts')
    ).toBe(`import { PROMPTS } from '@rocketflare/kit-ai/prompts/registry'
import { beta } from '@rocketflare/kit-ai/split-b'
import type { Page } from '@rocketflare/kit-contracts/pagination'
import { sendMail } from '@rocketflare/kit-core/email/mailbox'
import * as format from '@rocketflare/kit-core/format'
import { seesAllRows } from '@rocketflare/kit-core/roles'
import { alpha } from '@rocketflare/kit-core/split-a'
import { tenants } from '@rocketflare/kit-sdk/schema-symbols'
import { enqueueJob } from '@/api/services/jobs'
import { IVY_PROMPT } from '@/api/services/prompts'
import { requestCtx } from '@/plugins/api'

export const THEME = 'rocketflare-light'
export const ATTRIBUTE = 'rocketflare.tenant_id'
export const SITE = 'ivy.example.com'

export function bill(role: string, page: Page) {
  sendMail()
  enqueueJob()
  if (seesAllRows(role)) return format.a + alpha + beta
  return [PROMPTS, IVY_PROMPT, requestCtx, tenants, page]
}
`)
  })

  it('points a test at the moved file, mocks a public module at its entry, rewrites whole-module forms, and keeps an unsafe rename', () => {
    expect(
      read('apps/web/tests/api/billing.test.ts')
    ).toBe(`import { setupTestDatabase } from '@testkit/integration'
import { expect, it, vi } from 'vitest'
import { bill } from '../../src/ivy/api/services/billing'

vi.mock('@/api/services/queue', () => ({ queue: {} }))
vi.mock('@rocketflare/kit-core/email/mailbox')

it('bills', () => {
  setupTestDatabase()
  expect(bill('admin', { n: 1 })).toBe(4)
})
`)
    // A namespace over a split module is an item (its members would need two namespaces).
    expect(
      read('apps/web/src/ivy/api/services/whole.ts')
    ).toBe(`export * from '@rocketflare/kit-core/format'

import * as split from '@/api/services/split'

export const both = split.alpha + split.beta
export const lazy = () => import('@rocketflare/kit-core/email/mailbox')
export const roles = require('@/api/services/jobs')
`)
    // The rename is refused at every use; the import alone keeps the old local name.
    expect(
      read('apps/web/tests/api/guard.test.ts')
    ).toBe(`import { seesAllRows as isAdminLevel } from '@rocketflare/kit-core/roles'

const seesAllRows = true

export const check = (role: string) => isAdminLevel(role) && seesAllRows
`)
  })
})

describe("a library's name the kit re-exports", () => {
  it('under an alias, from the kit entry that exports the alias; under its own name, from the library', () => {
    // `import { AguiEventType } from '@ag-ui/core'` would be TS2724: the library has no such name.
    expect(read('apps/web/src/ivy/api/services/stream.ts')).toBe(
      "import { EventType } from '@ag-ui/core'\nimport { AguiEventType } from '@rocketflare/kit-contracts/ai/agui'\n\nexport const kinds = [AguiEventType, EventType]\n"
    )
    expect(applied.items.filter(i => i.file?.includes('stream'))).toEqual([])
  })
})

describe('an own file the rewrite moves', () => {
  it('re-points its relative imports of kit files from its new place', () => {
    expect(read('apps/web/src/ivy/api/services/receipts.ts')).toBe(
      "import { App, Shell } from '../../../ui/App'\n\nexport const receipts = () => [App, Shell]\n"
    )
  })
})

describe('where an own file lands', () => {
  it('moves out of a kit folder 1.0 emptied, or kept fewer than one file in ten of', () => {
    const pin = Array.from({ length: 20 }, (_, i) => `apps/web/src/api/services/k${i}.ts`)
    const options = (target: string[]) => ({
      slug: 'ivy',
      pinDirs: foldersOf(pin),
      targetDirs: foldersOf(target),
      pinCounts: directCounts(pin),
      targetCounts: directCounts(target),
    })
    const own = 'apps/web/src/api/services/ledger.ts'
    // One kept of twenty (5%): emptied.
    expect(placeOwn(own, options(['apps/web/src/api/services/k0.ts']))).toBe(
      'apps/web/src/ivy/api/services/ledger.ts'
    )
    // Two kept (10%): still a kit folder; and without the counts only an empty one moves.
    const two = ['apps/web/src/api/services/k0.ts', 'apps/web/src/api/services/k1.ts']
    expect(placeOwn(own, options(two))).toBe(own)
    expect(
      placeOwn(own, { ...options(['apps/web/src/api/services/k0.ts']), pinCounts: null })
    ).toBe(own)
  })
})

describe('a kit barrel that re-exports an own module', () => {
  it('points the import at the own module where it is now, and raises no item', () => {
    const text = read('apps/web/src/ivy/api/services/invoices.ts')
    expect(text).toContain("import { formatInvoice } from '@/ivy/api/services/invoice-format'")
    expect(text).toContain("import { requestCtx } from '@/plugins/api'")
    expect(applied.items.filter(i => i.names?.includes('formatInvoice'))).toEqual([])
  })
})

describe("the copy's own domain", () => {
  it('moves an own helper only the domain uses into the domain, and points its import there', () => {
    expect(existsSync(path.join(WORKTREE, `${S}/rates.ts`))).toBe(false)
    expect(existsSync(path.join(WORKTREE, 'apps/web/src/ivy/api/services/rates.ts'))).toBe(false)
    expect(read('apps/web/src/ledger/server/services/rates.ts')).toBe('export const rate = 2\n')
    expect(read('apps/web/src/ledger/server/routes.ts')).toContain(
      "import { rate } from '@/ledger/server/services/rates'"
    )
  })

  it("sends a contract the domain added to a kit module to the domain's contracts", () => {
    const moved = applied.items.find(i => i.names?.includes('LEDGER_PAGE'))
    expect(moved).toMatchObject({
      kind: 'app-added-to-kit-module',
      file: 'apps/web/src/ledger/server/routes.ts',
      moveTo: 'packages/shared/src/ledger/pagination.ts',
    })
  })
})

describe('where a name the copy added to a kit module goes', () => {
  it('into the importing plugin package, never an app file the package cannot import', () => {
    expect(pluginPackageOf('apps/web/src/plugins/crm/api/chat-tools.ts')).toBe(
      'packages/plugin-crm'
    )
    expect(pluginPackageOf('packages/plugin-crm/src/api/chat-tools.ts')).toBe('packages/plugin-crm')
    expect(pluginPackageOf('apps/web/src/plugins/api/index.ts')).toBeNull()
    expect(pluginPackageOf('apps/web/src/ivy/api/x.ts')).toBeNull()
    expect(
      suggestHome(
        'apps/web/src/plugins/api/index.ts',
        'ivy',
        null,
        'apps/web/src/plugins/crm/api/chat-tools.ts'
      )
    ).toBe('packages/plugin-crm/src/public.ts')
    expect(
      suggestHome(
        'apps/web/tests/kit/integration.ts',
        'ivy',
        null,
        'packages/plugin-crm/tests/api/a.test.ts'
      )
    ).toBe('packages/plugin-crm/tests/integration.ts')
    // An app importer keeps the app's own place.
    expect(
      suggestHome('apps/web/src/plugins/api/index.ts', 'ivy', null, 'apps/web/src/ivy/x.ts')
    ).toBe('apps/web/src/ivy/plugins/api/index.ts')
  })
})

describe('a name the app shares with a 1.0 export', () => {
  it("imports a kit name the copy's barrel re-exported from its 1.0 entry, with no item", () => {
    expect(read('apps/web/src/ivy/api/services/keys.ts')).toBe(
      "import { PROMPTS } from '@rocketflare/kit-ai/prompts/registry'\n\nexport const keys = PROMPTS\n"
    )
  })

  it('imports the test kit by its package name outside the web app', () => {
    const text = read('apps/evals/suites/chat.eval.ts')
    expect(text).toContain("from '@rocketflare/kit-testkit/integration'")
    expect(text).not.toContain('@testkit/')
  })

  it('leaves a signature item for a changed declaration imported through a kit barrel that re-exports it', () => {
    expect(applied.items.filter(i => i.file === 'apps/web/src/ivy/api/services/relay.ts')).toEqual([
      expect.objectContaining({
        kind: 'signature',
        names: ['mint'],
        candidates: ['@rocketflare/kit-core/tokens#mint'],
      }),
    ])
  })

  it('names the public import for a name the copy added to a kit module and used there', () => {
    expect(applied.items.filter(i => i.file === 'apps/web/tests/api/mail-label.test.ts')).toEqual([
      expect.objectContaining({
        kind: 'app-added-to-kit-module',
        names: ['mailLabel'],
        candidates: ['@rocketflare/kit-core/email/mailbox#mailLabel'],
        detail: expect.stringContaining('import it from @rocketflare/kit-core/email/mailbox'),
      }),
    ])
  })

  it("compares a declaration's signature with the types its head names", () => {
    const pin =
      'export interface Opts { a: number }\nexport function h(k: string, o: Opts) {\n  return k\n}\n'
    const widened = pin.replace('a: number', 'a: number; inspect?: () => void')
    const sig = (t: string) => declarationSignature('x.ts', t, 'h')
    expect(sig(pin)).toBe(sig(`${pin}\n// a comment\n`))
    expect(sig(widened)).not.toBe(sig(pin))
    expect(sig(pin.replace('k: string, o: Opts', 'k: string, agents: string[], o: Opts'))).not.toBe(
      sig(pin)
    )
    expect(declarationSignature('x.ts', pin, 'missing')).toBeNull()
  })
})

describe('the items', () => {
  it('lists exactly what cannot be rewritten, each with its kind, place and candidates', () => {
    expect(applied.items.map(({ id, ...rest }) => rest)).toEqual([
      {
        kind: 'signature',
        file: 'apps/evals/suites/chat.eval.ts',
        line: 1,
        specifier: '../../web/tests/kit/integration',
        names: ['FakeChatClient'],
        definedIn: 'apps/web/tests/kit/integration.ts',
        candidates: ['@rocketflare/kit-testkit/fixtures/ai#FakeChatClient'],
        detail:
          "`FakeChatClient`, which the copy added to apps/web/tests/kit/integration.ts, is a 1.0 export of its own (@rocketflare/kit-testkit/fixtures/ai): import 1.0's and fit this file to its signature, which may differ from the copy's",
      },
      {
        kind: 'internal',
        file: 'apps/web/src/ivy/api/services/billing.ts',
        line: 4,
        specifier: '@/api/services/jobs',
        names: ['enqueueJob'],
        detail:
          '`enqueueJob` is kit-internal in 1.0 (@rocketflare/kit-core/jobs/internal/producer)',
        candidates: ['@rocketflare/kit-core/jobs/internal/producer#enqueueJob'],
      },
      {
        kind: 'app-added-to-kit-module',
        file: 'apps/web/src/ivy/api/services/billing.ts',
        line: 5,
        specifier: '@/api/services/prompts',
        names: ['IVY_PROMPT'],
        definedIn: `${S}/prompts.ts`,
        moveTo: 'apps/web/src/ivy/api/services/prompts.ts',
        detail:
          "`IVY_PROMPT` is the copy's own, added to apps/web/src/api/services/prompts.ts: move it to apps/web/src/ivy/api/services/prompts.ts",
      },
      {
        kind: 'internal',
        file: 'apps/web/src/ivy/api/services/queue-admin.ts',
        line: 1,
        specifier: '@/api/services/jobs',
        names: ['drainJobs', 'enqueueJob'],
        detail:
          '`drainJobs` is kit-internal in 1.0 (@rocketflare/kit-core/jobs/internal/producer); `enqueueJob` is kit-internal in 1.0 (@rocketflare/kit-core/jobs/internal/producer)',
        candidates: [
          '@rocketflare/kit-core/jobs/internal/producer#drainJobs',
          '@rocketflare/kit-core/jobs/internal/producer#enqueueJob',
        ],
      },
      {
        kind: 'gone',
        file: 'apps/web/src/ivy/api/services/receipts.ts',
        line: 1,
        specifier: '../../ui/App',
        names: ['Shell'],
        detail: 'apps/web/src/ui/App.tsx did not export `Shell` at the pin',
      },
      {
        kind: 'signature',
        file: 'apps/web/src/ivy/api/services/relay.ts',
        line: 1,
        specifier: '@/plugins/api',
        names: ['mint'],
        candidates: ['@rocketflare/kit-core/tokens#mint'],
        detail:
          "the copy changed `mint`'s signature in apps/web/src/api/services/tokens.ts, and this file calls the copy's form: fit it to 1.0's `mint` (@rocketflare/kit-core/tokens)",
      },
      {
        kind: 'signature',
        file: 'apps/web/src/ivy/api/services/session.ts',
        line: 1,
        specifier: '@/api/services/tokens',
        names: ['mint'],
        candidates: ['@rocketflare/kit-core/tokens#mint'],
        detail:
          "the copy changed `mint`'s signature in apps/web/src/api/services/tokens.ts, and this file calls the copy's form: fit it to 1.0's `mint` (@rocketflare/kit-core/tokens)",
      },
      {
        kind: 'ambiguous-split',
        file: 'apps/web/src/ivy/api/services/whole.ts',
        line: 2,
        specifier: '@/api/services/split',
        detail: 'split in 1.0 across @rocketflare/kit-ai/split-b, @rocketflare/kit-core/split-a',
        candidates: ['@rocketflare/kit-ai/split-b', '@rocketflare/kit-core/split-a'],
      },
      {
        kind: 'internal',
        file: 'apps/web/src/ivy/api/services/whole.ts',
        line: 6,
        specifier: '@/api/services/jobs',
        detail: '@rocketflare/kit-core/jobs/internal/producer is kit-internal',
        candidates: ['packages/kit-core/src/jobs/internal/producer.ts'],
      },
      {
        kind: 'app-added-to-kit-module',
        file: 'apps/web/src/ledger/server/routes.ts',
        line: 1,
        specifier: '@rocketflare/shared/pagination',
        names: ['LEDGER_PAGE'],
        definedIn: 'packages/shared/src/pagination.ts',
        moveTo: 'packages/shared/src/ledger/pagination.ts',
        detail:
          "`LEDGER_PAGE` is the copy's own, added to packages/shared/src/pagination.ts: move it to packages/shared/src/ledger/pagination.ts",
      },
      {
        kind: 'mock-of-sealed',
        file: 'apps/web/tests/api/billing.test.ts',
        line: 5,
        specifier: '@/api/services/queue',
        mocked: 'packages/kit-core/src/jobs/queue.ts',
        helper: '`RecordingJobsQueue` (`@testkit/unit`), or `makeJobCtx` for one handler',
        detail: 'use `RecordingJobsQueue` (`@testkit/unit`), or `makeJobCtx` for one handler',
      },
      {
        kind: 'unsafe-rename',
        file: 'apps/web/tests/api/guard.test.ts',
        line: 1,
        specifier: '@/api/services/roles',
        names: ['isAdminLevel'],
        detail: '`isAdminLevel` is `seesAllRows` in 1.0; the file already has a `seesAllRows`',
        candidates: ['@rocketflare/kit-core/roles#seesAllRows'],
      },
      {
        kind: 'app-added-to-kit-module',
        file: 'apps/web/tests/api/mail-label.test.ts',
        line: 1,
        specifier: '@/api/services/mailbox',
        names: ['mailLabel'],
        definedIn: `${S}/mailbox.ts`,
        candidates: ['@rocketflare/kit-core/email/mailbox#mailLabel'],
        detail:
          "`mailLabel` is the copy's own, added to apps/web/src/api/services/mailbox.ts and used there by the copy's edit to it: it goes with that edit into packages/kit-core/src/email/mailbox.ts (re-make the edit there with `mailLabel` exported), then import it from @rocketflare/kit-core/email/mailbox",
      },
      {
        kind: 'moved',
        file: 'apps/web/tests/config/ci.test.ts',
        line: 1,
        specifier: '../../../../scripts/release-check.mjs',
        names: ['gatedDecision'],
        movedTo: 'packages/kit-tools/bin/release-check.mjs',
        candidates: ['packages/kit-tools/bin/release-check.mjs#gatedDecision'],
        detail:
          'scripts/release-check.mjs moved to packages/kit-tools/bin/release-check.mjs in 1.0: import `gatedDecision` from there',
      },
    ])
  })
})

describe('safety', () => {
  it('writes nothing without --apply', () => {
    expect(planned.written).toEqual([])
    expect(before.afterPlan).toEqual(before.worktree)
  })

  it('changes nothing on a second run, keeps every item id, and never overwrites a hand fix', () => {
    expect(again.written).toEqual([])
    expect(again.summary.byStatus).toEqual({ unchanged: applied.files.length })
    expect(again.items.map(i => i.id)).toEqual(applied.items.map(i => i.id))
  })

  it('reports a carried file fixed by hand as edited, and leaves it alone', async () => {
    const guard = path.join(WORKTREE, 'apps/web/tests/api/guard.test.ts')
    const fixed = read('apps/web/tests/api/guard.test.ts').replace('isAdminLevel', 'isAdmin')
    writeFileSync(guard, fixed)
    const third = await run(true)
    expect(third.files.find(f => f.path === 'apps/web/tests/api/guard.test.ts')?.status).toBe(
      'edited'
    )
    expect(third.written).toEqual([])
    expect(read('apps/web/tests/api/guard.test.ts')).toBe(fixed)
  })

  it('a later --also run rewrites the file from the worktree and never writes back what a closed decision deleted or moved', async () => {
    git(WORKTREE, 'add', '-A')
    git(WORKTREE, 'commit', '-q', '-m', 'The rewrite\n\nReplant-Item: phase:rewrite')
    const gone = 'apps/web/src/ivy/api/services/billing.ts'
    const moved = 'apps/web/src/ivy/api/services/stream.ts'
    git(WORKTREE, 'rm', '-q', gone)
    git(WORKTREE, 'mv', moved, 'apps/web/src/ivy/stream.ts')
    git(WORKTREE, 'commit', '-q', '-m', 'Two decisions\n\nReplant-Item: edited-0000000001')
    // A deletion made in the open, before any commit, by the rewrite's own record alone.
    const open = 'apps/web/src/ivy/api/services/queue-admin.ts'
    rmSync(path.join(WORKTREE, open))
    const scaffold = 'apps/web/src/ui/App.tsx'
    writeFileSync(
      path.join(WORKTREE, scaffold),
      "import { sendMail } from '@/api/services/mailbox'\n\nexport const App = () => sendMail\n"
    )
    const later = await planRewrite({
      worktree: WORKTREE,
      kitDir: KIT,
      from: 'main',
      also: [scaffold],
      apply: true,
      cache: false,
      layout: (p: string) => LAYOUT[p] ?? null,
    })
    for (const p of [gone, moved, open]) {
      expect(existsSync(path.join(WORKTREE, p)), p).toBe(false)
      expect(later.files.find(f => f.path === p)?.status, p).toBe('removed')
    }
    expect(read(scaffold)).toContain("from '@rocketflare/kit-core/email/mailbox'")
    expect(later.written).toEqual([scaffold])
    // The history alone holds a committed decision, the rewrite's record gone.
    expect(existsSync(rewriteFileOf(STATE))).toBe(true)
    rmSync(rewriteFileOf(STATE))
    const fromHistory = await planRewrite({
      worktree: WORKTREE,
      kitDir: KIT,
      from: 'main',
      cache: false,
      layout: (p: string) => LAYOUT[p] ?? null,
    })
    expect(fromHistory.files.find(f => f.path === gone)?.status).toBe('removed')
    expect(fromHistory.files.find(f => f.path === moved)?.status).toBe('removed')
    // The guidance and tests steps write from their own plans: the same rule holds for them.
    const trees = { plantTree: lsTree(WORKTREE, 'HEAD~2'), headTree: lsTree(WORKTREE, 'HEAD') }
    const judged = judgeWrites(
      WORKTREE,
      [
        { path: gone, content: 'x', from: [] },
        { path: 'apps/web/src/ivy/new.ts', content: 'x', from: [] },
      ],
      trees
    )
    expect(judged.map(w => w.action)).toEqual(['removed', 'write'])
  })

  it("leaves the copy's checkout, the kit and everything outside the worktree as they were", () => {
    expect(checkoutState(COPY)).toEqual(before.copy)
    expect(checkoutState(KIT)).toEqual(before.kit)
    expect(readdirSync(ROOT).sort()).toEqual(before.root)
  })

  it("refuses the copy's own checkout and the kit checkout", () => {
    expect(() => checkWorktree(COPY, KIT)).toThrow(/main checkout/)
    expect(() => checkWorktree(COPY, KIT)).toThrow(/replant\/<version>/)
    expect(() => checkWorktree(KIT, KIT)).toThrow(/kit checkout/)
  })
})

describe('the parts', () => {
  const reversal = reversalFor({
    slug: 'ivy',
    translate: (t: string) => t.replaceAll('rocketflare', 'ivy'),
    fixedNames: ['rocketflare-light', 'rocketflare_app'],
    namespaceTokens: ['tenant_id'],
  })

  it('gives back the kit scope, the fixed names and the namespace, and nothing of the app', () => {
    const r = reverseNames(
      "import '@ivy/shared/x'\nimport '@ivy/kit-core/y'\nimport '@ivy/web/z'\n'ivy-light' 'ivy-lightbox' 'ivy_app' 'ivy.tenant_id' 'ivy.example.com' 'ivy.other'\n",
      reversal
    )
    expect(r.text).toBe(
      "import '@rocketflare/shared/x'\nimport '@rocketflare/kit-core/y'\nimport '@ivy/web/z'\n'rocketflare-light' 'ivy-lightbox' 'rocketflare_app' 'rocketflare.tenant_id' 'ivy.example.com' 'ivy.other'\n"
    )
    expect(r.count).toBe(5)
  })

  const rename = (src: string) => {
    const { program } = parseSync('x.tsx', src, { sourceType: 'module' })
    const imp = program.body[0] as { specifiers: { local: unknown }[] }
    return renameBinding(program, 'old', 'fresh', imp.specifiers[0].local)
  }

  it('renames references only: not member names, keys or labels; a shorthand keeps its key', () => {
    const r = rename(
      "import { old } from 'm'\nconst o = { old, k: old(), old2: 1 }\nx.old()\ntype T = { old: 1 }\nexport { old }\nconst E = <old />\n"
    )
    expect('replacements' in r && r.replacements.map(x => x.text)).toEqual([
      'old: fresh',
      'fresh',
      'fresh as old',
      'fresh',
    ])
  })

  it('refuses where the old name is bound again or the new name is taken', () => {
    expect(rename("import { old } from 'm'\nfunction f(old: number) { return old }\n")).toEqual({
      unsafe: '`old` is also bound in the file (shadowing)',
    })
    expect(rename("import { old } from 'm'\nconst fresh = old\n")).toEqual({
      unsafe: 'the file already has a `fresh`',
    })
  })
})

describe('which entry a name is imported from', () => {
  const SDK = {
    spec: '@rocketflare/kit-sdk/jobs',
    package: 'kit-sdk',
    file: 'packages/kit-sdk/src/jobs.ts',
  }
  const TESTKIT = {
    spec: '@testkit/integration',
    package: 'kit-testkit',
    file: 'packages/kit-testkit/src/integration.ts',
  }
  const DECL = 'packages/kit-core/src/jobs/internal/scheduled.ts'

  it('never the test kit when a production entry exports the name too', () => {
    // `@testkit/integration` is the shorter specifier: length alone would pick it, and a plugin's
    // production code would import the test kit.
    expect(chooseEntry([TESTKIT, SDK], { declFile: DECL })).toEqual({
      chosen: SDK,
      others: ['@testkit/integration'],
    })
    expect(
      chooseEntry([TESTKIT, SDK], { declFile: DECL, appFacing: new Set([TESTKIT.spec]) }).chosen
    ).toBe(SDK)
  })

  it('the test kit when it is the only entry, or the one the copy named', () => {
    expect(chooseEntry([TESTKIT], { declFile: DECL }).chosen).toBe(TESTKIT)
    expect(chooseEntry([SDK, TESTKIT], { direct: TESTKIT.spec, declFile: DECL }).chosen).toBe(
      TESTKIT
    )
  })

  it('otherwise the named entry, the seam, the declaring file, then the shortest', () => {
    const CORE = { spec: '@rocketflare/kit-core/jobs/scheduled', package: 'kit-core', file: DECL }
    expect(chooseEntry([SDK, CORE], { declFile: DECL }).chosen).toBe(CORE)
    expect(
      chooseEntry([SDK, CORE], { declFile: DECL, appFacing: new Set([SDK.spec]) }).chosen
    ).toBe(SDK)
    expect(chooseEntry([CORE, SDK], { direct: CORE.spec }).chosen).toBe(CORE)
  })
})

describe('the replant it belongs to', () => {
  const plan = (options: { apply?: boolean; worktree?: string } = {}) =>
    planRewrite({
      worktree: options.worktree ?? WORKTREE,
      kitDir: KIT,
      apply: options.apply ?? false,
      cache: false,
      layout: (p: string) => LAYOUT[p] ?? null,
    })

  it('writes its report beside the state, where next takes it in as the item phase:rewrite', async () => {
    rmSync(path.join(WORKTREE, '.upgrade'), { recursive: true, force: true })
    writeState(STATE)
    git(WORKTREE, 'reset', '-q', '--hard', PLANTED)
    git(WORKTREE, 'clean', '-q', '-fd')
    await plan({ apply: true })
    expect(existsSync(rewriteFileOf(STATE))).toBe(true)
    expect(existsSync(path.join(WORKTREE, '.upgrade/replant-1.0.0'))).toBe(false)
    const state: ReplantState = {
      ...STATE,
      items: CARRY_SEAMS.map(seam => ({
        id: `carry:${seam}`,
        kind: 'carry',
        paths: [],
        state: 'done' as const,
      })),
      loop: { phases: { guidance: 'done', tests: 'done' } },
    }
    const pending = await pendingPhases(state, WORKTREE, { planHasWrites: async () => false })
    expect(pending.map(i => i.id)).toEqual(['phase:rewrite'])
    expect(pending[0]?.source).toMatchObject({ applied: true })
    expect(state.loop?.phases).not.toHaveProperty('rewrite')
  })

  it("reads the copy at the recorded branch point, not main's later commits", async () => {
    commitTree(
      COPY,
      { ...copyTree(PIN), [`${S}/later.ts`]: 'export const later = 1\n' },
      'Ivy, after the replant began'
    )
    const planned = await plan()
    expect(
      planned.files.some(f => f.from === `${S}/later.ts` || f.path.endsWith('/later.ts'))
    ).toBe(false)
    expect(planned.files.length).toBeGreaterThan(0)
  })

  it('rewrites an own file named by --also where it is now, and writes no other', async () => {
    const guard = 'apps/web/tests/api/guard.test.ts'
    const report = () => JSON.parse(readFileSync(rewriteFileOf(STATE), 'utf8')) as RewritePlan
    const earlier = report()
    writeFileSync(
      path.join(WORKTREE, guard),
      `import { sendMail } from '@/api/services/mailbox'\n${read(guard)}`
    )
    const also = await planRewrite({
      worktree: WORKTREE,
      kitDir: KIT,
      also: [guard],
      apply: true,
      cache: false,
      layout: (p: string) => LAYOUT[p] ?? null,
    })
    expect(read(guard)).toContain("from '@rocketflare/kit-core/email/mailbox'")
    expect(also.written).toEqual([guard])
    const records = also.files.filter(f => f.path === guard)
    expect(records).toHaveLength(1)
    expect(records[0]).toMatchObject({ status: 'rewrite', carried: true })
    const others = (plan: RewritePlan) => plan.files.filter(f => f.path !== guard)
    expect(others(report())).toEqual(others(earlier))
    const printed = renderPlan(also, { applied: true })
    expect(printed).toContain(`~ ${guard}`)
    expect(printed).not.toContain('apps/web/src/ivy/api/services/billing.ts')
  })

  it('with --from, an --also run resolves at that commit and still writes only the named file', async () => {
    const billing = 'apps/web/src/ivy/api/services/billing.ts'
    const report = () => JSON.parse(readFileSync(rewriteFileOf(STATE), 'utf8')) as RewritePlan
    const earlier = report()
    const tracked = () => git(WORKTREE, 'status', '--porcelain', '-uall')
    const dirtyBefore = tracked()
    writeFileSync(
      path.join(WORKTREE, billing),
      `import { later } from '@/api/services/later'\n${read(billing)}\nexport const LATER = later\n`
    )
    const also = await planRewrite({
      worktree: WORKTREE,
      kitDir: KIT,
      from: 'main',
      also: [billing],
      apply: true,
      cache: false,
      layout: (p: string) => LAYOUT[p] ?? null,
    })
    expect(also.written).toEqual([billing])
    expect(read(billing)).not.toContain("'@/api/services/later'")
    const left = also.items.filter(i => i.file === billing && /later/.test(i.specifier))
    expect(left.map(i => i.kind)).toEqual(['not-carried'])
    expect(left[0]?.detail).toContain(`${S}/later.ts`)
    expect(left[0]?.detail).toContain('apps/web/src/ivy/api/services/later.ts')
    expect(tracked()).toBe(dirtyBefore)
    const after = report()
    expect(after.files.some(f => f.path.endsWith('/later.ts'))).toBe(false)
    expect(after.copy).toEqual(earlier.copy)
    const otherItems = (plan: RewritePlan) =>
      plan.items.filter(i => i.file !== billing).map(i => i.id)
    expect(otherItems(after)).toEqual(otherItems(earlier))
    // Again, before the file is placed: the import still waits for it, under the same item.
    const once = read(billing)
    const again = await planRewrite({
      worktree: WORKTREE,
      kitDir: KIT,
      from: 'main',
      also: [billing],
      apply: true,
      cache: false,
      layout: (p: string) => LAYOUT[p] ?? null,
    })
    expect(read(billing)).toBe(once)
    expect(again.written).toEqual([])
    expect(
      again.items.filter(i => i.file === billing && /later/.test(i.specifier)).map(i => i.id)
    ).toEqual(left.map(i => i.id))
  })

  it('reads a moved own file named by --also where it is: its re-pointed imports stay, a relative one a patch added is re-pointed', async () => {
    const billing = 'apps/web/src/ivy/api/services/billing.ts'
    const test = 'apps/web/tests/api/billing.test.ts'
    const alsoRun = (also: string[]) =>
      planRewrite({
        worktree: WORKTREE,
        kitDir: KIT,
        also,
        apply: true,
        cache: false,
        layout: (p: string) => LAYOUT[p] ?? null,
      })
    const broken = `import { nothing } from './nowhere'\n${read(billing)}\nexport const N = nothing\n`
    writeFileSync(path.join(WORKTREE, billing), broken)
    for (const _ of [1, 2]) {
      const run = await alsoRun([billing])
      expect(read(billing)).toContain("from './nowhere'")
      expect(run.items.filter(i => i.specifier === './nowhere').map(i => i.kind)).toEqual([
        'unresolved',
      ])
      // Read at the branch point, where main's later file is not: the import still waits for it.
      expect(run.items.filter(i => /later/.test(i.specifier)).map(i => i.kind)).toEqual([
        'not-carried',
      ])
    }
    const untouched = await alsoRun([test])
    expect(read(test)).toContain("'../../src/ivy/api/services/billing'")
    expect(untouched.written).toEqual([])
    expect(untouched.items.filter(i => i.file === test && i.kind === 'unresolved')).toEqual([])
    writeFileSync(
      path.join(WORKTREE, billing),
      `import { enqueueJob as queue } from './jobs'\n${read(billing)}\nexport const QUEUE = queue\n`
    )
    const patched = await alsoRun([billing])
    expect(patched.written).toEqual([billing])
    // Resolved from where the copy had the file: the kit's jobs module, as on the first run.
    expect(
      patched.items.filter(i => i.file === billing && i.specifier === './jobs').map(i => i.kind)
    ).toEqual(['internal'])
    const once = read(billing)
    const again = await alsoRun([billing])
    expect(again.written).toEqual([])
    expect(read(billing)).toBe(once)
    const of = (plan: RewritePlan) => plan.items.filter(i => i.file === billing)
    expect(
      of(again)
        .map(i => i.kind)
        .sort()
    ).toEqual(
      of(patched)
        .map(i => i.kind)
        .sort()
    )
    const third = await alsoRun([billing])
    expect(read(billing)).toBe(once)
    expect(of(third).map(i => i.id)).toEqual(of(again).map(i => i.id))
    // An item moved an own file since: an import of its 0.x path goes where the file is now.
    const guard = 'apps/web/tests/api/guard.test.ts'
    writeState({ ...STATE, phases: [{ id: 'plant', state: 'done', commit: PLANTED }] })
    git(WORKTREE, 'add', '-A')
    git(WORKTREE, 'commit', '-q', '-m', 'The rewrite')
    git(WORKTREE, 'mv', 'apps/web/src/ivy/api/services/queue-admin.ts', 'apps/web/src/ivy/queue.ts')
    git(WORKTREE, 'commit', '-q', '-m', 'A move')
    writeFileSync(
      path.join(WORKTREE, guard),
      `import { admin } from '@/api/services/queue-admin'\n${read(guard)}\nexport const A = admin\n`
    )
    const moved = await alsoRun([guard])
    expect(read(guard)).toContain("from '@/ivy/queue'")
    expect(moved.items.filter(i => i.file === guard && i.kind === 'not-carried')).toEqual([])
    writeState(STATE)
  })

  it('on the first run, points an --also file at where the same run puts an own module', async () => {
    rmSync(path.join(WORKTREE, '.upgrade'), { recursive: true, force: true })
    writeState(STATE)
    git(WORKTREE, 'reset', '-q', '--hard', PLANTED)
    git(WORKTREE, 'clean', '-q', '-fd')
    // As the own-files carry leaves it: the copy's bytes at the 0.x path.
    mkdirSync(path.join(WORKTREE, S), { recursive: true })
    writeFileSync(path.join(WORKTREE, `${S}/billing.ts`), BILLING)
    const scaffold = 'apps/web/src/ui/App.tsx'
    writeFileSync(
      path.join(WORKTREE, scaffold),
      "import { bill } from '@/api/services/billing'\n\nexport const App = () => bill\n"
    )
    const first = await planRewrite({
      worktree: WORKTREE,
      kitDir: KIT,
      also: [scaffold],
      apply: true,
      cache: false,
      layout: (p: string) => LAYOUT[p] ?? null,
    })
    expect(existsSync(path.join(WORKTREE, `${S}/billing.ts`))).toBe(false)
    expect(read(scaffold)).toContain("from '@/ivy/api/services/billing'")
    expect(first.written).toContain(scaffold)
  })

  it('refuses a worktree with no replant in it, naming why', async () => {
    const bare = path.join(ROOT, 'bare')
    git(COPY, 'worktree', 'add', '-q', bare, '-b', 'not-a-replant')
    try {
      await expect(plan({ worktree: bare })).rejects.toThrow(/has no replant/)
    } finally {
      git(COPY, 'worktree', 'remove', '--force', bare)
    }
  })
})
