/**
 * The replant's item loop (`next`, `done`, `finish`) over a small worktree made by hand: a plant
 * commit with its trailers, a state file, an inventory in a workbench folder, and the rewriter's
 * findings. It holds one item of every kind, so the order `next` uses and what each kind prints
 * are checked without a real plant; `kit:verify` and Biome are stubs the test can fail.
 * The skill's placement by a real `plant` (never committed, never in `git status`) is checked on
 * the shared replant fixture. Reads no live tree: every repository here is a temporary one.
 */
import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  noDevVarsReason,
  rangeKeptReason,
  sameMajor,
} from '../../../../scripts/replant/auto-close.mjs'
import { behaviourItems, navFindings } from '../../../../scripts/replant/behaviour.mjs'
import { carryPackageJson, lockedVersions } from '../../../../scripts/replant/carry-config.mjs'
import { USAGE as CHECK_USAGE } from '../../../../scripts/replant/check.mjs'
import { pendingCommit, readClosed } from '../../../../scripts/replant/closed.mjs'
import { main as finish } from '../../../../scripts/replant/finish.mjs'
import { itemCommits, renderReport } from '../../../../scripts/replant/finish-lib.mjs'
import { USAGE as INVENTORY_USAGE } from '../../../../scripts/replant/inventory.mjs'
import {
  itemTests,
  roleLinesChanged,
  selectItemTests,
} from '../../../../scripts/replant/item-tests.mjs'
import { knownChanges, knownObsolete } from '../../../../scripts/replant/known-obsolete.mjs'
import {
  detailText,
  USAGE as NEXT_USAGE,
  main as next,
  pluginsStepGuide,
} from '../../../../scripts/replant/next.mjs'
import {
  alsoProblem,
  assignFiles,
  closeProblem,
  coverFailures,
  USAGE as DONE_USAGE,
  main as done,
  droppedImportItems,
  failedRunText,
  failingTestFiles,
  groupSitesLeft,
  itemHolding,
  kitTestCopies,
  lintPaths,
  lintsWholeTree,
  loadFailureReason,
  unloadableFiles,
} from '../../../../scripts/replant/next-done.mjs'
import {
  currentHome,
  orderedOpen,
  pendingPhases,
  seamHints,
} from '../../../../scripts/replant/next-lib.mjs'
import {
  EXCLUDE_LINE,
  excludeFileOf,
  removeSkill,
  SKILL_DIR,
} from '../../../../scripts/replant/next-skill.mjs'
import { USAGE as PLANT_USAGE } from '../../../../scripts/replant/plant.mjs'
import {
  dependentPlugins,
  rederiveDependents,
  typecheckCheckItem,
} from '../../../../scripts/replant/plugins.mjs'
import {
  convertLeftHelp,
  repointConverted,
  routeTypecheck,
  splitTypecheck,
  typecheckErrorsByFile,
} from '../../../../scripts/replant/plugins-lib.mjs'
import {
  PUBLIC_FORMS,
  publicFormsOf,
  publicFormsOfModule,
} from '../../../../scripts/replant/public-forms.mjs'
import { main as refresh } from '../../../../scripts/replant/refresh.mjs'
import { goneDetail } from '../../../../scripts/replant/rewrite-lib.mjs'
import { type Item, replantHistory } from '../../../../scripts/replant/state.mjs'
import { main as status } from '../../../../scripts/replant/status.mjs'
import { testDatabaseTarget, testPortCheck } from '../../../../scripts/replant/test-port.mjs'
import { ENV, fakePnpm, git, replantWorld } from './fixtures/replant-kit'

const REPO = path.resolve(__dirname, '../../../..')
const V = '1.0.0'
const SLUG = 'acme'
const SEAMS = [
  'migrations',
  'tomls',
  'dev-vars',
  'config',
  'release',
  'brand',
  'theme',
  'runtime-names',
  'hooks',
  'ci',
  'assembly',
  'provenance',
  'own',
]

const made: string[] = []
const savedEnv = { ...process.env }
afterAll(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true })
  process.env = savedEnv
})
beforeAll(() => {
  // In-process commands commit through git: the same hermetic identity as the fixture's.
  for (const k of [
    'GIT_CONFIG_NOSYSTEM',
    'GIT_CONFIG_GLOBAL',
    'GIT_AUTHOR_NAME',
    'GIT_AUTHOR_EMAIL',
    'GIT_COMMITTER_NAME',
    'GIT_COMMITTER_EMAIL',
  ]) {
    process.env[k] = ENV[k]
  }
})

const tmp = (prefix: string) => {
  const d = mkdtempSync(path.join(os.tmpdir(), prefix))
  made.push(d)
  return d
}
const write = (root: string, rel: string, text: string) => {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
  writeFileSync(path.join(root, rel), text)
}

/** Captured io for a command run in-process. */
function io() {
  const out: string[] = []
  return {
    out,
    text: () => out.join('\n'),
    io: {
      log: (...l: unknown[]) => out.push(...l.map(String)),
      warn: (...l: unknown[]) => out.push(...l.map(String)),
    },
  }
}
async function run(
  cmd: (
    argv: readonly string[],
    sink: { log: (...l: unknown[]) => void; warn: (...l: unknown[]) => void }
  ) => number | Promise<number>,
  argv: string[]
) {
  const c = io()
  const code = await cmd(argv, c.io)
  return { code, out: c.text() }
}

const SEALED_TEXT = `export function slug(s: string): string {\n  return s.toLowerCase()\n}\n`
const SCAFFOLD_TEXT = `export const health = { status: 'ok' }\n`
const COPY_SCAFFOLD = `export const health = { status: 'ok', region: 'eu' }\n`

/**
 * A replant worktree with one open item of every kind. `opts.carried: false` leaves `carry:own`
 * open (so `next` shows the carry step first).
 */
function world(opts: { carried?: boolean; doors?: boolean } = {}) {
  const wb = tmp('rf-loop-kit-')
  const wt = tmp('rf-loop-wt-')
  cpSync(path.join(REPO, SKILL_DIR), path.join(wb, SKILL_DIR), { recursive: true })
  git(wt, 'init', '-q', '-b', 'replant/1.0.0')
  // The copy's main before the plant: a plant commit always has a parent.
  git(wt, 'commit', '-q', '--allow-empty', '-m', 'the copy at its branch point')
  write(wt, '.gitignore', 'node_modules/\n.upgrade/\n# the fake pnpm writes one\npnpm-lock.yaml\n')
  write(wt, '.rocketflare.json', `${JSON.stringify({ kit: { version: V } }, null, 2)}\n`)
  write(
    wt,
    'packages/kit-tools/bin/verify.mjs',
    'process.exit(process.env.FAKE_VERIFY_FAIL ? 1 : 0)\n'
  )
  write(wt, 'packages/kit-core/src/text/slug.ts', SEALED_TEXT)
  write(wt, 'packages/kit-ui/src/components/Empty.tsx', 'export const Empty = () => null\n')
  write(wt, 'apps/web/src/api/routes/health.ts', SCAFFOLD_TEXT)
  write(wt, 'apps/web/src/orders/routes.ts', "import { orderNo } from '../api/utils/text'\n")
  write(wt, 'apps/web/tests/api/health.test.ts', "it('works', () => {})\n")
  write(wt, 'CLAUDE.md', '# App\n')
  if (opts.doors) {
    // The units' public functions writer: one line per own domain with a public.ts.
    write(
      wt,
      'packages/kit-tools/bin/unit-doors.mjs',
      `import { existsSync, readdirSync, writeFileSync } from 'node:fs'
const src = 'apps/web/src'
const units = readdirSync(src).filter(d => existsSync(\`\${src}/\${d}/public.ts\`))
writeFileSync(\`\${src}/units/public-functions.json\`, JSON.stringify(units) + '\\n')
`
    )
    write(wt, 'apps/web/src/units/public-functions.json', '[]\n')
  }
  write(
    wt,
    'node_modules/.bin/biome',
    '#!/bin/sh\nfor f in "$@"; do case "$f" in *lint-fails*) exit 1;; esac; done\nexit 0\n'
  )
  chmodSync(path.join(wt, 'node_modules/.bin/biome'), 0o755)
  git(wt, 'add', '-A')
  git(
    wt,
    'commit',
    '-q',
    '-m',
    `Replant ${V}: plant\n\nReplant-Release: ${V}\nReplant-Release-Commit: ${'a'.repeat(40)}\nReplant-From: 0.51.4\nReplant-Phase: plant`
  )
  const base = 'b'.repeat(40)
  const copyOid = spawnSync('git', ['hash-object', '-w', '--stdin'], {
    cwd: wt,
    input: COPY_SCAFFOLD,
    encoding: 'utf8',
  }).stdout.trim()

  // The inventory, in the workbench, taken at the branch point.
  const inv = path.join(wb, '.upgrade/replant', SLUG)
  const diff = (id: string, file: string, minus: string, plus: string) => {
    write(
      inv,
      `diffs/${id}.diff`,
      `diff --git a/${file} b/${file}\n--- a/${file}\n+++ b/${file}\n@@ -1 +1 @@\n-${minus}\n+${plus}\n`
    )
    return `diffs/${id}.diff`
  }
  const files = [
    {
      id: 'edited-scaffold',
      class: 'edited',
      path: 'apps/web/src/api/routes/health.ts',
      home: {
        path: 'apps/web/src/api/routes/health.ts',
        kind: 'scaffold',
        kitChange: { added: 0, removed: 0 },
      },
      evidence: { copyOid },
      diff: diff(
        'edited-scaffold',
        'apps/web/src/api/routes/health.ts',
        "status: 'ok' }",
        "status: 'ok', region: 'eu' }"
      ),
    },
    {
      id: 'edited-core',
      class: 'edited',
      path: 'apps/web/src/api/utils/text.ts',
      home: {
        path: 'packages/kit-core/src/text/slug.ts',
        kind: 'sealed',
        package: 'kit-core',
        module: './text/slug',
        tier: 'public',
        kitChange: { added: 0, removed: 0 },
      },
      diff: diff('edited-core', 'apps/web/src/api/utils/text.ts', '', 'export const orderNo = 1'),
    },
    {
      id: 'edited-ui',
      class: 'edited',
      path: 'apps/web/src/ui/components/Empty.tsx',
      home: {
        path: 'packages/kit-ui/src/components/Empty.tsx',
        kind: 'sealed',
        package: 'kit-ui',
        module: './components/Empty',
        tier: 'private',
      },
      diff: diff('edited-ui', 'apps/web/src/ui/components/Empty.tsx', 'null', '<p/>'),
    },
    {
      id: 'edited-gone',
      class: 'edited',
      path: 'apps/web/src/api/old.ts',
      home: { path: null, kind: 'gone' },
      diff: diff('edited-gone', 'apps/web/src/api/old.ts', 'a', 'b'),
    },
    {
      id: 'edited-carried',
      class: 'edited',
      path: 'apps/web/wrangler.toml',
      home: { kind: 'scaffold' },
    },
    // An own file at a path an earlier release had: the one former-kit item.
    {
      id: 'own-patch-toml',
      class: 'own',
      path: 'apps/web/tests/config/patch-toml.test.ts',
      formerKit: { release: '0.50.0', same: true },
    },
    { id: 'own-orders', class: 'own', path: 'apps/web/src/orders/routes.ts' },
  ]
  write(
    inv,
    'inventory.json',
    JSON.stringify({ copy: { head: base }, summary: { tracked: 9 }, files })
  )

  const item = (id: string, kind: string, paths: string[], state = 'todo', source = {}) => ({
    id,
    kind,
    paths,
    state,
    source,
  })
  const items = [
    ...SEAMS.filter(s => opts.carried !== false || s !== 'own').map(s =>
      item(`carry:${s}`, 'carry', [], 'done')
    ),
    item('edited-carried', 'carry', ['apps/web/wrangler.toml'], 'done'),
    item('carry:migrations:generate', 'carry-leftover', ['apps/web/migrations'], 'todo', {
      description: 'the database step',
    }),
    item('carry:tomls:conflict:X', 'carry-leftover', ['apps/web/wrangler.toml'], 'todo', {
      description: 'X: both changed it',
      inventory: 'edited-carried',
    }),
    item('test-reconcile-1', 'test-reconcile', ['apps/web/tests/api/health.test.ts']),
    item('guidance-1', 'guidance-own-text', ['CLAUDE.md']),
    item('main:abc', 'main-change', ['apps/web/src/x.ts'], 'todo', {
      commit: 'c'.repeat(40),
      subject: 'later work',
    }),
    item('plugin-later', 'plugin-carry', ['apps/web/src/plugins/p']),
    ...(opts.carried === false ? [] : [item('phase:rewrite', 'phase', [], 'done')]),
  ]
  const state = {
    format: 1,
    release: { version: V, commit: 'a'.repeat(40), tree: null, source: wb },
    workbench: wb,
    copy: {
      root: null,
      main: 'main',
      base,
      pin: '0.51.4',
      app: { slug: SLUG, display: 'Acme', domain: 'acme.example' },
    },
    branch: 'replant/1.0.0',
    worktree: wt,
    at: '2026-12-04',
    phases: [
      { id: 'plant', state: 'done', commit: git(wt, 'rev-parse', 'HEAD') },
      { id: 'install', state: 'done' },
      { id: 'examples', state: 'done' },
    ],
    inventory: null,
    refresh: null,
    items,
    head: git(wt, 'rev-parse', 'HEAD'),
    loop: { phases: { guidance: 'done', tests: 'done', plugins: 'done' } },
  }
  const dir = path.join(wt, '.upgrade', `replant-${V}`)
  write(dir, 'state.json', JSON.stringify(state, null, 2))
  write(
    dir,
    'rewrite.json',
    JSON.stringify({
      items: [
        {
          id: 'app-added-to-kit-module-1',
          kind: 'app-added-to-kit-module',
          file: 'apps/web/src/orders/routes.ts',
          line: 1,
          specifier: '../api/utils/text',
          names: ['orderNo'],
          detail: '`orderNo` is the copy’s own: move it',
          definedIn: 'apps/web/src/api/utils/text.ts',
          moveTo: 'apps/web/src/acme/api/utils/text.ts',
        },
      ],
    })
  )
  for (const id of ['test-reconcile-1']) {
    for (const [f, t] of [
      ['kit-at-pin.ts', 'a\n'],
      ['copy.ts', 'b\n'],
      [`kit-at-${V}.ts`, 'c\n'],
    ]) {
      write(dir, `tests/${id}/${f}`, t)
    }
  }
  const stateOf = () => JSON.parse(readFileSync(path.join(dir, 'state.json'), 'utf8'))
  return { wt, wb, stateOf }
}

const EXPECTED_ORDER = [
  'carry:tomls:conflict:X',
  'former-kit',
  'carry:migrations:generate',
  'edited-core',
  'app-added-to-kit-module-1',
  'edited-scaffold',
  'edited-ui',
  'edited-gone',
  'test-reconcile-1',
  'guidance-1',
  'main:abc',
  'plugin-later',
]

