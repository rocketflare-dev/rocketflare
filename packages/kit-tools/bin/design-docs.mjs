#!/usr/bin/env node
/**
 * The design pages: `docs/design/*.md` (+ `docs/design/diagrams/*.svg`) rendered into
 * `docs/design/html/` in the app's own tokens, with `docs/design/brand.css` layered over them.
 * `/rf-design` writes the markdown and runs this; the pages are committed with the design.
 *
 *   pnpm design:docs                  build the pages, print the path of its index.html
 *   pnpm design:docs --open           …and open it in the default browser
 *   pnpm design:docs --check          exit 1 when the pages are out of date with its inputs
 *   pnpm design:docs --contrast       the kit's contrast floors over the tokens + brand.css
 *   pnpm design:docs --apply-brand    write brand.css into theme-tokens.css, theme.css, index.html
 *   pnpm design:docs --adopt-default-look [--from <kit checkout>] [--kit-ref <ref>]
 *                                     take the kit's default look, then brand.css on top
 *   pnpm design:docs --add-missing-tokens [--from <kit checkout>] [--kit-ref <ref>]
 *                                     keep this app's look: add the tokens the kit's look has
 *                                     and this app lacks, derived from its own palette
 *
 * `--adopt-default-look` runs only when asked: an upgrade never restyles an app. The defaults are
 * the three token files of the kit release this copy records (`.rocketflare.json` `kit.commit`,
 * else `kit.version`, which `pnpm kit:upgrade --continue` moves forward), read from the mirror the
 * upgrade keeps in `.upgrade/kit.git` — so it is run after the upgrade that brought the release.
 * `--kit-ref` reads another ref from that mirror; `--from <dir>` reads a kit checkout instead
 * (offline). Either way they are translated into this app's names with the rename's own token
 * map, and `docs/design/brand.css` is then re-applied on top (`adoptDefaultLook`, brand.mjs).
 * `--add-missing-tokens` reads the same defaults and changes no token the app has
 * (`addMissingTokens`). It, `--adopt-default-look` and `--apply-brand` then name each face
 * `@theme` uses that nothing loads, with the import and dependency to add (`fontLoading`).
 *
 * `--root <dir>` is the checkout it works on; without it, the checkout this script is in. A
 * newer kit's script runs on a copy as `node <kit>/packages/kit-tools/bin/design-docs.mjs --root <copy> …`
 * (`--from <kit>` to read that kit's look): the way a fix here reaches a copy whose own script
 * is older. Run from inside another checkout without `--root`, it refuses rather than quietly
 * working on its own.
 * The rendering is `packages/kit-tools/src/design/design-docs-lib.mjs`; the contrast rules are
 * `packages/kit-tools/src/design/internal/contrast.mjs`, shared with `packages/kit-testkit/checks/config/contrast.test.ts`.
 */
import { spawn } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  addMissingTokens,
  adoptDefaultLook,
  applyBrand,
  fontLoading,
  fontLoadingInputs,
} from '../src/design/brand.mjs'
import { designTokens, GENERATOR_META, planPages } from '../src/design/design-docs-lib.mjs'
import { checkTheme } from '../src/design/internal/contrast.mjs'
import { mirror } from '../src/repository/git-lib.mjs'
import { checkSeverity, isKitRepository } from '../src/repository/kit-repository.mjs'
import { applyReplacements, deriveNames } from '../src/setup/internal/rename-lib.mjs'

