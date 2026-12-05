/**
 * Every kit package explains itself the same way. Each `packages/kit-<name>/` holds a `README.md`
 * in one shape (the same headings in the same order), and a `CLAUDE.md` that is exactly
 * `@README.md`, so a person and an agent read one text. An area with more to say than its
 * package README holds has an area guide, `src/<area>/README.md`, with the same one-line
 * `CLAUDE.md` beside it. A long lookup an area guide sends you to (`src/db/TABLES.md`) sits beside
 * it as its own file, which no `CLAUDE.md` loads; the package README names it.
 *
 * The test holds the READMEs to the package map, not to memory: the Folders table names every
 * top-level folder under `src/` and no folder that is missing, and a folder's line is the layout's
 * own description of it; "Where it sits" names exactly the kit packages the `package.json` depends
 * on and exactly the ones that depend on it; every `@rocketflare/kit-*` subpath it names is an
 * export of that package; every repository path it names exists. Kit-only: the layout data and
 * the package map are kit repository files.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { LAYOUT, LAYOUT_PACKAGES } from '../../../../scripts/lib/kit-layout.mjs'

const REPO = path.resolve(__dirname, '../../../..')
const CAP = 40_000

/** The README's headings, in order. The title is `# @rocketflare/<id>`. */
const HEADINGS = [
  'Where it sits',
  'Folders',
  'Public, kit-internal and private',
  'How it works',
  'Where a new thing goes',
  'Rules you must not break',
  'Testing it',
]

const read = (rel: string) => readFileSync(path.join(REPO, rel), 'utf8')
const isDir = (abs: string) => existsSync(abs) && statSync(abs).isDirectory()

type Manifest = {
  name: string
  exports?: Record<string, string>
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
  peerDependencies?: Record<string, string>
}
const manifestOf = (id: string): Manifest => JSON.parse(read(`packages/${id}/package.json`))
/**
 * The kit packages `id` runs on: its `dependencies` and peers. Its `devDependencies` are what its
 * tests import (the test kit, the packages a host test drives), not where it sits.
 */
const kitDepsOf = (id: string) => {
  const m = manifestOf(id)
  const all = { ...m.dependencies, ...m.peerDependencies }
  return Object.keys(all)
    .filter(n => n.startsWith('@rocketflare/kit-'))
    .map(n => n.slice('@rocketflare/'.length))
    .sort()
}

/** The text under `## <heading>`, to the next `## `. */
function section(text: string, heading: string): string {
  const start = text.indexOf(`\n## ${heading}\n`)
  if (start === -1) return ''
  const rest = text.slice(start + heading.length + 5)
  const end = rest.indexOf('\n## ')
  return end === -1 ? rest : rest.slice(0, end)
}