describe('replant next: one item at a time, in a fixed order', () => {
  let w: ReturnType<typeof world>
  beforeAll(() => {
    w = world()
  })

  it('takes the inventory and the rewriter in, minus what a carry covered', async () => {
    const r = await run(next, [w.wt, '--json'])
    expect(r.code, r.out).toBe(0)
    const ids = w.stateOf().items.map((i: Item) => i.id)
    for (const id of [
      'edited-scaffold',
      'edited-core',
      'edited-ui',
      'edited-gone',
      'app-added-to-kit-module-1',
    ]) {
      expect(ids).toContain(id)
    }
    expect(ids.filter((i: string) => i === 'edited-carried')).toHaveLength(1)
  })

  it('orders every kind: carry, the database (no kit table edited), imports after the edit they need, scaffold, sealed, tests, guidance, main, other', () => {
    const open = orderedOpen(
      w
        .stateOf()
        .items.filter((i: Item) => i.state !== 'done')
        .map((i: Item) => ({ ...i, state: 'todo' as const }))
    )
    expect(open.map(i => i.id)).toEqual(EXPECTED_ORDER)
  })

  it('keeps the database item last while an open item edits a kit table, and says why tests may fail until it', async () => {
    const items = w
      .stateOf()
      .items.filter((i: Item) => i.state !== 'done')
      .map((i: Item) => ({ ...i, state: 'todo' as const }))
    const column = {
      id: 'edited-users-column',
      kind: 'edit-sealed',
      paths: ['apps/web/src/db/schema/users.ts', 'packages/kit-core/src/schema.ts'],
      state: 'todo' as const,
      source: {
        home: { kind: 'sealed', package: 'kit-core', path: 'packages/kit-core/src/schema.ts' },
      },
    }
    const open = orderedOpen([...items, column] as Item[])
    expect(open.at(-1)?.id).toBe('carry:migrations:generate')
    // Once that edit is done, the database item moves up again.
    const after = orderedOpen([...items, { ...column, state: 'done' }] as Item[])
    expect(after.map(i => i.id)).toEqual(EXPECTED_ORDER)
  })

  it("keeps it last too while a published plugin's table is still the copy's to re-make", () => {
    const items = w
      .stateOf()
      .items.filter((i: Item) => i.state !== 'done')
      .map((i: Item) => ({ ...i, state: 'todo' as const }))
    // The app's column on a published plugin's table, re-made on its package (the pilot app's
    // inbox and freeagent): generated before it, the migration drops the app's columns.
    const pluginColumn = {
      id: 'plugin-edit-inbox-schema',
      kind: 'plugin-edit',
      paths: ['apps/web/src/plugins/inbox/db/schema/inbox.ts'],
      state: 'todo' as const,
      source: {
        detail: { home: { kind: 'engine', path: 'packages/plugin-inbox/src/schema/inbox.ts' } },
      },
    }
    const tables = {
      id: 'plugin-tables-inbox',
      kind: 'plugin-tables',
      paths: ['apps/web/migrations/'],
      state: 'todo' as const,
    }
    const notSchema = {
      ...pluginColumn,
      id: 'plugin-edit-inbox-routes',
      paths: ['apps/web/src/plugins/inbox/api/routes.ts'],
      source: {},
    }
    for (const blocker of [pluginColumn, tables])
      expect(orderedOpen([...items, blocker] as Item[]).at(-1)?.id, blocker.id).toBe(
        'carry:migrations:generate'
      )
    expect(orderedOpen([...items, notSchema] as Item[]).at(-1)?.id).not.toBe(
      'carry:migrations:generate'
    )
  })

  it("prints a plugin item's detail record as its fields, never [object Object]", async () => {
    const w2 = world()
    const statePath = path.join(w2.wt, `.upgrade/replant-${V}/state.json`)
    const s = w2.stateOf()
    s.items.push({
      id: 'plugin-convert-left-notes',
      kind: 'plugin-convert-left',
      paths: ['packages/plugin-notes/src/index.ts'],
      state: 'todo',
      source: {
        plugin: 'notes',
        description: 'packages/plugin-notes/src/index.ts:1: `plugin convert` left host-import',
        detail: {
          left: {
            file: 'apps/web/src/plugins/notes/index.ts',
            to: 'packages/plugin-notes/src/index.ts',
            kind: 'host-import',
            line: 1,
            specifier: '@/db',
            detail: 'a host module',
          },
        },
      },
    })
    writeFileSync(statePath, JSON.stringify(s))
    const r = await run(next, [w2.wt, '--id', 'plugin-convert-left-notes'])
    expect(r.code, r.out).toBe(0)
    expect(r.out).not.toContain('[object Object]')
    expect(r.out).toContain(
      '  detail: left: { file: apps/web/src/plugins/notes/index.ts; to: packages/plugin-notes/src/index.ts; kind: host-import; line: 1; specifier: @/db; detail: a host module }'
    )
    expect(
      detailText({ home: { kind: 'engine', path: 'p.ts', guessed: false }, inventory: 'x' })
    ).toBe('home: { kind: engine; path: p.ts; guessed: false }; inventory: x')
    expect(detailText('as it is')).toBe('as it is')

    // An import of the 0.x barrel 1.0 no longer has: its names' public forms are the candidates.
    const s2 = w2.stateOf()
    s2.items.push({
      id: 'plugin-convert-left-peers',
      kind: 'plugin-convert-left',
      paths: ['packages/plugin-notes/src/peers.ts'],
      state: 'todo',
      source: {
        plugin: 'notes',
        description: 'packages/plugin-notes/src/peers.ts:1: `plugin convert` left outside',
        detail: {
          left: {
            file: 'apps/web/src/plugins/notes/peers.ts',
            to: 'packages/plugin-notes/src/peers.ts',
            kind: 'outside',
            line: 1,
            specifier: '@/plugins/api/peers',
            detail: 'apps/web/src/plugins/api/peers does not resolve',
          },
        },
      },
    })
    writeFileSync(statePath, JSON.stringify(s2))
    const p = await run(next, [w2.wt, '--id', 'plugin-convert-left-peers'])
    expect(p.code, p.out).toBe(0)
    expect(p.out).toContain(
      'candidates: @rocketflare/kit-sdk/db#allTables, @rocketflare/kit-sdk/units#extensions'
    )
    expect(p.out).toContain('makeJobCtx({ db, unit })')
  })

  it('prints what each kind needs, marks it doing, and moves on once it is set aside', async () => {
    const seen: string[] = []
    const texts: Record<string, string> = {}
    for (let n = 0; n < EXPECTED_ORDER.length; n++) {
      const r = await run(next, [w.wt, '--json'])
      expect(r.code, r.out).toBe(0)
      const j = JSON.parse(r.out)
      seen.push(j.item.id)
      texts[j.item.id] = j.text.join('\n')
      expect(w.stateOf().items.find((i: Item) => i.id === j.item.id).state).toBe('doing')
      const d = await run(done, [w.wt, j.item.id, '--deferred', 'set aside to see the next one'])
      expect(d.code, d.out).toBe(0)
    }
    expect(seen).toEqual(EXPECTED_ORDER)
    expect(texts['edited-core']).toMatch(/1 obsolete/)
    expect(texts['edited-core']).toMatch(/3 move {6}the app's orderNo added here/)
    expect(texts['edited-core']).toContain(
      '4 edit      re-make the edit on packages/kit-core/src/text/slug.ts directly'
    )
    expect(texts['edited-core']).toContain('--also <id>')
    expect(texts['edited-core']).toContain('+export const orderNo = 1')
    expect(texts['edited-ui']).toContain(
      '4 edit      re-make the edit on packages/kit-ui/src/components/Empty.tsx directly'
    )
    expect(texts['edited-ui']).not.toContain('eject')
    expect(texts['edited-gone']).toContain('1.x home: none (1.x retired this file)')
    expect(texts['edited-scaffold']).toContain(
      "the kit did not change this file between the pin and 1.x: the copy's file, whole"
    )
    expect(
      readFileSync(
        path.join(w.wt, `.upgrade/replant-${V}/proposals/apps/web/src/api/routes/health.ts`),
        'utf8'
      )
    ).toBe(COPY_SCAFFOLD)
    expect(texts['app-added-to-kit-module-1']).toContain(
      "move to: apps/web/src/orders/ (the importer's domain; a domain imports only its own folder, so not apps/web/src/acme/api/utils/text.ts)"
    )
    expect(texts['test-reconcile-1']).toContain(
      `git diff --no-index .upgrade/replant-${V}/tests/test-reconcile-1/kit-at-pin.ts .upgrade/replant-${V}/tests/test-reconcile-1/copy.ts`
    )
    expect(texts['test-reconcile-1']).toContain('Never weaken or delete an assertion')
    expect(texts['guidance-1']).toContain('rf-agent-docs/check.mjs')
    expect(texts['main:abc']).toContain("main's commit cccccccccccc: later work")
    expect(texts['plugin-later']).toContain('Fields:')
    expect(texts['former-kit']).toContain('apps/web/tests/config/patch-toml.test.ts')
    expect(texts['former-kit']).toContain('an earlier kit release had and removed before the pin')
    expect(texts['carry:migrations:generate']).toContain('pnpm db:generate --name replant')
    expect(texts['carry:migrations:generate']).toContain('db-check')
    expect(texts['carry:migrations:generate']).toContain(
      'Worked early: no open item edits a kit table'
    )
    // Every item set aside: nothing open, and the deferrals are commits with their reasons.
    const last = await run(next, [w.wt])
    expect(last.out).toMatch(/No open item left\. 12 set aside/)
    expect(git(w.wt, 'log', '--format=%(trailers:key=Replant-Deferred,valueonly)', '-1')).toBe(
      'plugin-later'
    )
  })

  it('takes a set-aside item back with --id, and rebuilds the deferrals from the branch', async () => {
    const statePath = path.join(w.wt, `.upgrade/replant-${V}/state.json`)
    const s = w.stateOf()
    for (const i of s.items) if (i.state === 'deferred') i.state = 'todo'
    writeFileSync(statePath, JSON.stringify(s))
    const r = await run(next, [w.wt, '--id', 'edited-ui', '--json'])
    expect(r.code, r.out).toBe(0)
    const after = w.stateOf().items
    expect(after.find((i: Item) => i.id === 'edited-ui').state).toBe('doing')
    expect(after.find((i: Item) => i.id === 'edited-core').state).toBe('deferred')
    expect(after.find((i: Item) => i.id === 'edited-core').reason).toBe(
      'set aside to see the next one'
    )
  })
})

describe('replant next: a step not run yet comes first', () => {
  it('names the carry while a seam is not committed', async () => {
    const w = world({ carried: false })
    const r = await run(next, [w.wt])
    expect(r.code, r.out).toBe(0)
    expect(r.out).toMatch(/^Next: phase:carry/)
    expect(r.out).toContain('the mechanical carries not committed yet: own')
    expect(r.out).toMatch(/replant\.mjs' carry '.*' --apply|replant\.mjs carry .* --apply/)
  })
})

describe('replant next: the plugins step', () => {
  it('comes after the rewrite, until every plugin is carried, and is then recorded done', async () => {
    const w = world()
    const state = w.stateOf()
    delete state.loop.phases.plugins
    const asked: string[] = []
    const pending = await pendingPhases(state, w.wt, {
      planHasWrites: async (step: string) => {
        asked.push(step)
        return step === 'plugins'
      },
    })
    expect(asked).toEqual(['plugins'])
    expect(pending.map(i => [i.id, i.source?.step])).toEqual([['phase:plugins', 'plugins']])
    const after = await pendingPhases(state, w.wt, { planHasWrites: async () => false })
    expect(after).toEqual([])
    expect(state.loop.phases.plugins).toBe('done')
  })
})

describe('replant next: the plugins step names a clone only when one is needed', () => {
  it("runs without --plugin-source when every plugin is the kit's or the app's own", () => {
    const g = pluginsStepGuide({
      plugins: [
        { id: 'example-feature', origin: 'kit', source: null },
        { id: 'reports', origin: 'app', source: { repo: 'github.com/acme/app' } },
      ],
    })
    expect(g.args).toEqual([])
    expect(g.lines.join('\n')).toMatch(/no plugin here was installed from a plugin repository/i)
    expect(g.lines.join('\n')).not.toContain('--plugin-source <clone>')
  })

  it('names one --plugin-source per published plugin, with its repository', () => {
    const g = pluginsStepGuide({
      plugins: [
        { id: 'example-feature', origin: 'kit', source: null },
        { id: 'wiki', origin: 'external', source: { repo: 'github.com/acme/wiki' } },
        { id: 'crm', origin: 'external', source: { repo: 'github.com/acme/crm' } },
      ],
    })
    expect(g.args).toEqual([
      '--plugin-source',
      '<clone of github.com/acme/wiki>',
      '--plugin-source',
      '<clone of github.com/acme/crm>',
    ])
    expect(g.lines.join('\n')).toContain('wiki, crm')
  })

  it('keeps the general advice when the inventory cannot be read', () => {
    const g = pluginsStepGuide(undefined)
    expect(g.args).toEqual(['--plugin-source', '<clone>'])
  })
})

describe("replant next: main's change to a file the replant moved", () => {
  it('names the file where it is now, through the rewrite and a later move, and the patch for it', async () => {
    const w = world()
    const state = w.stateOf()
    const rewrite = path.join(w.wt, `.upgrade/replant-${V}/rewrite.json`)
    const plan = JSON.parse(readFileSync(rewrite, 'utf8'))
    plan.files = [{ from: 'apps/web/src/x.ts', path: 'apps/web/src/acme/x.ts', carried: true }]
    writeFileSync(rewrite, JSON.stringify(plan))
    write(w.wt, 'apps/web/src/acme/x.ts', 'export const x = 1\n')
    git(w.wt, 'add', '-A')
    git(w.wt, 'commit', '-q', '-m', 'rewrite')
    git(w.wt, 'mv', 'apps/web/src/acme/x.ts', 'apps/web/src/orders/x.ts')
    git(w.wt, 'commit', '-q', '-m', 'into the orders domain')
    expect(currentHome(state, w.wt, 'apps/web/src/x.ts')).toBe('apps/web/src/orders/x.ts')
    expect(currentHome(state, w.wt, 'apps/web/src/gone.ts')).toBeNull()
    const r = await run(next, [w.wt, '--id', 'main:abc'])
    expect(r.out).toContain('apps/web/src/x.ts is apps/web/src/orders/x.ts on the replant branch')
    expect(r.out).toContain(
      "sed 's|apps/web/src/x.ts|apps/web/src/orders/x.ts|g' | git apply --3way"
    )
  })
})

describe('replant next: resume', () => {
  it('shows a doing item again with its uncommitted diff, and refuses changes that belong to no item', async () => {
    const w = world()
    const first = await run(next, [w.wt, '--json'])
    expect(JSON.parse(first.out).item.id).toBe('carry:tomls:conflict:X')
    write(w.wt, 'apps/web/wrangler.toml', 'X = "app"\n')
    const again = await run(next, [w.wt])
    expect(again.out).toMatch(/^Resume: carry:tomls:conflict:X/)
    expect(again.out).toContain('Uncommitted, from before')
    expect(again.out).toContain('apps/web/wrangler.toml')
    const closed = await run(done, [w.wt, 'carry:tomls:conflict:X', '--note', "kept the app's X"])
    expect(closed.code, closed.out).toBe(0)
    write(w.wt, 'stray.txt', 'x\n')
    const refused = await run(next, [w.wt])
    expect(refused.code).toBe(1)
    expect(refused.out).toContain('changes that belong to no item: stray.txt')
  })
})

describe('replant next --id --reopen', () => {
  it('takes a done item back for a follow-up fix, and done closes it again in a commit of its own', async () => {
    const w = world()
    await run(next, [w.wt, '--json'])
    write(w.wt, 'apps/web/wrangler.toml', 'X = "app"\n')
    const closed = await run(done, [w.wt, 'carry:tomls:conflict:X', '--note', "kept the app's X"])
    expect(closed.code, closed.out).toBe(0)
    const first = w.stateOf().items.find((i: Item) => i.id === 'carry:tomls:conflict:X').commit
    // The follow-up, made before taking the item back: a change that belongs to no open item.
    write(w.wt, 'apps/web/wrangler.toml', 'X = "app" # the app\'s, kept\n')
    const plain = await run(next, [w.wt, '--id', 'carry:tomls:conflict:X'])
    expect(plain.code).toBe(1)
    expect(plain.out).toContain('--id carry:tomls:conflict:X --reopen')
    const reopened = await run(next, [w.wt, '--id', 'carry:tomls:conflict:X', '--reopen'])
    expect(reopened.code, reopened.out).toBe(0)
    const item = w.stateOf().items.find((i: Item) => i.id === 'carry:tomls:conflict:X')
    expect(item.state).toBe('doing')
    expect(item.reopened).toEqual([first])
    const again = await run(done, [w.wt, 'carry:tomls:conflict:X', '--note', 'the comment kept'])
    expect(again.code, again.out).toBe(0)
    const after = w.stateOf().items.find((i: Item) => i.id === 'carry:tomls:conflict:X')
    expect(after.state).toBe('done')
    expect(after.commit).not.toBe(first)
    expect(git(w.wt, 'log', '-1', '--format=%(trailers:key=Replant-Item,valueonly)').trim()).toBe(
      'carry:tomls:conflict:X'
    )
  })
})

describe('replant next --id', () => {
  it('takes another item while the doing one has nothing uncommitted, and once it has, shows another only to read', async () => {
    const w = world()
    const first = await run(next, [w.wt, '--json'])
    expect(JSON.parse(first.out).item.id).toBe('carry:tomls:conflict:X')
    const other = await run(next, [w.wt, '--id', 'main:abc', '--json'])
    expect(other.code, other.out).toBe(0)
    const items = w.stateOf().items
    expect(items.find((i: Item) => i.id === 'carry:tomls:conflict:X').state).toBe('todo')
    expect(items.find((i: Item) => i.id === 'main:abc').state).toBe('doing')
    write(w.wt, 'apps/web/src/x.ts', 'export const x = 1\n')
    // Once it has, another item is shown to read, never taken: the doing one keeps its place.
    const read = await run(next, [w.wt, '--id', 'guidance-1'])
    expect(read.code, read.out).toBe(0)
    expect(read.out).toContain('Read only: main:abc is doing, with uncommitted changes')
    expect(read.out).toContain('guidance-1')
    const after = w.stateOf().items
    expect(after.find((i: Item) => i.id === 'guidance-1').state).toBe('todo')
    expect(after.find((i: Item) => i.id === 'main:abc').state).toBe('doing')
  })
})

describe('replant next and done: a plugin item that leaves a package that does not load', () => {
  const blocker = {
    id: 'plugin-convert-left-1',
    kind: 'plugin-convert-left',
    paths: ['packages/plugin-crm/src/api/routes.ts'],
    state: 'todo',
    source: { detail: { left: { kind: 'app-import', specifier: '@/plugins/api/peers' } } },
  }
  const selfPath = {
    id: 'plugin-convert-left-2',
    kind: 'plugin-convert-left',
    paths: ['packages/plugin-crm/tests/api/snap.test.ts'],
    state: 'todo',
    source: { detail: { left: { kind: 'self-path', specifier: '../../x' } } },
  }
  const addItems = (w: ReturnType<typeof world>, extra: object[]) => {
    const file = path.join(w.wt, '.upgrade', `replant-${V}`, 'state.json')
    const state = JSON.parse(readFileSync(file, 'utf8'))
    state.items.push(...extra)
    writeFileSync(file, JSON.stringify(state, null, 2))
  }

  it('is served before the first item whose done runs tests, in next and in next --all', async () => {
    const w = world()
    await run(next, [w.wt, '--json'])
    const base = w
      .stateOf()
      .items.filter((i: Item) => i.state !== 'done')
      .map((i: Item) => ({ ...i, state: 'todo' as const }))
    const ids = orderedOpen([...base, blocker, selfPath] as Item[]).map(i => i.id)
    // edited-core (a package edit) is the first item that runs tests: the blocker goes before it;
    // a self-path only points a path elsewhere and keeps its place among the other items.
    expect(ids.indexOf(blocker.id)).toBe(ids.indexOf('edited-core') - 1)
    expect(ids.indexOf('carry:migrations:generate')).toBeLessThan(ids.indexOf(blocker.id))
    expect(ids.indexOf(selfPath.id)).toBeGreaterThan(ids.indexOf('main:abc'))
    // A theme carry leftover runs the theme floors: the blocker comes before it too.
    const theme = {
      id: 'carry:theme:css:apps/web/src/ui/index.css::root',
      kind: 'carry-leftover',
      paths: ['apps/web/src/ui/index.css'],
      state: 'todo',
      source: {},
    }
    const withTheme = orderedOpen([...base, theme, blocker] as Item[]).map(i => i.id)
    expect(withTheme.indexOf(blocker.id)).toBe(withTheme.indexOf(theme.id) - 1)

    addItems(w, [blocker])
    const all = await run(next, [w.wt, '--all'])
    expect(all.code, all.out).toBe(0)
    expect(all.out).toContain('1 plugin item(s) leave a package whose modules do not load')
    expect(all.out.indexOf(blocker.id)).toBeLessThan(all.out.indexOf('edited-core'))
  })

  it('serves a carry leftover whose done runs tests after them, the database item still first, in next --all too', async () => {
    const w = world()
    await run(next, [w.wt, '--json'])
    const theme = {
      id: 'carry:theme:css:apps/web/src/ui/index.css::root',
      kind: 'carry-leftover',
      paths: ['apps/web/src/ui/index.css'],
      state: 'todo',
      source: {},
    }
    const config = {
      id: 'carry:config:.gitleaks.toml',
      kind: 'carry-leftover',
      paths: ['.gitleaks.toml'],
      state: 'todo',
      source: {},
    }
    const base = w
      .stateOf()
      .items.filter((i: Item) => i.state !== 'done')
      .map((i: Item) => ({ ...i, state: 'todo' as const }))
    const ids = orderedOpen([...base, theme, config, blocker] as Item[]).map(i => i.id)
    // A leftover that runs no test, then the database item, then the unloadable plugin items,
    // then the theme leftover whose done runs the theme floors.
    expect(ids.indexOf(config.id)).toBeLessThan(ids.indexOf('carry:migrations:generate'))
    expect(ids.indexOf('carry:migrations:generate')).toBeLessThan(ids.indexOf(blocker.id))
    expect(ids.indexOf(blocker.id)).toBe(ids.indexOf(theme.id) - 1)

    addItems(w, [theme, config, blocker])
    const all = await run(next, [w.wt, '--all'])
    expect(all.code, all.out).toBe(0)
    const at = (text: string) => all.out.indexOf(`| ${text} `)
    expect(at(config.id)).toBeLessThan(at('carry:migrations:generate'))
    expect(at('carry:migrations:generate')).toBeLessThan(at(blocker.id))
    expect(at(blocker.id)).toBeLessThan(at(theme.id))
    // Its section says why it waits.
    expect(all.out).toContain('## carry-leftover, runs tests (1)')
  })

  it('names the files a test run could not load', () => {
    const wt = '/work/app-replant'
    const out = [
      "Error: packages/plugin-crm/src/api/routes.ts:23 imports '@/plugins/api/peers', an alias of the app",
      '  Plugin: rocketflare:package-boundary',
      '  File: /work/app-replant/packages/plugin-crm/src/api/routes.ts:23:4',
      'Error: Failed to load url /src/plugins/api (resolved id: /src/plugins/api) in /work/app-replant/packages/plugin-hr/src/a.ts. Does the file exist?',
      'Error: Failed to resolve import "../dates" from "packages/plugin-res/src/contracts.ts". Does the file exist?',
    ].join('\n')
    expect(unloadableFiles(wt, out)).toEqual([
      'packages/plugin-crm/src/api/routes.ts',
      'packages/plugin-hr/src/a.ts',
      'packages/plugin-res/src/contracts.ts',
    ])
    expect(unloadableFiles(wt, 'FAIL tests/ui/contrast.test.ts > a floor')).toEqual([])
  })

  it("attributes a run that fails on another open item's unloadable file to that item", async () => {
    const w = world()
    withKitTests(w.wt)
    const pnpm = testPnpm()
    const PATH = process.env.PATH
    process.env.PATH = `${pnpm.bin}${path.delimiter}${PATH}`
    try {
      await run(next, [w.wt, '--json'])
      addItems(w, [blocker])
      await run(next, [w.wt, '--id', 'edited-core'])
      write(w.wt, 'packages/kit-core/src/text/slug.ts', 'export const slug = (s: string) => s\n')
      process.env.FAKE_TEST_OUT = `  Plugin: rocketflare:package-boundary\n  File: ${path.join(realpathSync(w.wt), blocker.paths[0])}`
      let closed: { code: number; out: string }
      try {
        closed = await run(done, [
          w.wt,
          'edited-core',
          '--rung',
          'edit',
          '--note',
          'slugs keep case',
        ])
      } finally {
        delete process.env.FAKE_TEST_OUT
      }
      expect(closed.code, closed.out).toBe(0)
      expect(closed.out).toContain('attributed to another open item')
      expect(
        git(w.wt, 'log', '-1', '--format=%(trailers:key=Replant-Tests-Failing,valueonly)')
      ).toContain(`${blocker.id} (${blocker.paths[0]})`)
    } finally {
      process.env.PATH = PATH
    }
  })

  it('never attributes an assertion failure in the same run to the unloadable file', async () => {
    const w = world()
    withKitTests(w.wt)
    const pnpm = testPnpm()
    const PATH = process.env.PATH
    process.env.PATH = `${pnpm.bin}${path.delimiter}${PATH}`
    try {
      await run(next, [w.wt, '--json'])
      addItems(w, [blocker])
      await run(next, [w.wt, '--id', 'edited-core'])
      write(w.wt, 'packages/kit-core/src/text/slug.ts', 'export const slug = (s: string) => s\n')
      process.env.FAKE_TEST_OUT = [
        ' FAIL  packages/kit-core/tests/config/config-builder.test.ts > slices',
        'AssertionError: expected 1 to be 2',
        '  Plugin: rocketflare:package-boundary',
        `  File: ${path.join(realpathSync(w.wt), blocker.paths[0])}`,
      ].join('\n')
      let closed: { code: number; out: string }
      try {
        closed = await run(done, [
          w.wt,
          'edited-core',
          '--rung',
          'edit',
          '--note',
          'slugs keep case',
        ])
      } finally {
        delete process.env.FAKE_TEST_OUT
      }
      expect(closed.code, closed.out).toBe(1)
      expect(closed.out).not.toContain('attributed to another open item')
    } finally {
      process.env.PATH = PATH
    }
  })

  it('prints a refused run readably through a pipe: the details on stdout, the verdict last on stderr, the whole output in a file (#375)', async () => {
    const w = world()
    withKitTests(w.wt)
    const pnpm = testPnpm()
    const PATH = process.env.PATH
    process.env.PATH = `${pnpm.bin}${path.delimiter}${PATH}`
    try {
      await run(next, [w.wt, '--json'])
      await run(next, [w.wt, '--id', 'edited-core'])
      write(w.wt, 'packages/kit-core/src/text/slug.ts', 'export const slug = (s: string) => s\n')
      const many = Array.from({ length: 30 }, (_, n) => `tests/api/t${n}.test.ts`)
      process.env.FAKE_TEST_OUT = [
        ...many.map(f => ` FAIL  |api| ${f} [ ${f} ]`),
        "Error: Cannot find module 'date-fns' imported from '/elsewhere/dates.ts'",
        ...Array.from({ length: 60 }, (_, n) => `  noise line ${n}`),
        ' Test Files  30 failed (30)',
      ].join('\n')
      const stdout: string[] = []
      const stderr: string[] = []
      let code: number
      try {
        code = await done(['--rung', 'edit', '--note', 'slugs keep case', w.wt, 'edited-core'], {
          log: (...l: unknown[]) => stdout.push(...l.map(String)),
          warn: (...l: unknown[]) => stderr.push(...l.map(String)),
        })
      } finally {
        delete process.env.FAKE_TEST_OUT
      }
      expect(code).toBe(1)
      const out = stdout.join('\n')
      // The error vitest printed once, above a tail of noise, is named; the file list is capped.
      expect(out).toContain(
        "errors (1):\n  Error: Cannot find module 'date-fns' imported from '/elsewhere/dates.ts'"
      )
      expect(out).toContain('failing test files (30):')
      expect(out).toContain('… and 10 more')
      // The verdict alone on stderr, naming the file that holds the whole output.
      expect(stderr).toHaveLength(1)
      const log = /The whole output: (\S+)$/.exec(stderr[0])?.[1] ?? ''
      expect(log).toContain(`.upgrade/replant-${V}/`)
      expect(readFileSync(log, 'utf8')).toContain('noise line 0')
    } finally {
      process.env.PATH = PATH
    }
  })

  it('attributes a load error vitest prints once under many files, a missing module among them, to the item holding the importer (#375)', () => {
    const wt = '/work/app-replant'
    const crm = {
      id: 'plugin-check-crm',
      kind: 'plugin-check',
      paths: ['packages/plugin-crm/src/dates.ts'],
      state: 'todo',
    } as Item
    const out = [
      ' FAIL  |api| tests/api/a.test.ts [ tests/api/a.test.ts ]',
      ' FAIL  |api| tests/api/b.test.ts [ tests/api/b.test.ts ]',
      "Error: Cannot find module 'date-fns' imported from '/work/app-replant/packages/plugin-crm/src/dates.ts'",
      '⎯⎯⎯⎯⎯⎯⎯⎯ [1/1]',
    ].join('\n')
    expect(unloadableFiles(wt, out)).toEqual(['packages/plugin-crm/src/dates.ts'])
    expect(loadFailureReason(wt, [crm], { label: 'x', out }, new Set())).toContain(
      'plugin-check-crm (packages/plugin-crm/src/dates.ts)'
    )
    const pkg = out.replace("Cannot find module 'date-fns'", "Cannot find package 'date-fns'")
    expect(loadFailureReason(wt, [crm], { label: 'x', out: pkg }, new Set())).toContain(
      'plugin-check-crm'
    )
  })

  it('says to export a plugin package again when a failed run names plugin export (#375)', () => {
    const out = [
      ' FAIL  |config| packages/kit-testkit/checks/config/plugins.test.ts > every plugin package declares its uses',
      'crm imports 1 kit member(s) its plugin.json `uses` does not declare (kit-sdk/./db#allTables): they are compared by name; `pnpm plugin export packages/plugin-crm` declares them',
    ].join('\n')
    expect(failedRunText({ label: 'pnpm test', out })).toContain(
      "the run names `pnpm plugin export`: a kit import this change added (a test's too) is not in that package's plugin.json `uses` yet"
    )
    expect(failedRunText({ label: 'pnpm test', out: ' FAIL  tests/a.test.ts > x' })).not.toContain(
      'plugin export'
    )
  })

  it("attributes a NavSourceError at UI preload to the open item holding the unit's files (#375)", () => {
    const wt = '/work/app-replant'
    const nav = {
      id: 'edited-orders-nav',
      kind: 'edit-scaffold',
      paths: ['apps/web/src/orders/ui/nav.ts'],
      state: 'todo',
    } as Item
    const crm = {
      id: 'plugin-crm-badge',
      kind: 'plugin-edit',
      paths: ['packages/plugin-crm/src/ui/nav.tsx'],
      state: 'todo',
    } as Item
    const preload = (unit: string) =>
      [
        ' FAIL  |ui| tests/ui/a.test.tsx [ tests/ui/a.test.tsx ]',
        ' FAIL  |ui| tests/ui/b.test.tsx [ tests/ui/b.test.tsx ]',
        `NavSourceError: the unit '${unit}': badge 'open' key root 'agent-run' is not the unit's. A unit's query keys sit under its own roots`,
        ' ❯ createKitUi ../../packages/kit-ui/src/kit-ui.tsx:338:15',
      ].join('\n')
    expect(
      loadFailureReason(wt, [nav, crm], { label: 'x', out: preload('orders') }, new Set())
    ).toContain('edited-orders-nav (apps/web/src/orders/)')
    expect(
      loadFailureReason(wt, [nav, crm], { label: 'x', out: preload('crm') }, new Set())
    ).toContain('plugin-crm-badge (packages/plugin-crm/)')
    // No open item holds the unit (or the one that does is the one closing): the change's own.
    expect(
      loadFailureReason(wt, [crm], { label: 'x', out: preload('orders') }, new Set())
    ).toBeNull()
    expect(
      loadFailureReason(wt, [nav], { label: 'x', out: preload('orders') }, new Set([nav.id]))
    ).toBeNull()
  })

  it('attributes a run only when every failing file is a load failure of a held file', () => {
    const wt = '/work/app-replant'
    const items = [blocker] as Item[]
    const file = `/work/app-replant/${blocker.paths[0]}`
    const loadFail = (test: string) => [
      ` FAIL  ${test} [ ${test} ]`,
      '  Plugin: rocketflare:package-boundary',
      `  File: ${file}`,
    ]
    const one = { label: 'x', out: loadFail('tests/api/a.test.ts').join('\n') }
    expect(loadFailureReason(wt, items, one, new Set())).toContain(blocker.id)
    // A second file failing to load on a file no open item holds: the change's own.
    const mixed = {
      label: 'x',
      out: [
        ...loadFail('tests/api/a.test.ts'),
        ' FAIL  tests/api/b.test.ts [ tests/api/b.test.ts ]',
        'Error: Failed to resolve import "./gone" from "apps/web/src/mine.ts". Does the file exist?',
      ].join('\n'),
    }
    expect(loadFailureReason(wt, items, mixed, new Set())).toBeNull()
    const asserted = {
      label: 'x',
      out: [
        ...loadFail('tests/api/a.test.ts'),
        ' FAIL  tests/api/c.test.ts > adds',
        'AssertionError: no',
      ].join('\n'),
    }
    expect(loadFailureReason(wt, items, asserted, new Set())).toBeNull()
  })
})

describe('replant next: an edit a 1.x API made obsolete', () => {
  it('names the 1.x API for a known 0.x edit the line count cannot see, and nothing for another', () => {
    const diff = [
      '--- the kit at the pin: apps/cli/src/api.ts',
      '+++ the app: apps/cli/src/api.ts',
      '@@ -40,3 +40,9 @@',
      '+  async postFile(path: string, file: Blob) {',
      '+    const form = new FormData()',
      "+    form.append('file', file)",
      '+  }',
    ].join('\n')
    expect(knownObsolete('apps/cli/src/api.ts', diff).map(k => k.id)).toEqual(['cli-form-upload'])
    expect(knownObsolete('apps/cli/src/api.ts', diff)[0].use).toContain('upload(target, file)')
    // The sign must be in what the copy ADDED: a removed FormData line is no match.
    expect(knownObsolete('apps/cli/src/api.ts', diff.replaceAll('\n+', '\n-'))).toEqual([])
    expect(knownObsolete('apps/web/src/api/utils/text.ts', diff)).toEqual([])
  })
})

describe('replant next: the public form of a kit-internal name', () => {
  it('names it for the names an import item names', () => {
    expect(publicFormsOf(['executeRun', 'other'])).toEqual([
      expect.objectContaining({ id: 'agent-run-steps', names: ['executeRun'] }),
    ])
    expect(publicFormsOf(['enqueueJob'])[0].use).toContain('ctx.enqueue')
    expect(publicFormsOf(['somethingElse'])).toEqual([])
  })

  it('names the 1.x forms of what @/plugins/api/peers gave: allTables, extensions, the test kit', () => {
    expect(publicFormsOf(['allTables'])[0]).toMatchObject({
      id: 'all-tables',
      candidates: ['@rocketflare/kit-sdk/db#allTables'],
    })
    expect(publicFormsOf(['extensions'])[0].use).toContain('ctx.units')
    expect(publicFormsOf(['extensions'])[0].use).toContain('makeJobCtx({ db, unit })')
    const peers = publicFormsOfModule('@/plugins/api/peers').flatMap(f => f.candidates)
    expect(peers).toEqual(
      expect.arrayContaining([
        '@rocketflare/kit-sdk/db#allTables',
        '@rocketflare/kit-sdk/units#extensions',
        '@rocketflare/kit-testkit/unit#makeJobCtx',
      ])
    )
    expect(publicFormsOfModule('apps/web/src/plugins/api/peers.ts')).toHaveLength(2)
    expect(publicFormsOfModule('@/plugins/api/other')).toEqual([])
  })

  it('names the 1.x forms of recordActivity, dispatchScheduled and a hand-built email.send payload', () => {
    expect(publicFormsOf(['recordActivity'])[0]).toMatchObject({
      id: 'record-activity',
      candidates: ['@rocketflare/kit-sdk/events#recordActivityAs'],
    })
    expect(publicFormsOf(['recordActivity'])[0].use).toContain('recordActivityAs(db, input, actor)')
    expect(publicFormsOf(['dispatchScheduled'])[0]).toMatchObject({
      id: 'dispatch-scheduled',
      candidates: ['@rocketflare/kit-testkit/integration#runCron'],
    })
    expect(publicFormsOf(['EmailSendPayload'])[0]).toMatchObject({
      id: 'queue-email',
      candidates: ['@rocketflare/kit-sdk/email#queueEmail'],
    })
    expect(publicFormsOf(['emailSendPayloadSchema'])[0].use).toContain('outbox row id')
  })

  it('never says "not exported anywhere" of a name 1.x exports', () => {
    expect(goneDetail('allTables', { replacement: null })).not.toContain('not exported anywhere')
    expect(goneDetail('allTables', { replacement: null })).toContain('@rocketflare/kit-sdk/db')
    expect(goneDetail('extensions', {})).toContain('@rocketflare/kit-sdk/units')
    expect(goneDetail('thing', { candidates: ['@rocketflare/kit-core/x#thing'] })).toContain(
      '1.x exports a `thing` from @rocketflare/kit-core/x#thing'
    )
    expect(goneDetail('thing', {})).toBe('`thing` is not exported anywhere in 1.x')
    expect(goneDetail('thing', { replacement: 'a slot' })).toBe('`thing` is gone in 1.x: a slot')
  })

  it('gives a convert-left item its candidates, and a self-path the target the old path named', () => {
    expect(
      convertLeftHelp({ kind: 'outside', specifier: '@/plugins/api/peers' }, null).candidates
    ).toContain('@rocketflare/kit-sdk/db#allTables')
    const help = convertLeftHelp(
      {
        kind: 'self-path',
        file: 'apps/web/src/plugins/notes/server/seed.ts',
        to: 'packages/plugin-notes/src/server/seed.ts',
        specifier: 'import.meta.dirname',
      },
      "const sql = path.join(import.meta.dirname, '../../../../migrations', 'seed.sql')\n"
    )
    expect(help.hint).toContain("re-count `../` for the package's depth")
    expect(help.hint).toContain(
      "'../../../../migrations/seed.sql' named apps/web/migrations/seed.sql from apps/web/src/plugins/notes/server; from packages/plugin-notes/src/server it is '../../../../apps/web/migrations/seed.sql'"
    )
  })

  it("follows a self-path's target into the package when it moved with the plugin (#375)", () => {
    const left = {
      kind: 'self-path',
      file: 'apps/web/src/plugins/notes/tests/api/snap.test.ts',
      to: 'packages/plugin-notes/tests/api/snap.test.ts',
      specifier: 'import.meta.dirname',
    }
    const text = "const f = path.join(import.meta.dirname, '../../server/fixtures', 'a.json')\n"
    const moved = convertLeftHelp(left, text, {
      homeOf: (p: string) =>
        p === 'apps/web/src/plugins/notes/server/fixtures/a.json'
          ? 'packages/plugin-notes/src/server/fixtures/a.json'
          : null,
    })
    expect(moved.hint).toContain(
      "'../../server/fixtures/a.json' named apps/web/src/plugins/notes/server/fixtures/a.json from apps/web/src/plugins/notes/tests/api, which is packages/plugin-notes/src/server/fixtures/a.json now; from packages/plugin-notes/tests/api it is '../../src/server/fixtures/a.json'"
    )
    expect(moved.hint).not.toMatch(/it is '[^']*apps\/web\/src\/plugins/)
    // A target found nowhere: said, never a path back into the 0.x tree.
    const lost = convertLeftHelp(left, text, { homeOf: () => null })
    expect(lost.hint).toContain('is not in the worktree any more')
    expect(lost.hint).not.toMatch(/it is '[^']*apps\/web\/src\/plugins/)
  })

  it('points every entry at rows the 1.x ledger has as public', () => {
    const root = path.resolve(import.meta.dirname, '../../../..')
    const rows: Record<string, { tier: string }> = {}
    const ledger = path.join(root, 'packages/kit-tools/ledger')
    for (const f of readdirSync(ledger).filter(f => f.startsWith('kit-')))
      Object.assign(rows, JSON.parse(readFileSync(path.join(ledger, f), 'utf8')).rows)
    for (const e of PUBLIC_FORMS)
      for (const key of e.ledger) expect(rows[key]?.tier, `${e.id}: ${key}`).toBe('public')
  })
})

