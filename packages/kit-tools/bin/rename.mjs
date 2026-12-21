#!/usr/bin/env node
/**
 * Rename a fresh copy of the kit to your app — `.claude/skills/rf-adapt/adapting.md` §1 as one command.
 *
 *   node packages/kit-tools/bin/rename.mjs [--dry-run] [--force] [--skip-install]
 *                           [--domain <apex>] [--colour <#hex|hue>] <slug> ["Display Name"]
 *
 * Walks every text file git knows about (tracked + untracked, `.gitignore` honoured, plus
 * `apps/web/.dev.vars` when it exists so the local DB URL follows the compose file), applies the
 * nine ordered replacement classes from `packages/kit-tools/src/setup/internal/rename-lib.mjs`, then checks and reports the
 * rows a rename cannot do blindly ("careful rows", the letters in `.claude/skills/rf-adapt/adapting.md`):
 *
 *   (a) the runtime names: `src/brand.ts` `slug` is WRITTEN (the server derives the jobs queue
 *       and the API-key prefix from it), the CLI's `NAMES` must come out as the slug, `<UPPER>`,
 *       `.<slug>` and `<snake>_` — checked, warned
 *   (b) `apps/web/migrations/**` names the RLS role — rename BEFORE the first migration — warned
 *   (c) the docker `container_name`s / volume — renamed, reported
 *   (d) staging names keep `-staging` — the parity test is the proof — reported
 *   (e) `--colour` turns the whole palette to the colour's hue, keeping every lightness — reported
 *   (f) the logo is a human choice (`APP_LOGO_URL`, `APP_FAVICON_URL`) — reported;
 *       `APP_TAGLINE` is set from the design; `src/brand.ts` (the slug, the UI's fallback name and
 *       tagline, the dev accounts' domain) is WRITTEN from the names, never translated (`applyBrand`)
 *
 * First it DELETES what only the kit is — every file under a `kitOnly` glob in `packages/kit-tools/kit.json`
 * (the kit's own tests, workflows and maintainer scripts) — unwires their vitest project, and drops
 * every package.json script and `.claude/settings.json` hook that names one (`docs/CONCEPTS.md` §13).
 * `SECURITY.md` becomes the app's own (the kit's points reporters at the kit's advisories), and
 * `.rocketflare.json` gains `kitOnlyScripts`, the script names it removed (kit text still names them; `/rf-agent-docs`
 * reads the list so a copy's docs check expects them to be missing).
 *
 * It also detaches the copy's version: the root `package.json` restarts at 0.1.0 and `CHANGELOG.md`
 * starts empty, while the root version is still the kit's (`restartAppVersion`). The kit version the
 * copy came from stays in `.rocketflare.json`.
 *
 * `--dry-run` prints the per-file table and touches nothing (and skips the dirty-tree check).
 * The real run refuses a dirty tree without `--force`, writes, runs `pnpm install` (the lockfile
 * follows the package names), regenerates the plugin surface (`packages/kit-tools/plugin-surface.json` and
 * `docs/plugin-api.md`, so the copy's surface is built from its own renamed source) and `biome check --write` (a shorter or longer name re-wraps lines),
 * then prints the verify line. It writes no lock file: an upgrade compares the copy with the
 * release it was born from (`kit.version`). `--lock`, which wrote one, is accepted and does
 * nothing. It never touches a sealed package (`packages/kit-*`, `packages/plugin-*`):
 * their bytes are the release's in every app, and `pnpm kit:verify` checks them. Exit 0 ok · 1 error · 2 usage.
 * Zero dependencies, Node ≥ 24.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { testTiers, writtenFormEdits } from '../src/gate/test-tiers.mjs'
import { readKitLists } from '../src/repository/internal/kit-lists.mjs'
import { formatJson } from '../src/repository/json-format.mjs'
import {
  appDescription,
  applyBrand,
  applyColour,
  applyReplacements,
  applyTagline,
  BRAND_TS,
  CLASS_IDS,
  CLI_TS,
  cliNameMismatches,
  deriveNames,
  designTagline,
  isBinary,
  isExcluded,
  KIT,
  OPT_IN_IGNORED_PATHS,
  outsideNameHits,
  parseArgs,
  restartAppVersion,
  USAGE,
} from '../src/setup/internal/rename-lib.mjs'
import {
  kitOnlyGlobs,
  matchesAny,
  stripKitOnlyHooks,
  stripKitOnlyWiring,
} from '../src/upgrade/internal/upgrade-lib.mjs'
import { kitManifestProblem } from '../src/upgrade/release-manifest.mjs'
import { TreeLockBusy, takeTreeLock } from '../src/upgrade/tree-lock.mjs'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const THEME_CSS = 'apps/web/src/ui/theme.css'
const THEME_TOKENS_CSS = 'apps/web/src/shared/theme-tokens.css'
const INDEX_HTML = 'apps/web/src/ui/index.html'
const WRANGLER_TOMLS = ['apps/web/wrangler.toml', 'apps/web/wrangler.staging.toml']
const DESIGN_JSON = 'docs/design/design.json'
const MIGRATIONS_DIR = 'apps/web/migrations/'
const DEV_VARS = 'apps/web/.dev.vars'
// The two package.json files that could wire the kit-only vitest project (or a kit-only script).
const PACKAGE_JSONS = ['package.json', 'apps/web/package.json']
// Claude Code's project settings: the maintainer nudges are registered here as hooks.
const CLAUDE_SETTINGS = '.claude/settings.json'
const SECURITY_MD = 'SECURITY.md'

const out = (...lines) => console.log(lines.join('\n'))
const warn = (...lines) => console.error(lines.join('\n'))

function git(args) {
  return execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8' })
}

/** Best-effort: running containers by name, or [] when docker is absent. */
function runningContainers() {
  try {
    return execFileSync('docker', ['ps', '--format', '{{.Names}}'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 5000,
    })
      .split('\n')
      .filter(Boolean)
  } catch {
    return []
  }
}

