/**
 * The conformance rule (`scripts/lib/kit-conformance.mjs`, run by `pnpm kit:boundaries`): over THIS
 * checkout, every declared contract a sealed caller depends on has a marked, run suite or a line in
 * the baseline, which is exactly the failing set; and on fixtures, each way the rule fails.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { kitFile } from '@rocketflare/kit-tools/repository/kit-files'
import { beforeAll, describe, expect, it } from 'vitest'
import { analyse } from '../../../../scripts/lib/kit-boundaries.mjs'
import {
  type Caller,
  CONFORMANCE_BASELINE_FILE,
  type Contract,
  checkConformance,
  declaredContracts,
  deriveCallers,
  findMarkers,
  formatConformanceBaseline,
  type Marker,
  parseConformanceBaseline,
  routeCoverage,
  routeLiterals,
  runConformance,
  scanMarkers,
  updatedBaseline,
} from '../../../../scripts/lib/kit-conformance.mjs'
import type { ContractDeclaration } from '../../../../scripts/lib/kit-conformance-contracts.d.mts'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')
/** A template literal's hole, as a route literal is written. */
const HOLE = ['$', '{}'].join('')

describe('the conformance rule over this checkout', () => {
  let run: ReturnType<typeof runConformance>
  beforeAll(() => {
    run = runConformance(REPO_ROOT, analyse(REPO_ROOT))
  })

  it('has no problem', () => {
    expect(run.problems).toEqual([])
  })

  it('holds the database driver covered, by three suites the driver project runs', () => {
    const row = run.rows.find(r => r.id === 'database:driver')
    expect(row?.status).toBe('covered')
    const suites = run.markers.filter(m => m.id === 'database:driver')
    expect(suites).toHaveLength(3)
    for (const s of suites) {
      expect(s.file).toBe('packages/kit-testkit/src/conformance/database.ts')
      expect(s.runBy.length).toBeGreaterThan(0)
      for (const f of s.runBy) {
        expect(f).toMatch(/^packages\/kit-testkit\/checks\/driver\/.+\.test\.ts$/)
      }
    }
  })

  it('keeps the baseline in its generated form, holding exactly the failing contracts', () => {
    const text = readFileSync(path.join(REPO_ROOT, CONFORMANCE_BASELINE_FILE), 'utf8')
    expect(text).toBe(formatConformanceBaseline(run.failing))
    expect(parseConformanceBaseline(text)).toEqual([...run.failing].sort())
  })

  it('finds no route literal in a sealed client: the CLI and the UI call through contracts', () => {
    expect(run.routes).toEqual([])
  })

  it('finds no path literal in the CLI: every command calls a route through its contract', () => {
    expect(run.routes.filter(r => r.package === 'kit-cli')).toEqual([])
    const viaContract = run.callerNames.get('route:members') ?? []
    expect(viaContract.map(c => c.file)).toContain(kitFile('kit-cli/commands/members'))
  })
})

// ---------------------------------------------------------------- fixtures

const ROOTS = { 'kit-core': [['core/', '']], 'kit-ai': [['ai/', '']], 'kit-ui': [['ui/', '']] }
const FILES = [
  { file: 'core/client.ts', group: 'kit-core', kind: 'package' },
  { file: 'core/testing/fake.ts', group: 'kit-core', kind: 'package' },
  { file: 'ai/search.ts', group: 'kit-ai', kind: 'package' },
  { file: 'ai/types-only.ts', group: 'kit-ai', kind: 'package' },
  { file: 'ai/whole.ts', group: 'kit-ai', kind: 'package' },
  { file: 'ui/useThings.ts', group: 'kit-ui', kind: 'package' },
  { file: 'app/page.ts', group: 'shell', kind: 'shell' },
] as const
const TEXT: Record<string, string> = {
  'core/client.ts': 'export function rows() {}\nexport type Other = 1',
  'core/testing/fake.ts': "import { rows } from '../client'",
  'ai/search.ts': "import { rows } from '../core/client'\nimport { x } from './other'",
  'ai/types-only.ts': "import type { Other } from '../core/client'",
  'ai/whole.ts': "import * as client from '../core/client'",
  'ui/useThings.ts':
    "export const a = () => fetch('/api/things?x=1')\n" +
    `export const b = (id: string) => fetch(\`/api/things/\${id}\`)\n` +
    "export const c = () => fetch('/api/other')",
  'app/page.ts': "import { rows } from '../core/client'",
}
const EDGES = [
  { from: 'core/testing/fake.ts', to: 'core/client.ts' },
  { from: 'ai/search.ts', to: 'core/client.ts' },
  { from: 'ai/types-only.ts', to: 'core/client.ts' },
  { from: 'ai/whole.ts', to: 'core/client.ts' },
  { from: 'app/page.ts', to: 'core/client.ts' },
]
const resolve = (importer: string, specifier: string) =>
  specifier.startsWith('.')
    ? {
        file: `${path.posix.normalize(path.posix.join(path.posix.dirname(importer), specifier))}.ts`,
      }
    : { external: specifier }

