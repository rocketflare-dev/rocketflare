/**
 * `scripts/lib/kit-files.mjs` finds a kit package's file by package and subpath, in place or moved.
 * It ships to copies, which have no package map, so it carries where the files sit today itself:
 * a generated table for the packages the layout places, folder roots for the rest. This test
 * holds both to the map: they place every package file where the map does, and every key a test
 * or script names (`'kit-core/db/client'`) resolves to a file of that package, so the key still
 * resolves when the package moves. A folder key must hold all of its package's files under it,
 * and, for a package placed by folder roots, be listed beside the keys of every other package
 * with files in the same folder.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  checkoutScope,
  classifyFile,
  compileMap,
  scopeFiles,
} from '../../../../scripts/lib/kit-boundaries.mjs'
import {
  IN_PLACE_FILES,
  IN_PLACE_ROOTS,
  importTarget,
  KIT_PACKAGE_IDS,
  kitDir,
  kitFile,
  kitFiles,
  kitKeyOf,
  parseKitKey,
} from '../../../../scripts/lib/kit-files.mjs'
import {
  KIT_PACKAGES,
  PACKAGE_ROOTS,
  placeInPackage,
  subpathOf,
} from '../../../../scripts/lib/kit-packages.mjs'
import { appDomainIds } from '../../../../scripts/lib/units.mjs'

const REPO = path.resolve(__dirname, '../../../..')
// The map of this checkout: a moved package's old paths hold only stubs, placed as the shell's.
const map = compileMap({ repoRoot: REPO })
const domains = appDomainIds(REPO)
const scope = scopeFiles(REPO, checkoutScope(REPO))
/** Every file in the map's scope → the package that claims it, or null (shell, plugin, domain). */
const owner = new Map(
  scope.map(f => {
    const w = classifyFile(f, {
      map,
      domains,
      read: rel => readFileSync(path.join(REPO, rel), 'utf8'),
    })
    return [f, 'kind' in w && w.kind === 'package' ? w.group : null] as const
  })
)

/** The key the map gives a package file: `<package>/<subpath>`. */
const keyOf = (id: string, file: string) => {
  const sub = subpathOf(id, file) as string
  return sub === '.' ? id : `${id}/${sub.slice(2)}`
}

describe('the in-place table and roots', () => {
  it('name the same packages as the map, each in one of them', () => {
    expect([...KIT_PACKAGE_IDS]).toEqual(KIT_PACKAGES.map(p => p.id))
    const inTable = Object.keys(IN_PLACE_FILES)
    const inRoots = Object.keys(IN_PLACE_ROOTS)
    expect([...inTable, ...inRoots].sort()).toEqual(KIT_PACKAGES.map(p => p.id).sort())
  })

  it('place every package file at the subpath the map gives it, and give it back its key', () => {
    const wrong: string[] = []
    let checked = 0
    for (const [file, id] of owner) {
      // A moved package's own files outside `src/` (its manifest, its type tests) have no subpath.
      if (!id || subpathOf(id, file) === null) continue
      checked++
      const key = keyOf(id, file)
      try {
        const found = kitFile(key)
        if (found !== file) wrong.push(`${file}: ${key} resolves to ${found}`)
      } catch (e) {
        wrong.push(`${file}: ${(e as Error).message}`)
      }
      const back = kitKeyOf(file)
      if (back !== `${id}/${placeInPackage(id, file)}`) wrong.push(`${file}: kitKeyOf ${back}`)
    }
    expect(checked).toBeGreaterThan(900)
    expect(wrong).toEqual([])
  })

  it('are the map’s own placements: the table row for row, the roots as the map’s', () => {
    // The table holds exactly the files the map gives the packages it places by layout, at the
    // place `movedPathOf` gives them; the roots are the map's folder roots.
    const want: Record<string, Record<string, string>> = {}
    for (const [file, id] of owner) {
      if (!id || !(id in IN_PLACE_FILES)) continue
      const place = placeInPackage(id, file)
      if (place !== null) want[id] = { ...want[id], [place]: file }
    }
    for (const id of Object.keys(IN_PLACE_FILES)) {
      expect(
        { ...IN_PLACE_FILES[id] },
        `${id}: run node scripts/codemod/layout.mjs --in-place`
      ).toEqual(want[id] ?? {})
    }
    expect(Object.fromEntries(Object.entries(IN_PLACE_ROOTS).map(([k, v]) => [k, [...v]]))).toEqual(
      Object.fromEntries(Object.entries(PACKAGE_ROOTS).map(([k, v]) => [k, [...v]]))
    )
  })
})

