/**
 * The kit's Markdown names only what is there. Every tracked `.md` file outside `docs/plans/` and
 * `docs/upgrades/` (the history: plans and porting notes describe the tree as it was) is read, and
 * every reference it makes must resolve in this checkout:
 *
 * - a repository path in a code span, written from the root (`packages/kit-tools/bin/verify.mjs`,
 *   `docs/CONCEPTS.md`, `.claude/rules/kit/`), or from the workspace package the file lives in
 *   (`src/…`, `tests/…`, `bin/…` in a package's README): a tracked file or folder, a module
 *   specifier for one (no extension), or a git-ignored path (`.dev.vars`);
 * - a relative Markdown link outside a code span or fence;
 * - a `pnpm <script>` in a code span or a fenced block: defined at the root, in the file's own
 *   package, in `apps/web` for `pnpm web <script>`, or in the package a `--filter` names;
 * - for a command whose source is in `COMMAND_SOURCES`, each `--flag` it is written with, and the
 *   command of a kit `pnpm cli <group> <command>`: defined in that source.
 *
 * Narrow exclusions, each with its reason (below): a placeholder is a template, not a reference;
 * a path an app creates (its own guidance, its design, its lock) is
 * named by the kit before any app has one; `CHANGELOG.md` is the release index (history); the
 * vendored upstream of `/rf-security` names its own repository. Kit-only: a copy's docs are its own.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const REPO = path.resolve(__dirname, '../../../..')

const tracked = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], {
  cwd: REPO,
  encoding: 'utf8',
})
  .split('\n')
  .filter(f => f && existsSync(path.join(REPO, f)))
const fileSet = new Set(tracked)
const dirSet = new Set<string>()
for (const f of tracked) {
  let d = path.posix.dirname(f)
  while (d !== '.' && !dirSet.has(d)) {
    dirSet.add(d)
    d = path.posix.dirname(d)
  }
}
const exists = (p: string) => fileSet.has(p) || dirSet.has(p.replace(/\/$/, ''))
const topLevel = new Set(tracked.map(f => f.split('/')[0]))

/**
 * The files of the plugins installed here, other than the one the kit ships: a plugin's Markdown
 * is its author's, written in its own repository, and names that repository's paths.
 */
const VENDORED_PLUGINS = new Set(['example-feature'])
const installedPluginRoots = ['.rocketflare.json', '.rocketflare.local.json']
  .map(f => path.join(REPO, f))
  .filter(f => existsSync(f))
  .flatMap(
    f =>
      (JSON.parse(readFileSync(f, 'utf8')).surfaces ?? []) as {
        id: string
        kind?: string
        paths?: string[]
      }[]
  )
  .filter(s => s.kind === 'plugin' && !VENDORED_PLUGINS.has(s.id))
  .flatMap(s => s.paths ?? [])
  .map(p => p.replace(/\*+$/, ''))
  .filter(Boolean)

/** Files read. Each excluded folder or file says why. */
const SKIPPED: { test: (f: string) => boolean; why: string }[] = [
  {
    test: f => installedPluginRoots.some(root => f === root || f.startsWith(root)),
    why: 'an installed plugin: its docs are its author’s, and name its own repository’s paths',
  },
  { test: f => f.startsWith('docs/plans/'), why: 'plans: history of how the kit got here' },
  { test: f => f.startsWith('docs/upgrades/'), why: 'porting notes: each describes its release' },
  { test: f => f === 'CHANGELOG.md', why: 'the release index: one line per past release' },
  {
    test: f => f.startsWith('.claude/skills/rf-security/upstream/'),
    why: 'vendored text: it names paths of the repository it came from',
  },
]
const DOCS = tracked.filter(f => f.endsWith('.md') && !SKIPPED.some(s => s.test(f)))

/**
 * Paths an app creates that the kit repository never has: named by the kit's docs so an app knows
 * where its own things go. Matched as a prefix of the path.
 */