function contracts(declaration: Record<string, ContractDeclaration[]>): Contract[] {
  const { contracts: list, problems } = declaredContracts(declaration)
  expect(problems).toEqual([])
  return list
}

const DRIVER: ContractDeclaration = {
  id: 'probe-db',
  what: 'rows read the same',
  offers: [{ module: './client', names: ['rows'] }],
  implementedBy: [{ package: 'kit-core', prefix: './testing/' }],
  callers: ['kit-ai'],
  status: 'declared, suite missing',
}
const THINGS: ContractDeclaration = {
  id: 'route:things',
  what: 'things',
  routes: ['/api/things'],
  callers: ['kit-ui'],
  status: 'declared, suite missing',
}

/** The fixture's `kit-ui` still calls routes by path; the contract-only case is its own test. */
function derive(list: Contract[], edges = EDGES) {
  return deriveCallers(
    list,
    { files: FILES.map(f => ({ ...f, lines: 1 })), edges: edges as never },
    {
      read: f => TEXT[f] ?? '',
      resolve: resolve as never,
      roots: ROOTS as never,
      contractOnlyPackages: [],
    }
  )
}

const marker = (id: string | null, runBy = ['t/x.test.ts']): Marker => ({
  id,
  line: 1,
  file: 'kit/suite.ts',
  runBy,
})

function check(
  list: Contract[],
  {
    markers = [],
    baseline = [],
    committed = [],
    callers,
  }: {
    markers?: Marker[]
    baseline?: string[]
    committed?: { ref: string; lines: string[] }[]
    callers?: Map<string, Caller[]>
  } = {}
) {
  const derived = derive(list)
  return checkConformance({
    contracts: list,
    markers,
    callers: callers ?? derived.callers,
    baseline,
    committed,
  })
}

describe('the callers, derived from imports', () => {
  it('counts a named import and a namespace import, never a type of another name, an implementer or the app', () => {
    const { callers } = derive(contracts({ 'kit-core': [DRIVER] }))
    expect(callers.get('probe-db')?.map(c => c.file)).toEqual(['ai/search.ts', 'ai/whole.ts'])
  })

  it('reads a route literal as a path and assigns it to the contract owning its prefix', () => {
    expect(routeLiterals('x.ts', TEXT['ui/useThings.ts'] ?? '')).toEqual([
      '/api/other',
      '/api/things',
      `/api/things/${HOLE}`,
    ])
    const { callers, routes } = derive(contracts({ 'kit-contracts': [THINGS] }))
    expect(callers.get('route:things')?.map(c => c.file)).toEqual(['ui/useThings.ts'])
    expect(routes.filter(r => !r.owner).map(r => r.path)).toEqual(['/api/other'])
  })

  it('names a module no file of the package holds', () => {
    const list = contracts({ 'kit-core': [{ ...DRIVER, offers: [{ module: './gone' }] }] })
    expect(derive(list).problems).toEqual(['contract probe-db: kit-core has no module ./gone'])
  })
})

