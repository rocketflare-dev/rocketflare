/**
 * Every example the kit ships in `packages/kit-examples` (a surface with `copyFrom`) copies into an
 * app as a clean domain of its own. Over a temporary tree laid out like an app with no domains —
 * the kit's own five lists with every example unwired — `pnpm examples add`'s plan copies them all
 * in; then every import in the copy resolves into the copy, to a kit package's public subpath, to
 * the app's test kit alias or to a library its workspace package installs, and the source scanners
 * an app's gate runs over a domain find nothing: the units boundary check (`unitFindings`), the
 * thin-route rule and the design lint. Seconds, no install, no database. Then removing them gives
 * the five lists back byte for byte.
 *
 * Decision 8 of issue #482. Kit-only because it judges this checkout's package and manifest;
 * the add and remove logic over fixtures is `packages/kit-tools/tests/config/examples-add.test.ts`.
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { readKitNames } from '@rocketflare/kit-tools/plugins/internal/kit-names'
import { importSpecifiers } from '@rocketflare/kit-tools/repository/source-roots'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { lintSource, splitFindings } from '../../../../packages/kit-tools/src/design/ui-lint.mjs'
import { planAdd, writeAdd } from '../../../../packages/kit-tools/src/plugins/examples-add.mjs'
import { EXAMPLES_DIR } from '../../../../packages/kit-tools/src/plugins/examples-copy.mjs'
import {
  applyEdit,
  isCopied,
  keepModule,
  planRemoval,
  writePlan,
} from '../../../../packages/kit-tools/src/plugins/internal/examples-lib.mjs'
import { unitFindings } from '../../../../packages/kit-tools/src/plugins/internal/units.mjs'
import { readManifest } from '../../../../packages/kit-tools/src/repository/internal/manifest.mjs'

const REPO_ROOT = path.resolve(__dirname, '../../../..')

/** The thin-route rule (`thin-rules.mjs` has no hand-written types: its one function, typed here). */
const THIN_RULES = pathToFileURL(
  path.join(REPO_ROOT, 'packages/kit-tools/src/plugins/thin-rules.mjs')
).href
const { routeReasons } = (await import(THIN_RULES)) as {
  routeReasons: (input: { file: string; text: string }) => {
    reasons: { reason: string }[]
  } | null
}
const { manifest } = readManifest(REPO_ROOT)
interface Surface {
  id: string
  anchor: string
  copyFrom?: string
  requires?: { surfaces?: string[] }
  wiring?: { edits?: { file: string }[] }
}
const surfaces = (manifest?.surfaces ?? []) as unknown as Surface[]
/** The examples add copies, each whose package folder is in this checkout. */
const copied = surfaces.filter(
  s => isCopied(s) && existsSync(path.join(REPO_ROOT, s.copyFrom as string))
)

const LISTS = [
  'apps/web/src/app.ts',
  'apps/web/src/app-ui.ts',
  'apps/web/src/app-schema.ts',
  'packages/shared/src/app.ts',
  'apps/cli/src/app.ts',
]

/** The kit's list `file` with every example's wiring taken out: an app with no example added. */
function unwired(file: string): string {
  let text = readFileSync(path.join(REPO_ROOT, file), 'utf8')
  for (const s of surfaces.filter(isCopied))
    for (const edit of s.wiring?.edits ?? [])
      if (edit.file === file) text = applyEdit(file, text, edit).text
  return keepModule(file, text)
}

/**
 * Routes of the examples that check access themselves (`ctx.guard` in the handler) rather than in
 * the service they call: the thin-route rule's `guard`. Shrink this list; never grow it.
 */
const KNOWN_FAT_ROUTES: Record<string, readonly string[]> = {
  'apps/web/src/example-hr/server/routes.ts': ['guard'],
  'apps/web/src/example-sales/server/routes.ts': ['guard'],
}

let root = ''
let written: string[] = []
const before = new Map<string, string>()

