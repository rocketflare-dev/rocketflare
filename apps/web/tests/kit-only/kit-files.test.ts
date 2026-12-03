/**
 * `scripts/lib/kit-files.mjs` finds a kit package's file by package and subpath, in place or moved.
 * It ships to copies, which have no package map, so it carries the in-place roots itself. This
 * test holds it to the map: the roots place every package file where the map does, and every key
 * a test or script names (`'kit-core/db/client'`) resolves to a file of that package, so the key
 * still resolves when the package moves. A folder key must hold its package's files only, or be
 * listed beside the keys of every other package with files in it.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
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
  IN_PLACE_ROOTS,
  importTarget,
  kitDir,
  kitFile,
  kitFiles,
  parseKitKey,
} from '../../../../scripts/lib/kit-files.mjs'
import { KIT_PACKAGES, PACKAGE_ROOTS, subpathOf } from '../../../../scripts/lib/kit-packages.mjs'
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

describe('the in-place roots', () => {
  it('name the same packages as the map', () => {
    expect(Object.keys(IN_PLACE_ROOTS).sort()).toEqual(KIT_PACKAGES.map(p => p.id).sort())
  })

  it('place every package file at the subpath the map gives it', () => {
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
    }
    expect(checked).toBeGreaterThan(900)
    expect(wrong).toEqual([])
  })

  it('are the map’s roots while it still places files by folder', () => {
    // When the map stops being a folder table (each file listed with its new subpath), the
    // roots above are what a copy still needs until the packages move: the test before this one
    // is then the whole check, and this one goes.
    expect(Object.fromEntries(Object.entries(IN_PLACE_ROOTS).map(([k, v]) => [k, [...v]]))).toEqual(
      Object.fromEntries(Object.entries(PACKAGE_ROOTS).map(([k, v]) => [k, [...v]]))
    )
  })
})

// ---- every key named in the repository ---------------------------------------------------------

const PACKAGE_IDS = KIT_PACKAGES.map(p => p.id).join('|')
/** A quoted `<package>/<subpath>` literal: a key, wherever it is written (a call, a list, a record). */
const KEY = new RegExp(`(['"\`])((?:${PACKAGE_IDS})/[^'"\`\\s$]+)\\1`, 'g')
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

const isDir = (rel: string) =>
  statSync(path.join(REPO, rel), { throwIfNoEntry: false })?.isDirectory()