describe('the rule, on fixtures', () => {
  const list = contracts({ 'kit-core': [DRIVER] })

  it('fails a contract with a caller and no suite that is not on the baseline', () => {
    expect(check(list).problems).toEqual([
      expect.stringMatching(/^contract probe-db has sealed callers and no conformance suite/),
    ])
    expect(check(list, { baseline: ['probe-db'] }).problems).toEqual([])
  })

  it('fails a suite naming an undeclared contract, a non-literal id, and a suite nothing runs', () => {
    const result = check(list, {
      baseline: ['probe-db'],
      markers: [
        marker('no-such-contract'),
        { ...marker(null), problem: 'the contract id is not a string literal' },
        marker('probe-db', []),
      ],
    })
    expect(result.problems).toEqual([
      expect.stringMatching(/conformance\('no-such-contract'\) names no declared contract/),
      expect.stringMatching(/the contract id is not a string literal/),
      expect.stringMatching(/conformance\('probe-db'\) is never run/),
    ])
  })

  it('accepts a missing suite once the last caller is gone, and then calls its baseline line stale', () => {
    const none = contracts({ 'kit-core': [{ ...DRIVER, callers: [] }] })
    const derived = deriveCallers(
      none,
      { files: FILES.map(f => ({ ...f, lines: 1 })), edges: [] },
      { read: f => TEXT[f] ?? '', resolve: resolve as never, roots: ROOTS as never }
    )
    const ok = checkConformance({
      contracts: none,
      markers: [],
      callers: derived.callers,
      baseline: [],
    })
    expect(ok).toMatchObject({ failing: [], problems: [] })
    const stale = checkConformance({
      contracts: none,
      markers: [],
      callers: derived.callers,
      baseline: ['probe-db'],
    })
    expect(stale.problems).toEqual([
      'baseline line probe-db has no sealed callers now: run `pnpm kit:boundaries --update`',
    ])
  })

  it('calls a baseline line stale once its contract has a suite, or is no longer declared', () => {
    const covered = contracts({ 'kit-core': [{ ...DRIVER, status: 'covered' }] })
    expect(
      check(covered, { markers: [marker('probe-db')], baseline: ['probe-db', 'gone'] }).problems
    ).toEqual([
      'baseline line probe-db has a conformance suite now: run `pnpm kit:boundaries --update`',
      'baseline line gone is no longer declared: run `pnpm kit:boundaries --update`',
    ])
  })

  it('trusts no caller list: one emptied by hand names the packages the imports show', () => {
    const emptied = contracts({ 'kit-core': [{ ...DRIVER, callers: [] }] })
    expect(check(emptied, { baseline: ['probe-db'] }).problems).toEqual([
      'contract probe-db: declared callers [], imports show [kit-ai] — correct its callers',
    ])
  })

  it('trusts no status: covered with no suite, or missing with one', () => {
    const covered = contracts({ 'kit-core': [{ ...DRIVER, status: 'covered' }] })
    expect(check(covered, { baseline: ['probe-db'] }).problems).toEqual([
      "contract probe-db: declared 'covered', the scan finds 'declared, suite missing' — correct its status",
    ])
    expect(check(list, { markers: [marker('probe-db')] }).problems).toEqual([
      "contract probe-db: declared 'declared, suite missing', the scan finds 'covered' — correct its status",
    ])
  })

  it('fails a baseline line its committed version did not hold: the baseline only shrinks', () => {
    const two = contracts({ 'kit-core': [DRIVER], 'kit-contracts': [THINGS] })
    const derived = derive(two)
    const result = checkConformance({
      contracts: two,
      markers: [],
      callers: derived.callers,
      routes: derived.routes,
      baseline: ['probe-db', 'route:things'],
      committed: [{ ref: 'HEAD', lines: ['probe-db'] }],
    })
    expect(result.problems).toEqual([
      `baseline line route:things is not in ${CONFORMANCE_BASELINE_FILE} at HEAD: the baseline only shrinks`,
      expect.stringMatching(
        /ui\/useThings\.ts: calls \/api\/other, which no route contract declares/
      ),
    ])
  })

  it('never adds a line on update, only drops the ones that pass', () => {
    expect(updatedBaseline(['a', 'new'], ['a', 'b'])).toEqual(['a'])
    // A line added by hand since the last commit is dropped, not kept.
    expect(updatedBaseline(['a', 'new'], ['a', 'new'], [{ ref: 'HEAD', lines: ['a'] }])).toEqual([
      'a',
    ])
  })

  it('refuses a duplicated id and an unknown status', () => {
    const { problems } = declaredContracts({
      'kit-core': [DRIVER, { ...DRIVER, status: 'done' as never }],
    })
    expect(problems).toEqual([
      'contract probe-db is declared twice',
      "contract probe-db: status must be 'covered' or 'declared, suite missing'",
    ])
  })
})

