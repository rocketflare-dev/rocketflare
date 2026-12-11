/**
 * The replant inventory's rules (docs/plans/hybrid-kit-1-0-phase-b4.md, Part 1): what each file of
 * a 0.x copy is, in the terms of what the replant does with it. Pure: paths, texts and small facts
 * in, verdicts out. The reads are `./git-read.mjs`, the normaliser `./normalise.mjs`, the run
 * `./inventory.mjs`.
 *
 * Every tracked file of the copy gets exactly ONE class, and every kit file at the pin the copy no
 * longer has gets the class `deleted`:
 *
 *   identical    a kit file at the pin, equal once translated and formatted: dropped
 *   own          no kit counterpart at the pin (or a kit-only one): carried; `kind` code, test,
 *                docs or config
 *   edited       a kit code or config file the copy changed, with its 1.0 `home` (scaffold, sealed
 *                with the package and module, or gone) and the kit's own change to it up to 1.0
 *   test         a kit test the copy changed, with its `test-homes` home
 *   guidance     a kit guidance file the copy changed, split by `separate`
 *   regenerated  a generated or machinery file the copy changed: never carried
 *   carry        taken by a mechanical writer, with the `seam` that takes it: migrations,
 *                provenance, tomls and CHANGELOG.md always; brand, theme, runtime names and hooks
 *                when edited
 *   plugin       a file of an installed plugin (not the kit's own), compared with its upstream
 *                where that can be read
 *   deleted      a kit file at the pin the copy does not have, with the surface it belongs to
 *
 * A file's id is `<class>-<10 hex>` from its class and path alone, so it is the same on every run
 * and survives commits that do not change the file's class.
 *
 * Kit repository only (`kitOnly`).
 */
import { createHash } from 'node:crypto'
import { globToRegExp } from '../../packages/kit-tools/src/gate/gate-changed.mjs'

export const CLASSES = Object.freeze([
  'identical',
  'own',
  'edited',
  'test',
  'guidance',
  'regenerated',
  'carry',
  'plugin',
  'deleted',
])

/** The release a copy replants from, at the earliest (R1). */
export const REPLANT_FROM = '0.51.0'

const compile = globs => globs.map(g => globToRegExp(g))
const anyOf = (res, p) => res.some(re => re.test(p))

/** Generated files: rebuilt by a command in 1.0, never carried. */
export const GENERATED = Object.freeze([
  'pnpm-lock.yaml',
  '**/public-functions.json',
  'apps/web/worker-configuration.d.ts',
  'docs/plugin-api.md',
  'docs/plugin-surface.json',
  'docs/ledger/**',
])

/** The kit's machinery in a copy: replaced by 1.0's, never carried. */
export const MACHINERY = Object.freeze([
  'launch.kit.json',
  '.claude/skills/rf-*/**',
  'scripts/**',
  'docs/upgrades/**',
  '.github/**',
  // A 1.0 pre-release's recorded package patches: the edits they hold are on disk in the package
  // files, found and re-made like any other edit; the patch files themselves are not carried.
  'patches/**',
])

/** Agent guidance and the kit's documents. */
export const GUIDANCE = Object.freeze([
  '**/CLAUDE.md',
  '**/KIT.md',
  '**/AGENTS.md',
  '.claude/**',
  'docs/**',
  'SETUP.md',
  'README.md',
])

/**
 * The carries a mechanical writer makes (Part 2.3), by seam. `always`: carried whatever the
 * comparison says (the copy's migrations are its database's history; its tomls hold its
 * resources). Otherwise only when the copy edited the file: an untouched one is what 1.0's own
 * rename writes from the app's names.
 */