const APP_CREATED: { prefix: string; why: string }[] = [
  { prefix: 'docs/app/', why: "an app's own documents (guidance.app)" },
  { prefix: '.claude/rules/app/', why: "an app's own rules (guidance.app)" },
  { prefix: 'docs/design/', why: '/rf-design writes the design in an app' },
  {
    prefix: '.rocketflare.lock.json',
    why: 'a 1.0–1.5 app holds the retired lock until the upgrade to 1.6 deletes it',
  },
  {
    prefix: 'apps/web/tests/plugins/',
    why: "a plugin package's scaffold tests land here in an app",
  },
  { prefix: 'LICENSES/kit-MIT.txt', why: "/rf-adapt moves the kit's licence there in an app" },
  { prefix: 'docs/features/', why: '/rf-how-do-i writes a feature note there in an app' },
  { prefix: 'apps/web/src/host/', why: "`plugin add` writes a plugin's host files there" },
  { prefix: 'apps/web/public/', why: "`plugin add` writes a plugin's static files there" },
  { prefix: 'docs/plugins/', why: "`plugin add` copies a plugin's own docs there" },
  {
    prefix: 'apps/web/src/plugins/analytics/',
    why: 'the analytics plugin, once `plugin add` installs it',
  },
]

/** A template, not a reference: `<id>`, `*`, `…`, `X.Y.Z`, `{a,b}`, `$VAR`, a space. */
const PLACEHOLDER = /[<>*{}…$\s|=]|\.\.\.|X\.Y\.Z|NNNN|\bfoo\b/

const ignoredCache = new Map<string, boolean>()
function ignored(p: string): boolean {
  if (!ignoredCache.has(p)) {
    let out = false
    try {
      execFileSync('git', ['check-ignore', '-q', '--no-index', p], { cwd: REPO })
      out = true
    } catch {}
    ignoredCache.set(p, out)
  }
  return ignoredCache.get(p) as boolean
}

const MODULE_FORMS = ['', '.ts', '.tsx', '.mjs', '.mts', '.d.mts', '.js', '.md', '/index.ts']

function resolvesFrom(base: string, token: string): boolean {
  const clean = path.posix.normalize(path.posix.join(base, token)).replace(/\/$/, '')
  return MODULE_FORMS.some(e => exists(clean + e))
}

/** The workspace package a doc lives in (`packages/kit-core`, `apps/web`), or null. */
function packageOf(f: string): string | null {
  let d = path.posix.dirname(f)
  while (d !== '.') {
    if (fileSet.has(`${d}/package.json`)) return d
    d = path.posix.dirname(d)
  }
  return null
}

/** The doc's folder and each folder above it, up to its package (or the root). */
function foldersUp(doc: string, pkg: string | null): string[] {
  const out: string[] = []
  let d = path.posix.dirname(doc)
  while (true) {
    out.push(d)
    if (d === '.' || d === pkg) break
    d = path.posix.dirname(d)
  }
  return out
}

function pathProblem(doc: string, raw: string): string | null {
  const token = raw.replace(/:\d+(-\d+)?$/, '').replace(/[.,;:)]+$/, '')
  if (!token.includes('/') || /\s/.test(token)) return null
  if (/^[a-z]+:\/\/|^@|^-|^\/|^~/.test(token)) return null
  // A template (`packages/<id>/README.md`, `apps/web/src/api/services/…`) still names a real
  // folder up to its first placeholder: that much must exist.
  const segments = token.split('/')
  const cut = segments.findIndex(s => PLACEHOLDER.test(s))
  const checked = cut === -1 ? token : `${segments.slice(0, cut).join('/')}/`
  if (cut === 0 || (cut > 0 && cut < 2)) return null
  if (!/^[\w.@[\]/-]+$/.test(checked)) return null
  const first = segments[0]
  const pkg = packageOf(doc)
  const pkgRelative = /^(src|tests|bin|migrations)$/.test(first)
  if (!topLevel.has(first) && !pkgRelative) return null
  if (APP_CREATED.some(a => `${checked}/`.startsWith(a.prefix) || checked.startsWith(a.prefix)))
    return null
  if (topLevel.has(first) && resolvesFrom('.', checked)) return null
  // From the doc's folder or one above it up to its package (a plugin's guide names its own
  // `tests/…`); a doc outside a package (the root guides) writes them from any package
  // (`src/worker.ts` is apps/web's).
  if (
    pkgRelative &&
    [...foldersUp(doc, pkg), ...(pkg ? [] : packageDirs)].some(d => resolvesFrom(d, checked))
  )
    return null
  const forms = [checked, `${checked.replace(/\/$/, '')}/`]
  if (forms.some(f => ignored(f) || (pkg !== null && ignored(path.posix.join(pkg, f))))) return null
  return `path \`${raw}\``
}