describe('a plugin check that fails on the typecheck', () => {
  const out = [
    'src/server/routes.ts(4,10): error TS2305: Module has no exported member x.',
    'src/server/routes.ts(9,1): error TS2304: Cannot find name y.',
    'src/ui/page.tsx(2,3): error TS2307: Cannot find module z.',
    'src/peers.ts(1,10): error TS2307: Cannot find module @/plugins/api/peers.',
    'Found 4 errors.',
  ].join('\n')
  const PKG = 'packages/plugin-notes'

  it('names the files from the errors, and leaves those another item holds to it', () => {
    const byFile = typecheckErrorsByFile(out, PKG)
    expect([...byFile.keys()]).toEqual([
      `${PKG}/src/server/routes.ts`,
      `${PKG}/src/ui/page.tsx`,
      `${PKG}/src/peers.ts`,
    ])
    expect(byFile.get(`${PKG}/src/server/routes.ts`)).toEqual([
      '4:10 TS2305 Module has no exported member x.',
      '9:1 TS2304 Cannot find name y.',
    ])
    const split = splitTypecheck(byFile, [
      { id: 'left-peers', state: 'todo', paths: [`${PKG}/src/peers.ts`] },
      { id: 'lint', state: 'todo', paths: [`${PKG}/`] },
      { id: 'closed', state: 'done', paths: [`${PKG}/src/ui/page.tsx`] },
    ])
    expect(split.paths).toEqual([`${PKG}/src/server/routes.ts`, `${PKG}/src/ui/page.tsx`])
    expect(Object.keys(split.errors)).toEqual(split.paths)
    expect([...split.attached]).toEqual([
      [
        'left-peers',
        new Map([[`${PKG}/src/peers.ts`, ['1:10 TS2307 Cannot find module @/plugins/api/peers.']]]),
      ],
    ])
  })

  it('treats an item path that is a folder without a trailing slash as a folder (the database item)', () => {
    const items = [
      {
        id: 'carry:migrations:generate',
        kind: 'carry-leftover',
        paths: ['apps/web/migrations'],
        state: 'todo',
      },
    ] as Item[]
    const changed = [
      'apps/web/migrations/0052_replant.sql',
      'apps/web/migrations/meta/_journal.json',
    ]
    const a = assignFiles(
      [
        {
          id: 'carry:migrations:generate',
          note: 'the 1.x migration',
          nothing: false,
          also: [],
          files: [],
        },
      ],
      items,
      changed
    )
    expect(a.problems).toEqual([])
    expect(a.byDecision.get('carry:migrations:generate')).toEqual(changed)
    expect(itemHolding(items, 'apps/web/migrations/0052_replant.sql')?.id).toBe(
      'carry:migrations:generate'
    )
    // A sibling whose name only starts the same is not under it.
    expect(itemHolding(items, 'apps/web/migrations-old/x.sql')).toBeNull()
  })

  it("never lets a plugin-lint item's package folder claim the files no decision names", () => {
    const items = [
      { id: 'lint', kind: 'plugin-lint', paths: [`${PKG}/`], state: 'todo' },
      { id: 'edit', kind: 'plugin-edit', paths: [`${PKG}/src/a.ts`], state: 'todo' },
    ] as Item[]
    const d = (id: string, nothing = false, files: string[] = []) => ({
      id,
      note: 'a note of some words',
      nothing,
      also: [],
      files,
    })
    const a = assignFiles([d('lint', true), d('edit')], items, [
      `${PKG}/src/a.ts`,
      `${PKG}/package.json`,
    ])
    expect(a.byDecision.get('lint')).toEqual([])
    expect(a.problems).toEqual([
      expect.stringContaining(`${PKG}/package.json belongs to no decision`),
    ])
    // Named in a decision's "files", it is that one's.
    const b = assignFiles([d('lint', true), d('edit', false, [`${PKG}/package.json`])], items, [
      `${PKG}/src/a.ts`,
      `${PKG}/package.json`,
    ])
    expect(b.problems).toEqual([])
    expect(b.byDecision.get('lint')).toEqual([])
    // The folder named in its own "files" claims again.
    const c = assignFiles([d('lint', false, [`${PKG}/`]), d('edit')], items, [
      `${PKG}/src/a.ts`,
      `${PKG}/package.json`,
    ])
    expect(c.problems).toEqual([])
    expect(c.byDecision.get('lint')).toEqual([`${PKG}/package.json`])
  })

  it('lets a batch decision close it alone: its folder, and "files" on any decision', () => {
    const items = [
      { id: 'check', kind: 'plugin-check', paths: [`${PKG}/`], state: 'todo' },
      { id: 'edit', kind: 'plugin-edit', paths: [`${PKG}/src/a.ts`], state: 'todo' },
    ] as Item[]
    const d = (id: string, files: string[] = []) => ({
      id,
      note: 'a note of some words',
      nothing: false,
      also: [],
      files,
    })
    const a = assignFiles([d('check'), d('edit')], items, [
      `${PKG}/src/server/routes.ts`,
      `${PKG}/src/a.ts`,
    ])
    expect(a.problems).toEqual([])
    expect(a.byDecision.get('check')).toEqual([`${PKG}/src/server/routes.ts`])
    expect(a.byDecision.get('edit')).toEqual([`${PKG}/src/a.ts`])
    // A plugin check's fix in a file outside its package: named in its "files", no rung needed.
    const b = assignFiles([d('check', ['apps/web/src/kit.ts'])], items, ['apps/web/src/kit.ts'])
    expect(b.problems).toEqual([])
    // A folder wider than the item's own or a package's claims nothing, and the close is refused.
    const wide = assignFiles([d('edit', ['apps/'])], items, ['apps/web/src/orders/routes.ts'])
    expect(wide.problems[0]).toContain('belongs to no decision')
    const guidance = {
      id: 'guidance-1',
      kind: 'guidance-own-text',
      paths: ['CLAUDE.md'],
      state: 'doing',
    } as Item
    const facts = { changed: ['apps/web/src/orders/routes.ts'], nothing: false }
    expect(closeProblem(guidance, { ...facts, files: ['apps/'] })).toContain('a folder outside')
    expect(closeProblem(guidance, { ...facts, files: ['apps/web/src/orders/'] })).toContain(
      'a folder outside'
    )
    expect(
      closeProblem(guidance, { ...facts, files: ['apps/web/src/orders/routes.ts'] })
    ).toBeNull()
    expect(closeProblem(items[0], { ...facts, files: [`${PKG}/src/`] })).toBeNull()
  })

  it("routes an error in a dependency's file to the dependency, and re-derives the importer once it closes", () => {
    // The importer's tsc reaches into the dependency's sources: the dependency's error is its own.
    const sales = typecheckErrorsByFile(
      [
        '../plugin-workpack/src/seed.ts(3,1): error TS2554: Expected 2 arguments, but got 1.',
        'src/routes.ts(5,2): error TS2304: Cannot find name q.',
      ].join('\n'),
      'packages/plugin-sales'
    )
    const routed = routeTypecheck(sales, 'sales')
    expect([...routed.own.keys()]).toEqual(['packages/plugin-sales/src/routes.ts'])
    expect([...routed.others.keys()]).toEqual(['workpack'])
    expect([...(routed.others.get('workpack')?.keys() ?? [])]).toEqual([
      'packages/plugin-workpack/src/seed.ts',
    ])
    const made = typecheckCheckItem('workpack', routed.others.get('workpack') ?? new Map(), [], {
      cause: 'an importer reaches it',
    })
    expect(made.item?.paths).toEqual(['packages/plugin-workpack/src/seed.ts'])
    expect(made.item?.source?.plugin).toBe('workpack')

    // The dependency's item closed: the importer typechecks again, and its own error is an item.
    const wt = tmp('rf-loop-deps-')
    write(
      wt,
      'packages/plugin-workpack/package.json',
      JSON.stringify({ name: '@acme/plugin-workpack' })
    )
    write(
      wt,
      'packages/plugin-sales/package.json',
      JSON.stringify({
        name: '@acme/plugin-sales',
        dependencies: { '@acme/plugin-workpack': 'workspace:*' },
      })
    )
    write(wt, 'packages/plugin-notes/package.json', JSON.stringify({ name: '@acme/plugin-notes' }))
    expect(dependentPlugins(wt, 'workpack')).toEqual(['sales'])
    const state = {
      items: [
        {
          id: 'edit-x',
          kind: 'plugin-edit',
          paths: ['packages/plugin-sales/src/x.ts'],
          state: 'todo',
        },
      ],
    } as unknown as Parameters<typeof rederiveDependents>[0]
    const calls: string[] = []
    const opened = rederiveDependents(state, wt, ['packages/plugin-workpack/src/seed.ts'], {
      typecheck: (_wt, id) => {
        calls.push(id)
        return [
          'src/seed-all.ts(8,3): error TS2554: Expected 2 arguments, but got 1.',
          'src/x.ts(1,1): error TS2304: Cannot find name y.',
        ].join('\n')
      },
    })
    expect(calls).toEqual(['sales'])
    expect(opened).toHaveLength(1)
    const item = state.items.find(i => i.id === opened[0])
    expect(item?.kind).toBe('plugin-check')
    expect(item?.state).toBe('todo')
    expect(item?.paths).toEqual(['packages/plugin-sales/src/seed-all.ts'])
    // The error in a file another open item holds is printed on that item.
    expect(state.items.find(i => i.id === 'edit-x')?.source).toMatchObject({
      typecheck: { 'packages/plugin-sales/src/x.ts': ['1:1 TS2304 Cannot find name y.'] },
    })
    // A change to a package nothing imports re-derives nothing.
    expect(
      rederiveDependents(state, wt, ['packages/plugin-notes/src/a.ts'], { typecheck: () => '' })
    ).toEqual([])
    // The close left a broken signature in the dependency: the importer's tsc reports it in the
    // dependency's file, and an item of the dependency's holds it.
    const intoDep = rederiveDependents(state, wt, ['packages/plugin-workpack/src/seed.ts'], {
      typecheck: () =>
        '../plugin-workpack/src/seed.ts(3,1): error TS2554: Expected 2 arguments, but got 1.',
    })
    expect(intoDep).toHaveLength(1)
    const held = state.items.find(i => i.id === intoDep[0])
    expect(held?.paths).toEqual(['packages/plugin-workpack/src/seed.ts'])
    expect(held?.source).toMatchObject({ plugin: 'workpack' })
  })

  it('prints the errors on the item that holds the file, and says "files" in the text', async () => {
    const w = world()
    const statePath = path.join(w.wt, `.upgrade/replant-${V}/state.json`)
    const s = w.stateOf()
    s.items.push({
      id: 'plugin-check-notes',
      kind: 'plugin-check',
      paths: [`${PKG}/src/server/routes.ts`],
      state: 'todo',
      source: {
        plugin: 'notes',
        description: 'plugin check fails: packages/plugin-notes does not typecheck',
        typecheck: {
          [`${PKG}/src/server/routes.ts`]: ['4:10 TS2305 Module has no exported member x.'],
        },
      },
    })
    writeFileSync(statePath, JSON.stringify(s))
    const r = await run(next, [w.wt, '--id', 'plugin-check-notes'])
    expect(r.code, r.out).toBe(0)
    expect(r.out).toContain(
      `    ${PKG}/src/server/routes.ts:4:10 TS2305 Module has no exported member x.`
    )
    expect(r.out).toContain('"files"')
  })
})

