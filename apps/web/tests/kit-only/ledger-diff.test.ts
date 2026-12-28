/**
 * The deprecation rule (`scripts/lib/ledger-diff.mjs`):
 * what the ledger records about a deprecation, the diff of this tree's ledger against a released
 * one, the rules a release is held to, and both release scripts end to end on a throwaway kit with
 * a git history of tags.
 *
 * Fixtures only: source compiled in memory for what the hasher records, ledgers written by hand
 * for the rules, and a temporary repository whose `scripts/kit-ledger.mjs` is a stand-in that
 * answers fixed rows (the real generator reads the kit's own packages). The kit's own ledger is
 * checked by `kit.yml`; the rule on the real tree runs in `release-check --unreleased`.
 *
 * The `kit-only` project: no database.
 */
import { execFileSync, spawnSync } from 'node:child_process'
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
import { afterEach, describe, expect, it } from 'vitest'
import { checkUnreleasedExports } from '../../../../packages/kit-tools/bin/release-check.mjs'
import {
  exportDeclarations,
  fragmentProblems,
  noteProblems,
  parseNote,
} from '../../../../packages/kit-tools/src/upgrade/internal/upgrade-lib.mjs'
import {
  checkExports,
  type Declaration,
  deprecationHistory,
  diffJson,
  diffLedgers,
  formatDiff,
  LEDGER_DIR,
  type LiveRow,
  ledgerGate,
  noteExports,
  OLD_LEDGER_DIR,
  readLedgerAt,
  releaseTags,
  removableFrom,
  type StoredRow,
  withExports,
} from '../../../../scripts/lib/ledger-diff.mjs'
import {
  createLedgerHasher,
  createProgram,
  type LedgerRow,
  ledgerRows,
  loadTypeScript,
  renderLedger,
} from '../../../../scripts/lib/ledger-hash.mjs'
import { releaseLedger } from '../../../../scripts/release.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')
/** Where the ledger lives from 1.6.0, and where a release before it kept it. */
const LEDGER = 'packages/kit-tools/ledger'
const OLD_LEDGER = 'docs/ledger'
const FX = path.join(REPO_ROOT, 'apps/web/tests/kit-only/__ledger_diff_fixture__')
const ts = loadTypeScript()
const LIB_CACHE = new Map()

// ---- the hasher over fixture source --------------------------------------------------------------

type Files = Record<string, string>
interface Entry {
  file: string
  subpath?: string
  tier?: 'public' | 'kit-internal'
}

function rows(files: Files, entries: Entry[] = [{ file: 'api.ts' }]): LedgerRow[] {
  const memory = Object.fromEntries(Object.entries(files).map(([f, t]) => [path.join(FX, f), t]))
  const program = createProgram(ts, { files: memory, repoRoot: REPO_ROOT, cache: LIB_CACHE })
  const hasher = createLedgerHasher(ts, program, { repoRoot: REPO_ROOT })
  return ledgerRows(
    hasher,
    entries.map(e => ({
      pkg: 'kit-fx',
      subpath: e.subpath ?? `./${e.file.replace(/\.ts$/, '')}`,
      file: path.join(FX, e.file),
      tier: e.tier ?? ('public' as const),
    }))
  )
}

const row = (list: LedgerRow[], name: string) => {
  const hit = list.find(r => r.name === name)
  if (!hit) throw new Error(`no row ${name}`)
  expect(hit.fallbacks).toEqual([])
  return hit
}

/** What a ledger file holds of each row (`renderLedger`'s fields), keyed. */
const stored = (list: readonly LedgerRow[]): Map<string, StoredRow> =>
  new Map(
    Object.entries(JSON.parse(renderLedger('kit-fx', list)).rows as Record<string, StoredRow>)
  )

describe('what the ledger records about a deprecation', () => {
  it('a row: `use` from a tag that opens with `Use X.`, none from any other text, never `since`', () => {
    const list = rows({
      'api.ts': `
        /** @deprecated Use \`next\`. Kept since 0.40.0 for old callers. */
        export const old = 1
        /** @deprecated Use {@link next}. */
        export const linked = 1
        /** @deprecated No replacement: toasts are for errors only, use the UI. */
        export const gone = 1
        export const next = 2
      `,
    })
    expect(row(list, 'old').deprecated).toEqual({ use: 'next' })
    expect(row(list, 'linked').deprecated).toEqual({ use: 'next' })
    // "use the UI" later in the text names no replacement: only the opening counts.
    expect(row(list, 'gone').deprecated).toEqual({ use: null })
    expect(row(list, 'next').deprecated).toBeNull()
  })

  it('an export statement naming several names deprecates none of them; one name each does', () => {
    const files = (statements: string) => ({
      'impl.ts': 'export function runCron(cron: string): string[] { return [cron] }',
      'api.ts': statements,
    })
    const multi = rows(
      files(
        "/** @deprecated Use `runCron`. */\nexport { runCron, runCron as dispatchScheduled } from './impl'"
      )
    )
    expect(row(multi, 'dispatchScheduled').deprecated).toBeNull()
    const split = rows(
      files(
        "export { runCron } from './impl'\n/** @deprecated Use `runCron`. */\nexport { runCron as dispatchScheduled } from './impl'"
      )
    )
    expect(row(split, 'dispatchScheduled').deprecated).toEqual({ use: 'runCron' })
    expect(row(split, 'runCron').deprecated).toBeNull()
    // Splitting the statement changes no hash.
    expect(row(split, 'dispatchScheduled').hash).toBe(row(multi, 'dispatchScheduled').hash)
  })

  it('members: an interface, a type built from an intersection, an object of functions, an overload', () => {
    const list = rows({
      'api.ts': `
        export interface Plugin {
          tools?: () => string[]
          /** @deprecated Use \`tools\`. */
          agentTools?: () => string[]
          /** @deprecated No replacement: an upload target instead. */
          uploadPaths?: readonly string[]
        }
        interface Core { platform: string; units: string[]; db: string }
        export type ToolContext = Omit<Core, 'platform'> & {
          /** @deprecated No replacement: optional only so a hand-built context compiles. */
          platform?: Core['platform']
        }
        function upload(target: string, file: Blob): Promise<void>
        /** @deprecated Use \`api.upload\` with a target. */
        function upload(url: string, form: FormData): Promise<void>
        function upload(a: string, b: Blob | FormData): Promise<void> { return Promise.resolve(void [a, b]) }
        /** @deprecated Use \`api.upload\` with a target. */
        function postForm(url: string, form: FormData): Promise<void> { return upload(url, form) }
        function get(url: string): Promise<string> { return Promise.resolve(url) }
        export const api = { get, upload, postForm }
      `,
    })
    expect(row(list, 'Plugin').deprecatedMembers).toEqual([
      { member: 'agentTools', use: 'tools' },
      { member: 'uploadPaths', use: null },
    ])
    expect(row(list, 'ToolContext').deprecatedMembers).toEqual([{ member: 'platform', use: null }])
    expect(row(list, 'api').deprecatedMembers).toEqual([
      { member: 'postForm', use: 'api.upload' },
      { member: 'upload', use: 'api.upload', overload: true },
    ])
  })

  it('a deprecation is JSDoc: adding one moves no hash, only `deprecated` and `deprecatedMembers`', () => {
    const source = (tag: string) => `
      export interface Plugin {
        tools?: () => string[]
        ${tag}
        agentTools?: () => string[]
      }
      ${tag} export const old = 1
    `
    const before = rows({ 'api.ts': source('') })
    const after = rows({ 'api.ts': source('/** @deprecated Use `tools`. */') })
    for (const name of ['Plugin', 'old']) {
      expect(row(after, name).hash).toBe(row(before, name).hash)
    }
    const diff = diffLedgers(stored(before), after)
    expect(diff.changes).toEqual([])
    expect(diff.deprecations.map(d => `${d.key}${d.member ? `.${d.member}` : ''}`)).toEqual([
      'kit-fx/./api#Plugin.agentTools',
      'kit-fx/./api#old',
    ])
  })

  it('renders `deprecatedMembers` in the file, after `deprecated`', () => {
    const list = rows({
      'api.ts': 'export interface P {\n  /** @deprecated Use `b`. */\n  a?: 1\n  b?: 1\n}',
    })
    expect(renderLedger('kit-fx', list)).toContain(
      '"refs": [], "deprecatedMembers": [{"member":"a","use":"b"}] }'
    )
  })
})