describe('route contracts, on fixtures', () => {
  const ROUTED: ContractDeclaration = {
    ...THINGS,
    routes: undefined,
    offers: [{ module: './routes/things' }],
  }
  const suite = (file = 'kit/suite.ts'): Marker => ({ ...marker('route:things'), file })
  const names = (...entries: [string, string[]][]) =>
    new Map([['route:things', entries.map(([file, n]) => ({ file, names: n }))]])

  it('fails a path literal in a package that calls routes only through their contracts', () => {
    const list = contracts({ 'kit-contracts': [THINGS] })
    const derived = deriveCallers(
      list,
      { files: FILES.map(f => ({ ...f, lines: 1 })), edges: [] },
      {
        read: f => TEXT[f] ?? '',
        resolve: resolve as never,
        roots: ROOTS as never,
        contractOnlyPackages: ['kit-ui'],
      }
    )
    const result = checkConformance({
      contracts: list,
      markers: [],
      callers: derived.callers,
      routes: derived.routes,
      baseline: ['route:things'],
    })
    expect(result.problems).toEqual([
      'ui/useThings.ts: calls /api/other by its path; kit-ui calls a route only through its contract (packages/shared/src/routes)',
      'ui/useThings.ts: calls /api/things by its path; kit-ui calls a route only through its contract (packages/shared/src/routes)',
      `ui/useThings.ts: calls /api/things/${HOLE} by its path; kit-ui calls a route only through its contract (packages/shared/src/routes)`,
    ])
  })

  it('covers a route contract only when its suites take every route a caller imports', () => {
    const [c] = contracts({ 'kit-contracts': [ROUTED] })
    const callerNames = names(['ui/a.ts', ['getThing', 'listThings']])
    expect(
      routeCoverage(c as Contract, {
        suites: [suite()],
        callerNames,
        suiteNames: names(['kit/suite.ts', ['listThings']]),
      })
    ).toEqual({ complete: false, uncovered: [{ file: 'ui/a.ts', name: 'getThing' }], literals: 0 })
    expect(
      routeCoverage(c as Contract, {
        suites: [suite()],
        callerNames,
        suiteNames: names(['kit/suite.ts', ['getThing', 'listThings']]),
      })
    ).toEqual({ complete: true, uncovered: [], literals: 0 })
    // A suite file not marked with the id takes nothing for it.
    expect(
      routeCoverage(c as Contract, {
        suites: [suite()],
        callerNames,
        suiteNames: names(['kit/other.ts', ['getThing', 'listThings']]),
      }).complete
    ).toBe(false)
  })

  it('names the route a suite misses, and holds the contract on the baseline until it is taken', () => {
    const list = contracts({ 'kit-contracts': [ROUTED] })
    const result = checkConformance({
      contracts: list,
      markers: [suite()],
      callers: new Map([['route:things', [{ file: 'ui/a.ts', package: 'kit-ui' }]]]),
      callerNames: names(['ui/a.ts', ['getThing']]),
      suiteNames: names(['kit/suite.ts', ['listThings']]),
      baseline: ['route:things'],
    })
    expect(result.failing).toEqual(['route:things'])
    expect(result.problems).toEqual([
      'contract route:things: ui/a.ts calls getThing, which no suite of route:things takes — add its rule to the suite',
    ])
  })

  it('reads a contract whose suites take every import as partial while a caller keeps a literal', () => {
    const list = contracts({ 'kit-contracts': [{ ...THINGS, callers: ['kit-ui'] }] })
    const result = checkConformance({
      contracts: list,
      markers: [suite()],
      callers: new Map([['route:things', [{ file: 'ui/useThings.ts', package: 'kit-ui' }]]]),
      routes: [
        { file: 'ui/useThings.ts', package: 'kit-ui', path: '/api/things', owner: 'route:things' },
      ],
      callerNames: names(),
      suiteNames: names(['kit/suite.ts', ['listThings']]),
      baseline: ['route:things'],
    })
    expect(result.problems).toEqual([])
    expect(result.failing).toEqual(['route:things'])
    expect(result.rows.find(r => r.id === 'route:things')?.partial).toBe(1)
  })
})

describe('the markers, parsed', () => {
  it('reads a literal id, under an alias or a namespace, and never a comment or a string', () => {
    const text = [
      "import { conformance as marked } from '@testkit/conformance'",
      "import * as kit from '@testkit/conformance'",
      "// conformance('in-a-comment', f => f)",
      "/* conformance('in-a-block', f => f) */",
      'const s = "conformance(\'in-a-string\', f => f)"',
      "export const a = conformance('plain', () => 'x', () => {})",
      "export const b = marked('aliased', () => 'x', () => {})",
      "export const c = kit.conformance(`templated`, () => 'x', () => {})",
      "export const d = conformance(ID, () => 'x', () => {})",
    ].join('\n')
    expect(findMarkers('x.ts', text)).toEqual([
      { id: 'plain', line: 6, name: 'a' },
      { id: 'aliased', line: 7, name: 'b' },
      { id: 'templated', line: 8, name: 'c' },
      { id: null, line: 9, name: 'd', problem: 'the contract id is not a string literal' },
    ])
  })

  it('says which test files run a suite module, and that a marked test file runs itself', () => {
    const texts: Record<string, string> = {
      'kit/suite.ts': [
        "export const s = conformance('x', () => 't', () => {})",
        "export const left = conformance('x', () => 't', () => {})",
      ].join('\n'),
      'kit/unused.ts': "export const u = conformance('y', () => 't', () => {})",
      'app/run.test.ts': "import { s } from '../kit/suite'\ns({}) // conformance",
      'app/own.test.ts': "conformance('z', () => 't', () => {})({})",
    }
    const markers = scanMarkers({
      files: Object.keys(texts),
      read: f => texts[f] ?? '',
      resolve: resolve as never,
    })
    // `left` shares its module with a suite that runs, and is still never run itself.
    expect(markers.map(m => [m.id, m.name, m.runBy])).toEqual([
      ['x', 's', ['app/run.test.ts']],
      ['x', 'left', []],
      ['y', 'u', []],
      ['z', undefined, ['app/own.test.ts']],
    ])
  })
})