describe('replant done', () => {
  it('commits the item with its trailers, the rung and the linked import', async () => {
    const w = world()
    await run(next, [w.wt, '--id', 'edited-core'])
    write(w.wt, 'apps/web/src/acme/api/utils/text.ts', 'export const orderNo = 1\n')
    write(
      w.wt,
      'apps/web/src/orders/routes.ts',
      "import { orderNo } from '../acme/api/utils/text'\n"
    )
    const r = await run(done, [
      w.wt,
      'edited-core',
      '--rung',
      'move',
      '--also',
      'app-added-to-kit-module-1',
      '--note',
      'orderNo moved to the app',
    ])
    expect(r.code, r.out).toBe(0)
    expect(git(w.wt, 'log', '-1', '--format=%s')).toBe(`Replant ${V}: orderNo moved to the app`)
    expect(git(w.wt, 'log', '-1', '--format=%(trailers:key=Replant-Item,valueonly)')).toBe(
      'edited-core\napp-added-to-kit-module-1'
    )
    expect(git(w.wt, 'log', '-1', '--format=%(trailers:key=Replant-Rung,valueonly)')).toBe('move')
    expect(git(w.wt, 'status', '--porcelain')).toBe('')
    const items = w.stateOf().items
    expect(items.find((i: Item) => i.id === 'app-added-to-kit-module-1').state).toBe('done')
  })

  it('refuses when nothing was touched, a sealed edit with no rung, and obsolete with changes', async () => {
    const w = world()
    await run(next, [w.wt, '--id', 'edited-scaffold'])
    const none = await run(done, [
      w.wt,
      'edited-scaffold',
      '--rung',
      'scaffold',
      '--note',
      'the region field',
    ])
    expect(none.code).toBe(1)
    expect(none.out).toContain('nothing changed')
    write(w.wt, 'apps/web/src/other.ts', 'x\n')
    const elsewhere = await run(done, [
      w.wt,
      'edited-scaffold',
      '--rung',
      'scaffold',
      '--note',
      'the region field',
    ])
    expect(elsewhere.out).toContain("none of this item's paths changed")
    // At a seam the change lives elsewhere by definition (the app's nav, a domain's slot): taken.
    const seam = await run(done, [
      w.wt,
      'edited-scaffold',
      '--rung',
      'seam',
      '--note',
      'the region field is the domain slot',
    ])
    expect(seam.code, seam.out).toBe(0)
    expect(w.stateOf().items.find((i: Item) => i.id === 'edited-scaffold')?.state).toBe('done')

    await run(next, [w.wt, '--id', 'edited-ui'])
    write(w.wt, 'packages/kit-ui/src/components/Empty.tsx', 'export const Empty = () => 1\n')
    const noRung = await run(done, [w.wt, 'edited-ui', '--note', 'the empty state restyled'])
    expect(noRung.out).toContain('names its rung')
    const obsolete = await run(done, [
      w.wt,
      'edited-ui',
      '--rung',
      'obsolete',
      '--note',
      'the empty state restyled',
    ])
    expect(obsolete.out).toContain('obsolete means 1.x already does it')
    const retired = await run(done, [
      w.wt,
      'edited-ui',
      '--rung',
      'patch',
      '--note',
      'the empty state restyled',
    ])
    expect(retired.code).toBe(2)
  })

  it('refuses on Biome failing the changed files', async () => {
    const w = world()
    await run(next, [w.wt, '--id', 'guidance-1'])
    write(w.wt, 'CLAUDE.md', '# App\n\nOwn text.\n')
    write(w.wt, 'lint-fails.ts', 'x\n')
    const lint = await run(done, [w.wt, 'guidance-1', '--note', 'own text kept in CLAUDE.md'])
    expect(lint.code).toBe(1)
    expect(lint.out).toContain('Biome finds problems')
    rmSync(path.join(w.wt, 'lint-fails.ts'))
    const ok = await run(done, [w.wt, 'guidance-1', '--note', 'own text kept in CLAUDE.md'])
    expect(ok.code, ok.out).toBe(0)
  })

  it('takes --also for items one change settles: one import line, a shared file, a file the change touches', () => {
    const mk = (id: string, kind: string, paths: string[], source = {}) =>
      ({ id, kind, paths, state: 'todo', source }) as Item
    const edit = mk('edited-tracing', 'edit-sealed', ['apps/web/src/api/observability/tracing.ts'])
    const sameLine = [
      mk('private-a', 'import-private', ['apps/cli/tests/a.test.ts']),
      mk('internal-b', 'import-internal', ['apps/cli/tests/a.test.ts']),
    ]
    expect(alsoProblem(sameLine[0], sameLine[1])).toBeNull()
    const importer = mk('internal-c', 'import-internal', ['apps/web/src/acme/houston.ts'])
    expect(alsoProblem(edit, importer, { changed: ['apps/web/src/acme/houston.ts'] })).toBeNull()
    expect(alsoProblem(edit, importer, { changed: ['apps/web/src/kit.ts'] })).toContain(
      'not settled by this change'
    )
    expect(alsoProblem(edit, { ...importer, state: 'done' } as Item)).toContain('not open')
    // A linked test the tests step closed already (a mechanical copy) is accepted, left as it is.
    const test = mk('test-mail', 'test-with-edit', ['apps/web/tests/api/mail.test.ts'])
    expect(alsoProblem(edit, { ...test, state: 'done' } as Item, { linked: ['test-mail'] })).toBe(
      null
    )
  })

  it("closes an edit --also its linked test the tests step already closed, leaving the test's record", async () => {
    const w = world()
    await run(next, [w.wt, '--all'])
    const s = w.stateOf()
    s.items.push({
      id: 'test-mail',
      kind: 'test-with-edit',
      paths: ['apps/web/tests/api/mail.test.ts'],
      state: 'done',
      rung: 'obsolete',
      auto: 'test-mechanical',
      source: { linked: ['edited-ui'] },
    })
    writeFileSync(path.join(w.wt, `.upgrade/replant-${V}/state.json`), JSON.stringify(s))
    const r = await run(done, [
      w.wt,
      'edited-ui',
      '--rung',
      'obsolete',
      '--nothing',
      '--also',
      'test-mail',
      '--note',
      '1.x draws the empty state so',
    ])
    expect(r.code, r.out).toBe(0)
    expect(r.out).toContain('Already done, left as they are: test-mail.')
    expect(readClosed(w.wt, V).map(x => x.id)).toEqual(['edited-ui'])
  })

  it('accepts an import closed by a new file its specifier now resolves to, not one elsewhere', () => {
    const item = {
      id: 'private-1',
      kind: 'import-private',
      paths: ['apps/cli/tests/keys.test.ts'],
      state: 'todo',
      source: { file: 'apps/cli/tests/keys.test.ts', specifier: './helpers' },
    } as Item
    const facts = { nothing: false }
    expect(closeProblem(item, { ...facts, changed: ['apps/cli/tests/helpers.ts'] })).toBeNull()
    expect(closeProblem(item, { ...facts, changed: ['apps/cli/src/other.ts'] })).toContain(
      'its change is elsewhere'
    )
  })

  it('closes the git-ignored .dev.vars item with --nothing as well as plainly', async () => {
    const w = world()
    write(w.wt, '.gitignore', `${readFileSync(path.join(w.wt, '.gitignore'), 'utf8')}.dev.vars\n`)
    git(w.wt, 'commit', '-q', '-am', 'ignore .dev.vars')
    const statePath = path.join(w.wt, `.upgrade/replant-${V}/state.json`)
    const s = w.stateOf()
    s.items.push({
      id: 'carry:dev-vars:local-dev-vars',
      kind: 'carry-leftover',
      paths: ['apps/web/.dev.vars'],
      state: 'todo',
      source: { description: 'copy the .dev.vars' },
    })
    s.head = git(w.wt, 'rev-parse', 'HEAD')
    writeFileSync(statePath, JSON.stringify(s))
    write(w.wt, 'apps/web/.dev.vars', 'APP_DATABASE_URL=\n')
    await run(next, [w.wt, '--id', 'carry:dev-vars:local-dev-vars'])
    const r = await run(done, [
      w.wt,
      'carry:dev-vars:local-dev-vars',
      '--nothing',
      '--note',
      'copied by hand; it names no role to change',
    ])
    expect(r.code, r.out).toBe(0)
  })

  it('records an owner question as an empty commit, and next moves on', async () => {
    const w = world()
    await run(next, [w.wt, '--id', 'edited-ui'])
    const r = await run(done, [w.wt, 'edited-ui', '--owner', 'Eject kit-ui, or drop the restyle?'])
    expect(r.code, r.out).toBe(0)
    expect(git(w.wt, 'log', '-1', '--format=%b')).toContain(
      'Question: Eject kit-ui, or drop the restyle?'
    )
    expect(w.stateOf().items.find((i: Item) => i.id === 'edited-ui').state).toBe('owner')
    const n = await run(next, [w.wt, '--json'])
    expect(JSON.parse(n.out).item.id).not.toBe('edited-ui')
  })
})

describe('replant done: a close that changes nothing makes no commit', () => {
  it('records it, keeps it through refresh, and finish lists it and commits the record', async () => {
    const w = world()
    const plantSha = git(w.wt, 'rev-parse', 'HEAD')
    // The copy's main, one commit after the branch point, so refresh has an item to add.
    const base = git(w.wt, 'rev-parse', 'HEAD~1')
    const blob = spawnSync('git', ['hash-object', '-w', '--stdin'], {
      cwd: w.wt,
      input: 'later\n',
      encoding: 'utf8',
    }).stdout.trim()
    const tree = spawnSync('git', ['mktree'], {
      cwd: w.wt,
      input: `100644 blob ${blob}\tlater.txt\n`,
      encoding: 'utf8',
    }).stdout.trim()
    const later = git(w.wt, 'commit-tree', tree, '-p', base, '-m', 'later work')
    git(w.wt, 'update-ref', 'refs/heads/main', later)
    const s = w.stateOf()
    s.copy.base = base
    writeFileSync(path.join(w.wt, `.upgrade/replant-${V}/state.json`), JSON.stringify(s))
    const invFile = path.join(w.wb, '.upgrade/replant', SLUG, 'inventory.json')
    const inv = JSON.parse(readFileSync(invFile, 'utf8'))
    inv.copy.head = base
    writeFileSync(invFile, JSON.stringify(inv))

    await run(next, [w.wt, '--id', 'test-reconcile-1'])
    const r = await run(done, [
      w.wt,
      'test-reconcile-1',
      '--nothing',
      '--note',
      "1.x's test already holds the app's case",
    ])
    expect(r.code, r.out).toBe(0)
    expect(r.out).toContain('no commit (nothing changed)')
    expect(git(w.wt, 'rev-parse', 'HEAD')).toBe(plantSha)
    expect(readClosed(w.wt, V)).toEqual([
      { id: 'test-reconcile-1', note: "1.x's test already holds the app's case", nothing: true },
    ])

    const fresh = await run(refresh, [w.wt, '--apply'])
    expect(fresh.code, fresh.out).toBe(0)
    expect(fresh.out).toContain(`main:${later.slice(0, 12)}:later.txt`)
    const st = await run(status, [w.wt])
    expect(st.out).toMatch(/done +test-reconcile-1 /)
    expect(st.out).toMatch(new RegExp(`todo +main:${later.slice(0, 12)}:later.txt `))
    const n = await run(next, [w.wt, '--id', 'test-reconcile-1'])
    expect(n.code).toBe(1)
    expect(n.out).toContain('is done (recorded in closed.json, no commit yet)')

    // Close the rest with nothing to change: still not one commit.
    for (let k = 0; k < 20; k++) {
      const step = await run(next, [w.wt, '--json'])
      if (!step.out.startsWith('{')) break
      const id = JSON.parse(step.out).item.id
      const closed = await run(done, [
        w.wt,
        id,
        ...(id.startsWith('edited-') ? ['--rung', 'obsolete'] : []),
        '--nothing',
        '--note',
        `nothing needed for ${id}`,
      ])
      expect(closed.code, closed.out).toBe(0)
    }
    expect(git(w.wt, 'rev-parse', 'HEAD')).toBe(plantSha)
    const pnpmBin = fakePnpm()
    made.push(pnpmBin)
    const PATH = process.env.PATH
    process.env.PATH = `${pnpmBin}${path.delimiter}${PATH}`
    let f: { code: number; out: string }
    try {
      f = await run(finish, [w.wt, '--apply', '--no-gate'])
    } finally {
      process.env.PATH = PATH
    }
    expect(f.code, f.out).toBe(0)
    const report = readFileSync(path.join(w.wt, `docs/app/replant-${V}.md`), 'utf8')
    expect(report).toContain(
      "| `test-reconcile-1` | test-reconcile |  | 1.x's test already holds the app's case | none: nothing changed |"
    )
    expect(report).toContain(
      '| `edited-core` | edit-sealed | obsolete | nothing needed for edited-core |'
    )
    // The report's commit carries every record; the file is empty.
    expect(git(w.wt, 'rev-list', '--count', `${plantSha}..HEAD`)).toBe('1')
    const carried = git(w.wt, 'log', '-1', '--format=%(trailers:key=Replant-Item,valueonly)')
    expect(carried.split('\n')).toContain('test-reconcile-1')
    expect(carried.split('\n')).toContain(`main:${later.slice(0, 12)}:later.txt`)
    expect(readClosed(w.wt, V)).toEqual([])
  })

  it('takes a recorded close back with --reopen, and its record goes', async () => {
    const w = world()
    await run(next, [w.wt, '--id', 'guidance-1'])
    const r = await run(done, [w.wt, 'guidance-1', '--nothing', '--note', 'no own text to keep'])
    expect(r.code, r.out).toBe(0)
    const back = await run(next, [w.wt, '--id', 'guidance-1', '--reopen'])
    expect(back.code, back.out).toBe(0)
    expect(readClosed(w.wt, V)).toEqual([])
    expect(w.stateOf().items.find((i: Item) => i.id === 'guidance-1').state).toBe('doing')
  })
})

describe("replant done: only the close's own files", () => {
  it("lints, tests and commits the item's files, leaving another open item's work alone", async () => {
    const w = world()
    await run(next, [w.wt, '--all'])
    // Parallel work on another open item's file, one Biome fails on: not this close's.
    const s = w.stateOf()
    s.items.push({
      id: 'edited-lint',
      kind: 'edit-sealed',
      paths: ['packages/kit-core/src/lint-fails.ts'],
      state: 'todo',
    })
    writeFileSync(path.join(w.wt, `.upgrade/replant-${V}/state.json`), JSON.stringify(s))
    write(w.wt, 'packages/kit-core/src/lint-fails.ts', 'half done\n')
    write(w.wt, 'CLAUDE.md', '# App\n\nOwn text.\n')
    const r = await run(done, [w.wt, 'guidance-1', '--note', 'own text kept in CLAUDE.md'])
    expect(r.code, r.out).toBe(0)
    expect(r.out).toContain(
      "Left uncommitted, not this close's (another open item's files): packages/kit-core/src/lint-fails.ts"
    )
    expect(git(w.wt, 'show', '--name-only', '--format=', 'HEAD')).toBe('CLAUDE.md')
    expect(git(w.wt, 'status', '--porcelain')).toBe('?? packages/kit-core/src/lint-fails.ts')
    // A --nothing close passes beside it too.
    const none = await run(done, [
      w.wt,
      'test-reconcile-1',
      '--nothing',
      '--note',
      'no app case left',
    ])
    expect(none.code, none.out).toBe(0)
  })

  it("commits a phase's every write, the files its own open items name among them", async () => {
    // An earlier replant: the rewriter wrote own files that its open import items name, `done
    // phase:rewrite` left them as another item's, and `next` then refused them as no item's.
    const w = world()
    await run(next, [w.wt, '--all'])
    const s = w.stateOf()
    const phase = s.items.find((i: Item) => i.id === 'phase:rewrite')
    Object.assign(phase, { state: 'doing', source: { step: 'rewrite', applied: true } })
    writeFileSync(path.join(w.wt, `.upgrade/replant-${V}/state.json`), JSON.stringify(s))
    expect(
      s.items.find((i: Item) => i.id === 'app-added-to-kit-module-1')?.state,
      'the import item is open'
    ).toBe('todo')
    write(
      w.wt,
      'apps/web/src/orders/routes.ts',
      "import { orderNo } from '../acme/api/utils/text'\n"
    )
    const r = await run(done, [w.wt, 'phase:rewrite', '--note', "the own code's imports rewritten"])
    expect(r.code, r.out).toBe(0)
    expect(r.out).not.toContain('Left uncommitted')
    expect(git(w.wt, 'show', '--name-only', '--format=', 'HEAD')).toBe(
      'apps/web/src/orders/routes.ts'
    )
    expect(git(w.wt, 'status', '--porcelain')).toBe('')
    const after = await run(next, [w.wt])
    expect(after.out).not.toContain('belong to no item')
    expect(after.code, after.out).toBe(0)
  })

  it('takes only the files under --scope, for parallel work no item names', async () => {
    const w = world()
    await run(next, [w.wt, '--id', 'guidance-1'])
    write(w.wt, 'CLAUDE.md', '# App\n\nOwn text.\n')
    write(w.wt, 'apps/web/src/lint-fails.ts', 'x\n')
    const unscoped = await run(done, [w.wt, 'guidance-1', '--note', 'own text kept in CLAUDE.md'])
    expect(unscoped.code).toBe(1)
    expect(unscoped.out).toContain('Biome finds problems')
    const scoped = await run(done, [
      w.wt,
      'guidance-1',
      '--scope',
      'CLAUDE.md',
      '--note',
      'own text kept in CLAUDE.md',
    ])
    expect(scoped.code, scoped.out).toBe(0)
    expect(scoped.out).toContain("Left uncommitted, not this close's (outside --scope)")
    expect(git(w.wt, 'show', '--name-only', '--format=', 'HEAD')).toBe('CLAUDE.md')
    expect(git(w.wt, 'status', '--porcelain')).toBe('?? apps/web/src/lint-fails.ts')
  })
})

describe('replant done --made-in', () => {
  it('records an item whose change an earlier commit holds, after its tests, citing that commit', async () => {
    const w = world()
    withKitTests(w.wt)
    const pnpm = testPnpm()
    const PATH = process.env.PATH
    process.env.PATH = `${pnpm.bin}${path.delimiter}${PATH}`
    try {
      await run(next, [w.wt, '--all'])
      // Made by hand in a commit of its own (or with another item's).
      write(w.wt, 'packages/kit-core/src/text/slug.ts', 'export const slug = (s: string) => s\n')
      git(w.wt, 'commit', '-q', '-am', 'slugs keep their case')
      const made = git(w.wt, 'rev-parse', 'HEAD')
      // Work in progress elsewhere stays as it is.
      write(w.wt, 'CLAUDE.md', '# App\n\nhalf written\n')
      const bad = await run(done, [
        w.wt,
        'edited-core',
        '--made-in',
        'HEAD~3',
        '--rung',
        'edit',
        '--note',
        'slugs keep their case',
      ])
      expect(bad.code).toBe(1)
      expect(bad.out).toContain('is not after the plant')
      const other = await run(done, [
        w.wt,
        'guidance-1',
        '--made-in',
        made,
        '--note',
        'the own text was kept',
      ])
      expect(other.code).toBe(1)
      expect(other.out).toContain(`none of the files ${made.slice(0, 12)} changed is this item's`)
      const r = await run(done, [
        w.wt,
        'edited-core',
        '--made-in',
        made.slice(0, 12),
        '--rung',
        'edit',
        '--note',
        'slugs keep their case',
      ])
      expect(r.code, r.out).toBe(0)
      expect(pnpm.calls()).toContain('test')
      expect(r.out).toContain(`no commit (its change is in ${made.slice(0, 12)})`)
      expect(git(w.wt, 'rev-parse', 'HEAD')).toBe(made)
      expect(git(w.wt, 'status', '--porcelain')).toBe('M CLAUDE.md')
      expect(readClosed(w.wt, V)).toEqual([
        { id: 'edited-core', note: 'slugs keep their case', rung: 'edit', madeIn: made },
      ])
      const c = itemCommits([pendingCommit(readClosed(w.wt, V))].filter(c => c !== null))
      expect(c['edited-core']).toMatchObject({ commit: made, rung: 'edit' })
      expect(w.stateOf().items.find((i: Item) => i.id === 'edited-core')).toMatchObject({
        state: 'done',
        madeIn: made,
      })
    } finally {
      process.env.PATH = PATH
    }
  })
})

/** A `pnpm` that logs its arguments and passes `test` unless FAKE_TEST_FAIL is set. */
function testPnpm() {
  const bin = tmp('rf-loop-pnpm-')
  const log = path.join(bin, 'calls.log')
  write(
    bin,
    'pnpm',
    `#!/bin/sh\necho "$@" >> "${log}"\ncase "$1" in\n  test) if [ -n "$FAKE_TEST_OUT" ]; then printf '%s\\n' "$FAKE_TEST_OUT" >&2; exit 1; fi; if [ -n "$FAKE_TEST_FAIL" ]; then echo "FAIL packages/kit-core/tests/api/config-builder.test.ts" >&2; exit 1; fi ;;\n  *) exit 0 ;;\nesac\n`
  )
  chmodSync(path.join(bin, 'pnpm'), 0o755)
  return { bin, calls: () => (existsSync(log) ? readFileSync(log, 'utf8') : '') }
}