const USAGE = `Usage: node packages/kit-tools/bin/design-docs.mjs [--open | --check | --contrast | --apply-brand |
                                     --adopt-default-look | --add-missing-tokens
                                     [--from <dir>] [--kit-ref <ref>]] [--root <dir>]

  (no flag)       build docs/design/html/ from docs/design/*.md and print its index.html
  --open          build, then open index.html in the default browser
  --check         exit 1 if docs/design/html/ is out of date with its inputs (builds nothing)
  --contrast      check the tokens with docs/design/brand.css layered on; in an app a pair
                  below its floor is a warning (exit 0), in the kit repository a failure (exit 1);
                  a missing or unresolvable token fails everywhere
  --apply-brand   write docs/design/brand.css into the app's token files, in place
  --adopt-default-look
                  replace the app's token files with the kit release's default look (this copy's
                  .rocketflare.json kit.commit, from .upgrade/kit.git), then re-apply brand.css
    --from <dir>    read the defaults from a kit checkout instead of the upgrade mirror
    --kit-ref <ref> read the defaults at another ref of the upgrade mirror
  --add-missing-tokens
                  keep the app's look: write each token the kit release's look defines and the
                  app's files lack, derived from the app's own palette and held to the contrast
                  floors; changes no token the app has (takes --from / --kit-ref too)
  --root <dir>    the checkout to work on (default: the one this script is in); a newer kit's
                  script runs on a copy with --root <copy> --from <that kit>`

const TOKENS_CSS = 'apps/web/src/shared/theme-tokens.css'
const THEME_CSS = 'apps/web/src/ui/theme.css'
const INDEX_HTML = 'apps/web/src/ui/index.html'
const LOGO = 'apps/web/src/ui/public/logo.svg'
const MAIN_TSX = 'apps/web/src/ui/main.tsx'
const WEB_PACKAGE = 'apps/web/package.json'
const DESIGN = 'docs/design'
const BRAND = 'docs/design/brand.css'
const OUT = 'docs/design/html'

/** The modes that read the kit release's default look. */
const DEFAULTS_MODES = ['adopt-default-look', 'add-missing-tokens']

function parseArgs(argv) {
  const opts = { mode: 'build', open: false, root: null, from: null, kitRef: null }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--open') opts.open = true
    else if (a === '--check') opts.mode = 'check'
    else if (a === '--contrast') opts.mode = 'contrast'
    else if (a === '--apply-brand') opts.mode = 'apply-brand'
    else if (a === '--adopt-default-look') opts.mode = 'adopt-default-look'
    else if (a === '--add-missing-tokens') opts.mode = 'add-missing-tokens'
    else if (a === '--from') opts.from = argv[++i]
    else if (a === '--kit-ref') opts.kitRef = argv[++i]
    else if (a === '--root') opts.root = argv[++i]
    else if (a === '--help' || a === '-h') opts.mode = 'help'
    else throw new Error(`unknown argument: ${a}\n\n${USAGE}`)
  }
  if ((opts.from || opts.kitRef) && !DEFAULTS_MODES.includes(opts.mode))
    throw new Error(
      `--from and --kit-ref go with --adopt-default-look or --add-missing-tokens\n\n${USAGE}`
    )
  if (opts.from && opts.kitRef) throw new Error('--from and --kit-ref: one source, not both')
  return opts
}

const read = (root, rel) => readFileSync(path.join(root, rel), 'utf8')
const readIfExists = (root, rel) => (existsSync(path.join(root, rel)) ? read(root, rel) : null)

function appName(root) {
  try {
    const manifest = JSON.parse(read(root, '.rocketflare.json'))
    const name = manifest.app?.display ?? manifest.kit?.name ?? ''
    return name ? name[0].toUpperCase() + name.slice(1) : ''
  } catch {
    return ''
  }
}

/** Every `.svg` under `docs/design/diagrams/`, keyed `diagrams/<path>`. */
function readDiagrams(root) {
  const out = new Map()
  const dir = path.join(root, DESIGN, 'diagrams')
  if (!existsSync(dir)) return out
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.svg')) continue
    const abs = path.join(entry.parentPath, entry.name)
    out.set(
      `diagrams/${path.relative(dir, abs).split(path.sep).join('/')}`,
      readFileSync(abs, 'utf8')
    )
  }
  return out
}

function inputs(root) {
  const dir = path.join(root, DESIGN)
  const files = existsSync(dir)
    ? readdirSync(dir, { withFileTypes: true })
        .filter(e => e.isFile() && e.name.toLowerCase().endsWith('.md'))
        .map(e => e.name)
    : []
  if (!files.length)
    throw new Error(`no ${DESIGN}/*.md to build from — /rf-design writes them (${dir})`)
  return {
    pages: files.map(file => ({ file, source: readFileSync(path.join(dir, file), 'utf8') })),
    diagrams: readDiagrams(root),
    tokensCss: read(root, TOKENS_CSS),
    themeCss: read(root, THEME_CSS),
    brandCss: readIfExists(root, BRAND),
    logo: read(root, LOGO),
    appName: appName(root),
  }
}