function linkProblem(doc: string, target: string): string | null {
  if (/^(https?:|mailto:|#)/.test(target) || PLACEHOLDER.test(target)) return null
  if (/^(url|uri|link|href|path|file|target|x|y)$/i.test(target)) return null
  const t = decodeURI(target.split('#')[0])
  if (!t) return null
  const to = path.posix.normalize(path.posix.join(path.posix.dirname(doc), t))
  return exists(to) ? null : `link \`${target}\``
}

const scriptsCache = new Map<string, { name?: string; scripts: string[] }>()
function scriptsOf(dir: string) {
  if (!scriptsCache.has(dir)) {
    const p = path.join(REPO, dir, 'package.json')
    const json = existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : {}
    scriptsCache.set(dir, { name: json.name, scripts: Object.keys(json.scripts ?? {}) })
  }
  return scriptsCache.get(dir) as { name?: string; scripts: string[] }
}
const packageDirs = tracked
  .filter(f => f.endsWith('/package.json') && !f.includes('fixtures/'))
  .map(f => path.posix.dirname(f))
const dirByName = new Map(packageDirs.map(d => [scriptsOf(d).name, d]))
/** pnpm's own commands, which no package.json defines. */
const PNPM_BUILTINS = new Set(
  'install i add remove exec dlx run why update up list ls outdated store approve-builds rebuild link import audit create init licenses patch publish pack test'.split(
    ' '
  )
)

function scriptProblems(doc: string, span: string): string[] {
  const out: string[] = []
  const own = packageOf(doc) ?? '.'
  const re =
    /(?:^|[\s;&|(])pnpm\s+((?:--?[\w-]+(?:[ =](?!-)\S+)?\s+)*)([\w:.-]+)(?:\s+([\w:.-]+))?/g
  for (const m of span.matchAll(re)) {
    const [, flags, script, next] = m
    if (/^[-\d]/.test(script) || script.endsWith(':')) continue
    const filter = /--filter[ =](\S+)/.exec(flags)?.[1]
    if (filter) {
      const dir = filter.startsWith('./') ? filter.slice(2) : dirByName.get(filter)
      if (!dir || !existsSync(path.join(REPO, dir, 'package.json')))
        out.push(`\`pnpm --filter ${filter}\`: no such package`)
      else if (!PNPM_BUILTINS.has(script) && !scriptsOf(dir).scripts.includes(script))
        out.push(`\`pnpm --filter ${filter} ${script}\`: no such script`)
      continue
    }
    if (script === 'test' && scriptsOf('.').scripts.includes('test')) continue
    if (PNPM_BUILTINS.has(script)) continue
    if (script === 'web') {
      if (next?.endsWith(':')) continue
      if (next && !PNPM_BUILTINS.has(next) && !scriptsOf('apps/web').scripts.includes(next))
        out.push(`\`pnpm web ${next}\`: no such script in apps/web`)
      continue
    }
    if (scriptsOf('.').scripts.includes(script) || scriptsOf(own).scripts.includes(script)) continue
    out.push(`\`pnpm ${script}\`: no such script`)
  }
  return out
}

/** Commands whose subcommands and flags are checked, and the file that defines them. */
const COMMAND_SOURCES: Record<string, string> = {
  cli: 'apps/cli/src/cli.ts',
  integration: 'packages/kit-tools/bin/integration.mjs',
}
const sourceCache = new Map<string, string>()
const sourceOf = (rel: string) => {
  if (!sourceCache.has(rel)) sourceCache.set(rel, readFileSync(path.join(REPO, rel), 'utf8'))
  return sourceCache.get(rel) as string
}

/** A `pnpm cli` command or a flag the source does not define. Each command checked is counted. */
function commandProblems(span: string, counted: () => void): string[] {
  const out: string[] = []
  for (const m of span.matchAll(/(?:^|[\s;&|(])pnpm\s+(-s\s+)?([\w:-]+)((?:\s+[^\s;&)`]+)*)/g)) {
    const [, , script, tail] = m
    const rel = COMMAND_SOURCES[script]
    if (!rel) continue
    counted()
    const source = sourceOf(rel)
    const words = tail
      .split(/\s#|\s\|\s/)[0]
      .trim()
      .split(/\s+/)
      .filter(Boolean)
    if (script === 'cli') {
      const [group, command] = words
      const defined = (name: string) =>
        new RegExp(`\\.command\\(['"\`]${name}[\\s'"\`]`).test(source)
      // A group the source does not define is a plugin's (`pnpm cli example-feature`).
      if (group && defined(group) && command && /^[a-z][\w-]*$/.test(command) && !defined(command))
        out.push(`\`pnpm cli ${group} ${command}\`: no such command in ${rel}`)
    }
    for (const word of words) {
      const flag = /^(--[a-z][\w-]*)/.exec(word)?.[1]
      if (flag && !new RegExp(`${flag}(?![\\w-])`).test(source))
        out.push(`\`pnpm ${script} … ${flag}\`: no such flag in ${rel}`)
    }
  }
  return out
}

function scan() {
  const findings: string[] = []
  let paths = 0
  let commands = 0
  const checked = new Map<string, number>()
  for (const doc of DOCS) {
    const counted = () => checked.set(doc, (checked.get(doc) ?? 0) + 1)
    const raw = readFileSync(path.join(REPO, doc), 'utf8')
    const text = raw.replace(/<!--[\s\S]*?-->/g, m => m.replace(/[^\n]/g, ' '))
    // A worked example of files a reader would create (`/rf-how-do-i`'s orders domain) marks
    // itself, as `/rf-agent-docs`' check reads it: its paths are not checked, its commands are.
    const hypothetical = raw.includes('agent-docs-check: hypothetical')
    let fenced = false
    text.split('\n').forEach((line, i) => {
      const at = `${doc}:${i + 1}`
      if (/^\s*(```|~~~)/.test(line)) {
        fenced = !fenced
        return
      }
      if (fenced) {
        for (const p of scriptProblems(doc, line)) findings.push(`${at} ${p}`)
        for (const p of commandProblems(line, counted)) findings.push(`${at} ${p}`)
        if (/\bpnpm\s/.test(line)) commands++
        return
      }
      for (const m of line.matchAll(/`([^`\n]+)`/g)) {
        const span = m[1]
        paths++
        const p = hypothetical ? null : pathProblem(doc, span)
        if (p) findings.push(`${at} ${p}`)
        // "there is no `pnpm x`" names a command that is meant not to exist.
        if (/\bno $/.test(line.slice(0, m.index))) continue
        if (/\bpnpm\s/.test(span)) commands++
        for (const s of scriptProblems(doc, span)) findings.push(`${at} ${s}`)
        for (const s of commandProblems(span, counted)) findings.push(`${at} ${s}`)
      }
      for (const [, target] of line.replace(/`[^`\n]*`/g, '').matchAll(/\]\(([^)\s]+)\)/g)) {
        const p = linkProblem(doc, target)
        if (p) findings.push(`${at} ${p}`)
      }
    })
  }
  return { findings, paths, commands, checked }
}

describe('references in the kit’s Markdown', () => {
  const { findings, paths, commands, checked } = scan()

  it('reads the docs: a hundred and more files, thousands of spans, hundreds of commands', () => {
    expect(DOCS.length).toBeGreaterThan(100)
    expect(paths).toBeGreaterThan(5000)
    expect(commands).toBeGreaterThan(300)
  })

  it('names only paths that exist and pnpm scripts that are defined', () => {
    expect(findings).toEqual([])
  })

  it('R1. /rf-integrate names only paths, commands and flags that exist', () => {
    const skill = DOCS.filter(f => f.startsWith('.claude/skills/rf-integrate/'))
    expect(skill).toContain('.claude/skills/rf-integrate/SKILL.md')
    // It names the scaffold and the CLI, each with flags this test checks.
    expect(skill.reduce((n, f) => n + (checked.get(f) ?? 0), 0)).toBeGreaterThan(2)
    expect(findings.filter(f => skill.some(doc => f.startsWith(`${doc}:`)))).toEqual([])
  })
})