// ---- the refs, through origins ------------------------------------------------------------------

const TWO_USERS = (accountsUser: string) => ({
  'auth/user.ts': 'export interface User { id: string; email: string }',
  'accounts/user.ts': `export interface User { ${accountsUser} }`,
  'auth.ts':
    "export type { User } from './auth/user'\nimport type { User } from './auth/user'\nexport function whoami(u: User): string { return u.id }",
  'accounts.ts':
    "export type { User } from './accounts/user'\nimport type { User } from './accounts/user'\nexport function owner(u: User): string { return String(u) }\nexport function owners(u: User[]): number { return u.length }",
})
const USER_ENTRIES: Entry[] = [{ file: 'auth.ts' }, { file: 'accounts.ts' }]

describe('a changed type is reported once, at its origin, with the rows that name it', () => {
  it('two types named User: a change to one is never a change to the other', () => {
    const before = rows(TWO_USERS('id: number'), USER_ENTRIES)
    const after = rows(TWO_USERS('id: number; name?: string'), USER_ENTRIES)
    const diff = diffLedgers(stored(before), after)
    expect(diff.changes.map(c => [c.kind, c.key])).toEqual([['changed', 'kit-fx/./accounts#User']])
    const [user] = diff.changes
    // `owner` and `owners` name accounts' User; `whoami` names auth's, which did not change.
    expect(user?.namedBy).toBe(2)
    expect(row(after, 'whoami').refs).toEqual(['User'])
    expect(row(after, 'whoami').refOrigins.User).toEqual([
      'apps/web/tests/kit-only/__ledger_diff_fixture__/auth/user.ts#User',
    ])
  })

  it('a changed row lists which of its refs changed, resolved through the origin', () => {
    const before = rows(TWO_USERS('id: number'), USER_ENTRIES)
    const edit = (owner: string) => ({
      ...TWO_USERS('id: number; name?: string'),
      // `whoami` changes too, and names the OTHER User, which did not.
      'auth.ts':
        "export type { User } from './auth/user'\nimport type { User } from './auth/user'\nexport function whoami(u: User): string | null { return u.id }",
      'accounts.ts': `export type { User } from './accounts/user'\nimport type { User } from './accounts/user'\nexport function owner(u: User${owner}): string { return String(u) }\nexport function owners(u: User[]): number { return u.length }`,
    })
    const after = rows(edit(' | null'), USER_ENTRIES)
    const diff = diffLedgers(stored(before), after)
    expect(diff.changes.find(c => c.key === 'kit-fx/./auth#whoami')?.refsChanged).toEqual([])
    const owner = diff.changes.find(c => c.key === 'kit-fx/./accounts#owner')
    expect(owner?.refsChanged).toEqual([
      {
        name: 'User',
        origin: 'apps/web/tests/kit-only/__ledger_diff_fixture__/accounts/user.ts#User',
        key: 'kit-fx/./accounts#User',
      },
    ])
    expect(formatDiff(diff, { ref: '1.0.0' })).toContain(
      'kit-fx/./accounts#owner  through User (kit-fx/./accounts#User)'
    )
  })

  it('one declaration under two entries: the second key is `sameAs` the first, one change', () => {
    const files = (body: string) => ({
      'lib/options.ts': `export interface Options { ${body} }`,
      'a.ts': "export type { Options } from './lib/options'",
      'b.ts': "export type { Options } from './lib/options'",
    })
    const entries = [{ file: 'a.ts' }, { file: 'b.ts' }]
    const diff = diffLedgers(
      stored(rows(files('a: string'), entries)),
      rows(files('a: string; b?: number'), entries)
    )
    expect(diff.changes.map(c => [c.key, c.sameAs ?? null])).toEqual([
      ['kit-fx/./a#Options', null],
      ['kit-fx/./b#Options', 'kit-fx/./a#Options'],
    ])
  })

  it('a file moved within its package, its subpath kept: no difference at all', () => {
    const lib = 'export interface Options { maxTurns?: number }'
    const api = (from: string) =>
      `import type { Options } from '${from}'\nexport type { Options }\nexport function run(o: Options): number { return o.maxTurns ?? 0 }`
    const before = rows({ 'chat.ts': api('./lib/options'), 'lib/options.ts': lib }, [
      { file: 'chat.ts', subpath: './chat' },
    ])
    const after = rows({ 'deep/moved/chat.ts': api('../../lib/options'), 'lib/options.ts': lib }, [
      { file: 'deep/moved/chat.ts', subpath: './chat' },
    ])
    expect(diffLedgers(stored(before), after)).toEqual({ changes: [], deprecations: [] })
  })
})