/** Pages in the output folder this generator wrote earlier (they carry its meta tag). */
function generatedPages(outDir) {
  if (!existsSync(outDir)) return []
  return readdirSync(outDir, { withFileTypes: true })
    .filter(e => e.isFile() && e.name.endsWith('.html'))
    .map(e => e.name)
    .filter(name => readFileSync(path.join(outDir, name), 'utf8').includes(GENERATOR_META))
}

function openInBrowser(file) {
  const [cmd, args] =
    process.platform === 'darwin'
      ? ['open', [file]]
      : process.platform === 'win32'
        ? ['cmd', ['/c', 'start', '""', file]]
        : ['xdg-open', [file]]
  const child = spawn(cmd, args, { detached: true, stdio: 'ignore' })
  child.on('error', () => console.error(`Could not open a browser; open ${file} yourself.`))
  child.unref()
}

function build(root, { check, open }) {
  const plan = planPages(inputs(root))
  for (const w of plan.warnings) console.error(`warning: ${w}`)
  const outDir = path.join(root, OUT)
  const stale = generatedPages(outDir).filter(name => !plan.files.has(name))
  const index = path.join(outDir, 'index.html')
  if (check) {
    const outdated = [...plan.files]
      .filter(([name, content]) => readIfExists(outDir, name) !== content)
      .map(([name]) => name)
    if (!outdated.length && !stale.length) {
      console.log(`${OUT}/ is up to date.`)
      return 0
    }
    for (const name of outdated) console.error(`out of date: ${OUT}/${name}`)
    for (const name of stale) console.error(`stale page: ${OUT}/${name}`)
    console.error('Run `pnpm design:docs` to rebuild it.')
    return 1
  }
  mkdirSync(outDir, { recursive: true })
  for (const [name, content] of plan.files)
    if (readIfExists(outDir, name) !== content) writeFileSync(path.join(outDir, name), content)
  for (const name of stale) rmSync(path.join(outDir, name))
  console.log(index)
  if (open) openInBrowser(index)
  return 0
}

function contrast(root) {
  const brandCss = readIfExists(root, BRAND)
  const { themes, brand } = designTokens({
    tokensCss: read(root, TOKENS_CSS),
    themeCss: read(root, THEME_CSS),
    brandCss,
  })
  console.log(
    brandCss
      ? `Contrast: the app's tokens with ${BRAND} layered on.`
      : `Contrast: the app's tokens (no ${BRAND}).`
  )
  for (const p of brand?.problems ?? []) console.error(`warning: brand.css: ${p}`)
  for (const u of brand?.unknown ?? [])
    console.error(`warning: brand.css: ${u} is not an app token; ignored`)
  for (const w of brand?.warnings ?? []) console.error(`warning: ${w}`)
  // The palette is the app's: a pair below its floor is a kit choice (`checkSeverity`).
  const strict = checkSeverity('kit-choice', root) === 'fail'
  let failures = 0
  for (const kind of ['light', 'dark']) {
    const theme = themes[kind]
    if (!theme.name) {
      console.log(`${kind}: no theme named *-${kind}`)
      failures++
      continue
    }
    const result = checkTheme(theme.tokens, theme.root)
    // An equality the kit keeps (`EQUAL_TOKENS`) is the kit's look, not a floor: an app may pick
    // its own secondary colour, so a difference is a warning and only a pair below its floor fails.
    for (const e of result.equal.filter(x => !x.ok))
      console.error(
        `warning: ${kind}: ${e.a} ${e.aValue} differs from ${e.b} ${e.bValue} (the kit keeps them equal: DaisyUI's \`text-secondary\` utility shows ${e.a})`
      )
    // A token that is missing or no colour fails everywhere. A pair below its floor fails in the
    // kit repository; in an app it is a warning, because the palette is the app's to choose.
    const broken = result.pairs.filter(x => !x.ok && x.problem)
    const below = result.pairs.filter(x => !x.ok && !x.problem)
    const failing = strict ? [...broken, ...below] : broken
    failures += failing.length
    if (!broken.length && !below.length) {
      console.log(`${kind} (${theme.name}): all ${result.pairs.length} pairs pass`)
      continue
    }
    if (failing.length) console.log(`${kind} (${theme.name}): ${failing.length} failing`)
    for (const p of broken) console.log(`  ${p.fg} on ${p.bg}: ${p.problem}`)
    if (!strict && below.length)
      console.log(
        `${kind} (${theme.name}): ${below.length} below its floor (warnings: the palette is the app's)`
      )
    for (const p of below)
      console.log(
        `  ${p.fg} ${p.fgValue} on ${p.bg} ${p.bgValue}: ${p.ratio.toFixed(2)}:1, minimum ${p.floor}:1`
      )
  }
  return failures ? 1 : 0
}