beforeAll(() => {
  root = mkdtempSync(path.join(tmpdir(), 'examples-add-kit-'))
  cpSync(path.join(REPO_ROOT, EXAMPLES_DIR), path.join(root, EXAMPLES_DIR), {
    recursive: true,
    filter: src => !src.split(path.sep).includes('node_modules'),
  })
  for (const file of LISTS) {
    const text = unwired(file)
    before.set(file, text)
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
  // What the examples require of the app beyond each other (an optional feature): its anchor.
  for (const s of copied)
    for (const need of s.requires?.surfaces ?? []) {
      const r = surfaces.find(o => o.id === need)
      if (r && !isCopied(r)) {
        mkdirSync(path.dirname(path.join(root, r.anchor)), { recursive: true })
        writeFileSync(path.join(root, r.anchor), 'export {}\n')
      }
    }
  const plan = planAdd(root, manifest, { ids: copied.map(s => s.id) })
  expect(plan.refused).toEqual([])
  written = writeAdd(root, plan)
})

afterAll(() => {
  if (root) rmSync(root, { recursive: true, force: true })
})

const kitNames = readKitNames(REPO_ROOT)?.names ?? new Map()
const json = (rel: string) => JSON.parse(readFileSync(path.join(REPO_ROOT, rel), 'utf8'))
const testkitPaths = Object.keys(
  (json('apps/web/tsconfig.json').compilerOptions?.paths ?? {}) as Record<string, string[]>
).filter(k => k.startsWith('@testkit/'))
const librariesOf = (pkg: string) => {
  const m = json(`${pkg}/package.json`)
  return new Set(Object.keys({ ...m.dependencies, ...m.devDependencies, ...m.peerDependencies }))
}
const packageOf = (file: string) =>
  file.startsWith('packages/shared/') ? 'packages/shared' : file.split('/').slice(0, 2).join('/')
const libraryName = (s: string) =>
  s
    .split('/')
    .slice(0, s.startsWith('@') ? 2 : 1)
    .join('/')
const PROBES = ['', '.ts', '.tsx', '.mts', '.mjs', '/index.ts', '/index.tsx']
const isFileIn = (base: string) =>
  PROBES.some(p => statSync(path.join(root, `${base}${p}`), { throwIfNoEntry: false })?.isFile())

/** Why `specifier` in copied `file` does not resolve in an app, or null. */
function problemOf(file: string, specifier: string): string | null {
  if (specifier.startsWith('.')) {
    const target = path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier))
    return isFileIn(target) ? null : 'names no file of the copy'
  }
  if (specifier.startsWith('@/'))
    return isFileIn(`apps/web/src/${specifier.slice(2)}`) ? null : 'names no file of the copy'
  if (specifier.startsWith('@rocketflare/shared/'))
    return isFileIn(`packages/shared/src/${specifier.slice('@rocketflare/shared/'.length)}`)
      ? null
      : 'names no contract of the copy'
  if (specifier.startsWith('@testkit/'))
    return testkitPaths.some(k =>
      k.endsWith('/*') ? specifier.startsWith(k.slice(0, -1)) : k === specifier
    )
      ? null
      : 'is no @testkit alias apps/web/tsconfig.json declares'
  if (specifier.startsWith('@rocketflare/'))
    return kitNames.has(specifier) ? null : 'is not a kit package public subpath'
  return librariesOf(packageOf(file)).has(libraryName(specifier))
    ? null
    : `is a library ${packageOf(file)} does not install`
}

const CODE = /\.(ts|tsx|mts|mjs)$/
const copiedCode = () => written.filter(f => CODE.test(f) && !LISTS.includes(f))

describe('pnpm examples add, over every example the kit ships', () => {
  it('copies each example the manifest names from a package', () => {
    expect(copied.map(s => s.id)).toContain('example-hr')
    expect(copiedCode().length).toBeGreaterThan(0)
  })

  it('leaves no import the app cannot resolve', () => {
    const problems = copiedCode().flatMap(file =>
      importSpecifiers(readFileSync(path.join(root, file), 'utf8'), file)
        .map(({ specifier, line }) => ({ specifier, line, problem: problemOf(file, specifier) }))
        .filter(p => p.problem)
        .map(p => `${file}:${p.line} '${p.specifier}' ${p.problem}`)
    )
    expect(problems).toEqual([])
  })

  it('passes the units boundary check', () => {
    const failing = unitFindings(root, { manifest })
      .filter(f => f.severity === 'fail')
      .map(f => `${f.file ?? ''}:${f.line ?? ''} ${f.problem}`)
    expect(failing).toEqual([])
  })

  it('keeps its routes thin and its UI inside the design lint', () => {
    const problems: string[] = []
    for (const file of copiedCode()) {
      const text = readFileSync(path.join(root, file), 'utf8')
      const route = routeReasons({ file, text })
      const fat = (route?.reasons ?? [])
        .map(r => r.reason)
        .filter(r => !(KNOWN_FAT_ROUTES[file] ?? []).includes(r))
      if (fat.length) problems.push(`${file} is a fat route: ${fat.join(', ')}`)
      if (file.endsWith('.tsx'))
        for (const f of splitFindings(lintSource(text, file)).bans)
          problems.push(`${file}:${f.line} ${f.rule} ${f.message}`)
    }
    expect(problems).toEqual([])
  })

  it('removes them again, giving the five lists back byte for byte', () => {
    const scratch = mkdtempSync(path.join(tmpdir(), 'examples-remove-kit-'))
    try {
      cpSync(root, scratch, { recursive: true })
      const plan = planRemoval(scratch, manifest, { ids: copied.map(s => s.id) })
      expect(plan.refused).toEqual([])
      expect(plan.edited).toEqual([])
      writePlan(scratch, plan)
      for (const file of LISTS)
        expect(readFileSync(path.join(scratch, file), 'utf8'), file).toBe(before.get(file))
    } finally {
      rmSync(scratch, { recursive: true, force: true })
    }
  })
})
