/**
 * A comment in a kit package names what is there. Every path-like string in a source comment of
 * every kit package's `src/` (a file with an extension, a `./` or `../` path, or a path from a known
 * root: `apps/`, `packages/`, `scripts/`, `docs/`, `src/`, `api/`, `services/`, `db/`, `ui/`,
 * `tests/`) resolves: from the file's folder, the repository, the package, another package's
 * `src/`, `apps/web`, `apps/cli/src`, or as the tail of a real path (`providers/oidc.ts`). Every
 * `@rocketflare/kit-<name>/<subpath>` a comment names is in that package's `exports`. No comment
 * carries a decision number (`D42`) or names a fork of the kit.
 *
 * Example code in a comment (`lazy(() => import('./ui/pages/X'))`) is not a path. Comments are
 * read from the parsed source (every token's leading and trailing comment ranges), so a template
 * or a regex literal cannot hide one. kit-ai is held to a ceiling until its sweep; every other
 * package to none. Floors keep the scan from passing by reading nothing. Kit-only: the packages
 * are the kit's, and a copy receives them already checked.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript6'
import { describe, expect, it } from 'vitest'

const REPO = path.resolve(__dirname, '../../../..')
const PACKAGES = readdirSync(path.join(REPO, 'packages')).filter(p => p.startsWith('kit-'))

/** Findings allowed per package, a ceiling that only shrinks. */
const CEILING: Record<string, number> = { 'kit-ai': 100 }

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', '.wrangler', 'coverage'])
function walk(abs: string): string[] {
  return readdirSync(abs, { withFileTypes: true }).flatMap(e =>
    e.isDirectory()
      ? SKIP_DIRS.has(e.name)
        ? []
        : walk(path.join(abs, e.name))
      : [path.join(abs, e.name)]
  )
}

const stripModule = (f: string) =>
  f.replace(/\.(d\.ts|tsx?|mts|mjs|js)$/, '').replace(/\/index$/, '')

/** Every tail of every repository path (`a/b/c.ts` → `b/c.ts`, `c.ts`, `b/`, `b`), bare and stripped. */
function tails(files: readonly string[]): Set<string> {
  const out = new Set<string>()
  for (const f of files) {
    const parts = f.split('/')
    for (let i = 1; i < parts.length; i++) {
      const tail = parts.slice(i).join('/')
      out.add(tail)
      out.add(stripModule(tail))
      for (let j = i + 1; j < parts.length; j++) {
        out.add(parts.slice(i, j).join('/'))
        out.add(`${parts.slice(i, j).join('/')}/`)
      }
    }
  }
  return out
}

const EXT = /\.(ts|tsx|mts|mjs|js|json|md|css|toml|sql|txt)$/
const ROOTS = /^(apps|packages|scripts|docs|src|api|services|db|ui|tests|\.claude)\//
const PATH_TOKEN = /(?<![\w:/.@-])((?:\.{1,2}\/)*@?[\w.\-[\]]+(?:\/[\w.\-[\]]+)+\/?)/g
const DECISION = /\bD\d{1,2}\b(?![-\w])/g
const FORKS = /\brocketpod\b/i

function resolves(rel: string, bases: readonly string[]): boolean {
  for (const base of bases) {
    const at = path.resolve(base, rel)
    for (const suffix of ['', '.ts', '.tsx', '.mjs', '.d.ts', '/index.ts', '/index.tsx']) {
      if (existsSync(at + suffix)) return true
    }
  }
  return false
}

function commentsOf(file: string, text: string): { pos: number; text: string }[] {
  const kind = file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind)
  const seen = new Set<number>()
  const out: { pos: number; text: string }[] = []
  const take = (ranges: ts.CommentRange[] | undefined) => {
    for (const r of ranges ?? []) {
      if (seen.has(r.pos)) continue
      seen.add(r.pos)
      out.push({ pos: r.pos, text: text.slice(r.pos, r.end) })
    }
  }
  const visit = (node: ts.Node) => {
    const token =
      (node.kind >= ts.SyntaxKind.FirstToken && node.kind <= ts.SyntaxKind.LastToken) ||
      node.kind === ts.SyntaxKind.EndOfFileToken
    if (token) {
      take(ts.getLeadingCommentRanges(text, node.getFullStart()))
      take(ts.getTrailingCommentRanges(text, node.getEnd()))
    }
    for (const child of node.getChildren(sf)) visit(child)
  }
  visit(sf)
  return out
}

const STUB =
  /^(?:(?:\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)\s*)*export \* from '(@rocketflare\/kit-[\w-]+\/[^']+)'/

/**
 * What is wrong with naming `@rocketflare/shared/<sub>` in a kit comment, or null: the app's own
 * contracts module may be named; a stub left at a 0.x path is the module's old name, so a comment
 * names the package module it re-exports instead.
 */