function applyBrandFiles(root) {
  const brandCss = readIfExists(root, BRAND)
  if (brandCss === null) throw new Error(`no ${BRAND} to apply`)
  const r = applyBrand(
    {
      tokensCss: read(root, TOKENS_CSS),
      themeCss: read(root, THEME_CSS),
      indexHtml: readIfExists(root, INDEX_HTML),
    },
    brandCss
  )
  for (const p of r.problems) console.error(`warning: brand.css: ${p}`)
  for (const u of r.unknown) console.error(`warning: brand.css: ${u} is not an app token; ignored`)
  for (const w of r.warnings) console.error(`warning: ${w}`)
  const writes = [
    [TOKENS_CSS, r.tokensCss],
    [THEME_CSS, r.themeCss],
    [INDEX_HTML, r.indexHtml],
  ]
  for (const [rel, content] of writes) {
    if (content === null || content === readIfExists(root, rel)) continue
    writeFileSync(path.join(root, rel), content)
    console.log(`wrote ${rel}`)
  }
  console.log(
    `Applied ${r.applied.length} propert${r.applied.length === 1 ? 'y' : 'ies'}. ` +
      'Check them: `pnpm test config` (packages/kit-testkit/checks/config/contrast.test.ts).'
  )
  reportFonts(root)
  return 0
}

const LOOK_FILES = { tokensCss: TOKENS_CSS, themeCss: THEME_CSS, indexHtml: INDEX_HTML }

/** The kit release's three token files, in this app's names, and where they came from. */
function readDefaults(root, { from, kitRef }) {
  let manifest = null
  try {
    manifest = JSON.parse(read(root, '.rocketflare.json'))
  } catch {}
  let readFile
  let source
  if (from) {
    const dir = path.resolve(from)
    if (existsSync(dir) && realpathSync(dir) === realpathSync(root))
      throw new Error(
        `--from ${from} is the checkout being worked on, so there is nothing to take from it. ` +
          "Run the kit checkout's script on this app instead: " +
          `node <kit>/packages/kit-tools/bin/design-docs.mjs --root ${root} --from <kit> …`
      )
    readFile = rel => readFileSync(path.join(dir, rel), 'utf8')
    source = dir
  } else {
    if (!manifest) throw new Error('no .rocketflare.json: pass --from <a kit checkout>')
    if (isKitRepository(manifest))
      throw new Error(
        `this is the kit (${root}): its token files ARE the default look. Use --apply-brand ` +
          'for brand.css; to work on a copy, pass --root <copy>.'
      )
    const dir = path.join(root, '.upgrade', 'kit.git')
    if (!existsSync(dir))
      throw new Error(
        'no kit mirror at .upgrade/kit.git — run `pnpm kit:upgrade` first (it fetches the kit), ' +
          'or pass --from <a kit checkout>'
      )
    const ref = kitRef ?? manifest.kit?.commit ?? manifest.kit?.version
    if (!ref) throw new Error('.rocketflare.json records no kit commit or version: pass --kit-ref')
    const kit = mirror(dir)
    if (!kit.resolves(ref)) throw new Error(`the kit mirror has no ${ref}: pass --kit-ref <ref>`)
    readFile = rel => kit.show(ref, rel)
    source = `the kit at ${ref.length === 40 ? ref.slice(0, 12) : ref}`
  }
  // In a copy the kit's files speak the kit's names: translate them as the rename translated this
  // app. The theme names are fixed (`KIT.fixed`), so the theme blocks keep them.
  const names = manifest?.app
    ? deriveNames(manifest.app.slug, manifest.app.display, { domain: manifest.app.domain })
    : null
  const files = {}
  for (const [key, rel] of Object.entries(LOOK_FILES)) {
    let text
    try {
      text = readFile(rel)
    } catch {
      throw new Error(`${source} has no ${rel}`)
    }
    files[key] = names ? applyReplacements(text, names).text : text
  }
  // The kit's own font loading, to name the exact package and version its faces need.
  const optional = rel => {
    try {
      return readFile(rel)
    } catch {
      return ''
    }
  }
  const kitFonts = { mainTsx: optional(MAIN_TSX), packageJson: optional(WEB_PACKAGE) }
  return { files, source, kitFonts }
}