// ---- the rules, on ledgers written by hand ------------------------------------------------------

const live = (key: string, over: Partial<LiveRow> & { origin?: string | null } = {}): LiveRow => ({
  key,
  pkg: key.slice(0, key.indexOf('/')),
  kind: 'function',
  tier: 'public',
  hash: 'h1',
  refs: [],
  origin: `src/${key.split('#')[1]}.ts#${key.split('#')[1]}`,
  refOrigins: {},
  deprecated: null,
  deprecatedMembers: null,
  ...over,
})
const storedOf = (r: LiveRow, over: Partial<StoredRow> = {}): StoredRow => ({
  kind: r.kind,
  tier: r.tier,
  hash: r.hash,
  refs: r.refs,
  ...(r.deprecated ? { deprecated: r.deprecated } : {}),
  ...(r.deprecatedMembers ? { deprecatedMembers: r.deprecatedMembers } : {}),
  ...over,
})
const A = 'kit-fx/./a#alpha'
const B = 'kit-fx/./a#beta'
const decl = (row: string, change: string, extra: Partial<Declaration> = {}): Declaration => ({
  row,
  change,
  file: 'docs/upgrades/unreleased/x.md',
  ...extra,
})

/** The rule over a before and an after, at release `nextVersion` (null: a pull request). */
function judge({
  before,
  after,
  declarations = [],
  nextVersion = null as string | null,
  since = (_key: string, _member?: string) => '1.2.0' as string | null,
}: {
  before: [string, StoredRow][]
  after: LiveRow[]
  declarations?: Declaration[]
  nextVersion?: string | null
  since?: (key: string, member?: string) => string | null
}) {
  const diff = diffLedgers(new Map(before), after)
  return {
    diff,
    ...checkExports({
      diff,
      declarations,
      sinceOf: since,
      ref: '1.2.0',
      refVersion: '1.2.0',
      nextVersion,
    }),
  }
}