function sharedProblem(sub: string): string | null {
  if (sub.endsWith('/'))
    return existsSync(path.join(REPO, 'packages/shared/src', sub)) ? null : 'none'
  const bare = path.join(REPO, 'packages/shared/src', sub.replace(/\.ts$/, ''))
  const file = [`${bare}.ts`, `${bare}/index.ts`].find(f => existsSync(f))
  if (!file) return 'no such module'
  const stub = STUB.exec(readFileSync(file, 'utf8').trim())
  return stub ? `a stub: name ${stub[1]}` : null
}

interface Finding {
  pkg: string
  at: string
  what: string
}

function scan() {
  const repoFiles = walk(REPO).map(f => path.relative(REPO, f))
  const known = tails(repoFiles)
  const exportsOf = new Map<string, Record<string, unknown>>()
  for (const p of readdirSync(path.join(REPO, 'packages'))) {
    const manifest = path.join(REPO, 'packages', p, 'package.json')
    if (!existsSync(manifest)) continue
    const json = JSON.parse(readFileSync(manifest, 'utf8'))
    exportsOf.set(json.name, json.exports ?? {})
  }
  const srcs = PACKAGES.map(p => path.join(REPO, 'packages', p, 'src'))
  const findings: Finding[] = []
  let comments = 0
  let checked = 0
  for (const pkg of PACKAGES) {
    const src = path.join(REPO, 'packages', pkg, 'src')
    if (!existsSync(src) || !statSync(src).isDirectory()) continue
    for (const file of walk(src).filter(f => /\.tsx?$/.test(f))) {
      const text = readFileSync(file, 'utf8')
      const rel = path.relative(REPO, file)
      const bases = [
        path.dirname(file),
        REPO,
        src,
        path.join(REPO, 'packages', pkg),
        path.join(REPO, 'apps/web/src'),
        path.join(REPO, 'apps/web'),
        path.join(REPO, 'apps/cli/src'),
        ...srcs,
      ]
      for (const c of commentsOf(file, text)) {
        comments++
        const line = text.slice(0, c.pos).split('\n').length
        const at = `${rel}:${line}`
        for (const d of c.text.match(DECISION) ?? []) findings.push({ pkg, at, what: d })
        if (FORKS.test(c.text)) findings.push({ pkg, at, what: 'a fork of the kit' })
        for (const m of c.text.matchAll(PATH_TOKEN)) {
          const token = m[1].replace(/[.,;:)]+$/, '')
          const before = c.text.slice(0, m.index)
          if (/import\(\s*['"`]$/.test(before)) continue
          if (token.startsWith('@rocketflare/shared/')) {
            checked++
            const problem = sharedProblem(token.slice('@rocketflare/shared/'.length))
            if (problem) findings.push({ pkg, at, what: `${token} (${problem})` })
            continue
          }
          if (token.startsWith('@rocketflare/')) {
            const hit = /^(@rocketflare\/[\w-]+)(?:\/(.*))?$/.exec(token)
            const exports = hit ? exportsOf.get(hit[1]) : undefined
            if (!hit || !exports || /[*<]/.test(token)) continue
            checked++
            const sub = hit[2] ? `./${hit[2].replace(/\.(ts|tsx)$/, '')}` : '.'
            if (!(sub in exports)) findings.push({ pkg, at, what: token })
            continue
          }
          if (token.startsWith('@') || /[*<[]/.test(token)) continue
          if (!(EXT.test(token) || ROOTS.test(token) || token.startsWith('.'))) continue
          checked++
          if (resolves(token, bases)) continue
          if (!token.startsWith('.') && (known.has(token) || known.has(stripModule(token))))
            continue
          findings.push({ pkg, at, what: token })
        }
      }
    }
  }
  return { findings, comments, checked }
}

describe('paths in kit package comments', () => {
  const { findings, comments, checked } = scan()

  it('reads the packages: thousands of comments, hundreds of paths', () => {
    expect(PACKAGES.length).toBeGreaterThanOrEqual(9)
    expect(comments).toBeGreaterThan(5000)
    expect(checked).toBeGreaterThan(700)
  })

  it('names only what exists, with no decision number and no fork, outside the ceilings', () => {
    const over = PACKAGES.flatMap(pkg => {
      const mine = findings.filter(f => f.pkg === pkg)
      return mine.length > (CEILING[pkg] ?? 0) ? mine.map(f => `${f.at} ${f.what}`) : []
    })
    expect(over).toEqual([])
  })

  it('keeps each ceiling tight, so a sweep lowers it', () => {
    for (const [pkg, ceiling] of Object.entries(CEILING)) {
      expect(findings.filter(f => f.pkg === pkg).length, pkg).toBe(ceiling)
    }
  })
})