/**
 * Warns about each face the app's `@theme` names that nothing loads, with the line to add to
 * `main.tsx` and the dependency to add to `apps/web/package.json`. Writes neither: a dependency
 * needs `pnpm install`, and `main.tsx` is the app's. Returns how many it named.
 */
function reportFonts(root, kitFonts = {}) {
  const fonts = fontLoading({
    ...fontLoadingInputs(rel => readIfExists(root, rel)),
    kit: kitFonts,
  })
  let named = 0
  for (const f of fonts) {
    if (f.loaded || (f.imported && f.declared)) continue
    named++
    console.error(
      `warning: ${f.tokens.join(', ')} name "${f.family}", which this app does not load: it ` +
        'renders in the fallback face. To load it:'
    )
    if (!f.imported) console.error(`  add to ${MAIN_TSX}:  import '${f.pkg}'`)
    if (!f.declared) {
      const spec = f.version ? `${f.pkg}@${f.version}` : f.pkg
      console.error(`  add to ${WEB_PACKAGE}:  pnpm --filter ./apps/web add ${spec}`)
    }
  }
  return named
}

function adoptDefaultLookFiles(root, opts) {
  const { files: defaults, source, kitFonts } = readDefaults(root, opts)
  const brandCss = readIfExists(root, BRAND)
  const r = adoptDefaultLook({
    current: {
      tokensCss: read(root, TOKENS_CSS),
      themeCss: read(root, THEME_CSS),
      indexHtml: readIfExists(root, INDEX_HTML),
    },
    defaults,
    brandCss,
  })
  for (const m of r.missing) console.error(`warning: ${m}`)
  for (const k of r.kept) console.log(`kept ${k} (yours; the default look has no such token)`)
  for (const c of r.carried)
    console.log(`kept ${c} (yours; carried over from your theme-tokens.css)`)
  for (const p of r.brand?.problems ?? []) console.error(`warning: brand.css: ${p}`)
  for (const u of r.brand?.unknown ?? [])
    console.error(`warning: brand.css: ${u} is not a token of the default look; ignored`)
  for (const w of r.brand?.warnings ?? []) console.error(`warning: ${w}`)
  for (const [rel, content] of [
    [TOKENS_CSS, r.tokensCss],
    [THEME_CSS, r.themeCss],
    [INDEX_HTML, r.indexHtml],
  ]) {
    if (content === null || content === readIfExists(root, rel)) continue
    writeFileSync(path.join(root, rel), content)
    console.log(`wrote ${rel}`)
  }
  console.log(
    `Adopted the default look from ${source}` +
      (brandCss
        ? `, with ${BRAND} on top (${r.brand?.applied.length ?? 0} propert${r.brand?.applied.length === 1 ? 'y' : 'ies'}).`
        : ` (no ${BRAND}: the kit's look as it ships).`) +
      ' Check it: `pnpm design:docs --contrast`, then `pnpm web test:ui` and a look at the app.'
  )
  reportFonts(root, kitFonts)
  return 0
}