describe('the rules a release is held to', () => {
  const alpha = live(A)
  const changed = live(A, { hash: 'h2' })
  const deprecated = live(A, { deprecated: { use: 'beta' } })

  it('an added public row is free', () => {
    const r = judge({ before: [], after: [alpha] })
    expect(r.diff.changes.map(c => c.kind)).toEqual(['added'])
    expect(r.problems).toEqual([])
  })

  it('an added or newly deprecated public row needs a minor: a patch is refused, naming the rows', () => {
    const before: [string, StoredRow][] = [[A, storedOf(alpha)]]
    const added = { before, after: [alpha, live(B)] }
    expect(judge({ ...added, nextVersion: '1.2.1' }).problems).toEqual([
      `1.2.1 is a patch release, but it adds 1 public export(s): ${B} since 1.2.0: a release that adds to the public surface or deprecates part of it is a minor — release 1.3.0 (or later) instead`,
    ])
    expect(judge({ ...added, nextVersion: '1.3.0' }).problems).toEqual([])
    expect(judge({ ...added, nextVersion: '2.0.0' }).problems).toEqual([])
    expect(judge(added).notes).toContain(
      `this adds 1 public export(s): ${B} since 1.2.0, so the release that ships it must be 1.3.0 or later`
    )
    const deprecating = { before, after: [deprecated] }
    expect(judge({ ...deprecating, nextVersion: '1.2.1' }).problems).toEqual([
      expect.stringMatching(/^1\.2\.1 is a patch release, but it deprecates 1 public export\(s\)/),
    ])
    // A kit-internal addition is no promise: a patch may carry it.
    const internal = { before, after: [alpha, live(B, { tier: 'kit-internal' })] }
    expect(judge({ ...internal, nextVersion: '1.2.1' }).problems).toEqual([])
  })

  it('a public hash change fails undeclared, passes declared compatible', () => {
    const before: [string, StoredRow][] = [[A, storedOf(alpha)]]
    expect(judge({ before, after: [changed] }).problems).toEqual([
      expect.stringMatching(
        /kit-fx\/\.\/a#alpha changed shape since 1\.2\.0, and no fragment declares it/
      ),
    ])
    expect(
      judge({ before, after: [changed], declarations: [decl(A, 'compatible')] }).problems
    ).toEqual([])
  })

  it('a breaking change fails unless the row was deprecated in the released ledger', () => {
    const declarations = [decl(A, 'breaking')]
    const notDeprecated = judge({ before: [[A, storedOf(alpha)]], after: [changed], declarations })
    expect(notDeprecated.problems).toEqual([
      expect.stringMatching(
        /changed incompatibly but was not deprecated in the released ledger at 1\.2\.0/
      ),
    ])
    const ok = judge({
      before: [[A, storedOf(deprecated)]],
      after: [live(A, { hash: 'h2', deprecated: { use: 'beta' } })],
      declarations,
      nextVersion: '1.3.0',
    })
    expect(ok.problems).toEqual([])
  })

  it('a removal fails undeclared, fails declared when never deprecated, passes after a deprecation', () => {
    expect(judge({ before: [[A, storedOf(alpha)]], after: [] }).problems).toEqual([
      expect.stringMatching(
        /kit-fx\/\.\/a#alpha removed since 1\.2\.0, and no fragment declares it.*change: removed/
      ),
    ])
    expect(
      judge({ before: [[A, storedOf(alpha)]], after: [], declarations: [decl(A, 'removed')] })
        .problems
    ).toEqual([expect.stringMatching(/is removed but was not deprecated in the released ledger/)])
    expect(
      judge({
        before: [[A, storedOf(deprecated)]],
        after: [],
        declarations: [decl(A, 'removed')],
        nextVersion: '1.3.0',
      }).problems
    ).toEqual([])
  })

  it('the age: deprecated in 1.2.0 may go in 1.3.0, not in 1.2.1; a pull request is told when', () => {
    const base = {
      before: [[A, storedOf(deprecated)]] as [string, StoredRow][],
      after: [],
      declarations: [decl(A, 'removed')],
    }
    expect(judge({ ...base, nextVersion: '1.2.1' }).problems).toEqual([
      'kit-fx/./a#alpha is deprecated since 1.2.0: its removal may ship from 1.3.0, not in 1.2.1',
    ])
    expect(judge({ ...base, nextVersion: '1.3.0' }).problems).toEqual([])
    const pr = judge(base)
    expect(pr.problems).toEqual([])
    expect(pr.notes).toContain(
      'kit-fx/./a#alpha: deprecated since 1.2.0, so the release that ships this must be 1.3.0 or later'
    )
    // Deprecated in 1.1.0 and still in 1.2.0: removable in a 1.2.x patch.
    expect(judge({ ...base, nextVersion: '1.2.1', since: () => '1.1.0' }).problems).toEqual([])
    expect(removableFrom('1.9.4')).toBe('1.10.0')
  })

  it('a major release lifts the age, never the declaration', () => {
    const before: [string, StoredRow][] = [[A, storedOf(alpha)]]
    expect(
      judge({ before, after: [], declarations: [decl(A, 'removed')], nextVersion: '2.0.0' })
        .problems
    ).toEqual([])
    expect(judge({ before, after: [], nextVersion: '2.0.0' }).problems).toHaveLength(1)
  })

  it('public → kit-internal is a removal; kit-internal → public an addition', () => {
    const toInternal = judge({
      before: [[A, storedOf(alpha)]],
      after: [live(A, { tier: 'kit-internal' })],
    })
    expect(toInternal.diff.changes).toMatchObject([
      { kind: 'removed', via: 'tier', tier: 'public' },
    ])
    expect(toInternal.problems).toEqual([
      expect.stringMatching(/moved to kit-internal since 1\.2\.0/),
    ])
    const toPublic = judge({
      before: [[A, storedOf(live(A, { tier: 'kit-internal' }))]],
      after: [live(A, { hash: 'h2' })],
    })
    expect(toPublic.diff.changes).toMatchObject([{ kind: 'added', via: 'tier', tier: 'public' }])
    expect(toPublic.problems).toEqual([])
  })

  it('kit-internal rows are free, and listed', () => {
    const internal = live(A, { tier: 'kit-internal' })
    const r = judge({
      before: [
        [A, storedOf(internal)],
        [B, storedOf(live(B, { tier: 'kit-internal' }))],
      ],
      after: [live(A, { tier: 'kit-internal', hash: 'h2' })],
    })
    expect(r.diff.changes.map(c => [c.kind, c.tier])).toEqual([
      ['changed', 'kit-internal'],
      ['removed', 'kit-internal'],
    ])
    expect(r.problems).toEqual([])
    expect(r.notes).toContain('2 kit-internal row(s) changed: no promise, listed only')
  })

  it('a declaration must name a row that changed, the way it changed', () => {
    const before: [string, StoredRow][] = [
      [A, storedOf(alpha)],
      [B, storedOf(live(B, { deprecated: { use: null } }))],
    ]
    const r = judge({
      before,
      after: [changed, live('kit-fx/./a#gamma')],
      declarations: [
        decl(A, 'removed'),
        decl(B, 'compatible'),
        decl('kit-fx/./a#gamma', 'compatible'),
        decl('kit-fx/./a#nothere', 'compatible'),
      ],
    })
    expect(r.problems).toEqual([
      expect.stringMatching(
        /names kit-fx\/\.\/a#alpha as 'removed', but it was changed, not removed/
      ),
      expect.stringMatching(
        /names kit-fx\/\.\/a#beta as 'compatible', but it was removed.*say 'removed'/
      ),
      expect.stringMatching(/names kit-fx\/\.\/a#gamma, which is new since 1\.2\.0/),
      expect.stringMatching(/names kit-fx\/\.\/a#nothere, which did not change since 1\.2\.0/),
      expect.stringMatching(
        /kit-fx\/\.\/a#alpha changed shape since 1\.2\.0, and no fragment declares it/
      ),
      expect.stringMatching(
        /kit-fx\/\.\/a#beta removed since 1\.2\.0, and no fragment declares it/
      ),
    ])
  })

  it('a declaration on one key covers the same declaration under another key', () => {
    const origin = 'src/options.ts#Options'
    const r = judge({
      before: [
        [A, storedOf(live(A, { origin }))],
        [B, storedOf(live(B, { origin }))],
      ],
      after: [live(A, { origin, hash: 'h2' }), live(B, { origin, hash: 'h2' })],
      declarations: [decl(B, 'compatible')],
    })
    expect(r.problems).toEqual([])
  })

  it('a member: breaking with `member` needs that member deprecated, not the row', () => {
    const withMember = live(A, {
      kind: 'interface',
      deprecatedMembers: [{ member: 'agentTools', use: 'tools' }],
    })
    const before: [string, StoredRow][] = [[A, storedOf(withMember)]]
    const after = [live(A, { kind: 'interface', hash: 'h2' })]
    expect(
      judge({
        before,
        after,
        declarations: [decl(A, 'breaking', { member: 'agentTools' })],
        nextVersion: '1.3.0',
      }).problems
    ).toEqual([])
    expect(
      judge({ before, after, declarations: [decl(A, 'breaking', { member: 'uploadPaths' })] })
        .problems
    ).toEqual([
      expect.stringMatching(
        /alpha member uploadPaths is changed incompatibly but was not deprecated/
      ),
    ])
  })

  it('the JSON names every change by package, with its refs and the deprecations', () => {
    const r = judge({
      before: [[A, storedOf(alpha)]],
      after: [changed, live(B, { deprecated: { use: 'alpha' } })],
    })
    expect(diffJson(r.diff, { ref: '1.2.0' })).toEqual({
      ref: '1.2.0',
      packages: {
        'kit-fx': {
          added: [
            {
              key: B,
              tier: 'public',
              before: null,
              after: { tier: 'public', hash: 'h1', deprecated: { use: 'alpha' } },
            },
          ],
          removed: [],
          changed: [
            {
              key: A,
              tier: 'public',
              before: { tier: 'public', hash: 'h1' },
              after: { tier: 'public', hash: 'h2' },
              sameAs: null,
              refsChanged: [],
              namedBy: 0,
            },
          ],
          deprecated: [{ key: B, tier: 'public', use: 'alpha' }],
        },
      },
    })
  })
})

// ---- the fragment's `exports` --------------------------------------------------------------------

const fragment = (front: string) =>
  `---\nbreaking: false\nmigrations: []\nareas: [api]\ntouches_surfaces: []\nrequires_surfaces: []\nmanual: false\n${front}---\n\n## What changed\n\nA summary sentence.\n\n## How to apply\n\n- Do it.\n\n## Conflicts to expect\n\nNone.\n\n## Verify\n\n- \`pnpm gate\` passes.\n`

describe('the `exports` front-matter key', () => {
  it('parses a list of maps, and a fragment with one is well formed', () => {
    const text = fragment(
      'exports:\n  - row: kit-sdk/./ai#AgentToolContext\n    change: compatible\n  - row: kit-ui/./lib/api-client#api\n    change: compatible\n'
    )
    expect(parseNote(text)?.data.exports).toEqual([
      { row: 'kit-sdk/./ai#AgentToolContext', change: 'compatible' },
      { row: 'kit-ui/./lib/api-client#api', change: 'compatible' },
    ])
    expect(fragmentProblems(text, { file: 'x.md' })).toEqual([])
    expect(exportDeclarations([{ name: 'x.md', text }])).toEqual([
      { row: 'kit-sdk/./ai#AgentToolContext', change: 'compatible', file: 'x.md' },
      { row: 'kit-ui/./lib/api-client#api', change: 'compatible', file: 'x.md' },
    ])
  })

  it('refuses a change outside the closed set, a malformed row, a stray key and a member on compatible', () => {
    const text = fragment(
      'exports:\n  - row: kit-sdk/ai#X\n    change: tweaked\n  - row: kit-sdk/./ai#Y\n    change: compatible\n    member: platform\n    note: hi\n  - just-a-string\n'
    )
    const problems = fragmentProblems(text, { file: 'x.md' })
    expect(problems).toEqual(
      expect.arrayContaining([
        "x.md: exports[0].row is 'kit-sdk/ai#X', expected a ledger key: <package>/<subpath>#<name>",
        "x.md: exports[0].change is 'tweaked', expected one of compatible, breaking, removed",
        "x.md: exports[1] has 'note', which is not one of row, change, member, use",
        "x.md: exports[1] names a member, which only a 'breaking' change carries",
        'x.md: exports[2] must be a map: `- row: <package>/<subpath>#<name>` then `change: …`',
      ])
    )
  })

  it('a breaking or removed entry needs breaking: true; `added` and `deprecated` are the release’s', () => {
    const removed = fragment('exports:\n  - row: kit-sdk/./ai#X\n    change: removed\n')
    expect(fragmentProblems(removed, { file: 'x.md' })).toContain(
      "x.md: exports declares a 'breaking' or 'removed' change, so breaking must be true"
    )
    expect(
      fragmentProblems(removed.replace('breaking: false', 'breaking: true'), { file: 'x.md' })
    ).toEqual([])
    expect(
      fragmentProblems(fragment('exports:\n  - row: kit-sdk/./ai#X\n    change: added\n'), {
        file: 'x.md',
      })
    ).toContain("x.md: exports[0].change is 'added', expected one of compatible, breaking, removed")
  })

  it('every pending fragment on the branch is still well formed, with or without the key', () => {
    // They predate `exports`: before the first ledgered release the rule asks nothing of them.
    const dir = 'docs/upgrades/unreleased'
    // Read from disk, not the index: `kit:release` deletes the fragments it folds before the commit.
    const names = readdirSync(path.join(REPO_ROOT, dir))
      .filter(f => f.endsWith('.md') && f !== 'README.md')
      .map(f => `${dir}/${f}`)
    for (const f of names) {
      const text = readFileSync(path.join(REPO_ROOT, f), 'utf8')
      expect(
        fragmentProblems(text, { file: f }).filter(p => p.includes('exports')),
        f
      ).toEqual([])
    }
  })
})

describe('what the release note carries', () => {
  const NOTE = `---\nversion: 1.3.0\nprevious: 1.2.0\ndate: 2026-12-02\nbreaking: false\nmigrations: []\nareas: [api]\ntouches_surfaces: []\nrequires_surfaces: []\nmanual: false\n---\n\n## What changed\n\nA summary sentence.\n\n## How to apply\n\n1. Do it.\n\n## Conflicts to expect\n\nNone.\n\n## Verify\n\n1. \`pnpm gate\` passes.\n`

  it('an `exports` list (declared, deprecated; public only), the additions summed, and a table ending What changed', () => {
    const diff = diffLedgers(new Map([[A, storedOf(live(A))]]), [
      live(A, { hash: 'h2' }),
      live(B, { deprecated: { use: 'alpha' } }),
      live('kit-fx/./a#inner', { tier: 'kit-internal' }),
    ])
    const exp = noteExports({ diff, declarations: [decl(A, 'compatible')] })
    expect(exp).toEqual({
      entries: [
        { row: A, change: 'compatible' },
        { row: B, change: 'deprecated', use: 'alpha' },
      ],
      added: [{ scope: 'kit-fx/./a', count: 1 }],
      internal: ['kit-fx/./a#inner (added)'],
    })
    const note = withExports(NOTE, exp)
    expect(noteProblems(note, { version: '1.3.0' })).toEqual([])
    expect(parseNote(note)?.data.exports).toEqual(exp.entries)
    expect(note).toContain(
      `A summary sentence.\n\n| Export | Change | Replacement |\n|---|---|---|\n| \`${A}\` | compatible |  |\n| \`${B}\` | deprecated | \`alpha\` |\n\n1 public export added: an addition asks nothing of an app; the ledger lists each.\n1 kit-internal row changed (no promise).\n\n## How to apply`
    )
  })

  it('counts the additions in one sentence, naming a new package; no table without a change to look at', () => {
    const diff = diffLedgers(new Map([[A, storedOf(live(A))]]), [
      live(A),
      live(B),
      live('kit-fx/./b#one'),
      live('kit-fx/./b#two'),
      live('kit-new/./x#one'),
      live('kit-new/./y#two'),
    ])
    const exp = noteExports({ diff, declarations: [] })
    expect(exp.entries).toEqual([])
    expect(exp.added).toEqual([
      { scope: 'kit-fx/./a', count: 1 },
      { scope: 'kit-fx/./b', count: 2 },
      { scope: 'kit-new', count: 2, newPackage: true },
    ])
    const note = withExports(NOTE, exp)
    expect(noteProblems(note, { version: '1.3.0' })).toEqual([])
    expect(parseNote(note)?.data.exports).toBeUndefined()
    expect(note).toContain(
      '5 public exports added (new package: `kit-new`): an addition asks nothing of an app; the ledger lists each.'
    )
    expect(note).not.toContain('| Export |')
  })

  it('nothing to say: the note is byte for byte what it was', () => {
    expect(withExports(NOTE, { entries: [], internal: [] })).toBe(NOTE)
  })
})

// ---- the released ledgers, from git -------------------------------------------------------------

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})
function put(dir: string, rel: string, text: string) {
  mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
  writeFileSync(path.join(dir, rel), text)
}
const ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 't',
  GIT_AUTHOR_EMAIL: 't@example.com',
  GIT_COMMITTER_NAME: 't',
  GIT_COMMITTER_EMAIL: 't@example.com',
  // The person's own config (signed tags, hooks) must not reach a throwaway repository.
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
}
const ledgerFile = (list: LiveRow[]) => renderLedger('kit-fx', list as unknown as LedgerRow[])

