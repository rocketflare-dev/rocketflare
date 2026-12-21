/**
 * The pure half of `packages/kit-tools/bin/rename.mjs`: name derivation, the ordered replacement classes, the
 * exclusion list and the "careful row" computations. No I/O and nothing runs at import time, so
 * `apps/web/tests/kit-only/rename-lib.test.ts` can drive it under vitest; `rename-lib.d.mts` beside
 * this file is the hand-written type surface (no `allowJs`).
 *
 * Every token the kit ships under its own name is one of nine classes, applied per file in the
 * order below — longest / most specific first — so a partial form can never win over a longer one:
 *
 *   scope    `@rocketflare/`             → `@<slug>/`        package scope + every import specifier
 *   env      `ROCKETFLARE` (any)         → `<UPPER>`         CLI env prefix, incl. the bare `ENV_PREFIX`
 *   domain   `rocketflare.dev|.local`    → `<domain>`        `noreply@`, `app.`, `staging.` prefixes kept
 *   cfgdir   `.rocketflare` (config dir) → `.<slug>`         `~/.rocketflare`, `CONFIG_DIR_NAME`
 *   dbuser   `postgres(ql)://rocketflare:` → `<snake>`       the Postgres OWNER must stay a plain
 *            `POSTGRES_USER: rocketflare`, `-U rocketflare`  identifier (db-roles.ts refuses `my-app`)
 *   snake    `rocketflare_`              → `<snake>_`        db names, RLS role, password, key prefix
 *   kebab    `rocketflare-`              → `<slug>-`         worker, queue, workflow, bucket
 *   display  `Rocketflare`               → display name      APP_NAME, titles, prose
 *   bare     `rocketflare` (word)        → `<slug>`          bin, `cfld.name`, root package, containers
 *
 * `domain` runs before `cfgdir` because `app.rocketflare.dev` contains `.rocketflare`; `dbuser`
 * runs before `bare` for the identifier reason above. Case-sensitive throughout. The theme names
 * and the rest of the kit's fixed names are kept verbatim: `KIT.fixed` (whole names) and
 * `KIT.fixedPatterns` (the `rocketflare.<x>` attribute namespace) keep them out of every class.
 * The app's brand file (`BRAND_TS`, `src/brand.ts`) is not translated: the rename writes its
 * values from the names it was given (`applyBrand`).
 */
import { applyHue, hueOf } from '../../design/brand.mjs'
import { SEALED_PACKAGE_RE } from '../../upgrade/release-manifest.mjs'