/**
 * `.rocketflare.json`, or null when it is missing or unreadable. Read as plain JSON, like
 * `stampManifest`: the rename grows no dependency on `manifest.mjs`.
 */
function readKitManifest() {
  const file = path.join(REPO_ROOT, '.rocketflare.json')
  try {
    return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null
  } catch {
    return null
  }
}

/**
 * The kit's own tests (`kitOnly` in `packages/kit-tools/kit.json`, `docs/CONCEPTS.md` §13): every file git
 * knows about under one of those globs. They assert things only the kit is — its version chain, its
 * release and rename machinery — so a copy never carries them, and this is where a copy is born.
 */
/** The kit-only files by top folder, largest first: `scripts 120 · apps/web/tests 300`. */
function kitOnlyByFolder(files) {
  const counts = new Map()
  for (const rel of files) {
    const parts = rel.split('/')
    const key = parts.slice(0, parts[0] === 'apps' || parts[0] === 'packages' ? 2 : 1).join('/')
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return [...counts]
    .sort((a, b) => b[1] - a[1])
    .map(([dir, n]) => `${dir} ${n}`)
    .join(' · ')
}

function kitOnlyFiles() {
  const globs = kitOnlyGlobs(readKitLists(REPO_ROOT))
  return git(['ls-files', '-z', '--cached', '--others', '--exclude-standard'])
    .split('\0')
    .filter(rel => rel && matchesAny(rel, globs) && existsSync(path.join(REPO_ROOT, rel)))
    .sort()
}

/** Delete one file, then every parent directory it leaves empty (never the repo root). */
function removeWithEmptyParents(rel) {
  rmSync(path.join(REPO_ROOT, rel), { force: true })
  let dir = path.dirname(path.join(REPO_ROOT, rel))
  while (dir.startsWith(`${REPO_ROOT}${path.sep}`) && readdirSync(dir).length === 0) {
    rmdirSync(dir)
    dir = path.dirname(dir)
  }
}

/** Repo-relative POSIX paths of every candidate file: git's view + the opt-in ignored ones. */
function candidateFiles(skip = new Set()) {
  const listed = git(['ls-files', '-z', '--cached', '--others', '--exclude-standard'])
    .split('\0')
    .filter(Boolean)
  const set = new Set(listed)
  for (const p of OPT_IN_IGNORED_PATHS) if (existsSync(path.join(REPO_ROOT, p))) set.add(p)
  const files = []
  for (const rel of [...set].sort()) {
    if (isExcluded(rel) || skip.has(rel)) continue
    let st
    try {
      st = lstatSync(path.join(REPO_ROOT, rel))
    } catch {
      continue // in the index, gone on disk (a staged deletion)
    }
    if (!st.isFile()) continue // symlinks (AGENTS.md → CLAUDE.md) and directories
    files.push(rel)
  }
  return files
}

function renderTable(rows) {
  const header = ['file', ...CLASS_IDS, 'total']
  const body = rows.map(r => [r.rel, ...CLASS_IDS.map(id => r.counts[id] || ''), r.total])
  const totals = ['TOTAL', ...CLASS_IDS.map(id => rows.reduce((n, r) => n + r.counts[id], 0))]
  totals.push(rows.reduce((n, r) => n + r.total, 0))
  const all = [header, ...body, totals].map(row => row.map(String))
  const widths = header.map((_, i) => Math.max(...all.map(row => row[i].length)))
  const line = row =>
    row.map((cell, i) => (i === 0 ? cell.padEnd(widths[i]) : cell.padStart(widths[i]))).join('  ')
  const rule = widths.map(w => '-'.repeat(w)).join('  ')
  return [line(all[0]), rule, ...all.slice(1, -1).map(line), rule, line(all.at(-1))].join('\n')
}

/** Sets `APP_TAGLINE` in each wrangler toml that declares one; answers the tomls it was set in. */
function setTagline(tagline, current, edits) {
  const setIn = []
  for (const toml of WRANGLER_TOMLS) {
    if (!existsSync(path.join(REPO_ROOT, toml))) continue
    const source = current(toml)
    const withTagline = applyTagline(source, tagline)
    if (withTagline === null) continue
    if (withTagline !== source) edits.set(toml, withTagline)
    setIn.push(toml)
  }
  return setIn
}

function main(argv) {
  const args = parseArgs(argv)
  if ('help' in args) {
    out(USAGE)
    return 0
  }
  if ('error' in args) {
    warn(`error: ${args.error}`, '', USAGE)
    return 2
  }
  // `--lock` wrote the lock up to 1.5: now it writes nothing, and touches nothing.
  if ('lock' in args) {
    out(
      '--lock: nothing to write. A copy keeps no lock file from this release on (an upgrade compares it with the release it is on); the flag is accepted for older scripts.'
    )
    return 0
  }
  // A `.rocketflare.json` of a newer format is refused before anything is written: the rename
  // rewrites it (`app`, `kitOnlyScripts`), and would rewrite it in the old meaning.
  const manifestProblem = kitManifestProblem(readKitManifest())
  if (manifestProblem) {
    warn(`error: ${manifestProblem}`)
    return 1
  }
  // Two commands writing one checkout at once are refused; a dry run takes no lock.
  if (!args.dryRun) {
    try {
      takeTreeLock(REPO_ROOT, `rename ${argv.join(' ')}`, { say: line => warn(line) })
    } catch (err) {
      if (!(err instanceof TreeLockBusy)) throw err
      warn(err.message)
      return 1
    }
  }
  let names
  try {
    names = deriveNames(args.slug, args.display, { domain: args.domain, colour: args.colour })
  } catch (err) {
    warn(`error: ${err.message}`, '', USAGE)
    return 2
  }

  // ------------------------------------------------------------- preconditions
  let top
  try {
    top = git(['rev-parse', '--show-toplevel']).trim()
  } catch {
    warn('error: not a git checkout — the walker uses `git ls-files` for .gitignore semantics')
    return 1
  }
  if (path.resolve(top) !== REPO_ROOT) {
    warn(`error: git toplevel ${top} is not the repo this script lives in (${REPO_ROOT})`)
    return 1
  }
  const dirty = git(['status', '--porcelain']).trim()
  if (dirty && !args.dryRun && !args.force) {
    warn(
      'error: the git tree is not clean — commit or stash first so the rename is one reviewable diff',
      '       (or pass --force). `git status --short` shows:',
      dirty
        .split('\n')
        .slice(0, 10)
        .map(l => `         ${l}`)
        .join('\n')
    )
    return 1
  }

  out(
    `${args.dryRun ? 'DRY RUN — ' : ''}renaming ${KIT.display} → ${names.display}`,
    `  slug ${names.slug} · snake ${names.snake} · UPPER ${names.upper} · domain ${names.domain}` +
      (names.colour ? ` · colour ${names.colour}` : ''),
    ''
  )

  // ------------------------------------------------------------- kit-only tests
  // Deleted, not renamed: a copy's gate must never run a test that is only true of the kit (the
  // one that made every app red asserted the root version IS the kit's). Nothing else in the tree
  // imports them; the only wiring is the `kit-only` vitest project in a package.json script, which
  // is unwired below. `vitest.config.ts` registers that project only while its directory exists.
  const kitOnly = kitOnlyFiles()
  const kitOnlyGlobList = kitOnlyGlobs(readKitLists(REPO_ROOT))

  // ------------------------------------------------------------- the pass
  const rows = []
  const skippedBinary = []
  const edits = new Map() // rel → new content, written at the end
  const outside = [] // `rel: name` an outside system may own, rewritten all the same (row l)
  // The brand file is written from the names below (careful row f), never translated.
  for (const rel of candidateFiles(new Set([...kitOnly, BRAND_TS]))) {
    const abs = path.join(REPO_ROOT, rel)
    const buf = readFileSync(abs)
    if (isBinary(buf)) {
      skippedBinary.push(rel)
      continue
    }
    const before = buf.toString('utf8')
    const result = applyReplacements(before, names)
    if (result.total === 0) continue
    rows.push({ rel, counts: result.counts, total: result.total })
    edits.set(rel, result.text)
    for (const hit of outsideNameHits(before, names)) outside.push(`${rel}: ${hit}`)
  }
  const current = rel => edits.get(rel) ?? readFileSync(path.join(REPO_ROOT, rel), 'utf8')

  const unwired = []
  // Recorded in `.rocketflare.json` (`kitOnlyScripts`): kit text that stays true of the kit still
  // names them ("in the kit repository only"), and `/rf-agent-docs` reads the list so a copy's
  // docs check does not fail on a script the rename removed on purpose.
  const removedScripts = new Set()
  for (const rel of PACKAGE_JSONS) {
    if (!existsSync(path.join(REPO_ROOT, rel))) continue
    const { text, removed, edited } = stripKitOnlyWiring(current(rel), kitOnlyGlobList)
    for (const name of removed) removedScripts.add(name)
    if (removed.length === 0 && edited.length === 0) continue
    edits.set(rel, text)
    unwired.push(
      `${rel}: ${[...edited.map(n => `${n} (--project dropped)`), ...removed.map(n => `${n} (removed)`)].join(', ')}`
    )
  }

  if (existsSync(path.join(REPO_ROOT, CLAUDE_SETTINGS))) {
    const { text, removed } = stripKitOnlyHooks(current(CLAUDE_SETTINGS), kitOnlyGlobList)
    if (removed.length > 0) {
      edits.set(CLAUDE_SETTINGS, text)
      unwired.push(`${CLAUDE_SETTINGS}: ${removed.length} maintainer hook(s) removed`)
    }
  }

  // ------------------------------------------------------------- the copy's test tiers
  // A copy owns no kit package yet: its tsconfigs name none of their tests and Biome skips every
  // package whole, the app's form of `gate/test-tiers` (its vitest configs ask the same answer).
  const asApp = testTiers(REPO_ROOT, { manifest: { app: {} } })
  // A program's config the tree does not hold (a release before it) is skipped, not an error.
  const currentIfAny = rel =>
    edits.has(rel) || existsSync(path.join(REPO_ROOT, rel)) ? current(rel) : null
  for (const edit of writtenFormEdits(REPO_ROOT, asApp, { read: currentIfAny })) {
    edits.set(edit.file, edit.text)
  }

  // ------------------------------------------------------------- the app's own security policy
  edits.set(SECURITY_MD, securityPolicy(names))

  // ------------------------------------------------------------- the app's own version
  // A copy is its own product: its root version restarts at 0.1.0 and its CHANGELOG starts
  // empty, instead of carrying on from the kit's number and the kit's releases. The kit version
  // it came from stays in `.rocketflare.json` `kit.version`, which the pass never touches.
  const restarted = restartAppVersion(current('package.json'), readKitManifest()?.kit?.version)
  if (restarted) {
    edits.set('package.json', restarted.packageJson)
    edits.set('CHANGELOG.md', restarted.changelog)
  }
  // ...and describes itself, not the kit.
  const described = appDescription(
    edits.get('package.json') ?? current('package.json'),
    names.display
  )
  if (described) edits.set('package.json', described)

  // ------------------------------------------------------------- careful rows
  const report = []
  // (a) the runtime names. The server's are derived from `src/brand.ts` `slug` (written below,
  // with the rest of the brand); the CLI's entry passes its own, which the pass translated.
  {
    const mismatches = existsSync(path.join(REPO_ROOT, CLI_TS))
      ? cliNameMismatches(current(CLI_TS), names)
      : []
    report.push(
      mismatches.length === 0
        ? `(a) Runtime names: the jobs queue is \`${names.slug}-jobs\` and new API keys start ` +
            `\`${names.prefix}\` (both from APP_SLUG, \`src/brand.ts\` \`slug\`); the CLI runs as ` +
            `\`${names.slug}\`, reads ${names.upper}_*, keeps its config in ~/.${names.slug}. ` +
            'Keys issued before keep working.'
        : `(a) WARNING: the CLI's names in ${CLI_TS} read ` +
            mismatches
              .map(
                m => `${m.field} ${m.got === null ? 'as nothing' : `'${m.got}'`} (want '${m.want}')`
              )
              .join(', ') +
            ' — set them by hand.'
    )
  }
  // (b) migrations / RLS role / EMBEDDING_DIM
  {
    const migrationRows = rows.filter(row => row.rel.startsWith(MIGRATIONS_DIR))
    const containers = runningContainers()
    const oldDev = `${KIT.slug}-dev-postgres`
    const oldTest = `${KIT.slug}-test-postgres`
    // The dev container carries a per-checkout suffix (packages/kit-tools/bin/dev-db.mjs), the test one does not.
    const live = containers.filter(c => c === oldTest || c === oldDev || c.startsWith(`${oldDev}-`))
    const hasDevVars = existsSync(path.join(REPO_ROOT, DEV_VARS))
    const lines = [
      `(b) ${migrationRows.length} files under ${MIGRATIONS_DIR} change; the RLS role stays \`${KIT.slug}_app\` ` +
        '(kit-core names it). The renamed compose volume is a new, empty database:',
      '    rename BEFORE the first migration. If a dev DB exists, drop it and migrate again —',
      `    \`pnpm dev:db:down\` BEFORE the rename (the compose file names the old container), or afterwards`,
      `    \`pnpm dev:db:status\` names this checkout's container and volume (both carry a per-checkout`,
      `    suffix); \`docker rm -f <container>\` + \`docker volume rm <project>_${KIT.slug}-dev-data\`, then \`pnpm dev:db:up && pnpm db:migrate\`.`,
      '    The renamed compose volume is a fresh, empty database, so the new migrations apply cleanly.',
    ]
    if (live.length > 0) {
      lines.push(
        `    WARNING: ${live.join(', ')} ${live.length === 1 ? 'is' : 'are'} RUNNING right now — that database was migrated under the old name.`
      )
    } else if (hasDevVars) {
      lines.push(
        `    NOTE: ${DEV_VARS} exists (${edits.has(DEV_VARS) ? 'its DB URL is renamed too; counts only, never echoed' : 'unchanged'}) — if its database was ever migrated, drop it as above.`
      )
    }
    lines.push(
      '    EMBEDDING_DIM (1024, packages/kit-contracts/src/ai/config.ts) is a column type in the same migrations —',
      '    change it now or never (.claude/skills/rf-adapt/adapting.md §4), not after data exists.'
    )
    report.push(lines.join('\n'))
  }
  // (c) containers
  report.push(
    `(c) Docker names: container_name \`${names.slug}-dev-postgres\` / \`${names.slug}-test-postgres\`, volume ` +
      `\`${names.slug}-dev-data\`, database \`${names.snake}_dev\` / \`${names.snake}_test\`, owner \`${names.snake}\` ` +
      `(kept a plain SQL identifier: db-roles.ts refuses a hyphenated owner, so a hyphenated slug uses its snake form here). Renamed automatically. ` +
      'Two checkouts never collide either way: packages/kit-tools/bin/dev-db.mjs gives each its own compose project, container suffix and port.'
  )
  // (d) staging suffix
  report.push(
    `(d) Staging names keep their suffix: \`${names.slug}-staging\`, \`${names.slug}-jobs-staging\`, ` +
      `\`${names.slug}-agent-run-staging\`, \`${names.slug}-files-staging\` in apps/web/wrangler.staging.toml. ` +
      'packages/kit-testkit/checks/config/wrangler-parity.test.ts is the check — `pnpm web test:config`.'
  )
  // (e) colour
  if (names.colour) {
    const r = applyColour(
      {
        tokensCss: current(THEME_TOKENS_CSS),
        themeCss: current(THEME_CSS),
        html: current(INDEX_HTML),
      },
      names.colour
    )
    edits.set(THEME_TOKENS_CSS, r.tokensCss)
    edits.set(THEME_CSS, r.themeCss)
    edits.set(INDEX_HTML, r.html)
    report.push(
      [
        `(e) Colour: the palette turned from hue ${r.from} to ${r.to} (${names.colour}) in ${THEME_TOKENS_CSS} + ` +
          `${THEME_CSS} (${r.cssReplacements} oklch() literals, each keeping its lightness and chroma; ` +
          'the flare and the state colours keep their own hue)' +
          `${r.htmlReplaced ? `, and <meta name="theme-color"> in ${INDEX_HTML} is now ${r.primary}` : ''}. Left for you:`,
        ...r.manual.map(m => `      - ${m}`),
        '    Then run the contrast gate: `pnpm test config` (packages/kit-testkit/checks/config/contrast.test.ts).',
      ].join('\n')
    )
  } else {
    report.push(
      `(e) Colour: unchanged (no --colour). The palette is oklch() on one hue in ${THEME_TOKENS_CSS} + ` +
        `${THEME_CSS}; \`--colour <#hex|hue>\` turns it, docs/design/brand.css (\`/rf-design\`) sets the rest. ` +
        'After any change run `pnpm web test:ui` (contrast gate).'
    )
  }
  // (f) logo, and the sign-in panel beside it
  report.push(
    '(f) Logo: the app still shows the kit mark. Set APP_LOGO_URL and APP_FAVICON_URL in [vars] ' +
      'of both tomls (an https:// URL, or a path under apps/web/src/ui/public/ such as ' +
      '/brand/logo.svg) — no code edit; the bundled mark (apps/web/src/ui/brand/BrandMark.tsx, ' +
      'the app’s own file) stays as the fallback (not touched).'
  )
  const design = existsSync(path.join(REPO_ROOT, DESIGN_JSON))
    ? (() => {
        try {
          return JSON.parse(readFileSync(path.join(REPO_ROOT, DESIGN_JSON), 'utf8'))
        } catch {
          return null
        }
      })()
    : null
  const tagline = designTagline(design)
  const taglineSetIn = tagline ? setTagline(tagline, current, edits) : []
  // The brand: the UI's fallback name and tagline, the dev accounts' domain — the names given.
  let brandLine = `    Brand: ${BRAND_TS} is missing — the UI falls back to a neutral name.`
  if (existsSync(path.join(REPO_ROOT, BRAND_TS))) {
    const brand = applyBrand(current(BRAND_TS), {
      slug: names.slug,
      name: names.display,
      tagline: tagline ?? undefined,
      devAccountDomain: names.domain,
    })
    if (brand.source !== current(BRAND_TS)) edits.set(BRAND_TS, brand.source)
    brandLine =
      `    Brand: ${BRAND_TS} names ${names.display}` +
      `${tagline ? ` with ${DESIGN_JSON}'s tagline` : ''}, and the seeded global admin is ` +
      `admin@${names.domain} (the seed and the sign-in page's quick-login buttons both read it)` +
      (brand.missing.length > 0
        ? ` — WARNING: no ${brand.missing.join(', ')} field to set; set it by hand.`
        : '.')
  }
  report.push(brandLine)
  report.push(
    `    Sign-in panel: ${
      taglineSetIn.length > 0
        ? `APP_TAGLINE in ${taglineSetIn.join(' and ')} is now ${DESIGN_JSON}'s app.tagline ` +
          `("${tagline}")`
        : `APP_TAGLINE is still the kit's neutral line${
            tagline
              ? ' (no APP_TAGLINE in the tomls to set)'
              : ` (no app.tagline in ${DESIGN_JSON})`
          } — write it in the product's words, in [vars] of both tomls`
    }. The drawing (apps/web/src/ui/brand/LoginArt.tsx) and the mark (ui/brand/BrandMark.tsx) are the kit's rocket in your colours: replace them ` +
      'with your own imagery, set LOGIN_PANEL_ART = "type" in [vars] for the name and ' +
      'tagline alone, or LOGIN_PANEL_ART = "none" for no panel if the app has no artwork of its own.'
  )

  // (j) licence
  report.push(
    "(j) Licence: LICENSE is the kit's MIT licence, untouched. Keep it, or replace it (and each " +
      "package.json `license`) with your own — a product's licence is the owner's decision."
  )
  // (k) where the copy came from
  // `kit:upgrade` merges from the recorded commit when there is one, else from the `kit.version`
  // release tag (`upgrade-run.mjs`, `baseRef`), and compares the two to notice a release cut again.
  const kitBlock = readKitManifest()?.kit
  if (!kitBlock?.commit) {
    const version = kitBlock?.version ?? '<kit.version>'
    report.push(
      `(k) Kit commit: \`.rocketflare.json\` \`kit.commit\` is null, so \`pnpm kit:upgrade\` merges from the ${version} ` +
        `release tag. That is right if this copy was cloned at ${version}; cloned from a later commit (\`main\` ` +
        "between releases), the kit's changes since the tag read as this copy's own edits. " +
        '`packages/kit-tools/bin/detach.sh` records it; for a hand clone, set it to the kit commit you ' +
        'cloned (`git rev-parse HEAD` in the kit, before detaching).'
    )
  }

  // (l) names an outside system may own, which the pass rewrote like any other
  if (outside.length > 0) {
    const SHOWN = 20
    report.push(
      `(l) Check these: ${outside.length} rewritten name(s) look like another system's (a web address on another ` +
        "host, a name ending in the kit's, an MCP server or tool name). Put back any that names something outside " +
        'this repository, which keeps its own name:\n' +
        [
          ...outside.slice(0, SHOWN).map(h => `      ${h}`),
          ...(outside.length > SHOWN ? [`      … and ${outside.length - SHOWN} more`] : []),
        ].join('\n')
    )
  }

  // ------------------------------------------------------------- output
  if (args.verbose) {
    out(renderTable(rows), '')
  } else {
    const totals = Object.fromEntries(
      CLASS_IDS.map(id => [id, rows.reduce((n, r) => n + r.counts[id], 0)])
    )
    out(
      `${rows.length} files, ${rows.reduce((n, r) => n + r.total, 0)} replacements: ` +
        CLASS_IDS.map(id => `${id} ${totals[id]}`).join(' · '),
      ''
    )
  }
  if (skippedBinary.length > 0) {
    out(`skipped ${skippedBinary.length} binary file(s): ${skippedBinary.join(', ')}`, '')
  }
  out(
    `Kit-only files (docs/CONCEPTS.md §13): ${args.dryRun ? 'would delete' : 'deleting'} ${kitOnly.length} file(s) — ` +
      'the kit’s own tests, workflows and maintainer scripts, so a copy never carries them.',
    ...(args.verbose
      ? kitOnly.map(rel => `  - ${rel}`)
      : [`  ${kitOnlyByFolder(kitOnly)} (--verbose lists them)`]),
    ...(unwired.length > 0 ? ['  unwired:', ...unwired.map(u => `    ${u}`)] : []),
    ''
  )
  out(
    restarted
      ? `Version: ${restarted.from} (the kit's) → ${restarted.to}, and CHANGELOG.md starts empty — ` +
          `the app numbers its own releases; the kit version stays in .rocketflare.json.`
      : 'Version: left as it is (the root version is not the kit’s, so it is already the app’s own).',
    ''
  )
  out('Careful rows (.claude/skills/rf-adapt/adapting.md §1):', ...report.map(r => `  ${r}`), '')
  if (args.verbose)
    out(
      `Preserved as upstream: the rocketflare-dev org and its repos (the kit, plugins, the neon-proxy image, plugin CI), the kit website rocketflare.dev and its pages, ${KIT.preserved.join(', ')}. Fixed in every app: ${KIT.fixed.join(', ')}, and the scopes @rocketflare/kit-* and @rocketflare/shared. Not touched by design: ` +
        'the kit and plugin packages (packages/kit-*, packages/plugin-*, the same bytes in every app), LICENSE, the two svgs, ' +
        'the rf-adapt skill, .rocketflare.json (it names the kit, and gets an `app` block instead), the design in docs/design/ ' +
        "(written in the app's names already) and any block between <!-- rename:off --> and <!-- rename:on --> (.claude/skills/rf-adapt/adapting.md §0–§1).",
      ''
    )
  else {
    out(
      'Kept as they are: the kit and plugin packages, the upstream org and site, LICENSE and the fixed names (--verbose lists them).',
      ''
    )
  }

  if (args.dryRun) {
    out('Dry run — nothing written. Re-run without --dry-run to apply.')
    return 0
  }

  // ------------------------------------------------------------- write + finish
  let written = 0
  for (const [rel, content] of edits) {
    writeFileSync(path.join(REPO_ROOT, rel), content)
    written += 1
  }
  for (const rel of kitOnly) removeWithEmptyParents(rel)
  stampManifest(names, [...removedScripts].sort())
  out(`wrote ${written} files, deleted ${kitOnly.length} kit-only file(s).`, '')

  if (args.skipInstall) {
    out(
      '--skip-install: run `pnpm install` (relinks @' +
        names.slug +
        '/* and rewrites pnpm-lock.yaml)'
    )
    out(
      'then `node packages/kit-tools/bin/plugin-api-doc.mjs` (the plugin surface, rebuilt from the renamed source)'
    )
    out('and `pnpm lint:fix` (the new name re-wraps some lines) yourself, then:')
  } else {
    out('$ pnpm install')
    const install = spawnSync('pnpm', ['install'], { cwd: REPO_ROOT, stdio: 'inherit' })
    if (install.status !== 0) {
      warn(
        'error: pnpm install failed — fix it (offline? use --skip-install and install later), ' +
          'then run `pnpm install && pnpm lint:fix` before the verify line.'
      )
      return 1
    }
    // Regenerated here so the copy's surface (packages/kit-tools/plugin-surface.json, docs/plugin-api.md) is
    // built from its own renamed source from the first commit.
    out(
      '',
      '$ node packages/kit-tools/bin/plugin-api-doc.mjs   (the plugin surface, from the renamed source)'
    )
    const doc = spawnSync('node', ['packages/kit-tools/bin/plugin-api-doc.mjs'], {
      cwd: REPO_ROOT,
      stdio: 'inherit',
    })
    if (doc.status !== 0) {
      warn(
        'note: plugin-api-doc failed — run `node packages/kit-tools/bin/plugin-api-doc.mjs` before committing.'
      )
    }
    out('', '$ pnpm lint:fix   (biome re-wraps the lines the new name changed)')
    const fix = spawnSync('pnpm', ['lint:fix'], { cwd: REPO_ROOT, stdio: 'inherit' })
    if (fix.status !== 0) {
      warn('note: biome reported problems it could not fix — `pnpm lint` will show them.')
    }
    out('')
  }
  out(
    'Verify (the gate: `kit:verify` first, then it starts the test database itself):',
    '  pnpm gate',
    '',
    'Then review the diff (`git diff --stat`), and commit.'
  )
  return 0
}