/** The kit tests a 1.x app's gate runs, placed in a world's worktree and committed. */
function withKitTests(wt: string) {
  write(wt, 'apps/web/tests/api/route-conformance.test.ts', "it('routes', () => {})\n")
  write(wt, 'apps/web/tests/api/roles-conformance.test.ts', "it('roles', () => {})\n")
  write(wt, 'packages/kit-testkit/checks/config/roles-table.test.ts', "it('table', () => {})\n")
  write(wt, 'apps/web/tests/ui/contrast.test.ts', "it('contrast', () => {})\n")
  write(
    wt,
    'packages/kit-core/tests/api/role-rules-reads.test.ts',
    "const pins = new URL('./__pins__/role-rules-reads.json', import.meta.url)\n"
  )
  write(wt, 'packages/kit-core/tests/config/config-builder.test.ts', "it('slices', () => {})\n")
  write(wt, 'packages/kit-ui/tests/ui/empty.test.tsx', "it('empty', () => {})\n")
  write(wt, 'apps/web/src/kit.ts', 'export const kit = {}\n')
  write(wt, 'apps/web/src/ui/index.css', ':root {}\n')
  git(wt, 'add', '-A')
  git(wt, 'commit', '-q', '-m', 'the kit tests of the 1.x tree')
}

describe('replant next: an edit the copy recorded in localEdits', () => {
  it('is one item, the edited file, carrying the recorded reason', async () => {
    const w = world()
    // The copy's branch point as a real commit holding its 0.x provenance file.
    const blob = spawnSync('git', ['hash-object', '-w', '--stdin'], {
      cwd: w.wt,
      encoding: 'utf8',
      input: JSON.stringify({
        localEdits: [
          {
            path: 'apps/web/src/api/utils/text.ts',
            kind: 'change',
            reason: 'order numbers live beside the slug helper',
            date: '2026-11-01',
          },
        ],
      }),
    }).stdout.trim()
    const tree = spawnSync('git', ['mktree'], {
      cwd: w.wt,
      encoding: 'utf8',
      input: `100644 blob ${blob}\t.rocketflare.json\n`,
    }).stdout.trim()
    const base = git(w.wt, 'commit-tree', tree, '-m', 'the copy at its branch point')
    const inv = path.join(w.wb, '.upgrade/replant', SLUG, 'inventory.json')
    const report = JSON.parse(readFileSync(inv, 'utf8'))
    report.copy = { head: base, provenance: '.rocketflare.json' }
    writeFileSync(inv, JSON.stringify(report))
    const statePath = path.join(w.wt, `.upgrade/replant-${V}/state.json`)
    const s = w.stateOf()
    s.copy.base = base
    writeFileSync(statePath, JSON.stringify(s))

    const r = await run(next, [w.wt, '--id', 'edited-core'])
    expect(r.code, r.out).toBe(0)
    // One item whose own file is the edited one (the import that names it links to it).
    const items = w
      .stateOf()
      .items.filter((i: Item) => i.paths?.[0] === 'apps/web/src/api/utils/text.ts')
    expect(items.map((i: Item) => i.id)).toEqual(['edited-core'])
    expect(items[0].source.recorded).toEqual({
      reason: 'order numbers live beside the slug helper',
      kind: 'change',
    })
    expect(r.out).toContain(
      "recorded in the copy's localEdits (change): order numbers live beside the slug helper"
    )
    expect(r.out).not.toContain('patch record')
  })
})

describe('replant done: the kit tests an item touches', () => {
  it('selects an edited package, the roles suites and pins for a role cell, the route suite for a route, the theme floors', () => {
    const w = world()
    withKitTests(w.wt)
    const edited = selectItemTests(w.wt, {
      changed: ['.rocketflare.json', 'packages/kit-core/src/text/slug.ts'],
    })
    expect(edited.web).toEqual(['packages/kit-core/tests/api', 'packages/kit-core/tests/config'])
    expect(edited.packages).toEqual(['kit-core'])
    expect(edited.reasons.join('\n')).toContain('kit-core edited')
    // A package the item did not touch is not selected.
    expect(selectItemTests(w.wt, { changed: ['apps/web/src/orders/x.ts'] }).packages).toEqual([])
    // A role cell: the roles suites, and the role pins of a package the same item edits.
    expect(
      selectItemTests(w.wt, {
        changed: ['apps/web/src/kit.ts', 'packages/kit-core/src/text/slug.ts'],
      }).web
    ).toEqual([
      'apps/web/tests/api/roles-conformance.test.ts',
      'packages/kit-core/tests/api',
      'packages/kit-core/tests/config',
      'packages/kit-testkit/checks/config/roles-table.test.ts',
    ])
    // kit.ts also carries the database and the platform: a change there that is not about roles
    // selects no roles suite.
    write(
      w.wt,
      'apps/web/src/kit.ts',
      'export const kit = { database: openDatabase(env, schema, { instrument }) }\n'
    )
    expect(roleLinesChanged(w.wt, 'apps/web/src/kit.ts')).toBe(false)
    expect(
      selectItemTests(w.wt, {
        changed: ['apps/web/src/kit.ts'],
        roleChange: f => roleLinesChanged(w.wt, f),
      }).web
    ).toEqual([])
    write(
      w.wt,
      'apps/web/src/kit.ts',
      "export const kit = { roles: withCells({ member: ['x'] }) }\n"
    )
    expect(roleLinesChanged(w.wt, 'apps/web/src/kit.ts')).toBe(true)
    git(w.wt, 'checkout', '--', 'apps/web/src/kit.ts')
    expect(selectItemTests(w.wt, { changed: ['apps/web/src/api/routes/health.ts'] }).web).toEqual([
      'apps/web/tests/api/route-conformance.test.ts',
    ])
    expect(selectItemTests(w.wt, { changed: ['apps/web/src/ui/index.css'] }).web).toEqual([
      'apps/web/tests/ui/contrast.test.ts',
    ])
    expect(
      selectItemTests(w.wt, { changed: ['apps/web/src/orders/routes.ts', 'CLAUDE.md'] })
    ).toEqual({ web: [], apps: [], packages: [], reasons: [] })
  })

  it("runs an app-owned plugin package's tests with no TEST_KIT_PACKAGES, which cannot name it", () => {
    const w = world()
    withKitTests(w.wt)
    write(w.wt, 'packages/plugin-orders/package.json', '{"name":"@rocketflare/plugin-orders"}\n')
    write(w.wt, 'packages/plugin-orders/tests/config/rules.test.ts', "it('rules', () => {})\n")
    write(w.wt, 'packages/plugin-orders/src/rules.ts', 'export const rules = 1\n')
    const changed = ['packages/plugin-orders/src/rules.ts']
    const own = selectItemTests(w.wt, { changed, own: ['plugin-orders'] })
    expect(own.web).toEqual(['packages/plugin-orders/tests/config'])
    expect(own.packages).toEqual([])
    expect(own.reasons.join('\n')).toContain(
      "plugin-orders edited: its tests (config), the app's own"
    )
    // From the worktree: no release.json and no lock row, so the package is the app's own.
    expect(itemTests(w.wt, changed)).toMatchObject({
      web: ['packages/plugin-orders/tests/config'],
      packages: [],
    })
    // An installed (published) plugin package is still named for the variable.
    write(w.wt, 'packages/plugin-orders/release.json', '{}\n')
    expect(itemTests(w.wt, changed).packages).toEqual(['plugin-orders'])
  })

  it("runs them before the commit, refuses while they fail, and records --tests-failing's reason", async () => {
    const w = world()
    withKitTests(w.wt)
    const pnpm = testPnpm()
    const PATH = process.env.PATH
    process.env.PATH = `${pnpm.bin}${path.delimiter}${PATH}`
    try {
      await run(next, [w.wt, '--id', 'edited-core'])
      // The edit rung: the edit made directly on the package file.
      write(w.wt, 'packages/kit-core/src/text/slug.ts', 'export const slug = (s: string) => s\n')
      const args = [w.wt, 'edited-core', '--rung', 'edit', '--note', 'slugs keep their case']
      process.env.FAKE_TEST_FAIL = '1'
      let refused: { code: number; out: string }
      try {
        refused = await run(done, args)
      } finally {
        delete process.env.FAKE_TEST_FAIL
      }
      expect(refused.code).toBe(1)
      expect(refused.out).toContain('kit-core edited')
      expect(refused.out).toContain('kit tests this change brings into the gate fail')
      expect(refused.out).toContain('config-builder.test.ts')
      expect(refused.out).toContain(
        'failing test files (1):\n  packages/kit-core/tests/api/config-builder.test.ts'
      )
      const real = realpathSync(w.wt)
      expect(pnpm.calls()).toContain(
        `test ${path.join(real, 'packages/kit-core/tests/api')} ${path.join(real, 'packages/kit-core/tests/config')}`
      )
      expect(w.stateOf().items.find((i: Item) => i.id === 'edited-core').state).toBe('doing')

      process.env.FAKE_TEST_FAIL = '1'
      let closed: { code: number; out: string }
      try {
        closed = await run(done, [
          ...args,
          '--tests-failing',
          'config-builder waits on carry:config, which adds the app slice',
        ])
      } finally {
        delete process.env.FAKE_TEST_FAIL
      }
      expect(closed.code, closed.out).toBe(0)
      // A 0.x edit to kit code is carried as a direct edit to the package file: no patch, no
      // ownership or override record, nothing written beside it.
      const changed = git(w.wt, 'show', '--name-only', '--format=', 'HEAD').split('\n')
      expect(changed).toContain('packages/kit-core/src/text/slug.ts')
      expect(changed.filter(f => f.startsWith('patches/') || f.startsWith('.rocketflare'))).toEqual(
        []
      )
      expect(git(w.wt, 'log', '-1', '--format=%b')).toContain(
        'Kit tests left failing (TEST_KIT_PACKAGES=kit-core pnpm test'
      )
      expect(
        git(w.wt, 'log', '-1', '--format=%(trailers:key=Replant-Tests-Failing,valueonly)')
      ).toBe('config-builder waits on carry:config, which adds the app slice')
      expect(w.stateOf().items.find((i: Item) => i.id === 'edited-core').testsFailing).toBe(
        'config-builder waits on carry:config, which adds the app slice'
      )

      // Passing, an item closes with nothing to say; a change that brings no kit test runs none.
      await run(next, [w.wt, '--id', 'edited-scaffold'])
      write(w.wt, 'apps/web/src/api/routes/health.ts', COPY_SCAFFOLD)
      const route = await run(done, [
        w.wt,
        'edited-scaffold',
        '--rung',
        'scaffold',
        '--note',
        'the region in the health answer',
      ])
      expect(route.code, route.out).toBe(0)
      expect(route.out).toContain('passed: pnpm test apps/web/tests/api/route-conformance.test.ts')
      // No package is edited by this item, so no package's role pins run.
      expect(route.out).not.toContain('packages/kit-core/tests/api/role-rules-reads.test.ts')
      const before = pnpm.calls()
      await run(next, [w.wt, '--id', 'guidance-1'])
      write(w.wt, 'CLAUDE.md', '# App\n\nOwn text.\n')
      const plain = await run(done, [w.wt, 'guidance-1', '--note', 'own text kept in CLAUDE.md'])
      expect(plain.code, plain.out).toBe(0)
      expect(pnpm.calls()).toBe(before)
    } finally {
      process.env.PATH = PATH
    }
  })
})

describe('replant done and finish: the test database they reach', () => {
  // The port as an app writes it: Compose's and dotenv's `${NAME:-default}`.
  const PORT = '$' + '{TEST_DB_PORT:-5435}'
  const PORTED = [
    `DATABASE_URL=postgresql://test:test@localhost:${PORT}/acme_test`,
    `APP_DATABASE_URL=postgresql://rocketflare_app:test_app@localhost:${PORT}/acme_test`,
    '',
  ].join('\n')

  /** Run `fn` with TEST_DB_PORT as given (undefined: unset), then put the caller's back. */
  async function withPort<T>(value: string | undefined, fn: () => Promise<T>): Promise<T> {
    const before = process.env.TEST_DB_PORT
    if (value === undefined) delete process.env.TEST_DB_PORT
    else process.env.TEST_DB_PORT = value
    try {
      return await fn()
    } finally {
      if (before === undefined) delete process.env.TEST_DB_PORT
      else process.env.TEST_DB_PORT = before
    }
  }

  it('reads the host and port from .env.test, and names a variable that left them at its default', () => {
    const wt = tmp('rf-loop-port-')
    expect(testDatabaseTarget(wt, {})).toBeNull()
    expect(testPortCheck(wt, { command: 'done', env: {} })).toEqual({ line: null, problem: null })

    write(
      wt,
      'apps/web/.env.test',
      'DATABASE_URL=postgresql://test:test@localhost:5433/acme_test\n'
    )
    expect(testDatabaseTarget(wt, {})).toEqual({ host: 'localhost', port: '5433', defaulted: [] })
    expect(testPortCheck(wt, { command: 'done', env: {} })).toEqual({
      line: 'the test database: localhost:5433, from apps/web/.env.test',
      problem: null,
    })

    write(wt, 'apps/web/.env.test', PORTED)
    // Unset, or empty: the default, as dotenv and Compose read it.
    for (const env of [{}, { TEST_DB_PORT: '' }]) {
      expect(testDatabaseTarget(wt, env)).toEqual({
        host: 'localhost',
        port: '5435',
        defaulted: [{ name: 'TEST_DB_PORT', fallback: '5435' }],
      })
      const refused = testPortCheck(wt, { command: 'finish', env })
      expect(refused.line).toBe(
        'the test database: localhost:5435, from apps/web/.env.test (the default: TEST_DB_PORT not set)'
      )
      expect(refused.problem).toContain('replant finish: apps/web/.env.test takes')
      expect(refused.problem).toContain('export TEST_DB_PORT=<port>')
      expect(refused.problem).toContain('--allow-default-port to use localhost:5435 on purpose')
    }
    expect(testPortCheck(wt, { command: 'done', env: {}, allowDefault: true }).problem).toBeNull()
    expect(testPortCheck(wt, { command: 'done', env: { TEST_DB_PORT: '5433' } })).toEqual({
      line: 'the test database: localhost:5433, from apps/web/.env.test',
      problem: null,
    })
  })

  it('done names it before the kit tests run, and refuses an unset port variable unless told', async () => {
    const w = world()
    withKitTests(w.wt)
    write(w.wt, 'apps/web/.env.test', PORTED)
    git(w.wt, 'add', '-A')
    git(w.wt, 'commit', '-q', '-m', 'the test port from the environment')
    const pnpm = testPnpm()
    const PATH = process.env.PATH
    process.env.PATH = `${pnpm.bin}${path.delimiter}${PATH}`
    try {
      await run(next, [w.wt, '--id', 'edited-core'])
      write(w.wt, 'packages/kit-core/src/text/slug.ts', 'export const slug = (s: string) => s\n')
      const args = [w.wt, 'edited-core', '--rung', 'edit', '--note', 'slugs keep their case']
      const refused = await withPort(undefined, () => run(done, args))
      expect(refused.code).toBe(1)
      expect(refused.out).toContain('(the default: TEST_DB_PORT not set)')
      expect(refused.out).toContain('Nothing was run.')
      expect(pnpm.calls()).not.toMatch(/^test /m)
      expect(w.stateOf().items.find((i: Item) => i.id === 'edited-core').state).toBe('doing')
      expect(git(w.wt, 'status', '--porcelain')).toContain('slug.ts')

      // The batch refuses the same way, before its run.
      const file = path.join(tmp('rf-loop-batch-'), 'decisions.json')
      writeFileSync(
        file,
        JSON.stringify([{ id: 'edited-core', rung: 'edit', note: 'slugs keep their case' }])
      )
      const batch = await withPort(undefined, () => run(done, [w.wt, '--batch', file]))
      expect(batch.code).toBe(1)
      expect(batch.out).toContain('--allow-default-port')
      expect(pnpm.calls()).not.toMatch(/^test /m)

      // Set, it names the port and runs.
      const set = await withPort('5433', () => run(done, args))
      expect(set.code, set.out).toBe(0)
      expect(set.out).toContain('the test database: localhost:5433, from apps/web/.env.test')
      expect(pnpm.calls()).toMatch(/^test /m)

      // The default on purpose.
      await run(next, [w.wt, '--id', 'edited-scaffold'])
      write(w.wt, 'apps/web/src/api/routes/health.ts', COPY_SCAFFOLD)
      const meant = await withPort(undefined, () =>
        run(done, [
          w.wt,
          'edited-scaffold',
          '--rung',
          'scaffold',
          '--note',
          'the region in the health answer',
          '--allow-default-port',
        ])
      )
      expect(meant.code, meant.out).toBe(0)
      expect(meant.out).toContain('localhost:5435, from apps/web/.env.test (the default')
    } finally {
      process.env.PATH = PATH
    }
  })

  it('finish names it first, and refuses an unset port variable before it changes anything', async () => {
    const w = world()
    for (let n = 0; n < 20; n++) {
      const step = await run(next, [w.wt, '--json'])
      if (!step.out.startsWith('{')) break
      const id = JSON.parse(step.out).item.id
      const closed = await run(done, [w.wt, id, '--deferred', 'not this test’s concern'])
      expect(closed.code, closed.out).toBe(0)
    }
    write(w.wt, 'apps/web/.env.test', PORTED)
    git(w.wt, 'add', '-A')
    git(w.wt, 'commit', '-q', '-m', 'the test port from the environment')
    const pnpmBin = fakePnpm()
    made.push(pnpmBin)
    const PATH = process.env.PATH
    process.env.PATH = `${pnpmBin}${path.delimiter}${PATH}`
    try {
      const plan = await withPort(undefined, () => run(finish, [w.wt]))
      expect(plan.code, plan.out).toBe(0)
      expect(plan.out).toContain('`finish --apply` will refuse: replant finish:')
      const refused = await withPort(undefined, () => run(finish, [w.wt, '--apply']))
      expect(refused.code).toBe(1)
      expect(refused.out).toContain('(the default: TEST_DB_PORT not set)')
      // Refused before the install: nothing ran, nothing was written.
      expect(existsSync(path.join(w.wt, 'node_modules/.modules.yaml'))).toBe(false)
      expect(existsSync(path.join(w.wt, 'pnpm-lock.yaml'))).toBe(false)
      expect(git(w.wt, 'status', '--porcelain')).toBe('')
      // Without the gate there is no test run to aim.
      const noGate = await withPort(undefined, () => run(finish, [w.wt, '--no-gate']))
      expect(noGate.out).not.toContain('the test database:')
      const set = await withPort('5433', () => run(finish, [w.wt]))
      expect(set.out).toContain('the test database: localhost:5433, from apps/web/.env.test')
      expect(set.out).not.toContain('will refuse')
    } finally {
      process.env.PATH = PATH
    }
  })
})

describe("replant done and finish: the units' public functions", () => {
  it('regenerates public-functions.json at every close, and finish commits it when a hand commit left it behind', async () => {
    const w = world({ doors: true })
    await run(next, [w.wt, '--id', 'edited-core'])
    write(w.wt, 'apps/web/src/orders/public.ts', 'export const orders = {}\n')
    const r = await run(done, [
      w.wt,
      'edited-core',
      '--rung',
      'move',
      '--note',
      'the orders domain publishes its door',
    ])
    expect(r.code, r.out).toBe(0)
    expect(git(w.wt, 'show', 'HEAD:apps/web/src/units/public-functions.json')).toBe('["orders"]')
    expect(git(w.wt, 'log', '-1', '--format=%b')).toContain(
      'apps/web/src/units/public-functions.json regenerated.'
    )
    // A --nothing close changes nothing else, and the file is already current.
    await run(next, [w.wt, '--id', 'edited-gone'])
    const nothing = await run(done, [
      w.wt,
      'edited-gone',
      '--rung',
      'obsolete',
      '--nothing',
      '--note',
      '1.x retired it and does its job',
    ])
    expect(nothing.code, nothing.out).toBe(0)
    expect(git(w.wt, 'status', '--porcelain')).toBe('')

    // Everything else closed, then a by-hand commit adds a domain without its door.
    for (let n = 0; n < 20; n++) {
      const step = await run(next, [w.wt, '--json'])
      if (!step.out.startsWith('{')) break
      const id = JSON.parse(step.out).item.id
      const closed = await run(done, [w.wt, id, '--deferred', 'not this test’s concern'])
      expect(closed.code, closed.out).toBe(0)
    }
    write(w.wt, 'apps/web/src/billing/public.ts', 'export const billing = {}\n')
    git(w.wt, 'add', '-A')
    git(w.wt, 'commit', '-q', '-m', 'a domain added by hand after the loop')
    const pnpmBin = fakePnpm()
    made.push(pnpmBin)
    const PATH = process.env.PATH
    process.env.PATH = `${pnpmBin}${path.delimiter}${PATH}`
    let f: { code: number; out: string }
    try {
      f = await run(finish, [w.wt, '--apply', '--no-gate'])
    } finally {
      process.env.PATH = PATH
    }
    expect(f.code, f.out).toBe(0)
    expect(f.out).toContain('public-functions.json regenerated and committed')
    expect(git(w.wt, 'show', 'HEAD~1:apps/web/src/units/public-functions.json')).toBe(
      '["billing","orders"]'
    )
    expect(
      git(w.wt, 'log', '-1', '--format=%(trailers:key=Replant-Phase,valueonly)', 'HEAD~1')
    ).toBe('finish-units')
  })
})