/** What the kit calls itself today — the left-hand side of every replacement. */
export const KIT = Object.freeze({
  slug: 'rocketflare',
  upper: 'ROCKETFLARE',
  display: 'Rocketflare',
  domains: ['rocketflare.dev', 'rocketflare.local'],
  /**
   * Upstream references restored after the pass: anything in the `rocketflare-dev` GitHub org —
   * the org alone, or `rocketflare-dev/<repo>` (the kit, its plugins, the mirrored neon-proxy
   * image, the reusable plugin CI). A renamed app still pulls those from upstream; rewritten, they
   * pointed at `<slug>-dev/…`, an org that does not exist (#37). `rocketflare-dev-postgres` and
   * friends are container names, not the org, and still move.
   */
  preservedPattern: /\brocketflare-dev(?:\/[\w.-]+|(?![\w-]))/g,
  /**
   * The kit's own website, restored after the pass like the org: the APEX `rocketflare.dev` with
   * nothing before it but a scheme, a space or punctuation — the plugin catalogue
   * (`rocketflare.dev/plugins`), the installer (`/install.sh`), the security page and its track
   * record (`/security/…`), and the site itself. Every address of the APP's sits on a prefix
   * (`app.`, `staging.`, `noreply@`, `admin@`) and still moves, so `[\w.@-]` before it is what
   * tells the two apart. Rewritten, the kit's links became pages on the app's own domain that do
   * not exist. `security@rocketflare.dev` moves on purpose: it is the default contact of a public
   * audit report (`/rf-security`), which in a copy is the app's own report.
   */
  sitePattern: /(?<![\w.@-])rocketflare\.dev\b/g,
  /**
   * Literal strings restored after the pass, longest first: the filenames that keep the KIT's
   * name in a renamed app.
   *
   * `.rocketflare.json` is deliberately not renamed — it describes the KIT, and a fixed path is
   * what lets `kit:upgrade` and `pnpm plugin` find it (D27, D31). Its sidecar and the retired lock
   * file (`.rocketflare.lock.json`, which the upgrade from 1.0–1.5 reads once) follow it, and
   * `rocketflare-plugin.json` is the ECOSYSTEM's filename, identical in every plugin repository.
   * Without these three, a copy renamed to `acme` looked for `.acme.json`, `.gitignore` stopped
   * ignoring the sidecar, and an app could never install any plugin at all.
   *
   * `rocketflare.dev/plugins` is the published plugin catalogue `pnpm plugin list --available`
   * points at — upstream, like the org; renamed, it became a page on the app's own domain.
   */
  preserved: [
    '.rocketflare.local.json',
    '.rocketflare.lock.json',
    'rocketflare.dev/plugins',
    'rocketflare-plugin.json',
    '.rocketflare.json',
  ],
  /**
   * Names that are the kit's in every app, kept verbatim like `preserved`, each as a whole name
   * (`rocketflare-agent`, never `rocketflare-agent-run`). Kit code that arrives as a package is
   * never translated into an app's names, so the names it runs under are the kit's:
   *
   * - the kit's two default theme names (`KIT_THEMES` in kit-ui's `kit-ui.tsx`, the scaffold's
   *   `ui/themes.ts`), which plugins' stylesheets name too; an app renames its own by hand;
   * - the kit's name itself (`KIT_NAME`, `@rocketflare/shared/kit/name`): the OTLP scope, and the
   *   word no plugin id may contain;
   * - the HKDF label of signed OAuth/SAML state (`plugins/api/secrets.ts`);
   * - the eval targets (`packages/kit-evals/src/*`) and the skill eval's opening sentence;
   * - the kit tooling's own switches (`ROCKETFLARE_GUARD` and the rest);
   * - the RLS role, `rocketflare_app`: kit-core's policies name it, and so do the app's migrations,
   *   its test environment and its database, which must agree with the sealed package;
   * - the security-audit sandbox's image and compose project, which kit-tools builds and the
   *   app's compose file and audit tools name.
   *
   * The app's own names are not here: the jobs queue and the API-key prefix come from `APP_SLUG`,
   * and the CLI's from `cli.ts`.
   */
  fixed: [
    'rocketflare-light',
    'rocketflare-dark',
    "KIT_NAME = 'rocketflare'",
    'rocketflare:signed-state:v1',
    'rocketflare-agent',
    'rocketflare-chat',
    'rocketflare-facts',
    'rocketflare-judge',
    'rocketflare-retrieval',
    'rocketflare-skill',
    'a copy of the Rocketflare kit',
    'ROCKETFLARE_ALLOW_ROOT',
    'ROCKETFLARE_BOOTSTRAP_SKIP',
    'ROCKETFLARE_GUARD',
    'ROCKETFLARE_UPDATE_CHECK',
    'ROCKETFLARE_PROC_VERSION',
    'ROCKETFLARE_WINDOWS_ROOT',
    'rocketflare_app',
    'rocketflare-security-sandbox',
    'rocketflare-security',
  ],
  /**
   * Fixed by pattern: the kit's attribute and symbol namespace, `rocketflare.<lowercase>` — the
   * span attributes (`rocketflare.tenant_id`, `rocketflare.${key}`) that the trace store, the
   * CLI's `traces` and every trace backend read, and the process-wide `Symbol.for(...)` keys.
   * Not the kit's domains (`rocketflare.dev`, `.local`), its files (`.rocketflare.json`), a git
   * URL (`/rocketflare.git`) or an address (`admin@rocketflare.example`).
   */
  fixedPatterns: [
    /(?<![\w.@/-])rocketflare\.(?!(?:dev|local|json|git|example)\b)(?=[a-z_$])/g,
    /**
     * The sealed packages' scope, and the contracts package they name: `@rocketflare/kit-*`,
     * a plugin built as a package (`@rocketflare/plugin-*`) and `@rocketflare/shared`. A sealed
     * package is never renamed (its bytes are the same in every
     * app), so the app's imports of it, its `package.json` dependencies and the plugins it
     * installs keep the kit's scope. The app's own packages (`web`, `cli`, `evals`) take its name.
     */
    /@rocketflare\/(?=kit-[a-z]|plugin-[a-z]|shared(?![\w-]))/g,
    /**
     * The security-audit runs folder, `~/.rocketflare/security-runs`: the sandbox command (sealed)
     * and the audit's own tools (the app's) must name one folder.
     */
    /\.rocketflare(?=(?:\/|', ')security-runs\b)/g,
    /**
     * The machine-wide test-server lock, `$TMPDIR/rocketflare-test-servers-<port>.lock`: every
     * checkout on the same test ports, the kit's and each app's, must name one file.
     */
    /rocketflare(?=-test-servers-)/g,
    /**
     * The build map's folders, `.rocketflare/build/` and `.rocketflare/builds/`: `pnpm map` (a kit
     * package) and the app's `.gitignore` and hooks must name the same ones.
     */
    /\.rocketflare(?=\/builds?\b)/g,
  ],
})