function addMissingTokensFiles(root, opts) {
  const { files: defaults, source, kitFonts } = readDefaults(root, opts)
  const r = addMissingTokens({
    current: { tokensCss: read(root, TOKENS_CSS), themeCss: read(root, THEME_CSS) },
    defaults,
  })
  for (const s of r.skipped) console.log(`skipped ${s}`)
  for (const m of r.missing) console.error(`warning: ${m}`)
  if (r.failing.length) {
    console.error(
      `Wrote nothing: ${r.failing.length} contrast pair(s) no added value could pass, against ` +
        "this app's own tokens:"
    )
    for (const f of r.failing) console.error(`  ${f}`)
    console.error(
      'Fix those tokens of yours first (`pnpm design:docs --contrast` lists every failing pair), ' +
        'then run this again.'
    )
    return 1
  }
  if (!r.added.length) {
    console.log(`Nothing to add: this app has every token of the look from ${source}.`)
    reportFonts(root, kitFonts)
    return 0
  }
  for (const a of r.added)
    console.log(
      `added ${a.file} ${a.kind === 'theme' ? '@theme' : a.kind} ${a.prop}: ${a.value}` +
        (a.from ? ` (from your ${a.from})` : '') +
        (a.adjusted ? ' (lightness moved to pass contrast)' : '')
    )
  for (const [rel, content] of [
    [TOKENS_CSS, r.tokensCss],
    [THEME_CSS, r.themeCss],
  ]) {
    if (content === read(root, rel)) continue
    writeFileSync(path.join(root, rel), content)
    console.log(`wrote ${rel}`)
  }
  console.log(
    `Added ${r.added.length} token${r.added.length === 1 ? '' : 's'} of the look from ${source}, ` +
      'derived from your palette; no token you had changed. Check them: `pnpm design:docs ' +
      '--contrast`, then a look at the app, and tune any in place.'
  )
  reportFonts(root, kitFonts)
  return 0
}

/** The nearest directory at or above `dir` holding a `.rocketflare.json`, real path, or null. */
function checkoutAbove(dir) {
  let at = realpathSync(dir)
  for (;;) {
    if (existsSync(path.join(at, '.rocketflare.json'))) return at
    const up = path.dirname(at)
    if (up === at) return null
    at = up
  }
}

function main(argv) {
  const opts = parseArgs(argv)
  if (opts.mode === 'help') {
    console.log(USAGE)
    return 0
  }
  const own = realpathSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../../..'))
  const root = opts.root ? path.resolve(opts.root) : own
  if (!opts.root) {
    // Run as `node <another checkout>/packages/kit-tools/bin/design-docs.mjs` from inside an app, it would work
    // on that other checkout and leave this one as it was: say so instead.
    const here = checkoutAbove(process.cwd())
    if (here && here !== own)
      throw new Error(
        `this is the script of ${own}, run from inside ${here}: without --root it works on ` +
          `${own}, not on ${here}. Pass --root ${here}` +
          (DEFAULTS_MODES.includes(opts.mode) ? ` (and --from ${own} to read its look)` : '') +
          '.'
      )
  }
  if (DEFAULTS_MODES.includes(opts.mode) && !opts.from && !opts.kitRef && root !== own)
    console.log(
      `note: the defaults come from ${root}'s own record (its kit mirror at its kit commit), ` +
        `not from ${own}; pass --from ${own} to read this script's checkout instead.`
    )
  if (opts.mode === 'contrast') return contrast(root)
  if (opts.mode === 'apply-brand') return applyBrandFiles(root)
  if (opts.mode === 'adopt-default-look') return adoptDefaultLookFiles(root, opts)
  if (opts.mode === 'add-missing-tokens') return addMissingTokensFiles(root, opts)
  return build(root, { check: opts.mode === 'check', open: opts.open })
}

try {
  process.exitCode = main(process.argv.slice(2))
} catch (err) {
  console.error(`design-docs: ${err.message}`)
  process.exitCode = 2
}