// ---- every key named in the repository ---------------------------------------------------------

const PACKAGE_IDS = KIT_PACKAGES.map(p => p.id).join('|')
/** A quoted `<package>/<subpath>` literal: a key, wherever it is written (a call, a list, a record). */
const KEY = new RegExp(`(['"\`])((?:${PACKAGE_IDS})/[^'"\`\\s$]+)\\1`, 'g')
/** A key that labels a record entry (`'kit-core/org/members: owner'`), read by `fileOf`. */
const LABELLED_KEY = new RegExp(`(['"])((?:${PACKAGE_IDS})/[^'"\\s$:#]+): [^'"]+\\1`, 'g')
/** A call naming its key by a template: allowed only over a folder the call lists itself. */
const TEMPLATE_KEY = new RegExp(`\`(?:${PACKAGE_IDS})/[^\`]*\\$\\{`, 'g')

const CALLERS = ['apps/web/tests/', 'apps/cli/tests/', 'apps/evals/', 'scripts/']
const callerFiles = () =>
  execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', ...CALLERS], {
    cwd: REPO,
    encoding: 'utf8',
  })
    .split('\n')
    .filter(f => /\.(ts|tsx|mts|mjs)$/.test(f))
    .filter(
      f => !['apps/web/tests/kit-only/kit-files.test.ts', 'scripts/lib/kit-files.mjs'].includes(f)
    )
    .filter(f => /kit-files/.test(readFileSync(path.join(REPO, f), 'utf8')))

/** What is wrong with `key` as written in `file`, or null. */
function keyProblem(written: string, file: string, keysInFile: ReadonlySet<string>): string | null {
  // A glob over a key (`kit-core/identity/**`): the part before the first wild segment is a folder.
  const wild = written.split('/').findIndex(s => s.includes('*'))
  const key = wild === -1 ? written : written.split('/').slice(0, wild).join('/')
  const { id, subpath } = parseKitKey(key)
  // A module first, as `kitFile` reads it (`kit-core/config` is a file beside a folder).
  if (wild === -1) {
    let found: string | null = null
    try {
      found = kitFile(key)
    } catch {}
    if (found !== null) {
      const by = owner.get(found)
      return by === id
        ? null
        : `${key} resolves to ${found}, which is ${by ?? 'not a package file'}`
    }
  }
  let listed: string[]
  try {
    listed = kitFiles(key)
  } catch (e) {
    return wild === -1 ? `kit-files: ${key} names no file` : (e as Error).message
  }
  // Every file of the package under this subpath is listed: none sits anywhere else.
  const have = new Set(listed)
  const outside = [...owner]
    .filter(([f, by]) => by === id && !have.has(f))
    .filter(([f]) => `${(subpathOf(id, f) ?? './').slice(2)}/`.startsWith(`${subpath}/`))
    .map(([f]) => f)
  if (outside.length > 0) {
    return `${key} lists ${listed.length} files, but ${id} has files under ${subpath} elsewhere: ${outside.slice(0, 3).join(', ')}`
  }
  // A package placed by folder roots walks a folder: every other package with files in it is
  // listed beside it; the shell's files may sit there. The table lists a package's own files only.
  if (id in IN_PLACE_FILES) return null
  const dir = kitDir(key)
  const owners = new Set(
    [...owner].filter(([f, by]) => by && by !== id && f.startsWith(`${dir}/`)).map(([, by]) => by)
  )
  const missing = [...owners].filter(o => !keysInFile.has(`${o}/${subpath}`))
  return missing.length === 0
    ? null
    : `${key} is the folder ${dir}, which also holds files of ${missing.join(', ')}: list ` +
        `${missing.map(o => `'${o}/${subpath}'`).join(', ')} beside it in ${file}`
}