export const CARRIES = Object.freeze([
  { seam: 'migrations', always: true, paths: ['apps/web/migrations/**'] },
  // An app's own release history since 0.16.2, whatever it holds.
  { seam: 'release', always: true, paths: ['CHANGELOG.md'] },
  // The app's legal and disclosure choices, when it changed the kit's (carry-release.mjs).
  { seam: 'release', always: false, paths: ['LICENSE', 'SECURITY.md'] },
  {
    seam: 'tomls',
    always: true,
    paths: ['apps/web/wrangler.toml', 'apps/web/wrangler.staging.toml'],
  },
  {
    seam: 'brand',
    always: false,
    paths: [
      'apps/web/src/ui/hooks/useAppInfo.ts',
      'apps/web/src/ui/lib/login-panel.ts',
      'apps/web/src/ui/lib/dev-accounts.ts',
      'apps/web/src/ui/components/LoginArt.tsx',
      'apps/web/src/ui/components/shared/LogoMark.tsx',
      'apps/web/src/ui/public/logo.svg',
      'apps/web/src/ui/public/favicon.svg',
    ],
  },
  {
    seam: 'theme',
    always: false,
    paths: [
      'apps/web/src/shared/theme-tokens.css',
      'apps/web/src/ui/index.css',
      'apps/web/src/ui/index.html',
      'apps/web/src/ui/public/assets/theme-init.js',
      'apps/web/src/ui/components/ThemeToggle.tsx',
    ],
  },
  {
    seam: 'runtime-names',
    always: false,
    paths: ['apps/web/src/api/utils/core/hash.ts', 'apps/cli/src/config.ts'],
  },
  { seam: 'hooks', always: false, paths: ['.claude/settings.json'] },
])

/**
 * Edits 1.0 has a seam for (Part 1.1 step 7, Part 3.4): a tag on an `edited` file, a hint for the
 * item loop. The file is still an item.
 */
export const SEAM_TAGS = Object.freeze([
  { tag: 'brand', paths: ['apps/web/src/ui/components/AuthCard.tsx'] },
  { tag: 'roles', paths: ['apps/web/src/permissions/**', 'packages/shared/src/permissions.ts'] },
  { tag: 'entity-types', paths: ['**/knowledge/entity-types.ts'] },
  {
    tag: 'agents',
    paths: [
      'apps/web/src/api/services/agents/registry.ts',
      'apps/web/src/api/services/prompts.ts',
      'packages/shared/src/ai/prompts.ts',
      'packages/shared/src/ai/agents.ts',
    ],
  },
  {
    tag: 'nav',
    paths: [
      'apps/web/src/ui/lib/navigation.ts',
      'apps/web/src/ui/components/SideNav.tsx',
      'apps/web/src/ui/components/UserMenu.tsx',
      'apps/web/src/ui/hooks/useNavBadges.ts',
    ],
  },
  { tag: 'response-headers', paths: ['apps/web/src/api/middleware/security-headers.ts'] },
  {
    tag: 'assembly',
    paths: [
      'apps/web/src/app.ts',
      'apps/web/src/app-ui.ts',
      'apps/web/src/app-schema.ts',
      'apps/web/src/ui/main.tsx',
      'apps/web/src/units/**',
      'apps/cli/src/app.ts',
      'packages/shared/src/app.ts',
      'packages/shared/src/units.ts',
    ],
  },
  {
    tag: 'plugins',
    paths: [
      'apps/web/src/plugins/server.ts',
      'apps/web/src/plugins/ui.ts',
      'apps/web/src/plugins/schema.ts',
      'apps/web/src/plugins/worker-exports.ts',
      'packages/shared/src/plugins/index.ts',
      'apps/cli/src/plugins/index.ts',
    ],
  },
  {
    tag: 'config',
    paths: [
      '**/package.json',
      '**/tsconfig*.json',
      '**/vite.config.*',
      '**/vitest.config.*',
      'biome.json',
      'apps/web/.dev.vars.example',
      'pnpm-workspace.yaml',
    ],
  },
])

const GENERATED_RE = compile(GENERATED)
const MACHINERY_RE = compile(MACHINERY)
const GUIDANCE_RE = compile(GUIDANCE)
const CARRY_RE = CARRIES.map(c => ({ ...c, re: compile(c.paths) }))
const SEAM_RE = SEAM_TAGS.map(s => ({ ...s, re: compile(s.paths) }))