/**
 * The app's own `SECURITY.md`. The kit's sends reporters to the kit's advisories, which is wrong for
 * a product; this is a short placeholder that names the app and asks for private reporting.
 */
function securityPolicy(names) {
  return `# Security Policy

## Reporting a vulnerability

Please **do not** open a public issue for anything exploitable in ${names.display}. Report it
privately, through the repository's private vulnerability reporting or to
\`security@${names.domain}\`, with the affected area, reproduction steps and the impact you
believe it has. You will get an acknowledgement, and a fix or a reasoned response, before anything
is made public.

A vulnerability in the starter kit this app was built from (Rocketflare) can also be reported
upstream: https://github.com/rocketflare-dev/rocketflare/security/advisories/new

## Taking fixes from the kit

The kit's security fixes arrive in its releases. Port them into this app with \`/rf-upgrade\`
(or \`pnpm kit:upgrade\`).

## Auditing this app

\`/rf-security\` reviews this codebase against \`docs/THREAT-MODEL.md\`; how to run it, what it
costs and how to read it are in \`.claude/skills/rf-security/guide.md\`.
`
}

/**
 * Record the app's names in `.rocketflare.json`, which the pass itself skips (it names the KIT).
 * That `app` block is what later tells `kit:upgrade` how to translate a release's files into
 * this app's names — and a non-null `app` is also what tells the kit's own release checks that
 * this is a copy, not the kit.
 */