export const SLUG_RE = /^[a-z][a-z0-9-]*$/
export const HEX_COLOUR_RE = /^#[0-9a-fA-F]{6}$/

/** `null` when the slug is acceptable, else the sentence to print. */
export function validateSlug(slug) {
  if (typeof slug !== 'string' || slug.length === 0) return 'a slug is required'
  if (!SLUG_RE.test(slug)) {
    return `slug '${slug}' must match ${SLUG_RE} (lowercase, digits, hyphens; starts with a letter)`
  }
  if (slug === KIT.slug) return `slug '${slug}' is the kit's own name — pick the app's`
  if (slug.endsWith('-')) return `slug '${slug}' must not end with a hyphen`
  return null
}

/** `my-app` → `My App`. */
export function titleCase(slug) {
  return slug
    .split('-')
    .filter(Boolean)
    .map(part => part[0].toUpperCase() + part.slice(1))
    .join(' ')
}

/**
 * Every derived form of the new name. `display` defaults to Title Case of the slug; `domain`
 * to `<slug>.example.com` (a placeholder that is obviously not yours, like the kit's `.dev`).
 */
export function deriveNames(slug, display, options = {}) {
  const problem = validateSlug(slug)
  if (problem) throw new Error(problem)
  const snake = slug.replaceAll('-', '_')
  const domain = options.domain ?? `${slug}.example.com`
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(domain)) {
    throw new Error(`domain '${domain}' does not look like an apex host (example.com)`)
  }
  const colour = options.colour ?? null
  if (colour !== null && colourProblem(colour)) throw new Error(`colour: ${colourProblem(colour)}`)
  const trimmed = typeof display === 'string' ? display.trim() : ''
  // A newline here would break more than the rename: `kit:upgrade` and `plugin` translate kit
  // files and diffs with these same replacements, and a diff's hunk headers are only safe because
  // every substitution changes columns and never line counts.
  if (/[\r\n]/.test(trimmed)) {
    throw new Error('display name must be a single line')
  }
  return Object.freeze({
    slug,
    snake,
    upper: snake.toUpperCase(),
    display: trimmed.length > 0 ? trimmed : titleCase(slug),
    domain: domain.toLowerCase(),
    /** The API-key prefix as stored: `<snake>_`. */
    prefix: `${snake}_`,
    colour: colour === null ? null : colour.toLowerCase(),
  })
}

const escapeRegExp = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The ordered classes for one set of names. Each `pattern` is a fresh global RegExp. */
export function buildReplacements(names) {
  const kit = KIT.slug
  return [
    {
      id: 'scope',
      label: `@${kit}/`,
      pattern: new RegExp(`@${kit}/`, 'g'),
      replacement: `@${names.slug}/`,
    },
    { id: 'env', label: KIT.upper, pattern: new RegExp(KIT.upper, 'g'), replacement: names.upper },
    {
      id: 'domain',
      label: KIT.domains.join(' | '),
      pattern: new RegExp(`${kit}\\.(?:dev|local)\\b`, 'g'),
      replacement: names.domain,
    },
    {
      id: 'cfgdir',
      label: `.${kit} (config dir)`,
      pattern: new RegExp(`\\.${kit}(?![\\w.-])`, 'g'),
      replacement: `.${names.slug}`,
    },
    {
      id: 'dbuser',
      label: `${kit} (Postgres owner)`,
      pattern: new RegExp(`(postgres(?:ql)?://|POSTGRES_USER: |-U )${kit}\\b`, 'g'),
      replacement: `$1${names.snake}`,
    },
    {
      id: 'snake',
      label: `${kit}_`,
      pattern: new RegExp(`${kit}_`, 'g'),
      replacement: `${names.snake}_`,
    },
    {
      id: 'kebab',
      label: `${kit}-`,
      pattern: new RegExp(`${kit}-`, 'g'),
      replacement: `${names.slug}-`,
    },
    {
      id: 'display',
      label: KIT.display,
      pattern: new RegExp(escapeRegExp(KIT.display), 'g'),
      replacement: names.display,
    },
    { id: 'bare', label: kit, pattern: new RegExp(`\\b${kit}\\b`, 'g'), replacement: names.slug },
  ]
}