/** Every area guide of a package: `README.md` files under its `src/`. */
function areaGuides(
  id: string,
  name: (file: string) => boolean = f => f === 'README.md'
): string[] {
  const out: string[] = []
  const walk = (dir: string) => {
    for (const e of readdirSync(path.join(REPO, dir), { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`
      if (e.isDirectory()) walk(rel)
      else if (name(e.name)) out.push(rel)
    }
  }
  walk(`packages/${id}/src`)
  return out.sort()
}

/** A reference beside an area guide (`db/TABLES.md`): looked up, never loaded by a `CLAUDE.md`. */
const references = (id: string) =>
  areaGuides(id, f => f.endsWith('.md') && f !== 'README.md' && f !== 'CLAUDE.md')

/** Problems with the names a guidance file gives: subpaths, repository paths, decision numbers. */
function nameProblems(rel: string, text: string, exportsOf: Map<string, Set<string>>): string[] {
  const problems: string[] = []
  for (const [, pkg, sub] of text.matchAll(/@rocketflare\/(kit-[a-z-]+)\/([A-Za-z0-9_./-]+)/g)) {
    const subpath = `./${sub.replace(/[.]+$/, '')}`
    const exports = exportsOf.get(pkg)
    if (!exports) problems.push(`${rel}: names @rocketflare/${pkg}, which is not a kit package`)
    else if (!exports.has(subpath))
      problems.push(`${rel}: @rocketflare/${pkg}/${sub} is not in ${pkg}'s exports`)
  }
  for (const [, p] of text.matchAll(/`((?:apps|packages|docs|scripts|\.claude)\/[^`\s]*)`/g)) {
    const clean = p.replace(/[#:].*$/, '').replace(/\/$/, '')
    const target = clean.includes('*')
      ? clean.slice(0, clean.indexOf('*')).replace(/\/[^/]*$/, '')
      : clean
    if (!existsSync(path.join(REPO, target))) problems.push(`${rel}: \`${p}\` does not exist`)
  }
  for (const [m] of text.matchAll(/\b(?:D\d{2}|S\d[a-i]?)\b/g))
    problems.push(`${rel}: names a decision or slice number (${m})`)
  return problems
}

const moved = LAYOUT_PACKAGES.filter(id =>
  existsSync(path.join(REPO, `packages/${id}/package.json`))
)
const exportsOf = new Map(
  moved.map(id => [id, new Set(Object.keys(manifestOf(id).exports ?? {}))] as const)
)

describe('the kit packages’ READMEs', () => {
  it('covers every moved package', () => {
    expect(moved.length).toBe(LAYOUT_PACKAGES.length)
  })

  for (const id of moved) {
    describe(id, () => {
      const readme = `packages/${id}/README.md`
      const text = existsSync(path.join(REPO, readme)) ? read(readme) : ''

      it('has a README and a CLAUDE.md that is exactly @README.md', () => {
        expect(text, `${readme} is missing`).not.toBe('')
        expect(read(`packages/${id}/CLAUDE.md`)).toBe('@README.md\n')
      })

      it('has the title and the headings, in order, and stays under the cap', () => {
        expect(text.split('\n')[0]).toBe(`# @rocketflare/${id}`)
        const headings = [...text.matchAll(/^## (.+)$/gm)].map(m => m[1])
        expect(headings).toEqual(HEADINGS)
        expect(text.length).toBeLessThanOrEqual(CAP)
      })

      it('names every top-level folder under src/, and only folders that exist', () => {
        const folders = section(text, 'Folders')
        const rows = [...folders.matchAll(/^\| (`[^`]+`|\(root\)) \| (.+) \|$/gm)].map(m => ({
          folder: m[1] === '(root)' ? '' : m[1].slice(1, -2),
          words: m[2],
          named: m[1].endsWith('/`'),
        }))
        const named = rows.filter(r => r.named).map(r => r.folder)
        const src = path.join(REPO, `packages/${id}/src`)
        const top = readdirSync(src, { withFileTypes: true })
          .filter(e => e.isDirectory())
          .map(e => e.name)
        for (const f of top) expect(named, `${readme} names no row for \`${f}/\``).toContain(f)
        for (const f of named)
          expect(isDir(path.join(src, f)), `${readme} names \`${f}/\`, which is not a folder`).toBe(
            true
          )
        const layoutFolders: Record<string, string> = LAYOUT[id].folders ?? {}
        expect(
          rows.some(r => r.folder === ''),
          `${readme} has no (root) row`
        ).toBe(true)
        for (const r of rows.filter(r => r.folder === '' || r.named))
          if (r.folder in layoutFolders)
            expect(r.words, `${readme}: the line for \`${r.folder || '(root)'}\``).toBe(
              layoutFolders[r.folder]
            )
      })

      it('names exactly the kit packages it imports and the ones that import it', () => {
        const sits = section(text, 'Where it sits')
        const listed = (label: string) => {
          const line = sits.split('\n\n').find(p => p.trim().startsWith(`${label}:`)) ?? ''
          return [...line.matchAll(/`@rocketflare\/(kit-[a-z-]+)`/g)].map(m => m[1]).sort()
        }
        expect(listed('Imports'), `${readme}: Imports`).toEqual(kitDepsOf(id))
        const importers = moved.filter(other => kitDepsOf(other).includes(id)).sort()
        expect(listed('Imported by'), `${readme}: Imported by`).toEqual(importers)
      })

      it('names only exports, paths and area guides that exist', () => {
        const guides = areaGuides(id)
        const problems = nameProblems(readme, text, exportsOf)
        for (const guide of guides) {
          const body = read(guide)
          const local = guide.slice(`packages/${id}/`.length)
          if (!text.includes(`\`${local}\``)) problems.push(`${readme} does not name ${local}`)
          if (body.length > CAP) problems.push(`${guide} is over ${CAP} characters`)
          const claude = guide.replace(/README\.md$/, 'CLAUDE.md')
          if (!existsSync(path.join(REPO, claude)) || read(claude) !== '@README.md\n')
            problems.push(`${claude} must be exactly @README.md`)
          problems.push(...nameProblems(guide, body, exportsOf))
        }
        for (const ref of references(id)) {
          const body = read(ref)
          const local = ref.slice(`packages/${id}/`.length)
          if (!text.includes(`\`${local}\``)) problems.push(`${readme} does not name ${local}`)
          if (body.length > CAP) problems.push(`${ref} is over ${CAP} characters`)
          problems.push(...nameProblems(ref, body, exportsOf))
        }
        expect(problems).toEqual([])
      })
    })
  }
})

describe('kit-tools’ README', () => {
  it('lists every command in bin/, and only commands that are there', () => {
    // A command is a file in bin/ (its types, `.d.mts`, are not one); the README's table names
    // each as `bin/<file>`, with the scripts that run it.
    const bin = readdirSync(path.join(REPO, 'packages/kit-tools/bin'))
      .filter(f => !f.endsWith('.d.mts'))
      .sort()
    const text = read('packages/kit-tools/README.md')
    const named = [...new Set([...text.matchAll(/`bin\/([\w.-]+)`/g)].map(m => m[1]))].sort()
    expect(bin.length).toBeGreaterThan(25)
    expect(named).toEqual(bin)
  })
})