describe('every key a test or script names', () => {
  const files = callerFiles()

  it('finds the callers', () => {
    expect(files).toEqual(
      expect.arrayContaining([
        'apps/web/tests/config/driver-results.test.ts',
        'apps/web/tests/config/unscoped-allowlist.test.ts',
      ])
    )
  })

  it('resolves to a file or folder of that package', () => {
    const problems: string[] = []
    let keys = 0
    for (const file of files) {
      const text = readFileSync(path.join(REPO, file), 'utf8')
      const inFile = new Set(
        [...text.matchAll(KEY), ...text.matchAll(LABELLED_KEY)].map(m => m[2] as string)
      )
      for (const key of inFile) {
        keys++
        const problem = keyProblem(key, file, inFile)
        if (problem) problems.push(`${file}: ${problem}`)
      }
    }
    expect(keys).toBeGreaterThan(20)
    expect(problems).toEqual([])
  })

  it('names no key by a template', () => {
    // A key built from the tree (`kitFiles(\`kit-ui/${dir}\`)`) cannot be checked here.
    const templates = files.flatMap(file =>
      [...readFileSync(path.join(REPO, file), 'utf8').matchAll(TEMPLATE_KEY)].map(
        m => `${file}: ${m[0]}`
      )
    )
    expect(templates).toEqual([])
  })
})

// ---- the helper itself, on a fixture -----------------------------------------------------------