/** The class ids in application order — the columns of the dry-run table. */
export const CLASS_IDS = Object.freeze(buildReplacements(deriveNames('x')).map(c => c.id))

/**
 * A block of text the pass never rewrites: everything from a `<!-- rename:off -->` line to the next
 * `<!-- rename:on -->` (or the end of the file), the markers included. For a document that talks
 * about the kit in the kit's own names, such as `.claude/skills/rf-adapt/adapting.md` §0–§1 (the copy and the rename
 * themselves), beside parts that describe the app and do move (#146). The markers stay, so the
 * kit's file renders the same way at every upgrade.
 */
export const RENAME_OFF = '<!-- rename:off -->'
export const RENAME_ON = '<!-- rename:on -->'
const RENAME_OFF_BLOCK = new RegExp(
  `${escapeRegExp(RENAME_OFF)}[\\s\\S]*?(?:${escapeRegExp(RENAME_ON)}|$(?![\\s\\S]))`,
  'g'
)

const PRESERVE_MARK = i => `\u0000P${i}\u0000`
const OFF_MARK = i => `\u0000O${i}\u0000`
const UPSTREAM_MARK = i => `\u0000U${i}\u0000`
const FIXED_MARK = i => `\u0000F${i}\u0000`

/**
 * One pass over `text`: every class in order, counting matches per class. Returns the new text
 * (identical object when nothing matched) and `counts` keyed by class id.
 */
export function applyReplacements(text, names) {
  const counts = Object.fromEntries(CLASS_IDS.map(id => [id, 0]))
  let out = text
  let preservedHits = 0
  const off = []
  out = out.replace(RENAME_OFF_BLOCK, block => {
    preservedHits += 1
    off.push(block)
    return OFF_MARK(off.length - 1)
  })
  const upstream = []
  for (const pattern of [KIT.preservedPattern, KIT.sitePattern]) {
    out = out.replace(pattern, ref => {
      preservedHits += 1
      upstream.push(ref)
      return UPSTREAM_MARK(upstream.length - 1)
    })
  }
  // A fixed name is kept only as a whole name (`rocketflare-light`, never `rocketflare-lightbox`).
  const fixed = KIT.fixed.map(name => new RegExp(`${escapeRegExp(name)}(?![\\w-])`))
  const kept = [...KIT.preserved, ...KIT.fixed]
  kept.forEach((literal, i) => {
    const parts = out.split(i < KIT.preserved.length ? literal : fixed[i - KIT.preserved.length])
    preservedHits += parts.length - 1
    out = parts.join(PRESERVE_MARK(i))
  })
  // The fixed namespace: only the kit's name is held, whatever follows it is translated as usual.
  const namespaced = []
  for (const pattern of KIT.fixedPatterns) {
    out = out.replace(new RegExp(pattern.source, 'g'), ref => {
      preservedHits += 1
      namespaced.push(ref)
      return FIXED_MARK(namespaced.length - 1)
    })
  }
  for (const cls of buildReplacements(names)) {
    out = out.replace(cls.pattern, (...m) => {
      counts[cls.id] += 1
      // `$1` in the replacement is the captured context (dbuser); everything else is literal.
      return cls.replacement.includes('$1') ? cls.replacement.replace('$1', m[1]) : cls.replacement
    })
  }
  namespaced.forEach((ref, i) => {
    out = out.split(FIXED_MARK(i)).join(ref)
  })
  kept.forEach((literal, i) => {
    out = out.split(PRESERVE_MARK(i)).join(literal)
  })
  upstream.forEach((ref, i) => {
    out = out.split(UPSTREAM_MARK(i)).join(ref)
  })
  off.forEach((block, i) => {
    out = out.split(OFF_MARK(i)).join(block)
  })
  const total = Object.values(counts).reduce((a, b) => a + b, 0)
  return { text: total === 0 ? text : out, counts, total, preserved: preservedHits }
}