describe('replant finish', () => {
  it('refuses while an item is open, then writes the report and removes the skill', async () => {
    const w = world()
    // `next` places the skill in the worktree, as plant does.
    await run(next, [w.wt, '--json'])
    expect(existsSync(path.join(w.wt, SKILL_DIR, 'SKILL.md'))).toBe(true)
    const open = await run(finish, [w.wt, '--apply', '--no-gate'])
    expect(open.code).toBe(1)
    expect(open.out).toMatch(/item\(s\) still open/)

    // Close everything: the first doing one by owner, the rest set aside or done.
    for (let n = 0; n < 20; n++) {
      const step = await run(next, [w.wt, '--json'])
      if (!step.out.startsWith('{')) break
      const id = JSON.parse(step.out).item.id
      const closed =
        id === 'edited-ui'
          ? await run(done, [w.wt, id, '--owner', 'Eject kit-ui, or drop the restyle?'])
          : id === 'edited-gone'
            ? await run(done, [w.wt, id, '--deferred', 'its job moved: later'])
            : await run(done, [
                w.wt,
                id,
                ...(id.startsWith('edited-') ? ['--rung', 'obsolete'] : []),
                '--nothing',
                '--note',
                `nothing needed for ${id}`,
              ])
      expect(closed.code, closed.out).toBe(0)
    }
    // A tests step committed by an earlier workbench carries no trailer: still a step, not a hand fix.
    git(
      w.wt,
      'commit',
      '-q',
      '--allow-empty',
      '-m',
      `Replant ${V}: the copy's tests sorted into the 1.x tree`
    )
    const oldStep = git(w.wt, 'rev-parse', 'HEAD').slice(0, 12)
    git(w.wt, 'commit', '-q', '--allow-empty', '-m', 'a fix the gate asked for')
    const byHand = git(w.wt, 'rev-parse', 'HEAD').slice(0, 12)
    const pnpmBin = fakePnpm()
    made.push(pnpmBin)
    const PATH = process.env.PATH
    process.env.PATH = `${pnpmBin}${path.delimiter}${PATH}`
    let r: { code: number; out: string }
    try {
      r = await run(finish, [w.wt, '--apply', '--no-gate'])
    } finally {
      process.env.PATH = PATH
    }
    expect(r.code, r.out).toBe(0)
    const report = readFileSync(path.join(w.wt, `docs/app/replant-${V}.md`), 'utf8')
    expect(report).toContain(
      '| `edited-core` | edit-sealed | obsolete | nothing needed for edited-core |'
    )
    expect(report).toContain('- `edited-ui` (edit-sealed): Eject kit-ui, or drop the restyle?')
    expect(report).toContain('- `edited-gone` (edit-gone): its job moved: later')
    expect(report).toContain('`pnpm gate`: not run (--no-gate)')
    expect(report).toContain('merge -s ours --no-edit main')
    // The old role stays beside rocketflare_app where the role phase renamed nothing (#375).
    expect(report).toContain('DROP ROLE acme_app;')
    expect(r.out).toContain('DROP ROLE acme_app;')
    expect(report).toContain(`- \`${byHand}\` a fix the gate asked for`)
    expect(report).not.toContain(oldStep)
    expect(report).not.toContain(w.wt)
    expect(git(w.wt, 'log', '-1', '--format=%(trailers:key=Replant-Phase,valueonly)')).toBe(
      'finish'
    )
    expect(r.out).toContain('Left for the owner or set aside:')
    expect(existsSync(path.join(w.wt, SKILL_DIR))).toBe(false)
    expect(readFileSync(excludeFileOf(w.wt), 'utf8')).not.toContain(EXCLUDE_LINE)
    expect(git(w.wt, 'status', '--porcelain')).toBe('')
  })
})

describe('the skill a real plant places', () => {
  let fixture: ReturnType<typeof replantWorld>
  beforeAll(() => {
    fixture = replantWorld()
  })
  afterAll(() => fixture?.cleanup())

  it('is in the worktree, never committed and never in git status, and removeSkill takes it out', () => {
    const { copy, wt } = fixture.freshCopy()
    const r = fixture.planted(copy, wt)
    expect(r.code, r.out).toBe(0)
    expect(existsSync(path.join(wt, SKILL_DIR, 'SKILL.md'))).toBe(true)
    expect(existsSync(path.join(wt, SKILL_DIR, 'loop.md'))).toBe(true)
    expect(git(wt, 'status', '--porcelain', '--untracked-files=all')).toBe('')
    expect(git(wt, 'ls-files', SKILL_DIR)).toBe('')
    expect(git(wt, 'log', '--all', '--format=%H', '--', SKILL_DIR)).toBe('')
    // The copy's own checkout has no such folder; the shared exclude line changes nothing there.
    expect(git(copy.root, 'status', '--porcelain')).toBe('')
    removeSkill(wt)
    expect(existsSync(path.join(wt, SKILL_DIR))).toBe(false)
    expect(readFileSync(excludeFileOf(wt), 'utf8')).not.toContain(EXCLUDE_LINE)
  })
})