describe('kit-files on a fixture', () => {
  const withTree = (files: Record<string, string>, run: (root: string) => void) => {
    const root = mkdtempSync(path.join(tmpdir(), 'kit-files-'))
    try {
      for (const [rel, text] of Object.entries(files)) {
        mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
        writeFileSync(path.join(root, rel), text)
      }
      run(root)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  }

  it('finds a file in place through the table, or by its longest root first', () => {
    withTree(
      {
        'apps/web/src/ui/styles/kit.css': '',
        'apps/web/src/db/client.ts': '',
        'apps/web/src/api/services/jobs.ts': '',
        'apps/web/src/api/routes/agui.ts': '',
        'apps/web/src/platform/cloudflare/email.ts': '',
        'apps/web/src/api/email.ts': '',
        'packages/shared/src/kit/jobs.ts': '',
        'packages/shared/src/routes/agents.ts': '',
        'apps/web/tests/kit/helpers/a.ts': '',
        'apps/web/tests/helpers/db.ts': '',
      },
      repoRoot => {
        expect(kitFile('kit-ui/styles/kit.css', { repoRoot })).toBe(
          'apps/web/src/ui/styles/kit.css'
        )
        expect(kitFile('kit-core/db/client', { repoRoot })).toBe('apps/web/src/db/client.ts')
        expect(kitFile('kit-core/jobs/internal/producer', { repoRoot })).toBe(
          'apps/web/src/api/services/jobs.ts'
        )
        expect(kitFile('kit-ai/chat/agui-router', { repoRoot })).toBe(
          'apps/web/src/api/routes/agui.ts'
        )
        expect(kitFile('kit-platform-cloudflare/email', { repoRoot })).toBe(
          'apps/web/src/platform/cloudflare/email.ts'
        )
        expect(kitFile('kit-contracts/registry/jobs', { repoRoot })).toBe(
          'packages/shared/src/kit/jobs.ts'
        )
        expect(kitDir('kit-contracts/routes', { repoRoot })).toBe('packages/shared/src/routes')
        // Not one folder today: `kit/name.ts` lands in `registry/internal/` (its tier).
        expect(() => kitDir('kit-contracts/registry', { repoRoot })).toThrow(/is not one folder/)
        expect(kitKeyOf('apps/web/src/api/services/jobs.ts', { repoRoot })).toBe(
          'kit-core/jobs/internal/producer.ts'
        )
        // A key by its old subpath names nothing: the table knows only the new one.
        expect(() => kitFile('kit-core/services/jobs', { repoRoot })).toThrow(/names no file/)
        expect(() => kitFile('kit-core/db/nothing', { repoRoot })).toThrow(/names no file/)
        expect(() => kitFile('kit-nothing/x', { repoRoot })).toThrow(/names no kit package/)
        // Folder roots: the longest that holds the folder wins.
        expect(kitDir('kit-testkit/helpers', { repoRoot })).toBe('apps/web/tests/kit/helpers')
        expect(kitFile('kit-testkit/helpers/db', { repoRoot })).toBe('apps/web/tests/helpers/db.ts')
      }
    )
  })

  it('finds a moved package in its own folder, and only there', () => {
    withTree(
      {
        'packages/kit-ui/package.json': '{ "exports": { "./styles.css": "./src/styles/kit.css" } }',
        'packages/kit-ui/src/styles/kit.css': '',
        'packages/kit-ui/src/components/a/One.tsx': '',
        'packages/kit-ui/src/components/Two.tsx': '',
        // A leftover at the old path is not the package's file.
        'apps/web/src/ui/lib/dev-accounts.ts': '',
      },
      repoRoot => {
        expect(kitFile('kit-ui/styles/kit.css', { repoRoot })).toBe(
          'packages/kit-ui/src/styles/kit.css'
        )
        expect(kitDir('kit-ui', { repoRoot })).toBe('packages/kit-ui/src')
        expect(kitFiles('kit-ui/components', { repoRoot, match: /\.tsx$/ })).toEqual([
          'packages/kit-ui/src/components/Two.tsx',
          'packages/kit-ui/src/components/a/One.tsx',
        ])
        expect(() => kitFile('kit-ui/lib/dev-accounts', { repoRoot })).toThrow(/names no file/)
        expect(
          importTarget('apps/web/src/ui/index.css', '@rocketflare/kit-ui/styles.css', { repoRoot })
        ).toBe('packages/kit-ui/src/styles/kit.css')
      }
    )
  })

  it('lists a folder the layout gathers: the package’s own files in place, its folder moved', () => {
    withTree(
      {
        'apps/web/src/api/queues/handlers/email-send.ts': '',
        'apps/web/src/api/services/email.ts': '',
        // Another package's file in a folder kit-core shares today: never listed under kit-core.
        'apps/web/src/api/queues/handlers/document-index.ts': '',
      },
      repoRoot => {
        expect(kitFiles('kit-core/email', { repoRoot })).toEqual([
          'apps/web/src/api/queues/handlers/email-send.ts',
          'apps/web/src/api/services/email.ts',
        ])
        expect(() => kitDir('kit-core/email', { repoRoot })).toThrow(/is not one folder/)
      }
    )
    withTree(
      {
        'packages/kit-core/package.json': '{}',
        'packages/kit-core/src/email/email-send.ts': '',
        'packages/kit-core/src/email/outbound.ts': '',
      },
      repoRoot => {
        expect(kitFiles('kit-core/email', { repoRoot }).map(f => path.basename(f))).toEqual([
          'email-send.ts',
          'outbound.ts',
        ])
        expect(kitDir('kit-core/email', { repoRoot })).toBe('packages/kit-core/src/email')
      }
    )
  })

  it('checks a key against the map: an old or wrong key names nothing, a folder its files', () => {
    expect(keyProblem('kit-ai/jobs/internal/scheduled', 'x.ts', new Set())).toMatch(/names no file/)
    expect(keyProblem('kit-core/services/jobs', 'x.ts', new Set())).toMatch(/names no file/)
    expect(keyProblem('kit-core/org', 'x.ts', new Set(['kit-core/org']))).toBeNull()
    expect(keyProblem('kit-core/identity/**', 'x.ts', new Set())).toBeNull()
  })
})