/** A web address with a path, its host captured. */
const WEB_ADDRESS = /\bhttps?:\/\/([\w.-]+)(?::\d+)?\/[^\s"'`<>)\]]*/gi
/**
 * A name in which the kit's name follows another word (`linear-rocketflare`, `my-rocketflare-app`)
 * or an MCP tool prefix carrying it (`mcp__linear-rocketflare__…`): the shapes of an outside
 * system's name, never the kit's own (its names lead with `rocketflare`).
 */
const OUTSIDE_NAME = new RegExp(
  `\\b[a-z0-9]+(?:[-_][a-z0-9]+)*[-_]${KIT.slug}\\b|\\bmcp__[\\w-]*${KIT.slug}[\\w-]*`,
  'gi'
)

/**
 * What in `text` the pass would rewrite that looks like the name of something outside the
 * repository (#204): a web address on a host that does not carry the kit's name, or an outside
 * name (`OUTSIDE_NAME`). The rename rewrites them like any other match and lists each for a
 * person to check (careful row l): an issue tracker's workspace or an MCP server keeps its own
 * name whatever the app is called. The kit's own tree yields none, so in a fresh copy every hit is
 * text the app wrote. A `rename:off` block is left out, as the pass leaves it.
 */
export function outsideNameHits(text, names) {
  const live = text.replace(RENAME_OFF_BLOCK, '')
  const hits = new Set()
  const moves = candidate => applyReplacements(candidate, names).text !== candidate
  for (const m of live.matchAll(WEB_ADDRESS)) {
    if (!new RegExp(KIT.slug, 'i').test(m[1] ?? '') && moves(m[0])) hits.add(m[0])
  }
  // A name inside an address is the address's: listed once, whole.
  for (const m of live.replace(WEB_ADDRESS, ' ').matchAll(OUTSIDE_NAME)) {
    if (moves(m[0])) hits.add(m[0])
  }
  return [...hits]
}

/**
 * Paths (repo-relative, POSIX) the pass never touches. Directories are matched as a leading
 * segment anywhere in the path; files exactly.
 */
export const EXCLUDED_DIRS = Object.freeze([
  'node_modules',
  'dist',
  '.git',
  '.wrangler',
  'coverage',
])
export const EXCLUDED_PATHS = Object.freeze([
  'pnpm-lock.yaml', // rewritten by the `pnpm install` the script runs at the end
  'LICENSE',
  'CODE_OF_CONDUCT.md',
  'SECURITY.md',
  'CONTRIBUTING.md',
  'apps/web/public/logo.svg',
  'apps/web/public/favicon.svg',
  'apps/web/src/ui/public/logo.svg', // the kit's mark — the bundled fallback (row f)
  'apps/web/src/ui/public/favicon.svg',
  'packages/kit-tools/bin/rename.mjs', // the tool must keep working after it has run
  'packages/kit-tools/src/setup/internal/rename-lib.mjs',
  'packages/kit-tools/src/setup/internal/rename-lib.d.mts',
  '.claude/skills/rf-adapt/SKILL.md', // the skill that drives this tool — written in the kit's terms
  '.claude/skills/rf-adapt/checklist.md',
  // The provenance file names the KIT, not the app: its repo URL, version and surface manifest
  // must survive verbatim or `pnpm kit:upgrade` loses the thing it descends from. `rename.mjs`
  // writes its `app` block itself, at the end of the pass.
  '.rocketflare.json',
  // The upgrade toolchain, for the same reason `rename.mjs` is here: it must keep working after
  // this has run, and it addresses `.rocketflare.json` by that literal name.
  'scripts/upgrade.mjs',
  'scripts/release.mjs',
  'packages/kit-tools/bin/release-check.mjs',
  'packages/kit-tools/src/upgrade/internal/upgrade-lib.mjs',
  'packages/kit-tools/src/upgrade/internal/upgrade-lib.d.mts',
  'CHANGELOG.md', // the kit's releases, described in the kit's own terms
])

/**
 * Excluded whole directories, matched by prefix. `docs/upgrades/` holds the kit's release notes:
 * kit-only, so no copy has them, but an app from 1.12 or earlier holds them verbatim, and
 * `kit:upgrade` recognises an untouched one (and deletes it) only while they are left untranslated. `.claude/skills/rf-upgrade/` drives the tool and names its files literally.
 * `apps/web/tests/kit-only/` is the kit's OWN tests (`kitOnly` in `packages/kit-tools/kit.json`): they assert
 * on the kit's token strings, and `packages/kit-tools/bin/rename.mjs` deletes them before the pass anyway.
 * `docs/design/` is the app's own design, written by `/rf-design` before the rename in the app's
 * names already: a mention of the kit's name there is about the kit or an outside system (#204).
 */
export const EXCLUDED_PREFIXES = Object.freeze([
  'docs/upgrades/',
  'docs/design/',
  '.claude/skills/rf-upgrade/',
  'apps/web/tests/kit-only/',
])

/**
 * A licence or notice file, anywhere in the tree: `LICENSE`, `LICENCE.md`, `LICENSE-MIT`, `COPYING`,
 * `NOTICE.txt`, or anything under a `LICENSES/` directory. Upper case only, so a source file such as
 * `notice.ts` or `License.tsx` is still translated. Its words are legal text naming a licensor, so no pass
 * may rewrite them: not the rename, and not a plugin install translating a plugin into the app's
 * names (a commercial plugin carries its licence inside the folder it installs into).
 */
export function isLicenceFile(relPath) {
  const segments = relPath.replaceAll('\\', '/').split('/')
  if (segments.slice(0, -1).includes('LICENSES')) return true
  return /^(LICEN[CS]E|COPYING|NOTICE)(\.(md|txt)|-[\w.-]+)?$/.test(segments.at(-1) ?? '')
}

/**
 * A sealed package's folder, `packages/kit-<name>/` or `packages/plugin-<id>/` (the release
 * manifest's one rule, `SEALED_PACKAGE_RE`): never translated. Its bytes are the release's in every
 * app (`kit:verify` checks them against the kit's or the plugin's own release manifest), and it
 * names nothing of the app's: the app's names reach it at run time.
 */
export const SEALED_PACKAGE_PATH = new RegExp(
  `^packages/${SEALED_PACKAGE_RE.source.replace(/^\^/, '').replace(/\$$/, '')}/`
)

export function isExcluded(relPath) {
  const p = relPath.replaceAll('\\', '/')
  if (SEALED_PACKAGE_PATH.test(p)) return true
  if (EXCLUDED_PATHS.includes(p)) return true
  if (isLicenceFile(p)) return true
  if (EXCLUDED_PREFIXES.some(prefix => p.startsWith(prefix))) return true
  return p.split('/').some(seg => EXCLUDED_DIRS.includes(seg))
}

/** Ignored-by-git files the pass still wants, when they exist: local config that names the DB. */
export const OPT_IN_IGNORED_PATHS = Object.freeze(['apps/web/.dev.vars'])

/** A NUL byte in the first 8 KiB is a binary; the pass skips it. */
export function isBinary(buffer) {
  const len = Math.min(buffer.length, 8192)
  for (let i = 0; i < len; i++) if (buffer[i] === 0) return true
  return false
}

// ---------------------------------------------------------------- careful rows

/** The CLI's entry: it passes the app's names (`CliNames`) to every command. */
export const CLI_TS = 'apps/cli/src/cli.ts'

const CLI_NAME_FIELDS = ['bin', 'envPrefix', 'configDir', 'apiKeyPrefix']

/**
 * Row (a): the names the CLI's entry passes, read from its `NAMES` literal, or null when the file
 * declares no such literal. Each field is `<field>: '<text>'`.
 */
export function readCliNames(source) {
  const block = source.match(/const NAMES(?::\s*CliNames)?\s*=\s*\{([^}]*)\}/)
  if (!block) return null
  const out = {}
  for (const field of CLI_NAME_FIELDS) {
    const m = block[1].match(new RegExp(`\\b${field}:\\s*'([^'\\n]*)'`))
    if (!m) return null
    out[field] = m[1]
  }
  return out
}