/** True for a test file: under a `tests/` folder, or named `*.test.*`, `*.spec.*`, `*.eval.*`. */
export function isTestPath(p) {
  return /(^|\/)tests?\//.test(p) || /\.(test|spec|eval)\.[cm]?[jt]sx?$/.test(p)
}

/** True for a guidance or documentation path (`GUIDANCE`). */
export function isGuidancePath(p) {
  return anyOf(GUIDANCE_RE, p)
}

/** `'generated'`, `'machinery'` or null. */
export function regeneratedKind(p) {
  if (anyOf(GENERATED_RE, p)) return 'generated'
  if (anyOf(MACHINERY_RE, p)) return 'machinery'
  return null
}

/** The carry a path is taken by: `{ seam, always }`, or null. */
export function carryOf(p) {
  const c = CARRY_RE.find(c => anyOf(c.re, p))
  return c ? { seam: c.seam, always: c.always } : null
}

/** The seam tags of an edited path, in `SEAM_TAGS` order. */
export function seamTagsOf(p) {
  return SEAM_RE.filter(s => anyOf(s.re, p)).map(s => s.tag)
}

const CONFIG_NAME_RE =
  /(^|\/)(package\.json|tsconfig[^/]*\.json|biome\.jsonc?|pnpm-workspace\.yaml|\.npmrc|\.nvmrc|\.node-version|\.gitignore|\.gitattributes|\.editorconfig|\.dev\.vars\.example|[^/]*\.config\.[cm]?[jt]s)$/

/** An own file's kind: `test`, `docs`, `config` or `code` (assets count as code). */
export function ownKind(p) {
  if (isTestPath(p)) return 'test'
  if (isGuidancePath(p) || /\.(md|mdx|txt)$/i.test(p)) return 'docs'
  if (
    CONFIG_NAME_RE.test(p) ||
    /\.(toml|ya?ml)$/.test(p) ||
    p.startsWith('.github/') ||
    /(^|\/)\.env[^/]*$/.test(p)
  ) {
    return 'config'
  }
  return 'code'
}

/** An edited code file's area: `config` for configuration, else `code`. */
export function editedArea(p) {
  return ownKind(p) === 'config' ? 'config' : 'code'
}

/** The deterministic id of a file in a class. */
export function itemId(cls, p) {
  return `${cls}-${createHash('sha256').update(`${cls}\0${p}`).digest('hex').slice(0, 10)}`
}

/** sha256 of a text, the first 16 hex digits: the evidence a comparison records. */
export function textHash(text) {
  if (text === null || text === undefined) return null
  return createHash('sha256').update(text).digest('hex').slice(0, 16)
}

const MODULE_EXTENSION = /\.(?:d\.[cm]?ts|tsx?|mts|cts|mjs|cjs|jsx?)$/

/**
 * A 1.0 path's home: `{ kind: 'sealed', package, module }` in a `packages/kit-<x>` folder (the
 * module is the subpath for a file under `src/`, else null), `{ kind: 'plugin-package', package }`
 * in a `packages/plugin-<id>` folder, `{ kind: 'scaffold' }` elsewhere, `{ kind: 'gone' }` for null.
 */
export function homeKindOf(path) {
  if (path === null) return { kind: 'gone' }
  const m = /^packages\/((?:kit|plugin)-[^/]+)\/(.*)$/.exec(path)
  if (!m) return { kind: 'scaffold' }
  if (m[1].startsWith('plugin-')) return { kind: 'plugin-package', package: m[1] }
  let module = null
  if (m[2].startsWith('src/') && MODULE_EXTENSION.test(m[2])) {
    const bare = m[2].slice('src/'.length).replace(MODULE_EXTENSION, '')
    const mod = bare === 'index' ? '' : bare.replace(/\/index$/, '')
    module = mod === '' ? '.' : `./${mod}`
  }
  return { kind: 'sealed', package: m[1], module }
}