/** The rows the stand-in generator answers: written to a file it reads, so a test can change them. */
const GENERATOR = `import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export function generate() {
  const rows = JSON.parse(readFileSync(path.join(ROOT, 'fixture-rows.json'), 'utf8'))
  return { rows, timings: [], packages: ['kit-fx'] }
}
export function render({ rows }) {
  return [['packages/kit-tools/ledger/kit-fx.json', JSON.parse(readFileSync(path.join(ROOT, 'fixture-render.json'), 'utf8'))]]
}
`

/**
 * A kit with tags: 0.9.0 (no ledger), 1.0.0 (alpha and beta public), 1.1.0 and 1.1.1 (alpha
 * deprecated), each with its porting note; the generator stand-in answers `now`. 1.0.0 and 1.1.0
 * keep the ledger where a release before 1.6.0 did (`docs/ledger/`); 1.1.1 moves it into
 * kit-tools (`LEDGER`), so a reader of the older tags reads the old place.
 */
function history(now: LiveRow[]) {
  const dir = mkdtempSync(path.join(tmpdir(), 'ledger-diff-'))
  dirs.push(dir)
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: dir, env: ENV, encoding: 'utf8' })
  const note = (version: string, previous: string | null) =>
    fragment('').replace(
      '---\nbreaking',
      `---\nversion: ${version}\nprevious: ${previous}\ndate: 2026-12-01\nbreaking`
    )
  put(dir, 'package.json', `${JSON.stringify({ name: 'kit', version: '0.9.0' }, null, 2)}\n`)
  // The package the ledger lives in from 1.6.0 (a release manifest lists it).
  put(
    dir,
    'packages/kit-tools/package.json',
    `${JSON.stringify({ name: '@rocketflare/kit-tools', version: '0.9.0' }, null, 2)}\n`
  )
  put(
    dir,
    '.rocketflare.json',
    `${JSON.stringify({ app: null, kit: { version: '0.9.0' }, surfaces: [], defaultPlugins: [] }, null, 2)}\n`
  )
  put(dir, 'CHANGELOG.md', '# Changelog\n')
  put(dir, 'docs/upgrades/0.9.0.md', note('0.9.0', null))
  put(dir, 'docs/upgrades/unreleased/README.md', '# Fragments\n')
  put(dir, 'docs/upgrades/unreleased.md', '---\nversion: unreleased\n---\n\n_Nothing yet._\n')
  git('init', '-q')
  git('add', '-A')
  git('commit', '-q', '-m', '0.9.0')
  git('tag', '0.9.0')
  const alpha = live(A)
  const beta = live(B)
  const deprecatedAlpha = live(A, { deprecated: { use: 'beta' } })
  for (const [version, list, prev] of [
    ['1.0.0', [alpha, beta], '0.9.0'],
    ['1.1.0', [deprecatedAlpha, beta], '1.0.0'],
    ['1.1.1', [deprecatedAlpha, beta], '1.1.0'],
  ] as const) {
    if (version === '1.1.1') rmSync(path.join(dir, OLD_LEDGER), { recursive: true })
    put(dir, `${version === '1.1.1' ? LEDGER : OLD_LEDGER}/kit-fx.json`, ledgerFile([...list]))
    put(dir, `docs/upgrades/${version}.md`, note(version, prev))
    git('add', '-A')
    git('commit', '-q', '-m', version)
    git('tag', version)
  }
  // The stand-ins: the generator answers `now`, and a release's freshness check reads its render.
  put(dir, 'scripts/kit-ledger.mjs', GENERATOR)
  put(dir, 'fixture-rows.json', JSON.stringify(now))
  put(
    dir,
    'fixture-render.json',
    JSON.stringify(readFileSync(path.join(dir, LEDGER, 'kit-fx.json'), 'utf8'))
  )
  put(
    dir,
    'scripts/lib/ledger-diff.mjs',
    `export * from ${JSON.stringify(path.join(REPO_ROOT, 'scripts/lib/ledger-diff.mjs'))}\n`
  )
  put(
    dir,
    'scripts/lib/ledger-hash.mjs',
    `export * from ${JSON.stringify(path.join(REPO_ROOT, 'scripts/lib/ledger-hash.mjs'))}\n`
  )
  git('add', '-A')
  git('commit', '-q', '-m', 'work')
  return { dir, git }
}