/**
 * The CLI names a renamed copy must run under: its command is the slug, its env variables carry
 * the upper snake prefix, its config sits in `~/.<slug>`, and the key prefix it redacts to is the
 * one the server derives from `APP_SLUG` (`<snake>_`).
 */
export function cliNamesFor(names) {
  return {
    bin: names.slug,
    envPrefix: names.upper,
    configDir: `.${names.slug}`,
    apiKeyPrefix: names.prefix,
  }
}

/** Each CLI name that does not read as `cliNamesFor(names)` says, as `{ field, got, want }`. */
export function cliNameMismatches(source, names) {
  const want = cliNamesFor(names)
  const got = readCliNames(source)
  return CLI_NAME_FIELDS.flatMap(field =>
    got?.[field] === want[field] ? [] : [{ field, got: got?.[field] ?? null, want: want[field] }]
  )
}

/** The sign-in panel's tagline: `design.json` `app.tagline`, or null when it has none. */
export function designTagline(designJson) {
  const t = designJson?.app?.tagline
  if (typeof t !== 'string') return null
  const line = t.trim()
  return line && !/[\r\n]/.test(line) && line.length <= 160 ? line : null
}

/** A wrangler toml with `APP_TAGLINE` set to `tagline`, or null when it declares none. */
export function applyTagline(source, tagline) {
  const re = /^(APP_TAGLINE[ \t]*=[ \t]*)"(?:[^"\\\n]|\\.)*"/m
  if (!re.test(source)) return null
  return source.replace(re, (_m, head) => `${head}${JSON.stringify(tagline)}`)
}