/** What is wrong with `key` as written in `file`, or null. */
function keyProblem(written: string, file: string, keysInFile: ReadonlySet<string>): string | null {
  // A glob over a key (`kit-core/auth/**`): the part before the first wild segment is a folder.
  const wild = written.split('/').findIndex(s => s.includes('*'))
  const key = wild === -1 ? written : written.split('/').slice(0, wild).join('/')
  const { id, subpath } = parseKitKey(key)
  let dir: string | null = null
  try {
    dir = kitDir(key)
  } catch (e) {
    if (wild !== -1) return (e as Error).message
  }
  if (!dir) {
    let found: string
    try {
      found = kitFile(key)
    } catch (e) {
      return (e as Error).message
    }
    const by = owner.get(found)
    return by === id ? null : `${key} resolves to ${found}, which is ${by ?? 'not a package file'}`
  }
  // Every file of the package under this subpath is in the folder: none sits under another root.
  const outside = [...owner]
    .filter(([f, by]) => by === id && !f.startsWith(`${dir}/`))
    .filter(([f]) => `${(subpathOf(id, f) ?? './').slice(2)}/`.startsWith(`${subpath}/`))
    .map(([f]) => f)
  if (outside.length > 0) {
    return `${key} is the folder ${dir}, but ${id} has files under ${subpath} elsewhere: ${outside.slice(0, 3).join(', ')}`
  }
  // Every other package with files in it is listed beside it; the shell's files may sit there.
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
      const inFile = new Set([...text.matchAll(KEY)].map(m => m[2] as string))
      for (const key of inFile) {
        keys++
        const problem = keyProblem(key, file, inFile)
        if (problem) problems.push(`${file}: ${problem}`)
      }
    }
    expect(keys).toBeGreaterThan(20)
    expect(problems).toEqual([])
  })

  it('names a template key only under a folder of that package', () => {
    // `kitFiles(\`kit-ui/${dir}\`)` over the folders the test lists from `kitDir('kit-ui')`: the
    // folder names come from the tree, so the key cannot be checked here; keep them rare.
    const templates = files.flatMap(file =>
      [...readFileSync(path.join(REPO, file), 'utf8').matchAll(TEMPLATE_KEY)].map(
        m => `${file}: ${m[0]}`
      )
    )
    expect(templates.map(t => t.replace(/: .*/, '')).sort()).toEqual([
      'apps/web/tests/config/ui-sources.test.ts',
    ])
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

  it('finds a file in place, by its longest root first', () => {
    withTree(
      {
        'apps/web/src/ui/styles/kit.css': '',
        'apps/web/src/db/client.ts': '',
        'apps/web/src/api/services/jobs.ts': '',
        'apps/web/src/api/routes/agui.ts': '',
        'apps/web/src/platform/cloudflare/email.ts': '',
        'apps/web/src/api/email.ts': '',
        'packages/shared/src/kit/jobs.ts': '',
        'packages/shared/src/ai/index.ts': '',
      },
      repoRoot => {
        expect(kitFile('kit-ui/styles/kit.css', { repoRoot })).toBe(
          'apps/web/src/ui/styles/kit.css'
        )
        expect(kitFile('kit-core/db/client', { repoRoot })).toBe('apps/web/src/db/client.ts')
        expect(kitFile('kit-core/services/jobs', { repoRoot })).toBe(
          'apps/web/src/api/services/jobs.ts'
        )
        expect(kitFile('kit-platform-cloudflare/email', { repoRoot })).toBe(
          'apps/web/src/platform/cloudflare/email.ts'
        )
        expect(kitFile('kit-contracts/ai', { repoRoot })).toBe('packages/shared/src/ai/index.ts')
        expect(kitDir('kit-contracts/kit', { repoRoot })).toBe('packages/shared/src/kit')
        expect(() => kitFile('kit-core/db/nothing', { repoRoot })).toThrow(/names no file/)
        expect(() => kitFile('kit-nothing/x', { repoRoot })).toThrow(/names no kit package/)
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

  it('lists a folder two packages share once, in place or moved', () => {
    const inPlace = {
      'apps/web/src/api/queues/handlers/email-send.ts': '',
      'apps/web/src/api/queues/handlers/document-index.ts': '',
    }
    const keys = ['kit-core/queues/handlers', 'kit-ai/queues/handlers']
    withTree(inPlace, repoRoot => {
      expect(kitFiles(keys, { repoRoot }).map(f => path.basename(f))).toEqual([
        'document-index.ts',
        'email-send.ts',
      ])
    })
    withTree(
      {
        'packages/kit-core/package.json': '{}',
        'packages/kit-core/src/queues/handlers/email-send.ts': '',
        'packages/kit-ai/package.json': '{}',
        'packages/kit-ai/src/queues/handlers/document-index.ts': '',
      },
      repoRoot => {
        expect(kitFiles(keys, { repoRoot }).map(f => path.basename(f))).toEqual([
          'document-index.ts',
          'email-send.ts',
        ])
      }
    )
  })

  it('takes a folder from the longest root that holds it, as a file', () => {
    withTree(
      { 'apps/web/src/api/services/a.ts': '', 'apps/web/src/services/b.ts': '' },
      repoRoot => {
        expect(kitDir('kit-core/services', { repoRoot })).toBe('apps/web/src/api/services')
      }
    )
  })

  it('checks a key against the map: the wrong package is named as such', () => {
    const inFile = new Set(['kit-ai/scheduled'])
    expect(keyProblem('kit-ai/scheduled', 'x.ts', inFile)).toMatch(/which is kit-core/)
    expect(isDir('apps/web/src/api/queues/handlers')).toBe(true)
    expect(
      keyProblem('kit-core/queues/handlers', 'x.ts', new Set(['kit-core/queues/handlers']))
    ).toMatch(/also holds files of kit-ai/)
  })
})