describe('released ledgers are the files at the tag', () => {
  it('a tag before the first ledger has none; a ledgered tag has its rows; a missing tag throws', () => {
    const { dir } = history([live(A), live(B)])
    expect(releaseTags(dir)).toEqual(['0.9.0', '1.0.0', '1.1.0', '1.1.1'])
    expect(readLedgerAt(dir, '0.9.0')).toBeNull()
    expect(readLedgerAt(dir, '1.1.1')?.get(A)?.deprecated).toEqual({ use: 'beta' })
    expect(readLedgerAt(dir, '1.0.0')?.get(A)?.deprecated).toBeUndefined()
    expect(() => readLedgerAt(dir, '7.7.7')).toThrow(/7\.7\.7 does not resolve here/)
  })

  it('reads a tag from before 1.6.0 in docs/ledger/, and a later one in kit-tools', () => {
    const { dir } = history([])
    const at = (ref: string, rel: string) =>
      execFileSync('git', ['ls-tree', '--name-only', ref, `${rel}/`], {
        cwd: dir,
        encoding: 'utf8',
      })
    expect(at('1.1.0', OLD_LEDGER)).toContain('kit-fx.json')
    expect(at('1.1.0', LEDGER)).toBe('')
    expect(at('1.1.1', OLD_LEDGER)).toBe('')
    expect(LEDGER_DIR).toBe(LEDGER)
    expect(OLD_LEDGER_DIR).toBe(OLD_LEDGER)
    expect(readLedgerAt(dir, '1.1.0')?.get(A)?.deprecated).toEqual({ use: 'beta' })
    expect(readLedgerAt(dir, '1.1.1')?.get(A)?.deprecated).toEqual({ use: 'beta' })
  })

  it('reads the package ledgers at the ref, never the plugin entries’ ledger', () => {
    const files: Record<string, string> = {
      'docs/ledger/kit-fx.json': JSON.stringify({ rows: { [A]: { tier: 'public', hash: 'a' } } }),
      'docs/ledger/plugin-entries.json': JSON.stringify({
        rows: { "'../api' (x.ts)#Thing": { hash: 'b' } },
      }),
    }
    const git = (_root: string, args: string[]) => {
      if (args[0] === 'rev-parse') return 'ok'
      if (args[0] === 'ls-tree') return Object.keys(files).join('\n')
      if (args[0] === 'show') return files[(args[1] ?? '').replace(/^HEAD:/, '')] ?? null
      return null
    }
    expect([...(readLedgerAt('/repo', 'HEAD', { git: git as never })?.keys() ?? [])]).toEqual([A])
  })

  it('`since` is the first release whose ledger carries the deprecation, unbroken up to the ref', () => {
    const { dir } = history([])
    const since = deprecationHistory({
      refVersion: '1.1.1',
      tags: releaseTags(dir),
      readAt: tag => readLedgerAt(dir, tag),
    })
    expect(since(A)).toBe('1.1.0')
    expect(since(B)).toBeNull()
  })

  it('the gate: no ledger in the tree, no baseline at the ref, then the rule with this version', async () => {
    const { dir } = history([live(B)])
    const noLedger = mkdtempSync(path.join(tmpdir(), 'ledger-diff-none-'))
    dirs.push(noLedger)
    expect((await ledgerGate({ root: noLedger, ref: '1.1.1' })).status).toBe('no-ledger')
    expect((await ledgerGate({ root: dir, ref: '0.9.0' })).status).toBe('no-baseline')
    const removal = [decl(A, 'removed')]
    const patch = await ledgerGate({
      root: dir,
      ref: '1.1.1',
      nextVersion: '1.1.2',
      declarations: removal,
    })
    expect(patch.status).toBe('checked')
    expect(patch.problems).toEqual([
      'kit-fx/./a#alpha is deprecated since 1.1.0: its removal may ship from 1.2.0, not in 1.1.2',
    ])
    const minor = await ledgerGate({
      root: dir,
      ref: '1.1.1',
      nextVersion: '1.2.0',
      declarations: removal,
    })
    expect(minor.problems).toEqual([])
  })
})