/** The app's brand file: plain data the rename writes rather than translates (`applyBrand`). */
export const BRAND_TS = 'apps/web/src/brand.ts'

/** A TypeScript string literal for `value`: single-quoted, unless the text holds a `'`. */
function tsString(value) {
  if (!value.includes("'")) return `'${value.replaceAll('\\', '\\\\')}'`
  return JSON.stringify(value)
}

/**
 * `src/brand.ts` with each given field's value set: `slug`, `name`, `tagline`, `devAccountDomain`.
 * The rename writes the file this way instead of through the token pass, so the brand is the
 * names it was given (the slug, the display name, the design's tagline, the `--domain`), not
 * whatever the kit's values translate to. Fields left undefined keep their value. Returns `{ source, missing }`:
 * `missing` names each field the file does not declare as `<field>: '<text>'`.
 */
export function applyBrand(source, fields) {
  const missing = []
  let out = source
  for (const [field, value] of Object.entries(fields)) {
    if (value === undefined) continue
    const re = new RegExp(
      `^(\\s*${field}:[ \\t]*)(?:'(?:[^'\\\\\\n]|\\\\.)*'|"(?:[^"\\\\\\n]|\\\\.)*")`,
      'm'
    )
    if (!re.test(out)) {
      missing.push(field)
      continue
    }
    out = out.replace(re, (_m, head) => `${head}${tsString(value)}`)
  }
  return { source: out, missing }
}

/** `#2563eb` → `37, 99, 235`. */
export function hexToRgb(hex) {
  const n = Number.parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].join(', ')
}

/** The problem with a `--colour` value, or null: a `#hex`, `rgb()`, `oklch()` or hue in degrees. */
export function colourProblem(colour) {
  return hueOf(colour).error ?? null
}

/**
 * Row (e): the palette turned to the colour's HUE. Every `oklch(L C H)` literal in the two token
 * files (the neutrals, the primary, the rail, the series, the selection, the tones) moves by the
 * same angle and keeps its lightness and chroma, which is what holds the contrast floors; the
 * flare and the state colours (hex) keep their own hue. `<meta name="theme-color">` in
 * `index.html` becomes the new light primary. The colour's own lightness is NOT used: the
 * primary stays as light as the kit's, so text on it still passes. The same code as brand.css
 * `--brand-hue` (`packages/kit-tools/src/design/brand.mjs` `applyHue`).
 */
export function applyColour({ tokensCss, themeCss, html }, colour) {
  const h = hueOf(colour)
  if (h.error) throw new Error(h.error)
  const r = applyHue({ tokensCss, themeCss, indexHtml: html }, h.hue)
  return {
    tokensCss: r.tokensCss,
    themeCss: r.themeCss,
    html: r.indexHtml,
    from: r.from,
    to: r.to,
    primary: r.primary,
    cssReplacements: r.rotated,
    htmlReplaced: r.indexHtml !== html,
    manual: [
      'an exact primary (its own lightness or chroma): set `--color-primary` and its derived tones in docs/design/brand.css (`/rf-design`)',
      `the comments in both files that name the kit's hue ${r.from} (now stale)`,
      'ui/brand/BrandMark.tsx, public/logo.svg and favicon.svg keep their own colours (row f)',
    ],
  }
}

// ---------------------------------------------------------------- the app's own version

/** The root version a renamed copy starts at: its own first release, not the kit's number. */
export const APP_START_VERSION = '0.1.0'

/** A renamed copy's `CHANGELOG.md`: its own releases from here on. */
export const APP_CHANGELOG = `# Changelog

Releases of this app. The kit releases it has absorbed are recorded in \`.rocketflare.json\`
(\`kit\`, \`history\`); the kit's repository describes each one in its own \`CHANGELOG.md\`.

## Unreleased
`

/**
 * Detach a copy's version from the kit's. The root `package.json` arrives carrying the kit's own
 * number and `CHANGELOG.md` the kit's releases; a copy is its own product, so its version restarts
 * at `APP_START_VERSION` and its changelog starts empty. Only while the root version still IS the
 * kit's (`kitVersion`, from `.rocketflare.json`): a re-run never resets an app's own numbering.
 * Only the top-level `"version"` value is rewritten, so the file's formatting survives.
 * Returns `null` when there is nothing to do.
 */