function stampManifest(names, kitOnlyScripts = []) {
  // The one literal spelling left in the toolchain, on purpose: this file is on `EXCLUDED_PATHS`
  // (the tool must keep working after it has run) and the name is in `KIT.preserved` besides, so
  // it is safe twice over — and the rename must not grow a dependency on `manifest.mjs`, which is
  // the thing it is about to stamp.
  const file = path.join(REPO_ROOT, '.rocketflare.json')
  if (!existsSync(file)) {
    warn(
      'note: .rocketflare.json is missing — `pnpm kit:upgrade` will not work until it is restored.'
    )
    return
  }
  const manifest = JSON.parse(readFileSync(file, 'utf8'))
  manifest.app = { slug: names.slug, display: names.display, domain: names.domain }
  // The package.json scripts deleted with the kit-only files — see `removedScripts` in main.
  if (kitOnlyScripts.length > 0) manifest.kitOnlyScripts = kitOnlyScripts
  writeFileSync(file, formatJson(manifest))
  out(`stamped .rocketflare.json — app ${names.slug}, kit ${manifest.kit.version}.`)
}

try {
  process.exitCode = main(process.argv.slice(2))
} catch (err) {
  warn(`error: ${err instanceof Error ? err.message : String(err)}`)
  process.exitCode = 1
}