// ---- both scripts, end to end ---------------------------------------------------------------------

/** A command's file: kit-tools' bin when it has one, else the kit's own `scripts/` (the release
 * cutter, the 0.x upgrader). */
const commandFile = (root: string, script: string) => {
  const bin = path.join(root, 'packages/kit-tools/bin', script)
  return existsSync(bin) ? bin : path.join(root, 'scripts', script)
}

const node = (script: string, args: string[], cwd: string) =>
  spawnSync(process.execPath, [commandFile(REPO_ROOT, script), ...args], {
    cwd,
    encoding: 'utf8',
  })

describe('release-check --unreleased and kit:release hold the rule', () => {
  it('a pull request adding a public export passes, with a warning the PR shows: the next release is a minor', () => {
    const gamma = 'kit-fx/./a#gamma'
    const { dir } = history([live(A, { deprecated: { use: 'beta' } }), live(B), live(gamma)])
    const run = node(
      'release-check.mjs',
      ['--unreleased', '--base', 'HEAD~1', '--repo-root', dir],
      dir
    )
    expect(run.status, run.stderr).toBe(0)
    // A GitHub annotation, so it is on the pull request and not only in the log of a passing run.
    expect(run.stdout).toContain(
      `::warning::release-check: exports: this adds 1 public export(s): ${gamma} since 1.1.1, so the release that ships it must be 1.2.0 or later. A patch cannot ship it: if only kit packages import it, make it kit-internal instead (a module in an \`internal/\` folder, on INTERNAL_ENTRIES; CONTRIBUTING.md "Entries")`
    )
  })

  it('a pull request removing a public export: fails undeclared, passes once declared', () => {
    const { dir, git } = history([live(B), live('kit-fx/./a#gamma')])
    const check = () =>
      node('release-check.mjs', ['--unreleased', '--base', 'HEAD~1', '--repo-root', dir], dir)
    const none = check()
    expect(none.status).toBe(1)
    expect(none.stderr).toMatch(
      /kit-fx\/\.\/a#alpha removed since 1\.1\.1, and no fragment declares it/
    )

    put(
      dir,
      'docs/upgrades/unreleased/drop-alpha.md',
      fragment('exports:\n  - row: kit-fx/./a#alpha\n    change: removed\n').replace(
        'breaking: false',
        'breaking: true'
      )
    )
    git('add', '-A')
    git('commit', '-q', '-m', 'declare')
    const ok = check()
    expect(ok.status, ok.stderr).toBe(0)
    expect(ok.stdout).toMatch(
      /kit-fx\/\.\/a#alpha: deprecated since 1\.1\.0, so the release that ships this must be 1\.2\.0 or later/
    )
    const next = (v: string) =>
      node(
        'release-check.mjs',
        ['--unreleased', '--base', 'HEAD~1', '--next', v, '--repo-root', dir],
        dir
      )
    const atPatch = next('1.1.2')
    expect(atPatch.status).toBe(1)
    expect(atPatch.stderr).toContain('its removal may ship from 1.2.0, not in 1.1.2')
    expect(next('1.2.0').status).toBe(0)
  })

  it('a pull request against a ref with no ledger, and a tree with none: nothing is enforced', async () => {
    const { dir } = history([])
    const problems: string[] = []
    const lines: string[] = []
    const result = await checkUnreleasedExports(dir, problems, {
      ledgerRef: '0.9.0',
      print: l => lines.push(l),
    })
    expect(result?.status).toBe('no-baseline')
    expect(problems).toEqual([])
    expect(lines.join('\n')).toMatch(
      /0\.9\.0 shipped no ledger: the export rule starts with the first release/
    )
    rmSync(path.join(dir, LEDGER), { recursive: true })
    expect(await checkUnreleasedExports(dir, problems)).toBeNull()
  })

  it('kit:release refuses a stale ledger and an undeclared change, then writes the exports', async () => {
    const stale = await releaseLedger({
      repoRoot: '/nowhere',
      version: '1.2.0',
      previous: '1.1.1',
      parts: [],
      stale: () => ['packages/kit-tools/ledger/kit-fx.json'],
      gate: () => {
        throw new Error('not reached')
      },
    })
    expect(stale.problems).toEqual([
      expect.stringMatching(
        /the ledger is out of date \(packages\/kit-tools\/ledger\/kit-fx\.json\)/
      ),
    ])

    const { dir } = history([live(B, { hash: 'h9' })])
    put(dir, 'docs/upgrades/unreleased/work.md', fragment(''))
    const release = (version: string) =>
      node(
        'release.mjs',
        [version, '--date', '2026-12-02', '--skip-matrix', 'fixture', '--repo-root', dir],
        dir
      )
    // fixture-render.json is the 1.1.1 file and the tree's is too: fresh.
    const undeclared = release('1.2.0')
    expect(undeclared.status).toBe(1)
    expect(undeclared.stderr).toMatch(/its exports break the deprecation rule/)
    expect(undeclared.stderr).toMatch(/kit-fx\/\.\/a#beta changed shape since 1\.1\.1/)
    expect(undeclared.stderr).toMatch(/kit-fx\/\.\/a#alpha removed since 1\.1\.1/)

    put(
      dir,
      'docs/upgrades/unreleased/beta.md',
      fragment(
        'exports:\n  - row: kit-fx/./a#beta\n    change: compatible\n  - row: kit-fx/./a#alpha\n    change: removed\n'
      ).replace('breaking: false', 'breaking: true')
    )
    const patch = release('1.1.2')
    expect(patch.status).toBe(1)
    expect(patch.stderr).toContain(
      'kit-fx/./a#alpha is deprecated since 1.1.0: its removal may ship from 1.2.0, not in 1.1.2'
    )
    const ok = release('1.2.0')
    expect(ok.status, ok.stderr).toBe(0)
    const note = readFileSync(path.join(dir, 'docs/upgrades/1.2.0.md'), 'utf8')
    expect(parseNote(note)?.data.exports).toEqual([
      { row: 'kit-fx/./a#alpha', change: 'removed' },
      { row: 'kit-fx/./a#beta', change: 'compatible' },
    ])
    expect(note).toContain('| `kit-fx/./a#alpha` | removed |  |')
    expect(noteProblems(note, { version: '1.2.0' })).toEqual([])
  })

  it('the first ledgered release: the previous shipped none, so this one is the baseline', () => {
    const { dir, git } = history([])
    // Pretend 1.1.1 was never cut: the last note is 0.9.0, whose tag has no ledger.
    for (const v of ['1.0.0', '1.1.0', '1.1.1']) rmSync(path.join(dir, `docs/upgrades/${v}.md`))
    put(dir, 'docs/upgrades/unreleased/first.md', fragment(''))
    git('add', '-A')
    git('commit', '-q', '-m', 'notes')
    const r = node(
      'release.mjs',
      ['1.0.0', '--date', '2026-12-02', '--skip-matrix', 'fixture', '--repo-root', dir],
      dir
    )
    expect(r.status, r.stderr).toBe(0)
    expect(r.stdout).toMatch(/0\.9\.0 shipped no ledger/)
    expect(r.stdout).toMatch(/1\.0\.0's ledger is the baseline the next release is held to/)
    expect(readFileSync(path.join(dir, 'docs/upgrades/1.0.0.md'), 'utf8')).not.toContain('exports')
  })

  it('a tree without a ledger releases exactly as before (the 0.51 line)', () => {
    const { dir, git } = history([])
    rmSync(path.join(dir, LEDGER), { recursive: true })
    rmSync(path.join(dir, 'scripts'), { recursive: true })
    for (const v of ['1.0.0', '1.1.0', '1.1.1']) rmSync(path.join(dir, `docs/upgrades/${v}.md`))
    put(dir, 'docs/upgrades/unreleased/first.md', fragment(''))
    git('add', '-A')
    git('commit', '-q', '-m', 'the 0.51 line')
    const check = node(
      'release-check.mjs',
      ['--unreleased', '--base', 'HEAD~1', '--repo-root', dir],
      dir
    )
    expect(check.status, check.stderr).toBe(0)
    expect(check.stdout).not.toMatch(/exports/)
    const r = node(
      'release.mjs',
      ['0.9.1', '--date', '2026-12-02', '--skip-matrix', 'fixture', '--repo-root', dir],
      dir
    )
    expect(r.status, r.stderr).toBe(0)
    expect(r.stdout).not.toMatch(/exports|ledger/)
    expect(readFileSync(path.join(dir, 'docs/upgrades/0.9.1.md'), 'utf8')).not.toContain('exports')
  })
})