/**
 * A sealed module's tier from its package's `exports` (keys of `package.json` `exports`):
 * `public` when exported and not under `internal/`, `kit-internal` when exported under it,
 * `private` when not exported, null when the module is unknown.
 */
export function tierOf(module, exportsKeys) {
  if (module === null || !exportsKeys) return null
  if (!exportsKeys.includes(module)) return 'private'
  return /(^|\/)internal(\/|$)/.test(module) ? 'kit-internal' : 'public'
}

/**
 * Where an old kit file went in 1.0: the git rename map checked against the layout's own
 * prediction. `layout` is a path, a list of paths (a file split in two, as `test-homes.json` records
 * for a test cut into the app's half and a package's), or null when the layout does not place it.
 *
 * `git` is `{ status: 'unchanged'|'modified'|'renamed'|'deleted', to, score }`; `exists(path)`
 * answers for the 1.0 tree. The rule:
 * - the two agree (git's path is the layout's, or one of its list): git's path;
 * - the layout names a path 1.0 has and git another (a split file git paired with the wrong half,
 *   a rewritten file git called deleted, or a stub git kept at the old path): the layout's, and
 *   the disagreement is recorded with `trusted: 'layout'`;
 * - the layout names only paths 1.0 does not have (a module moved again after the layout was
 *   written): git's, recorded with `trusted: 'git'`.
 * A list of more than one path is returned as `split`.
 */
export function resolveHome(git, layout, exists) {
  const gitPath = git.status === 'deleted' ? null : git.to
  const list = layout === null || layout === undefined ? [] : [layout].flat()
  const split = list.length > 1 ? { split: list } : {}
  const base = { path: gitPath, source: 'git', score: git.score ?? null, ...split }
  if (list.length === 0 || list.includes(gitPath)) return base
  const named = list.length === 1 ? list[0] : list
  const there = list.find(p => exists(p))
  if (there) {
    return {
      path: there,
      source: 'layout',
      score: git.score ?? null,
      ...split,
      disagreement: { git: gitPath, layout: named, trusted: 'layout' },
    }
  }
  return { ...base, disagreement: { git: gitPath, layout: named, trusted: 'git' } }
}

/** True when the kit's own change from the pin to 1.0 re-applies an edit without judgement. */
export const SMALL_KIT_CHANGE = 10
export const isSmallKitChange = change =>
  change !== null && !change.binary && change.added + change.removed <= SMALL_KIT_CHANGE

/**
 * The surface a deleted kit path belongs to: the first surface of the pin's manifest whose
 * `paths` match it (`{ id, kind }`), `migrations` for a kit migration, or null.
 */
export function surfaceOf(p, surfaces) {
  if (p.startsWith('apps/web/migrations/')) return { id: 'migrations', kind: 'migrations' }
  for (const s of surfaces ?? []) {
    if (anyOf(compile(s.paths ?? []), p)) return { id: s.id, kind: s.kind }
  }
  return null
}

/**
 * Where an installed plugin's host file came from in its own repository (`subdir` the plugin's
 * folder there): a skill from `skills/<dir>/`, a released note from `docs/upgrades/`, anything
 * else at the same path.
 */
export function pluginUpstreamPath(p, id, subdir) {
  const at = rel => (subdir ? `${subdir.replace(/\/$/, '')}/${rel}` : rel)
  const skill = /^\.claude\/skills\/([^/]+)\/(.+)$/.exec(p)
  if (skill) return at(`skills/${skill[1]}/${skill[2]}`)
  const note = `docs/plugins/${id}/upgrades/`
  if (p.startsWith(note)) return at(`docs/upgrades/${p.slice(note.length)}`)
  return at(p)
}

/** The plugin surface (`kind: 'plugin'`) whose `paths` hold `p`, or null. */
export function pluginOf(p, plugins) {
  for (const s of plugins) if (anyOf(compile(s.paths ?? []), p)) return s
  return null
}