export function restartAppVersion(packageJson, kitVersion) {
  const pkg = JSON.parse(packageJson)
  if (typeof pkg.version !== 'string' || !kitVersion || pkg.version !== kitVersion) return null
  const text = packageJson.replace(/^(\s*"version"\s*:\s*")[^"]*(")/m, `$1${APP_START_VERSION}$2`)
  if (JSON.parse(text).version !== APP_START_VERSION) return null
  return { packageJson: text, from: pkg.version, to: APP_START_VERSION, changelog: APP_CHANGELOG }
}

/** The words of the kit's own `package.json` description, which a copy must not keep. */
const KIT_DESCRIPTION = 'the kit for agentic business applications'

/**
 * Describe the copy as itself. The root `package.json` arrives with the kit's description of the
 * kit; while it still says so, it becomes `<display> — pnpm workspace: …`. An app that wrote its
 * own keeps it. Only the top-level `"description"` value is rewritten, so the formatting survives.
 * Returns `null` when there is nothing to do.
 */
export function appDescription(packageJson, display) {
  const pkg = JSON.parse(packageJson)
  if (typeof pkg.description !== 'string' || !pkg.description.includes(KIT_DESCRIPTION)) return null
  const description = `${display} — pnpm workspace: apps/web (Hono API + React UI on Cloudflare Workers), apps/cli, packages/shared`
  const escaped = JSON.stringify(description).slice(1, -1).replaceAll('$', '$$$$')
  const text = packageJson.replace(
    /^(\s*"description"\s*:\s*")(?:[^"\\]|\\.)*(")/m,
    `$1${escaped}$2`
  )
  return JSON.parse(text).description === description ? text : null
}

// ---------------------------------------------------------------- argv

export const USAGE = `usage: node packages/kit-tools/bin/rename.mjs [--dry-run] [--force] [--skip-install]
                              [--domain <apex>] [--colour <#hex|hue>] <slug> ["Display Name"]

  <slug>            lowercase, digits, hyphens (my-app); becomes @<slug>/*, the worker, bin
  "Display Name"    what people see (APP_NAME, titles); default: Title Case of the slug
  --domain <apex>   replaces rocketflare.dev / rocketflare.local; default <slug>.example.com
  --colour <#hex|hue>  the brand hue (a colour's hue, or degrees); then run: pnpm web test:ui
  --dry-run         print the table of replacements per file and change nothing
  --force           run on a dirty git tree (commit or stash first, normally)
  --skip-install    do not run pnpm install / biome at the end (offline; run them yourself)
  --verbose         list every file: the replacements per file, each kit-only file, what is kept
  --lock            accepted for older scripts, and does nothing: a copy keeps no lock file

exit 0 ok · 1 error · 2 usage`

/** Parses argv (without node + script). Returns `{ error }` for a usage problem. */
export function parseArgs(argv) {
  if (argv.includes('--lock')) {
    return argv.length === 1 ? { lock: true } : { error: '--lock takes no other argument' }
  }
  const opts = {
    dryRun: false,
    force: false,
    skipInstall: false,
    verbose: false,
    domain: undefined,
    colour: undefined,
  }
  const positional = []
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--dry-run') opts.dryRun = true
    else if (a === '--force') opts.force = true
    else if (a === '--skip-install') opts.skipInstall = true
    else if (a === '--verbose') opts.verbose = true
    else if (a === '--domain' || a === '--colour' || a === '--color') {
      const v = argv[i + 1]
      if (v === undefined || v.startsWith('--')) return { error: `${a} needs a value` }
      opts[a === '--domain' ? 'domain' : 'colour'] = v
      i += 1
    } else if (a === '-h' || a === '--help') return { help: true }
    else if (a.startsWith('--')) return { error: `unknown option ${a}` }
    else positional.push(a)
  }
  if (positional.length === 0) return { error: 'a slug is required' }
  if (positional.length > 2) return { error: `unexpected argument '${positional[2]}'` }
  const [slug, display] = positional
  const problem = validateSlug(slug)
  if (problem) return { error: problem }
  if (opts.colour !== undefined && colourProblem(opts.colour)) {
    return { error: `--colour: ${colourProblem(opts.colour)}` }
  }
  return { ...opts, slug, display }
}