describe('replant next: items closed by rule', () => {
  const leftover = (id: string, source: Record<string, unknown>) =>
    ({
      id,
      kind: 'carry-leftover',
      paths: ['apps/web/package.json'],
      state: 'todo',
      source,
    }) as Item
  const dep = (key: string, pin: string | null, app: string, ten: string | null) =>
    leftover(`carry:config:apps/web/package.json:${key}`, {
      description: 'x',
      dependency: {
        file: 'apps/web/package.json',
        section: key.split('.')[0],
        name: key.split('.').slice(1).join('.'),
        pin,
        app,
        ten,
        change: pin === null ? 'added' : 'changed',
      },
    })

  it('closes a caret range the app moved within its major, never a major, a non-caret or a removal', () => {
    expect(sameMajor('^5.1.0', '^5.0.5')).toBe(true)
    expect(sameMajor('^4.160.0', '^4.171.0')).toBe(true)
    expect(sameMajor('^6.0.0', '^5.0.5')).toBe(false)
    expect(sameMajor('~5.1.0', '^5.0.5')).toBe(false)
    expect(sameMajor('^5.1.0-beta.1', '^5.0.5')).toBe(false)
    expect(sameMajor('^0.4.0', '^0.3.2')).toBe(false)
    expect(sameMajor('^0.3.4', '^0.3.2')).toBe(true)
    expect(sameMajor('workspace:*', '^5.0.0')).toBe(false)
    expect(rangeKeptReason(dep('devDependencies.vitest', '^5.0.5', '^5.1.0', '^5.0.5'))).toBe(
      "1.x's range kept; same major (devDependencies.vitest: the app had ^5.1.0, 1.x has ^5.0.5)"
    )
    expect(rangeKeptReason(dep('dependencies.zod', null, '^4.1.0', '^4.2.0'))).toContain(
      'the app added ^4.1.0'
    )
    // A major the app moved to, even where 1.0 is there too, stays the agent's.
    expect(rangeKeptReason(dep('dependencies.hono', '^4.0.0', '^5.0.0', '^5.1.0'))).toBeNull()
    expect(rangeKeptReason(dep('dependencies.hono', '^4.0.0', '^5.0.0', '^4.1.0'))).toBeNull()
    expect(rangeKeptReason(dep('dependencies.x', '^1.0.0', '~1.2.0', '^1.0.0'))).toBeNull()
    expect(rangeKeptReason(dep('dependencies.x', '^1.0.0', '^1.2.0', null))).toBeNull()
    // An item from a state written before the facts were recorded: read from its description.
    const old = leftover('carry:config:apps/cli/package.json:devDependencies.vitest', {
      description:
        "apps/cli/package.json devDependencies.vitest: the app changed it from ^5.0.5 to ^5.1.0; 1.x has ^5.0.5 — kept 1.x's",
    })
    expect(rangeKeptReason(old)).toContain('same major')
    // And from an earlier workbench, which named the release 1.0.
    const older = leftover('carry:config:apps/cli/package.json:devDependencies.vitest', {
      description:
        "apps/cli/package.json devDependencies.vitest: the app changed it from ^5.0.5 to ^5.1.0; 1.0 has ^5.0.5 — kept 1.0's",
    })
    expect(rangeKeptReason(older)).toContain('same major')
    const removed = leftover(
      'carry:config:apps/web/package.json:dependencies.@fontsource-variable/inter:removed',
      {
        description:
          'apps/web/package.json dependencies.@fontsource-variable/inter: the app removed it; 1.x still has it — kept',
      }
    )
    expect(rangeKeptReason(removed)).toBeNull()
    const major = leftover('carry:config:apps/web/package.json:dependencies.vite', {
      description:
        "apps/web/package.json dependencies.vite: the app changed it from ^7.0.0 to ^8.0.0; 1.x has ^7.3.0 — kept 1.x's",
    })
    expect(rangeKeptReason(major)).toBeNull()
  })

  it('never keeps a lint or format tool below the app’s floor', () => {
    // The app moved Biome up within its major; 1.0's range is lower: its suppressions may name a
    // rule only the newer version has, so the item stays open and says why.
    const up = dep('devDependencies.@biomejs/biome', '^2.6.0', '^2.6.6', '^2.6.4')
    expect(rangeKeptReason(up)).toBeNull()
    expect(rangeKeptReason(dep('devDependencies.typescript', null, '^6.1.0', '^6.0.3'))).toBeNull()
    // 1.0's range at or above the app's floor: closed as before.
    expect(
      rangeKeptReason(dep('devDependencies.@biomejs/biome', '^2.6.0', '^2.6.4', '^2.6.6'))
    ).toContain('same major')
    expect(rangeKeptReason(dep('devDependencies.typescript', null, '^6.0.3', '^6.0.3'))).toContain(
      'same major'
    )
    // Any other dependency below the app's floor still closes.
    expect(rangeKeptReason(dep('devDependencies.vitest', '^5.0.0', '^5.1.0', '^5.0.5'))).toContain(
      'same major'
    )
    const r = carryPackageJson({
      base: JSON.stringify({ devDependencies: { '@biomejs/biome': '^2.6.0' } }),
      ours: JSON.stringify({ devDependencies: { '@biomejs/biome': '^2.6.6' } }),
      theirs: JSON.stringify({ devDependencies: { '@biomejs/biome': '^2.6.4' } }),
    })
    expect(r.items[0].title).toContain("1.x's ^2.6.4 is below the app's floor ^2.6.6")
    const down = carryPackageJson({
      base: JSON.stringify({ devDependencies: { '@biomejs/biome': '^2.6.0' } }),
      ours: JSON.stringify({ devDependencies: { '@biomejs/biome': '^2.6.4' } }),
      theirs: JSON.stringify({ devDependencies: { '@biomejs/biome': '^2.6.6' } }),
    })
    expect(down.items[0].title).not.toContain('floor')
  })

  it('pins a lint tool raised to the app’s floor to the version the app locked, and lints the whole tree on its close', () => {
    // A caret raised to the app's floor takes the newest patch on install (^2.6.6 → 2.6.10), whose
    // lint can find an app suppression unused in a file no item holds.
    const lock = [
      "lockfileVersion: '9.0'",
      '',
      'importers:',
      '',
      '  .:',
      '    devDependencies:',
      "      '@biomejs/biome':",
      '        specifier: ^2.6.6',
      '        version: 2.6.6',
      '      typescript:',
      '        specifier: ^6.0.3',
      '        version: 6.0.3(peer@1.0.0)',
      '',
      '  apps/web:',
      '    dependencies:',
      '      zod:',
      '        specifier: ^4.1.0',
      '        version: 4.1.5',
      '',
    ].join('\n')
    expect(lockedVersions(lock)).toEqual({ '@biomejs/biome': '2.6.6', typescript: '6.0.3' })
    expect(lockedVersions(lock, 'apps/web')).toEqual({ zod: '4.1.5' })
    expect(lockedVersions(null)).toEqual({})
    // A lockfile written with CRLF line ends (a Windows checkout) reads the same.
    expect(lockedVersions(lock.replaceAll('\n', '\r\n'))).toEqual(lockedVersions(lock))
    const r = carryPackageJson({
      base: JSON.stringify({ devDependencies: { '@biomejs/biome': '^2.6.0' } }),
      ours: JSON.stringify({ devDependencies: { '@biomejs/biome': '^2.6.5' } }),
      theirs: JSON.stringify({ devDependencies: { '@biomejs/biome': '^2.6.4' } }),
      locked: { '@biomejs/biome': '2.6.6' },
    })
    expect(r.items[0].title).toContain('exactly `2.6.6`, not a range (a caret or a tilde)')
    expect(r.items[0].title).not.toContain('`~2.6.6`')
    expect(r.items[0].title).not.toContain('Raise it to ^2.6.5')
    // No lockfile: the app's floor is the pin.
    const bare = carryPackageJson({
      base: JSON.stringify({ devDependencies: { '@biomejs/biome': '^2.6.0' } }),
      ours: JSON.stringify({ devDependencies: { '@biomejs/biome': '^2.6.6' } }),
      theirs: JSON.stringify({ devDependencies: { '@biomejs/biome': '^2.6.4' } }),
    })
    expect(bare.items[0].title).toContain('exactly `2.6.6`')
    const biome = dep('devDependencies.@biomejs/biome', '^2.6.0', '^2.6.6', '^2.6.4')
    const zod = dep('dependencies.zod', '^4.0.0', '^4.1.0', '^4.0.2')
    expect(lintsWholeTree(biome)).toBe(true)
    expect(lintsWholeTree(zod)).toBe(false)
    const wt = mkdtempSync(path.join(os.tmpdir(), 'rf-lint-'))
    writeFileSync(path.join(wt, 'package.json'), '{}\n')
    writeFileSync(path.join(wt, 'a.ts'), 'x\n')
    expect(lintPaths(wt, [zod], ['package.json', 'a.ts', 'gone.ts', 'README.md'])).toEqual([
      'package.json',
      'a.ts',
    ])
    expect(lintPaths(wt, [zod, biome], ['package.json'])).toEqual(['.'])
    rmSync(wt, { recursive: true, force: true })
  })

  it('records the dependency facts on the config carry’s version items', () => {
    const r = carryPackageJson({
      base: JSON.stringify({ dependencies: { zod: '^4.0.0' } }),
      ours: JSON.stringify({ dependencies: { zod: '^4.1.0' } }),
      theirs: JSON.stringify({ dependencies: { zod: '^4.0.2' } }),
    })
    expect(r.items[0].dependency).toEqual({
      section: 'dependencies',
      name: 'zod',
      pin: '^4.0.0',
      app: '^4.1.0',
      ten: '^4.0.2',
      change: 'changed',
    })
  })

  it('closes what the rules decide at next with no commit, prints it, and leaves the rest', async () => {
    const w = world()
    const statePath = path.join(w.wt, `.upgrade/replant-${V}/state.json`)
    // Own files with imports the rewriter could not settle; a plugin file convert moves later.
    write(w.wt, 'apps/web/src/a.ts', "import { a } from '../gone/a'\n")
    write(w.wt, 'apps/web/src/b.ts', "import { b } from '@/gone/b'\n")
    write(w.wt, 'apps/web/src/c.ts', "import { c } from '@/gone/c'\n")
    write(w.wt, 'apps/web/src/d.ts', "import { d } from '@/kept/d'\n")
    const body = Array.from({ length: 12 }, (_, n) => `export const e${n} = e + ${n}\n`).join('')
    write(
      w.wt,
      'apps/web/src/plugins/notes/e.ts',
      `import { e } from '@/plugins/api/peers'\n${body}`
    )
    write(w.wt, 'apps/web/src/never.ts', "import { n } from './elsewhere'\n")
    git(w.wt, 'add', '-A')
    git(w.wt, 'commit', '-q', '-m', 'the rewrite left these')
    const imp = (id: string, file: string, specifier: string) =>
      ({
        id,
        kind: 'import-private',
        paths: [file],
        state: 'todo',
        source: { file, line: 1, specifier, names: ['x'], detail: 'private in 1.x' },
      }) as Item
    const s = w.stateOf()
    s.items.push(
      dep('devDependencies.vitest', '^5.0.5', '^5.1.0', '^5.0.5'),
      dep('dependencies.vite', '^7.0.0', '^8.0.0', '^7.3.0'),
      imp('private-a', 'apps/web/src/a.ts', '../gone/a'),
      imp('private-b', 'apps/web/src/b.ts', '@/gone/b'),
      imp('private-c', 'apps/web/src/c.ts', '@/gone/c'),
      imp('private-d', 'apps/web/src/d.ts', '@/kept/d'),
      // The rewriter re-pointed this one's relative specifier as it moved the file: absent from
      // the start, so its absence later is no evidence.
      imp('private-never', 'apps/web/src/never.ts', '../elsewhere'),
      {
        id: 'plugin-rewrite-e',
        kind: 'plugin-rewrite',
        paths: ['apps/web/src/plugins/notes/e.ts'],
        state: 'todo',
        source: {
          plugin: 'notes',
          description: 'e.ts:1: `allTables` is not exported anywhere in 1.x',
          detail: { rewriteKind: 'gone', specifier: '@/plugins/api/peers', line: 1 },
        },
      } as Item
    )
    s.head = git(w.wt, 'rev-parse', 'HEAD')
    writeFileSync(statePath, JSON.stringify(s))

    const first = await run(next, [w.wt, '--kind', 'none-such'])
    expect(first.code, first.out).toBe(0)
    expect(first.out).toContain('Closed by rule, nothing changed')
    expect(first.out).toContain(
      "carry:config:apps/web/package.json:devDependencies.vitest (range-kept): 1.x's range kept; same major"
    )
    const seen = (id: string) => w.stateOf().items.find((i: Item) => i.id === id)
    expect(seen('carry:config:apps/web/package.json:devDependencies.vitest').state).toBe('done')
    expect(seen('carry:config:apps/web/package.json:dependencies.vite').state).toBe('todo')
    expect(seen('private-a').importSeen).toEqual({ file: 'apps/web/src/a.ts', held: true })
    expect(seen('private-never').importSeen).toEqual({
      file: 'apps/web/src/never.ts',
      held: false,
    })
    for (const id of ['private-a', 'private-b', 'private-c', 'private-d', 'plugin-rewrite-e'])
      expect(seen(id).state, id).toBe('todo')
    // No commit: a record in closed.json, which the next commit carries (F85).
    expect(git(w.wt, 'log', '-1', '--format=%s')).toBe('the rewrite left these')
    expect(readClosed(w.wt, V).map(r => r.id)).toEqual([
      'carry:config:apps/web/package.json:devDependencies.vitest',
    ])

    // Other items' changes: a.ts dropped, b.ts re-pointed, c.ts moved with its import, the
    // plugin file moved into its package with the import rewritten, never.ts dropped.
    git(w.wt, 'rm', '-q', 'apps/web/src/a.ts', 'apps/web/src/never.ts')
    write(w.wt, 'apps/web/src/b.ts', "import { b } from '@rocketflare/kit-sdk/b'\n")
    git(w.wt, 'mv', 'apps/web/src/c.ts', 'apps/web/src/orders/c.ts')
    mkdirSync(path.join(w.wt, 'packages/plugin-notes/src'), { recursive: true })
    git(w.wt, 'mv', 'apps/web/src/plugins/notes/e.ts', 'packages/plugin-notes/src/e.ts')
    write(
      w.wt,
      'packages/plugin-notes/src/e.ts',
      `import { e } from '@rocketflare/kit-sdk/schema-symbols'\n${body}`
    )
    git(w.wt, 'add', '-A')
    git(w.wt, 'commit', '-q', '-m', 'the other items')

    const second = await run(next, [w.wt, '--kind', 'none-such'])
    expect(second.code, second.out).toBe(0)
    expect(second.out).toContain(
      'private-a (import-gone): apps/web/src/a.ts is no longer in the worktree (dropped by another item)'
    )
    expect(second.out).toContain(
      "private-b (import-gone): apps/web/src/b.ts no longer imports '@/gone/b'"
    )
    expect(second.out).toContain(
      "plugin-rewrite-e (import-gone): apps/web/src/plugins/notes/e.ts is packages/plugin-notes/src/e.ts now, which no longer imports '@/plugins/api/peers'"
    )
    for (const id of ['private-a', 'private-b', 'plugin-rewrite-e'])
      expect(seen(id).state, id).toBe('done')
    // Moved and still importing it, untouched, or never seen holding it: the agent's.
    for (const id of ['private-c', 'private-d', 'private-never'])
      expect(seen(id).state, id).toBe('todo')
    expect(git(w.wt, 'log', '-1', '--format=%s')).toBe('the other items')
    expect(readClosed(w.wt, V).find(r => r.id === 'private-a')).toMatchObject({
      auto: 'import-gone',
      note: expect.stringContaining('apps/web/src/a.ts is no longer in the worktree'),
    })
    expect(git(w.wt, 'status', '--porcelain')).toBe('')

    // The report reads them back from the records, with their reasons, in a section of their own.
    const commits = itemCommits([pendingCommit(readClosed(w.wt, V))].filter(c => c !== null))
    expect(commits['private-b']).toMatchObject({
      auto: 'import-gone',
      note: "apps/web/src/b.ts no longer imports '@/gone/b' (another item's change re-pointed or removed it)",
    })
    const report = renderReport({
      state: w.stateOf(),
      inventory: null,
      items: w.stateOf().items,
      commits,
      legacyRole: 'acme_app',
    })
    expect(report).toContain('## Closed by rule')
    expect(report).toMatch(/\| import-gone: .* \| `private-b` \| apps\/web\/src\/b\.ts no longer/)
    expect(report).toContain('| `private-a` | import-private | by rule |')
  })

  it("prints a grouped decision's note once, with every id it closed", () => {
    const w = world()
    const grouped = ['edited-a', 'edited-b', 'edited-c']
    const items = [
      ...grouped.map(id => ({
        id,
        kind: 'edit-sealed',
        state: 'done',
        paths: [`packages/kit-core/src/${id}.ts`],
        source: {
          home: { kind: 'sealed', package: 'kit-core', path: `packages/kit-core/src/${id}.ts` },
        },
      })),
      { id: 'edited-d', kind: 'edit-sealed', state: 'done', paths: ['packages/kit-core/src/d.ts'] },
    ] as Item[]
    const note = 'one change across the three files, replayed from an earlier decision'
    const commits = itemCommits([
      {
        sha: 'a'.repeat(40),
        subject: `Replant ${V}: ${note}`,
        trailers: { 'Replant-Item': grouped, 'Replant-Rung': ['edit'] },
      },
      {
        sha: 'b'.repeat(40),
        subject: `Replant ${V}: its own note`,
        trailers: { 'Replant-Item': ['edited-d'], 'Replant-Rung': ['edit'] },
      },
    ])
    const report = renderReport({
      state: w.stateOf(),
      inventory: null,
      items,
      commits,
      legacyRole: 'acme_app',
    })
    const closed = report.slice(
      report.indexOf('## How each item was closed'),
      report.indexOf('## Kit package files this app edits')
    )
    expect(closed.split(note).length - 1).toBe(1)
    expect(closed).toContain('| `edited-a`, `edited-b`, `edited-c` | edit-sealed | edit |')
    expect(closed).toContain('| `edited-d` | edit-sealed | edit | its own note |')
    // The package files table too: one row, every file.
    const edits = report.slice(report.indexOf('## Kit package files this app edits'))
    expect(edits.split(note).length - 1).toBe(1)
    expect(report.split(note).length - 1).toBe(2)
    expect(edits).toContain(
      '`packages/kit-core/src/edited-a.ts`, `packages/kit-core/src/edited-b.ts`, `packages/kit-core/src/edited-c.ts`'
    )
  })

  it("says the app's release number and changelog are its own, and not dropped", () => {
    const w = world()
    const changelog = {
      id: 'carry-log',
      path: 'CHANGELOG.md',
      class: 'carry',
      seam: 'release',
    }
    const render = (files: unknown[]) =>
      renderReport({
        state: w.stateOf(),
        inventory: { files } as never,
        items: [],
        commits: {},
        rootVersion: '0.1.2',
        legacyRole: 'acme_app',
      })
    const carried = render([changelog])
    const section = carried.slice(carried.indexOf("## The app's release number and changelog"))
    expect(section).toContain('`0.1.2`')
    expect(section).toMatch(/`CHANGELOG\.md`: the app's own, carried/)
    const dropped = carried.slice(carried.indexOf('## Dropped, not carried'))
    expect(dropped).not.toContain('CHANGELOG.md')
    expect(render([])).toMatch(/the app had none/)
  })

  it('closes the .dev.vars leftover when the copy has none, and leaves it when the copy has one', async () => {
    const w = world()
    const copy = tmp('rf-loop-copy-')
    git(copy, 'init', '-q')
    const statePath = path.join(w.wt, `.upgrade/replant-${V}/state.json`)
    const s = w.stateOf()
    s.copy.root = copy
    s.items.push(
      leftover('carry:dev-vars:local-dev-vars', { description: 'copy the .dev.vars by hand' })
    )
    writeFileSync(statePath, JSON.stringify(s))
    const item = w.stateOf().items.find((i: Item) => i.id === 'carry:dev-vars:local-dev-vars')
    write(copy, 'apps/web/.dev.vars', 'APP_DATABASE_URL=\n')
    expect(noDevVarsReason(item, w.stateOf())).toBeNull()
    rmSync(path.join(copy, 'apps/web/.dev.vars'))
    expect(noDevVarsReason(item, w.stateOf())).toBe(
      'the copy has no apps/web/.dev.vars: nothing to carry'
    )
    const r = await run(next, [w.wt, '--kind', 'none-such'])
    expect(r.out).toContain('carry:dev-vars:local-dev-vars (no-dev-vars)')
    expect(w.stateOf().items.find((i: Item) => i.id === item.id).state).toBe('done')
  })
})

describe('replant next --all: a kind of item at a glance', () => {
  it('lists the open items of a kind or group as one row each, marks nothing doing and refuses nothing', async () => {
    const w = world()
    const r = await run(next, [w.wt, '--all', '--kind', 'import'])
    expect(r.code, r.out).toBe(0)
    expect(r.out).toContain('## import-app-added-to-kit-module (1)')
    expect(r.out).toContain('| id | path(s) | what | proposed | texts |')
    expect(r.out).toMatch(
      /\| app-added-to-kit-module-1 \| apps\/web\/src\/orders\/routes\.ts, .* \| apps\/web\/src\/orders\/routes\.ts:1 '\.\.\/api\/utils\/text' \{ orderNo \}: .* \| move to apps\/web\/src\/acme\/api\/utils\/text\.ts/
    )
    expect(r.out).not.toContain('edited-ui')
    expect(r.out).toContain("--batch '<decisions.json>'")
    expect(w.stateOf().items.filter((i: Item) => i.state === 'doing')).toEqual([])

    // Every kind, grouped, as JSON, with the texts on disk; a dirty tree is no refusal here.
    write(w.wt, 'apps/web/src/orders/routes.ts', "import { orderNo } from '../acme/x'\n")
    const all = await run(next, [w.wt, '--all', '--json'])
    expect(all.code, all.out).toBe(0)
    const rows = JSON.parse(all.out).rows as { id: string; texts: string[]; proposal: string }[]
    expect(rows.map(x => x.id)).toEqual(EXPECTED_ORDER)
    expect(rows.find(x => x.id === 'test-reconcile-1')?.texts).toEqual([
      `.upgrade/replant-${V}/tests/test-reconcile-1/`,
    ])
    expect(rows.find(x => x.id === 'edited-core')?.texts[0]).toMatch(/diffs\/edited-core\.diff$/)
    expect(w.stateOf().items.filter((i: Item) => i.state === 'doing')).toEqual([])
  })

  it('puts the database item in a section of its own, said to come before the kit code', async () => {
    const w = world()
    const r = await run(next, [w.wt, '--all'])
    expect(r.code, r.out).toBe(0)
    expect(r.out).toContain(
      "Do carry:migrations:generate right after the carry leftovers, before any batch of kit code: later `done` runs need 1.x's columns"
    )
    const at = (text: string) => r.out.indexOf(text)
    // Its own section, after the carry leftovers and before the kit code; not among the leftovers.
    expect(at('## database (1)')).toBeGreaterThan(at('## carry-leftover (1)'))
    expect(at('## database (1)')).toBeLessThan(at('| edited-core '))
    expect(r.out).toContain(
      "Do this first, after the carry leftovers: later `done` runs need 1.x's columns."
    )
    const json = JSON.parse((await run(next, [w.wt, '--all', '--json'])).out)
    expect(json.database).toEqual({ id: 'carry:migrations:generate', early: true, blockers: [] })
  })

  it('names a long diff by its hunks instead of inlining it, and --full prints it whole', async () => {
    const w = world()
    const file = path.join(w.wb, '.upgrade/replant', SLUG, 'diffs/edited-ui.diff')
    const body = Array.from({ length: 90 }, (_, n) => `+line ${n}`).join('\n')
    writeFileSync(
      file,
      `diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1,1 +1,90 @@ first\n${body}\n@@ -50 +140 @@ second\n+tail\n`
    )
    const short = await run(next, [w.wt, '--id', 'edited-ui'])
    expect(short.code, short.out).toBe(0)
    expect(short.out).toMatch(/96 lines, not inlined \(read the file, or `next --full`\)/)
    expect(short.out).toContain('@@ -50 +140 @@ second')
    expect(short.out).not.toContain('+line 70')
    // The ladder a judgement item needs is still printed in full.
    expect(short.out).toContain(
      '4 edit      re-make the edit on packages/kit-ui/src/components/Empty.tsx'
    )
    const full = await run(next, [w.wt, '--id', 'edited-ui', '--full'])
    expect(full.out).toContain('+line 70')
    expect(full.out).not.toContain('not inlined')
  })
})

describe('replant done: where a change lands, and what a refusal prints', () => {
  const scaffold = {
    id: 'edited-seed',
    kind: 'edit-scaffold',
    paths: ['apps/web/scripts/seed.ts'],
    state: 'todo',
  } as Item
  const kitFile = 'packages/kit-tools/src/seed/plugin-seeds.mjs'

  it('lets a scaffold edit whose change landed in a kit package close on the file it declares', () => {
    const facts = { changed: [kitFile], nothing: false, rung: 'scaffold' }
    expect(closeProblem(scaffold, facts)).toContain("none of this item's paths changed")
    expect(closeProblem(scaffold, { ...facts, files: [kitFile] })).toBeNull()
    expect(closeProblem(scaffold, { ...facts, files: ['packages/kit-tools/'] })).toBeNull()
    expect(closeProblem(scaffold, { ...facts, files: ['packages/kit-core/'] })).toContain(
      "none of this item's paths changed"
    )
  })

  it("closes obsolete when the decision only deletes the app's copies of kit tests", () => {
    const item = {
      id: 'test-decide-1',
      kind: 'test-decide',
      paths: ['apps/web/tests/config/provision-neon.test.ts'],
      state: 'todo',
    } as Item
    const tests = ['apps/web/tests/config/provision-neon.test.ts', 'apps/web/tests/ui/x.test.tsx']
    // x.test.tsx is a test the kit had at the pin: the inventory's record is not the app's own.
    const kitTestCopy = kitTestCopies([item], {
      files: [{ path: 'apps/web/tests/ui/x.test.tsx', class: 'identical' }],
    })
    const obsolete = { nothing: false, rung: 'obsolete', kitTestCopy }
    expect(closeProblem(item, { ...obsolete, changed: tests, deleted: tests })).toBeNull()
    // The app's own tests and fixtures are never deleted by an obsolete close.
    const own = ['apps/web/tests/api/orders.test.ts', 'apps/web/tests/fixtures/customers.json']
    const ownFacts = { ...obsolete, changed: own, deleted: own }
    expect(closeProblem(item, ownFacts)).toContain('obsolete means 1.x already does it')
    expect(
      closeProblem(item, {
        ...ownFacts,
        kitTestCopy: kitTestCopies([item], {
          files: own.map(p => ({ path: p, class: 'own' })),
        }),
      })
    ).toContain('obsolete means 1.x already does it')
    // Anything else changed, or a file kept, is not obsolete.
    expect(
      closeProblem(item, {
        ...obsolete,
        changed: [...tests, 'apps/web/src/x.ts'],
        deleted: [...tests, 'apps/web/src/x.ts'],
      })
    ).toContain('obsolete means 1.x already does it')
    expect(closeProblem(item, { ...obsolete, changed: tests, deleted: [] })).toContain(
      'obsolete means 1.x already does it'
    )
  })

  it("closes obsolete when it deletes the app's copy of a test an earlier kit release had", () => {
    // An old upgrade left a kit test at a path an earlier release had (inventory class `own`,
    // `formerKit` set): an obsolete close of the edit it tested may delete it with it.
    const item = {
      id: 'edited-1',
      kind: 'edit-sealed',
      paths: ['apps/web/scripts/provision/neon.ts'],
      state: 'todo',
    } as Item
    const leftover = 'apps/web/tests/config/provision-neon.test.ts'
    const kitTestCopy = kitTestCopies([item], {
      files: [
        { path: leftover, class: 'own', formerKit: { release: '0.40.0', same: false } },
        { path: 'apps/web/tests/api/orders.test.ts', class: 'own' },
      ],
    })
    const facts = { nothing: false, rung: 'obsolete', kitTestCopy }
    expect(closeProblem(item, { ...facts, changed: [leftover], deleted: [leftover] })).toBeNull()
    // The app's own test (no formerKit) stays out of reach.
    const own = 'apps/web/tests/api/orders.test.ts'
    expect(closeProblem(item, { ...facts, changed: [own], deleted: [own] })).toContain(
      'obsolete means 1.x already does it'
    )
  })

  it("points an item at the README plugin convert folded the tree's CLAUDE.md into", () => {
    const items = [
      {
        id: 'size',
        kind: 'guidance-size',
        state: 'todo',
        paths: ['apps/web/src/plugins/res/CLAUDE.md'],
      },
      {
        id: 'moved',
        kind: 'guidance-stale-paths',
        state: 'todo',
        paths: ['apps/web/src/plugins/res/server/notes.md'],
      },
      {
        id: 'closed',
        kind: 'guidance-size',
        state: 'done',
        paths: ['apps/web/src/plugins/res/README.md'],
      },
      {
        id: 'other',
        kind: 'guidance-size',
        state: 'todo',
        paths: ['apps/web/src/plugins/crm/CLAUDE.md'],
      },
    ]
    const ids = repointConverted(items, 'res', [
      {
        from: 'apps/web/src/plugins/res/server/notes.md',
        to: 'packages/plugin-res/src/server/notes.md',
      },
    ])
    expect(ids).toEqual(['size', 'moved'])
    expect(items[0].paths).toEqual(['packages/plugin-res/README.md'])
    expect(items[1].paths).toEqual(['packages/plugin-res/src/server/notes.md'])
    expect(items[2].paths).toEqual(['apps/web/src/plugins/res/README.md'])
    expect(items[3].paths).toEqual(['apps/web/src/plugins/crm/CLAUDE.md'])
  })

  it("names every failing test file, which the output's tail loses", () => {
    const out = [
      ' FAIL  |ui| tests/ui/contrast.test.ts > the dark theme > a floor',
      ' FAIL  |api| packages/plugin-crm/tests/api/deals.test.ts > deals',
      ' FAIL  |ui| tests/ui/contrast.test.ts > another floor',
      ...Array.from({ length: 60 }, (_, i) => `noise ${i}`),
    ].join('\n')
    expect(failingTestFiles(out)).toEqual([
      'packages/plugin-crm/tests/api/deals.test.ts',
      'tests/ui/contrast.test.ts',
    ])
  })
})

describe('replant done --batch', () => {
  // The flow: `next --all` (which takes the inventory's items in), the changes, then the batch.
  const world2 = async () => {
    const w = world()
    await run(next, [w.wt, '--all'])
    return w
  }
  const batch = (w: { wt: string }, decisions: unknown) => {
    const file = path.join(tmp('rf-loop-batch-'), 'decisions.json')
    writeFileSync(file, JSON.stringify(decisions))
    return run(done, [w.wt, '--batch', file])
  }
  const head = (wt: string) => git(wt, 'rev-parse', 'HEAD')

  it('closes five items, two of them with a change, in exactly one commit, and every one reads done', async () => {
    const w = await world2()
    // The edit's move and the import it settles, and a guidance text: two decisions that change
    // files. A test item, an obsolete edit and a retired file's edit with nothing needed.
    write(w.wt, 'apps/web/src/acme/api/utils/text.ts', 'export const orderNo = 1\n')
    write(
      w.wt,
      'apps/web/src/orders/routes.ts',
      "import { orderNo } from '../acme/api/utils/text'\n"
    )
    write(w.wt, 'CLAUDE.md', '# App\n\nOwn text.\n')
    const before = head(w.wt)
    const r = await batch(w, [
      {
        id: 'edited-core',
        rung: 'move',
        also: ['app-added-to-kit-module-1'],
        note: 'orderNo moved to the app',
      },
      { id: 'guidance-1', note: 'own text kept in CLAUDE.md' },
      { id: 'test-reconcile-1', nothing: true, note: "1.x's test already holds the app's case" },
      { id: 'edited-ui', rung: 'obsolete', nothing: true, note: '1.x draws the empty state so' },
      {
        id: 'edited-gone',
        rung: 'obsolete',
        nothing: true,
        note: 'the retired file’s job is 1.x’s',
      },
    ])
    expect(r.code, r.out).toBe(0)
    expect(r.out).toContain('5 decision(s) closed in one commit')
    // Exactly one commit, holding the two decisions' files and nothing else.
    expect(git(w.wt, 'rev-list', '--count', `${before}..HEAD`)).toBe('1')
    expect(git(w.wt, 'show', '--name-only', '--format=', 'HEAD').split('\n').sort()).toEqual([
      'CLAUDE.md',
      'apps/web/src/acme/api/utils/text.ts',
      'apps/web/src/orders/routes.ts',
    ])
    const ids = [
      'edited-core',
      'app-added-to-kit-module-1',
      'guidance-1',
      'test-reconcile-1',
      'edited-ui',
      'edited-gone',
    ]
    expect(
      git(w.wt, 'log', '-1', '--format=%(trailers:key=Replant-Item,valueonly)').split('\n')
    ).toEqual(ids)
    expect(git(w.wt, 'status', '--porcelain')).toBe('')
    expect(readClosed(w.wt, V)).toEqual([])
    // Done in the state, in status, gone from next, and in the report with each item's own note.
    const items = w.stateOf().items
    for (const id of ids) expect(items.find((i: Item) => i.id === id).state, id).toBe('done')
    expect(items.find((i: Item) => i.id === 'edited-core').rung).toBe('move')
    const st = await run(status, [w.wt])
    for (const id of ids) expect(st.out, id).toMatch(new RegExp(`done +${id} `))
    const all = await run(next, [w.wt, '--all', '--json'])
    const open = JSON.parse(all.out).rows.map((row: { id: string }) => row.id)
    for (const id of ids) expect(open, id).not.toContain(id)
    const commits = itemCommits(replantHistory(w.wt, 'HEAD').commits)
    const report = renderReport({
      state: w.stateOf(),
      inventory: null,
      items: w.stateOf().items,
      commits,
      legacyRole: 'acme_app',
    })
    const sha = head(w.wt).slice(0, 12)
    expect(report).toContain(
      `| \`edited-core\`, \`app-added-to-kit-module-1\` | edit-sealed, import-app-added-to-kit-module | move | orderNo moved to the app | \`${sha}\` |`
    )
    expect(report).toContain(
      "| `test-reconcile-1` | test-reconcile |  | 1.x's test already holds the app's case | none: nothing changed |"
    )
    expect(report).toContain(
      '| `edited-ui` | edit-sealed | obsolete | 1.x draws the empty state so | none: nothing changed |'
    )
  })

  it('records a batch that changes nothing with no commit, and the next commit carries it', async () => {
    const w = await world2()
    const before = head(w.wt)
    const r = await batch(w, [
      { id: 'test-reconcile-1', nothing: true, note: "1.x's test already holds the app's case" },
      { id: 'edited-ui', rung: 'obsolete', nothing: true, note: '1.x draws the empty state so' },
    ])
    expect(r.code, r.out).toBe(0)
    expect(head(w.wt)).toBe(before)
    expect(readClosed(w.wt, V).map(x => x.id)).toEqual(['test-reconcile-1', 'edited-ui'])
    write(w.wt, 'CLAUDE.md', '# App\n\nOwn text.\n')
    const one = await run(done, [w.wt, 'guidance-1', '--note', 'own text kept in CLAUDE.md'])
    expect(one.code, one.out).toBe(0)
    expect(git(w.wt, 'rev-list', '--count', `${before}..HEAD`)).toBe('1')
    expect(
      git(w.wt, 'log', '-1', '--format=%(trailers:key=Replant-Item,valueonly)').split('\n')
    ).toEqual(['test-reconcile-1', 'edited-ui', 'guidance-1'])
    expect(git(w.wt, 'log', '-1', '--format=%s')).toBe(`Replant ${V}: own text kept in CLAUDE.md`)
    expect(readClosed(w.wt, V)).toEqual([])
    // Read back from the commit alone (the state file gone), each keeps its own note and rung.
    rmSync(path.join(w.wt, `.upgrade/replant-${V}/state.json`))
    const c = itemCommits(replantHistory(w.wt, 'HEAD').commits)
    expect(c['edited-ui']).toMatchObject({
      note: '1.x draws the empty state so',
      rung: 'obsolete',
      commit: null,
    })
    // The commit's own item: its note is the subject (finish reads it).
    expect(c['guidance-1']).toMatchObject({
      commit: head(w.wt),
    })
  })

  it('refuses, committing nothing, a file no decision or two decisions own, and each close a single done refuses', async () => {
    const w = await world2()
    const before = head(w.wt)
    write(w.wt, 'apps/web/wrangler.toml', 'X = "app"\n')
    write(w.wt, 'apps/web/src/stray.ts', 'export {}\n')
    const stray = await batch(w, [{ id: 'carry:tomls:conflict:X', note: "kept the app's X value" }])
    expect(stray.code).toBe(1)
    expect(stray.out).toContain('nothing committed')
    expect(stray.out).toContain('apps/web/src/stray.ts belongs to no decision')
    // Named in "files" (a seam's change elsewhere), it is that decision's.
    write(w.wt, 'packages/kit-ui/src/components/Empty.tsx', 'export const Empty = () => 1\n')
    const named = await batch(w, [
      {
        id: 'carry:tomls:conflict:X',
        note: "kept the app's X value",
        files: ['apps/web/src/stray.ts'],
      },
      { id: 'edited-ui', note: 'the empty state restyled' },
      { id: 'guidance-1', nothing: true, note: 'nothing of the app’s text left' },
    ])
    expect(named.code).toBe(1)
    expect(named.out).toContain('edited-ui: an edit to sealed code names its rung')
    expect(named.out).not.toContain('stray.ts belongs')
    // Two items whose own paths hold the one file: one decision with also, or files.
    const s = w.stateOf()
    s.items.push({
      id: 'carry:tomls:other',
      kind: 'carry-leftover',
      paths: ['apps/web/wrangler.toml'],
      state: 'todo',
      source: { description: 'another key of the toml' },
    })
    writeFileSync(path.join(w.wt, `.upgrade/replant-${V}/state.json`), JSON.stringify(s))
    rmSync(path.join(w.wt, 'apps/web/src/stray.ts'))
    git(w.wt, 'checkout', '--', 'packages/kit-ui/src/components/Empty.tsx')
    const shared = await batch(w, [
      { id: 'carry:tomls:conflict:X', note: "kept the app's X value" },
      { id: 'carry:tomls:other', note: "kept the app's other value" },
    ])
    expect(shared.code).toBe(1)
    expect(shared.out).toContain(
      'apps/web/wrangler.toml belongs to carry:tomls:conflict:X and carry:tomls:other'
    )
    const nothing = await batch(w, [
      { id: 'carry:tomls:conflict:X', nothing: true, note: "kept the app's X value" },
    ])
    expect(nothing.out).toContain('--nothing, but the worktree has changes')
    const bad = await batch(w, [{ id: 'guidance-1', note: 'short' }])
    expect(bad.code).toBe(2)
    expect(head(w.wt)).toBe(before)
    // Together they are one decision, one commit.
    const one = await batch(w, [
      {
        id: 'carry:tomls:conflict:X',
        also: ['carry:tomls:other'],
        note: "kept the app's toml values",
      },
    ])
    expect(one.code, one.out).toBe(0)
    expect(git(w.wt, 'log', '-1', '--format=%(trailers:key=Replant-Item,valueonly)')).toBe(
      'carry:tomls:conflict:X\ncarry:tomls:other'
    )
  })

  it('closes a deferred item, and an owner one, once next --id took it back (#375)', async () => {
    const w = await world2()
    const stateOf = (id: string) => w.stateOf().items.find((i: Item) => i.id === id)
    const aside = await run(done, [
      w.wt,
      'carry:tomls:conflict:X',
      '--deferred',
      'later, once the toml settles',
    ])
    expect(aside.code, aside.out).toBe(0)
    const asked = await run(done, [
      w.wt,
      'guidance-1',
      '--owner',
      'Keep the own text in CLAUDE.md?',
    ])
    expect(asked.code, asked.out).toBe(0)
    const askedAt = stateOf('guidance-1').commit
    // Taken back: the take outlives the next load, which replays the branch's trailers.
    const taken = await run(next, [w.wt, '--id', 'carry:tomls:conflict:X'])
    expect(taken.code, taken.out).toBe(0)
    await run(next, [w.wt, '--all'])
    expect(stateOf('carry:tomls:conflict:X').state).toBe('doing')
    write(w.wt, 'apps/web/wrangler.toml', 'X = "app"\n')
    const deferred = await batch(w, [
      { id: 'carry:tomls:conflict:X', note: "kept the app's X value" },
    ])
    expect(deferred.code, deferred.out).toBe(0)
    expect(stateOf('carry:tomls:conflict:X').state).toBe('done')
    // The owner answered: the item is taken back (with --reopen, as the field report did).
    const reopened = await run(next, [w.wt, '--id', 'guidance-1', '--reopen'])
    expect(reopened.code, reopened.out).toBe(0)
    expect(stateOf('guidance-1').reopened).toEqual([askedAt])
    write(w.wt, 'CLAUDE.md', '# App\n\nOwn text.\n')
    const owner = await batch(w, [{ id: 'guidance-1', note: 'own text kept in CLAUDE.md' }])
    expect(owner.code, owner.out).toBe(0)
    expect(stateOf('guidance-1').state).toBe('done')
  })

  it('lets a single done name the files its change landed in, as a decision does', async () => {
    const w = await world2()
    await run(next, [w.wt, '--id', 'guidance-1'])
    write(w.wt, 'docs/app/NOTES.md', '# Notes\n\nThe own text, moved.\n')
    const refused = await run(done, [w.wt, 'guidance-1', '--note', 'own text moved to docs/app'])
    expect(refused.code).toBe(1)
    expect(refused.out).toContain("none of this item's paths changed")
    const wide = await run(done, [
      w.wt,
      'guidance-1',
      '--note',
      'own text moved to docs/app',
      '--files',
      'docs/',
    ])
    expect(wide.code).toBe(1)
    expect(wide.out).toContain('a folder outside this item')
    const closed = await run(done, [
      w.wt,
      'guidance-1',
      '--note',
      'own text moved to docs/app',
      '--files',
      'docs/app/NOTES.md',
    ])
    expect(closed.code, closed.out).toBe(0)
    expect(git(w.wt, 'show', '--name-only', '--format=', 'HEAD').trim()).toBe('docs/app/NOTES.md')
  })

  it('closes the import items of a file a former-kit decision deletes, and lets --nothing on one pass', async () => {
    const w = await world2()
    const own = (rel: string) => write(w.wt, rel, "import { x } from '@/gone/x'\nexport {}\n")
    own('apps/web/src/old/a.ts')
    own('apps/web/src/old/b.ts')
    git(w.wt, 'add', '-A')
    git(w.wt, 'commit', '-q', '-m', 'carried as the app’s')
    const imp = (id: string, file: string) =>
      ({
        id,
        kind: 'import-private',
        paths: [file],
        state: 'todo',
        source: { file, line: 1, specifier: '@/gone/x', names: ['x'], detail: 'private in 1.x' },
      }) as Item
    const s = w.stateOf()
    s.items.push(
      {
        id: 'former-kit',
        kind: 'former-kit',
        paths: ['apps/web/src/old/a.ts', 'apps/web/src/old/b.ts'],
        state: 'todo',
        source: { description: 'files at a former kit path' },
      } as Item,
      imp('private-a', 'apps/web/src/old/a.ts'),
      imp('private-b', 'apps/web/src/old/b.ts')
    )
    s.head = head(w.wt)
    writeFileSync(path.join(w.wt, `.upgrade/replant-${V}/state.json`), JSON.stringify(s))
    git(w.wt, 'rm', '-q', 'apps/web/src/old/a.ts', 'apps/web/src/old/b.ts')
    const r = await batch(w, [
      { id: 'former-kit', note: 'the kit leftovers dropped' },
      // Given by hand: a --nothing on the deleted file's import passes, the file is the other's.
      { id: 'private-a', nothing: true, note: 'its file was dropped by former-kit' },
    ])
    expect(r.code, r.out).toBe(0)
    const items = w.stateOf().items
    for (const id of ['former-kit', 'private-a', 'private-b'])
      expect(items.find((i: Item) => i.id === id).state, id).toBe('done')
    // private-b was not in the batch: it closed with the file, in the former-kit commit, which
    // carries private-a's record too (one commit for the batch).
    expect(git(w.wt, 'log', '-1', '--format=%(trailers:key=Replant-Item,valueonly)')).toBe(
      'private-a\nformer-kit\nprivate-b'
    )
    expect(git(w.wt, 'status', '--porcelain')).toBe('')
  })

  it('closes a grouped convert-left only when every site no longer imports it', async () => {
    const w = world()
    const peers = "import { peers } from '@/plugins/api/peers'\nexport const x = peers\n"
    const sites = ['packages/plugin-crm/src/a.ts', 'packages/plugin-crm/src/b.ts']
    for (const f of sites) write(w.wt, f, peers)
    git(w.wt, 'add', '-A')
    git(w.wt, 'commit', '-q', '-m', 'the converted plugin')
    const s = w.stateOf()
    s.items.push({
      id: 'plugin-convert-left-g',
      kind: 'plugin-convert-left',
      paths: sites,
      state: 'todo',
      source: {
        detail: {
          left: { kind: 'app-import', file: sites[0], specifier: '@/plugins/api/peers' },
          sites: sites.map(file => ({
            kind: 'app-import',
            file,
            specifier: '@/plugins/api/peers',
          })),
        },
      },
    })
    s.head = head(w.wt)
    writeFileSync(path.join(w.wt, `.upgrade/replant-${V}/state.json`), JSON.stringify(s))
    const pnpm = testPnpm()
    const PATH = process.env.PATH
    process.env.PATH = `${pnpm.bin}${path.delimiter}${PATH}`
    try {
      const fixed = "import { peers } from '@acme/plugin-crm/peers'\nexport const x = peers\n"
      write(w.wt, sites[0], fixed)
      const one = await run(done, [w.wt, 'plugin-convert-left-g', '--note', 'one site re-pointed'])
      expect(one.code, one.out).toBe(1)
      expect(one.out).toContain(`1 still import '@/plugins/api/peers' (${sites[1]})`)
      write(w.wt, sites[1], fixed)
      const both = await run(done, [
        w.wt,
        'plugin-convert-left-g',
        '--note',
        'every site re-pointed',
      ])
      expect(both.code, both.out).toBe(0)
    } finally {
      process.env.PATH = PATH
    }
    expect(
      groupSitesLeft(
        s.items.at(-1),
        f => f,
        () => null
      )
    ).toEqual([])
  })

  it('keeps the import items of a file a close moves: the import went with it', async () => {
    const imp = {
      id: 'imp',
      kind: 'import-gone',
      paths: ['apps/web/src/orders/routes.ts'],
      state: 'todo',
      source: { file: 'apps/web/src/orders/routes.ts', specifier: '../api/utils/text' },
    } as Item
    const old = ['apps/web/src/orders/routes.ts']
    expect(droppedImportItems([imp], old).map(i => i.id)).toEqual(['imp'])
    // The old path deleted, the same import line alive at the new path.
    expect(droppedImportItems([imp], old, new Set(), () => true)).toEqual([])

    const w = world()
    await run(next, [w.wt, '--json'])
    await run(next, [w.wt, '--id', 'edited-scaffold'])
    mkdirSync(path.join(w.wt, 'apps/web/src/acme/orders'), { recursive: true })
    git(w.wt, 'mv', 'apps/web/src/orders/routes.ts', 'apps/web/src/acme/orders/routes.ts')
    git(w.wt, 'reset', '-q')
    const r = await run(done, [w.wt, 'edited-scaffold', '--rung', 'move', '--note', 'orders moved'])
    expect(r.code, r.out).toBe(0)
    const left = w.stateOf().items.find((i: Item) => i.id === 'app-added-to-kit-module-1')
    expect(left?.state, r.out).not.toBe('done')
  })

  it('lets one tests-failing cover every decision a failing package test is attributed to', () => {
    const a = { id: 'a', testsFailing: 'waits on carry:config, the app slice' }
    const b = { id: 'b' }
    const c = { id: 'c' }
    const run1 = { label: 'TEST_KIT_PACKAGES=kit-core pnpm test x', out: 'x' }
    const run2 = { label: 'pnpm test y', out: 'y' }
    const one = coverFailures([a, b, c], [run1], () => [a, b])
    expect(one.refused).toEqual([])
    expect([...one.failingOf]).toEqual([
      ['a', { labels: [run1.label], reason: a.testsFailing }],
      ['b', { labels: [run1.label], reason: a.testsFailing }],
    ])
    // A run no decision with a reason is attributed to still refuses its decisions.
    const two = coverFailures([a, b, c], [run1, run2], r => (r === run1 ? [a, b] : [c]))
    expect(two.refused).toEqual([c])
    expect(coverFailures([a, b], [run1], () => []).refused).toEqual([a, b])
    // One run, two failing files: a reason covers only the file it is attributed to.
    const run3 = {
      label: 'pnpm test z',
      out: ' FAIL  tests/api/one.test.ts > a\n FAIL  tests/api/two.test.ts > b',
    }
    const perFile = coverFailures([a, c], [run3], (_r, f) =>
      f === 'tests/api/two.test.ts' ? [c] : [a]
    )
    expect(perFile.refused).toEqual([c])
  })

  it('names the items whose files Biome or the kit tests fail, commits nothing, and records tests-failing', async () => {
    const w = await world2()
    withKitTests(w.wt)
    const pnpm = testPnpm()
    const PATH = process.env.PATH
    process.env.PATH = `${pnpm.bin}${path.delimiter}${PATH}`
    try {
      const before = head(w.wt)
      write(w.wt, 'CLAUDE.md', '# App\n\nOwn text.\n')
      write(w.wt, 'apps/web/src/lint-fails.ts', 'x\n')
      const lint = await batch(w, [
        { id: 'guidance-1', note: 'own text kept in CLAUDE.md' },
        {
          id: 'edited-scaffold',
          rung: 'seam',
          note: 'the region is a domain slot now',
          files: ['apps/web/src/lint-fails.ts'],
        },
      ])
      expect(lint.code).toBe(1)
      expect(lint.out).toContain('Biome finds problems in the changed files of edited-scaffold')
      rmSync(path.join(w.wt, 'apps/web/src/lint-fails.ts'))

      write(w.wt, 'packages/kit-core/src/text/slug.ts', 'export const slug = (s: string) => s\n')
      const decisions = [
        { id: 'guidance-1', note: 'own text kept in CLAUDE.md' },
        { id: 'edited-core', rung: 'edit', note: 'slugs keep their case' },
      ]
      process.env.FAKE_TEST_FAIL = '1'
      let failed: { code: number; out: string }
      let closed: { code: number; out: string }
      try {
        failed = await batch(w, decisions)
        expect(head(w.wt)).toBe(before)
        closed = await batch(w, [
          decisions[0],
          {
            ...decisions[1],
            'tests-failing': 'config-builder waits on carry:config, the app slice',
          },
        ])
      } finally {
        delete process.env.FAKE_TEST_FAIL
      }
      expect(failed.code).toBe(1)
      expect(failed.out).toContain(
        'kit tests it brings into the gate fail (above), from the changes of edited-core'
      )
      expect(failed.out).not.toContain('changes of guidance-1')
      expect(closed.code, closed.out).toBe(0)
      // One commit: each item's record says whether it closed with tests failing.
      expect(head(w.wt)).not.toBe(before)
      expect(git(w.wt, 'rev-parse', 'HEAD~1')).toBe(before)
      const records = git(w.wt, 'log', '-1', '--format=%(trailers:key=Replant-Closed,valueonly)')
        .split('\n')
        .filter(Boolean)
        .map(l => JSON.parse(l))
      expect(records.find(r => r.id === 'edited-core')).toMatchObject({
        testsFailing: 'config-builder waits on carry:config, the app slice',
        rung: 'edit',
      })
      expect(records.find(r => r.id === 'guidance-1').testsFailing).toBeUndefined()
      expect(w.stateOf().items.find((i: Item) => i.id === 'edited-core').testsFailing).toBe(
        'config-builder waits on carry:config, the app slice'
      )
    } finally {
      process.env.PATH = PATH
    }
  })
})

describe("the skill's loop and the commands it drives", () => {
  const skill = readFileSync(path.join(REPO, SKILL_DIR, 'SKILL.md'), 'utf8')
  const loop = readFileSync(path.join(REPO, SKILL_DIR, 'loop.md'), 'utf8')

  it('works a kind at a time with --all and --batch, and every flag it gives next or done is theirs', () => {
    expect(skill).not.toMatch(/never batch/i)
    expect(skill).toContain('next <worktree> --kind <kind> --all')
    expect(skill).toContain('done <worktree> --batch <decisions.json>')
    expect(loop).toContain('next <wt> --kind <kind> --all')
    expect(loop).toContain('done <wt> --batch <file>')
    const flagsOf = (usage: string) => new Set(usage.match(/--[a-z-]+/g))
    const nextFlags = flagsOf(NEXT_USAGE)
    const doneFlags = flagsOf(DONE_USAGE)
    for (const line of `${skill}\n${loop}`.split('\n')) {
      const cmd = /\b(next|done) <(?:worktree|wt)>/.exec(line)?.[1]
      if (!cmd) continue
      for (const flag of line.match(/--[a-z-]+/g) ?? [])
        expect(cmd === 'next' ? nextFlags : doneFlags, `${cmd} ${flag}: ${line}`).toContain(flag)
    }
  })

  it('gives a busy plugin package to one sub-agent while the main loop pauses, inside its package only', () => {
    expect(skill).toContain('## A plugin package with many items: one sub-agent')
    expect(skill).toContain('the main loop **pauses**')
    expect(skill).toContain('writes no file\n  outside that folder')
  })

  it('agrees with the commands and with itself where two rehearsals found it did not', () => {
    const both = `${skill}\n${loop}`
    const flat = both.replace(/\s+/g, ' ')
    // The shared test server, never this checkout's own containers.
    expect(flat).not.toContain('(`pnpm test:db:up`)')
    expect(flat).not.toContain('up: `pnpm test:db:up`')
    expect(flat).toContain('the shared test server')
    expect(flat).toContain('Never `pnpm test:db:up`')
    // TEST_KIT_PACKAGES names a package's folder: a plugin's is plugin-<id>.
    expect(flat).toContain('`plugin-<id>` for an installed (published) plugin')
    // --main: check, plant and inventory all take it (#375: inventory read the checkout's HEAD).
    expect(CHECK_USAGE).toContain('--main')
    expect(PLANT_USAGE).toContain('--main')
    expect(INVENTORY_USAGE).toContain('--main')
    expect(flat).toContain('give `--main <branch>` to all three')
    // The 0.x manifest is plugin.json.
    expect(both).not.toContain('rocketflare-plugin.json')
    expect(flat).toContain('apps/web/src/plugins/<id>/plugin.json')
    // One answer on the whole-tree plugin check: the main loop runs it once the sub-agent returns.
    expect(flat).toContain(
      'the main loop runs plain `pnpm plugin check` once the sub-agent returns'
    )
    expect(flat).toContain('`pnpm plugin check` over the whole tree once it returns')
    // A replay of known decisions may be large; judgement stays small.
    expect(flat).toContain('A replay of decisions already made')
    // The hints the rehearsals improvised.
    expect(flat).toContain('`import.meta.env` in a package')
    expect(flat).toContain('without running a script that writes outside its package')
    expect(flat).toContain('`<name>.app.test.ts`')
    expect(flat).toContain('An app-owned plugin package may depend on `@rocketflare/shared`')
  })
})

describe('replant next: what 1.x reads the same but does differently', () => {
  const UI = `import { defineDomainUi } from '@rocketflare/kit-sdk/ui-wiring'
export const crmUi = {
  nav: [
    {
      section: 'Sales',
      action: { label: 'New lead', to: '/leads?new=1' },
      items: [{ to: '/leads', label: 'Leads', badgeKey: 'crm:leads' }],
      rows: { queryKey: ['agent-run', 'crm'], path: '/api/crm/runs' },
    },
    { label: 'Team', items: [], guard: { action: 'read', subject: 'Team' } },
  ],
  navBadges: {
    'crm:leads': { queryKey: ['crm:leads', 'count'], path: '/api/crm/leads/count' },
    'crm:deals': {
      queryKey: ['crm:deals', 'count'],
      path: '/api/crm/deals/count',
      count: (b: unknown) => dealCount.parse(b).count,
    },
    'crm:open': { queryKey: ['crm:deals', 'open'], path: '/api/crm/deals?status=open&pageSize=1' },
    'crm:runs': { queryKey: ['agent-run', 'crm', 'running'], path: '/api/crm/runs?pageSize=1' },
  } as const,
}
`

  it('finds a badge with no count reader, a source under a kit root, and the groups with an action or a section', () => {
    const f = navFindings('packages/plugin-crm/src/ui/index.ts', UI)
    expect(f.badges.map(b => [b.key, b.path])).toEqual([['crm:leads', '/api/crm/leads/count']])
    expect(f.roots.map(r => [r.what, r.root])).toEqual([
      ['nav rows', 'agent-run'],
      ['nav badge crm:runs', 'agent-run'],
    ])
    expect(f.groups).toEqual([{ line: 4, action: true, section: true }])
    // Outside a package the unit is not known: only a root with no unit at all is judged.
    const app = navFindings(
      'apps/web/src/acme/ui/index.ts',
      UI.replace("'crm:deals', 'open'", "'other:deals'")
    )
    expect(app.roots.map(r => r.root)).toEqual(['agent-run', 'agent-run'])

    const items = behaviourItems(['packages/plugin-crm/src/ui/index.ts'], () => UI)
    expect(items.map(i => i.kind)).toEqual([
      'behaviour-nav-badge',
      'behaviour-nav-root',
      'behaviour-nav-root',
      'behaviour-side-nav',
    ])
    expect(items[0].source.description).toContain('`count: body => <the route')
    expect(items[1].source.description).toContain("not the unit's own root ('crm:…')")
    expect(items[3].source.description).toContain('btn-primary')
    expect(items[3].source.description).toContain('side-nav-group-action-and-section')
  })

  it('scans badges and rows held in a variable, by shorthand or by name', () => {
    const shorthand = [
      "const navBadges = { inbox: { path: '/api/inbox/count', queryKey: ['agent-run'] } }",
      "export default defineDomain({ id: 'inbox', navBadges })",
    ].join('\n')
    const f = navFindings('packages/plugin-inbox/src/ui/index.ts', shorthand)
    expect(f.badges.map(b => b.key)).toEqual(['inbox'])
    expect(f.roots.map(r => r.root)).toEqual(['agent-run'])
    const named = [
      "const badges = { inbox: { path: '/api/inbox/count', queryKey: ['inbox:items'] } }",
      "const rows = { queryKey: ['agent-run'], path: '/api/x' }",
      "export default defineDomain({ id: 'inbox', navBadges: badges, nav: { rows } })",
    ].join('\n')
    const g = navFindings('packages/plugin-inbox/src/ui/index.ts', named)
    expect(g.badges.map(b => b.key)).toEqual(['inbox'])
    expect(g.roots.map(r => [r.what, r.root])).toEqual([['nav rows', 'agent-run']])
  })

  it('scans the replanted tree once every step has run, and shows the item with its how', async () => {
    const w = world()
    write(w.wt, 'apps/web/src/acme/ui/index.ts', UI)
    git(w.wt, 'add', '-A')
    git(w.wt, 'commit', '-q', '-m', 'own ui')
    const r = await run(next, [w.wt, '--json'])
    expect(r.code, r.out).toBe(0)
    const state = w.stateOf()
    expect(state.loop.phases.behaviour).toBe('done')
    const kinds = state.items.map((i: Item) => i.kind)
    expect(kinds).toContain('behaviour-nav-badge')
    expect(kinds).toContain('behaviour-side-nav')
    const badge = state.items.find((i: Item) => i.kind === 'behaviour-nav-badge')
    const shown = await run(next, [w.wt, '--id', badge.id])
    expect(shown.out).toContain('Read the route the badge names and its response contract')
  })

  it('notes 1.x’s email-domain fence where the copy refuses `domain_not_allowed` or reads `hd`', () => {
    expect(knownChanges("  | { kind: 'domain_not_allowed' }").map(c => c.id)).toEqual([
      'email-domain-admission',
    ])
    expect(knownChanges('const extra = { hd: domains[0] }')[0].note).toContain(
      'email_domain_not_allowed'
    )
    expect(knownChanges('const x = 1')).toEqual([])
  })
})

describe('replant next: the seam rung', () => {
  it('names brand.AuthFrame, built from public entries, for an edit to the sign-in card', () => {
    const [hint] = seamHints({
      id: 'edited-authcard',
      kind: 'edit-sealed',
      paths: ['apps/web/src/ui/components/AuthCard.tsx'],
      state: 'todo',
      source: {},
    } as Item)
    expect(hint.seam).toBe('brand')
    expect(hint.where).toContain('`brand.AuthFrame`')
    expect(hint.where).toContain('`KitAuthFrame`')
    expect(hint.where).toContain('@rocketflare/kit-ui/hooks/useAppInfo')
  })
})