/** Normalise a git remote URL for comparison: no scheme, no credentials, no `.git`, lower case. */
export function repoKey(url) {
  if (typeof url !== 'string' || url === '') return null
  return url
    .trim()
    .replace(/^[a-z+]+:\/\//i, '')
    .replace(/^[^@/]+@/, '')
    .replace(/:(?!\d)/, '/')
    .replace(/\.git$/, '')
    .replace(/\/$/, '')
    .toLowerCase()
}

/**
 * Where an installed plugin came from, the one rule every replant step reads:
 *
 * - `kit`: the kit's own reference plugin (a plugin surface of the kit's manifest at the pin, or a
 *   surface whose `source.repo` is the kit's repository);
 * - `app`: the app wrote it. 0.x `plugin add` always records a `source.repo` (the manifest's
 *   `repo`, else the source's remote; an install with neither is refused), so an app-owned plugin
 *   is recognised by that repository being the copy's OWN (one of its git remotes), or by a record
 *   with no repository, `local` or `.` (a hand-written surface, and 1.0's spelling for an app's own
 *   plugin package);
 * - `external`: anything else (the kit's public plugins repository, a vendor's, another private
 *   one). Whether it can be compared is a separate question: its clone may not be on this machine.
 *
 * `kitRepo` and `copyRepos` are `repoKey`s; `pinPluginIds` the kit's plugin ids at the pin.
 */
export function pluginOrigin(
  surface,
  { kitRepo = null, pinPluginIds = new Set(), copyRepos = [] }
) {
  const repo = surface?.source?.repo
  if (pinPluginIds.has(surface?.id) || (kitRepo && repoKey(repo) === kitRepo)) return 'kit'
  if (!repo || repo === 'local' || repo === '.') return 'app'
  if (copyRepos.includes(repoKey(repo))) return 'app'
  return 'external'
}

/**
 * The local directory a git remote URL names (an absolute or relative path, `file://`), resolved
 * from `dir`; null for a network URL (`https://`, `ssh://`, `git@host:`).
 */
export function localRemoteDir(url, dir) {
  const u = String(url ?? '').trim()
  if (!u) return null
  if (u.startsWith('file://')) return decodeURIComponent(u.slice('file://'.length))
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(u) || /^[^/\s]+@[^/\s]+:/.test(u)) return null
  if (u.startsWith('/')) return u
  if (u.startsWith('.') || u.startsWith('~')) {
    if (u.startsWith('~')) return null
    return `${dir.replace(/\/$/, '')}/${u}`
  }
  return null
}

/**
 * The repositories the copy at `dir` stands for: the `repoKey` of each of its git remotes and, for
 * a remote that is a local path (a scratch clone of a clone), that repository's remotes in turn
 * (`depth` levels). An app-owned plugin records the copy's OWN repository (`pluginOrigin`), which a
 * clone whose origin is a local path does not name. `remotesOf(dir)` gives `git remote -v`'s output
 * there (null when it is no repository).
 */
export function copyRepoKeys(dir, remotesOf, depth = 3) {
  const keys = new Set()
  const seen = new Set()
  const walk = (at, left) => {
    if (seen.has(at)) return
    seen.add(at)
    const out = remotesOf(at)
    if (out == null) return
    for (const k of remoteKeysOf(out)) keys.add(k)
    if (left <= 0) return
    for (const line of String(out).split('\n')) {
      const local = localRemoteDir(line.split(/\s+/)[1], at)
      if (local) walk(local, left - 1)
    }
  }
  walk(dir, depth)
  return [...keys]
}

/** The `repoKey` of each git remote of the repository at `dir` (none: an empty list). */
export function remoteKeysOf(gitOut) {
  return [
    ...new Set(
      String(gitOut ?? '')
        .split('\n')
        .map(l => l.split(/\s+/)[1])
        .map(repoKey)
        .filter(Boolean)
    ),
  ]
}
