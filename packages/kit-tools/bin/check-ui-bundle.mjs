#!/usr/bin/env node
/**
 * Chunk discipline (`.claude/rules/kit/ui.md`), checked on the client build `vite build` just wrote
 * to `dist/ui` (the Worker's goes to `dist/api`): `pnpm build` runs this straight after it, so the check always reads a fresh bundle, never a stale one. No file
 * of the start-up set (the entry and the `vendor` chunk beside it) may carry the chat, analytics
 * or markdown dependencies, nor a library the app adds (`uiBuildReport({ eagerForbidden })`), the
 * run workspace is its own lazy chunk, and protobuf never reaches the browser: `@ag-ui/encoder` and `@ag-ui/proto`
 * are server dependencies, and only `@ag-ui/core`'s zod schemas ship, in the lazy chat chunk. The
 * source-level half (`components/shared` imports no markdown renderer) is
 * `packages/kit-testkit/checks/config/ui-bundle.test.ts`.
 *
 * Two more, read from the build's report (`packages/kit-tools/src/design/ui-build-report.mjs`, a plugin in
 * `vite.config.ts` that writes `dist/ui-build.json` beside `dist/ui`):
 *
 * - **One copy of each shared library** (`UI_SHARED_LIBRARIES`) among the bundle's module ids. A
 *   second net: `resolve.dedupe` hides a second React here, so `packages/kit-testkit/checks/config/ui-single-copy.test.ts`
 *   is the check that resolution gives one copy; this catches a library `dedupe` does not name.
 * - **The start-up budget**: what `index.html` loads (the entry, its preloads, its stylesheets and
 *   classic scripts) may not exceed the app's ceilings on files and on gzip bytes of JavaScript,
 *   and each signed-in view the budget names (Home: the sections it loads lazily) its own, beyond
 *   the start-up set. A view's ceiling is on bytes only by default: which lazy chunks the bundler
 *   cuts depends on every other lazy page sharing a module, a plugin's included.
 *   The ceilings are the app's (`uiBuildReport({ startUp, views })` in `vite.config.ts`). An
 *   installed plugin's code is not counted against them: its modules (`src/plugins/<id>/`,
 *   `packages/plugin-*`), and a library only they import, take their rendered share of each
 *   chunk's gzip bytes out, and a lazy chunk of a plugin's is never part of a view. So a plugin
 *   adding a lazy page, or a nav entry, never crosses the app's budget; the app's own eager code may.
 *   A ceiling crossed only WARNS, in the kit repository as in an app, and the build exits 0: the
 *   ceilings are the app's, and bytes over one are a prompt to look at what loads at start-up,
 *   never a broken build. The warning names the measure, the ceiling and each file loaded.
 *   A chunk carrying a plugin's own source is not counted as a file. Gzip at level 9, per file, as a
 *   browser receives it.
 * - **Nothing misplaced at start**: no module in a start-up chunk that only a lazy import
 *   reaches (a lazy page's code every visit would pay for), and no installed plugin's module in
 *   the entry chunk (the `plugins` group in `vite.config.ts` gives them their own).
 * - **The theme list on the page**: the built `index.html`'s `<html>` carries the app's theme
 *   list (`data-themes`), the one the report says the build read from `src/ui/themes.ts`. The
 *   no-flash script reads it there; without it a saved theme other than the default flashes the
 *   default on every load. A kit choice: it fails here and prints `⚠ [kit-check] theme-list` in
 *   an app.
 *
 * In an app, chunk discipline (a heavy library at start, the run workspace not its own chunk,
 * nothing misplaced at start) only WARNS too (it fails the kit repository's build): it makes a first visit slower,
 * not the app broken. Protobuf in the browser, not exactly one entry, a second copy of a shared
 * library and a missing or stale build report fail everywhere.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { THEMES_FILE, themeListOf } from '../src/design/theme-list.mjs'
import { UI_BUILD_REPORT } from '../src/design/ui-build-report.mjs'
import { checkSeverity } from '../src/repository/kit-repository.mjs'
import { isEntry } from '../src/repository/repo-paths.mjs'
import { UI_SHARED_LIBRARIES } from '../src/repository/source-roots.mjs'

const DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../apps/web/dist/ui')

/**
 * What must never load at start: in no chunk `index.html` loads (the entry, and the `vendor` chunk
 * `vite.config.ts` groups every start-up `node_modules` module into). An app adds its own with
 * `uiBuildReport({ eagerForbidden })`, which the build's report carries.
 */
const EAGER_FORBIDDEN = Object.freeze(['recharts', 'drizzle-cube', 'react-markdown'])
/** What must never appear in ANY chunk: the protobuf transport is the server's business. */
const FORBIDDEN_ANYWHERE = ['@bufbuild/protobuf', '@ag-ui/proto', '@ag-ui/encoder']

/** A module of an installed plugin's tree: never counted against the app's budget. */
const PLUGIN_MODULE = /(?:^|\/)src\/plugins\/(?!api\/)[^/]+\/|^packages\/plugin-[^/]+\//

/** The files `index.html` makes a first visit load: the entry, preloads, stylesheets, scripts. */
function startFiles(html) {
  const out = []
  for (const tag of html.match(/<(?:script|link)\b[^>]*>/g) ?? []) {
    const ref = /\b(?:src|href)="\/assets\/([^"/]+)"/.exec(tag)?.[1]
    if (!ref) continue
    const isScript = tag.startsWith('<script')
    if (isScript || /\brel="(?:modulepreload|stylesheet)"/.test(tag)) out.push(`assets/${ref}`)
  }
  return [...new Set(out)]
}

/**
 * Each library on the never-at-start list (the kit's, and the app's from the build's report when
 * there is one) that a JavaScript file `index.html` loads carries: named in its source, or one of
 * its modules (the report's ids) under `node_modules/<name>/`. `[{ file, name }]`, the entry's
 * first, in the order `index.html` loads them.
 */
function eagerForbiddenAt(dist, html, entry) {
  const reportFile = path.join(path.dirname(dist), path.basename(UI_BUILD_REPORT))
  const report = existsSync(reportFile) ? JSON.parse(readFileSync(reportFile, 'utf8')) : null
  const names = [...new Set([...EAGER_FORBIDDEN, ...(report?.eagerForbidden ?? [])])]
  const idsOf = new Map((report?.chunks ?? []).map(c => [c.file, c.modules.map(m => m.id)]))
  const files = startFiles(html)
    .filter(f => f.endsWith('.js') && existsSync(path.join(dist, f)))
    .sort((a, b) => (b === `assets/${entry}`) - (a === `assets/${entry}`))
  const out = []
  for (const file of files) {
    const source = readFileSync(path.join(dist, file), 'utf8')
    const ids = idsOf.get(file) ?? []
    for (const name of names) {
      const needle = `node_modules/${name}/`
      if (source.includes(name) || ids.some(id => id.includes(needle))) {
        out.push({ file: file.slice('assets/'.length), name })
      }
    }
  }
  return out
}

/** The module ids an installed plugin owns: its tree, and any module only such modules import. */
function pluginOwned(report) {
  const owned = new Set()
  const all = report.chunks.flatMap(c => c.modules.map(m => m.id))
  for (const id of all) if (PLUGIN_MODULE.test(id)) owned.add(id)
  for (let grew = true; grew; ) {
    grew = false
    for (const id of all) {
      if (owned.has(id) || !id.includes('node_modules/')) continue
      const importers = report.modules[id]?.importers ?? []
      if (importers.length > 0 && importers.every(i => owned.has(i))) {
        owned.add(id)
        grew = true
      }
    }
  }
  return owned
}

/** `react` → the distinct install folders (`node_modules/.pnpm/react@19.3.1/node_modules/react`). */
export function libraryCopies(report, libraries = UI_SHARED_LIBRARIES) {
  const out = {}
  for (const lib of libraries) {
    const needle = `node_modules/${lib}/`
    const roots = new Set()
    for (const c of report.chunks) {
      for (const { id } of c.modules) {
        const at = id.lastIndexOf(needle)
        if (at >= 0) roots.add(id.slice(0, at + needle.length - 1))
      }
    }
    out[lib] = [...roots].sort()
  }
  return out
}

/**
 * What a set of loaded files weighs: `files` (count, less the plugins' own chunk), `bytes` and
 * `gzipBytes` of all of them, `loaded` (each file with its own gzip bytes, for the warning), `cssGzipBytes` of the stylesheets alone, and `kitGzipBytes`, the
 * JavaScript's gzip bytes less an installed plugin's share. The stylesheet is left out of that
 * one: it is generated from every class any page uses, a plugin's included, and no module owns a
 * share of it, so a plugin's styles would trip a ceiling the app set.
 */
function weigh(dist, files, report, owned) {
  const byFile = new Map(report.chunks.map(c => [c.file, c]))
  // A chunk carrying a plugin's own source (the `plugins` group: its eager entry, with what it
  // imports that no other group took) is the plugins' file, not one of the app's; the app's share
  // of its bytes still counts. The entry never qualifies: `pluginsInEntry` refuses that.
  const theirs = f => (byFile.get(f)?.modules ?? []).some(m => PLUGIN_MODULE.test(m.id))
  let bytes = 0
  let gzipBytes = 0
  let cssGzipBytes = 0
  let pluginGzip = 0
  const loaded = []
  for (const file of files) {
    const buf = readFileSync(path.join(dist, file))
    const gz = gzipSync(buf, { level: 9 }).length
    bytes += buf.length
    gzipBytes += gz
    loaded.push({ file, gzipBytes: gz })
    if (file.endsWith('.css')) cssGzipBytes += gz
    const chunk = byFile.get(file)
    if (!chunk) continue
    const total = chunk.modules.reduce((n, m) => n + m.size, 0)
    const theirs = chunk.modules.reduce((n, m) => n + (owned.has(m.id) ? m.size : 0), 0)
    if (total > 0) pluginGzip += Math.round((gz * theirs) / total)
  }
  return {
    files: files.filter(f => !theirs(f)).length,
    bytes,
    gzipBytes,
    cssGzipBytes,
    kitGzipBytes: gzipBytes - cssGzipBytes - pluginGzip,
    loaded,
  }
}

/** The JS chunks `files` load statically, `files` included. */
function staticClosure(report, files) {
  const byFile = new Map(report.chunks.map(c => [c.file, c]))
  const seen = new Set()
  const walk = f => {
    if (seen.has(f) || !byFile.has(f)) return
    seen.add(f)
    for (const i of byFile.get(f).imports) walk(i)
  }
  for (const f of files) walk(f)
  return seen
}

/** The module ids `from` reaches by static imports alone, `from` included. */
function staticModules(report, from) {
  const seen = new Set()
  const walk = id => {
    if (seen.has(id)) return
    seen.add(id)
    for (const i of report.modules[id]?.imports ?? []) walk(i)
  }
  walk(from)
  return seen
}

/**
 * Modules loaded at start that do not belong there: `lazyOnly`, a module in a start-up chunk that
 * no static import from the entry reaches (a lazy page's code paid for by every visit), and
 * `pluginsInEntry`, an installed plugin's module inside the entry chunk itself (the `plugins`
 * group keeps the entry the app's).
 */
function misplaced(report, start, owned) {
  const entry = report.chunks.find(c => c.isEntry)
  const reached = staticModules(report, entry.facade)
  const startChunks = report.chunks.filter(c => start.includes(c.file))
  const lazyOnly = startChunks.flatMap(c =>
    c.modules
      .map(m => m.id)
      .filter(id => !id.startsWith('\0') && report.modules[id] && !reached.has(id))
  )
  const pluginsInEntry = entry.modules.map(m => m.id).filter(id => owned.has(id))
  return { lazyOnly, pluginsInEntry }
}

/**
 * What is wrong with the theme list `html` carries, against the names the build read (`expected`,
 * null when it found no list), or null when nothing is.
 */
export function themeListProblem(html, expected) {
  if (expected === null) {
    return `the build found no theme list (${THEMES_FILE}): the page names no theme, so a saved one flashes the stylesheet's default on load`
  }
  const carried = themeListOf(html)
  if (!carried) {
    return `the built index.html carries no theme list (data-themes on <html>): a saved theme other than the default flashes the default on load. uiBuildReport (vite.config.ts) writes it from ${THEMES_FILE}; a plugin of the app's that rewrites <html> after it drops it`
  }
  if (carried.join(' ') !== expected.join(' ')) {
    return `the built index.html carries the themes ${carried.join(' ')}, not ${expected.join(' ')} (${THEMES_FILE}): a plugin of the app's rewrites <html> after uiBuildReport`
  }
  return null
}

/** A theme-list warning, printed as a kit-check line. */
const THEME_WARNING = /^the build found no theme list|^the built index\.html carries/

/**
 * The measurements, from `dist` and the report beside it: `{ chunks, startUp, views, copies }`,
 * or `{ problem }` when the report is missing or was written by another build.
 */
export function measureUiBundle(dist) {
  const reportFile = path.join(path.dirname(dist), path.basename(UI_BUILD_REPORT))
  if (!existsSync(reportFile)) {
    return {
      problem: `${reportFile} does not exist — add uiBuildReport() (packages/kit-tools/src/design/ui-build-report.mjs) to vite.config.ts's plugins`,
    }
  }
  const report = JSON.parse(readFileSync(reportFile, 'utf8'))
  const html = readFileSync(path.join(dist, 'index.html'), 'utf8')
  const entry = report.chunks.find(c => c.isEntry)
  if (!entry || !html.includes(`/${entry.file}"`)) {
    return {
      problem: `${reportFile} is not the report of this build (its entry is not index.html's)`,
    }
  }
  const owned = pluginOwned(report)
  const start = startFiles(html)
  const startUp = weigh(dist, start, report, owned)
  const { lazyOnly, pluginsInEntry } = misplaced(report, start, owned)
  const startSet = new Set(start)
  const byFacade = new Map(report.chunks.filter(c => c.facade).map(c => [c.facade, c]))
  const views = {}
  for (const [name, view] of Object.entries(report.budget.views ?? {})) {
    const ids = view.modules.map(m => `${report.webDir}/${m}`)
    const missing = ids.filter(id => !report.chunks.some(c => c.modules.some(m => m.id === id)))
    if (missing.length > 0) {
      views[name] = {
        problem: `view ${name} names ${missing.join(', ')}, which the build does not contain`,
      }
      continue
    }
    const lazy = ids
      .flatMap(id => report.modules[id]?.dynamicImports ?? [])
      .filter(id => !owned.has(id) && !PLUGIN_MODULE.test(id))
      .map(id => byFacade.get(id)?.file)
      .filter(Boolean)
    const js = [...staticClosure(report, lazy)].filter(f => !startSet.has(f))
    const css = [...new Set(js.flatMap(f => report.chunks.find(c => c.file === f).css))].filter(
      f => !startSet.has(f)
    )
    views[name] = weigh(dist, [...js, ...css], report, owned)
  }
  return {
    chunks: report.chunks.length,
    budget: report.budget,
    startUp,
    lazyOnly,
    pluginsInEntry,
    views,
    copies: libraryCopies(report),
    // Absent from a report written before the theme seam: nothing to compare.
    ...(report.themes !== undefined && { themes: report.themes }),
  }
}

/**
 * The problems with the bundle in `dist` (`index.html` + `assets/`); empty when it holds.
 * `runPage`: the app has the run workspace (`ui/pages/agents/RunPage.tsx`; an app that removed
 * the `feature-agents` surface has not), so it must be its own chunk.
 */
export function checkUiBundle(dist, { runPage = true, budget = 'fail', warnings = [] } = {}) {
  const assets = path.join(dist, 'assets')
  if (!existsSync(assets)) return [`${assets} does not exist — run vite build first`]
  const chunks = readdirSync(assets).filter(f => f.endsWith('.js'))
  const read = f => readFileSync(path.join(assets, f), 'utf8')
  const problems = []
  // What the app decides is a problem in the kit repository and a warning in an app (`budget`):
  // chunk discipline (a heavy library in the entry, the run
  // workspace folded into another chunk, a lazy-only module at start, a plugin in the entry) — a
  // slower first visit, not a broken one. What breaks the bundle stays a problem everywhere:
  // protobuf in the browser, not exactly one entry, a second copy of a shared library, and a
  // missing or stale build report.
  const appWarns = budget === 'warn' ? warnings : problems
  // The ceilings, and a view naming a module the build lacks (the ceiling's own entry gone
  // stale), only ever warn, in the kit repository as in an app: a number over a ceiling is a
  // prompt to look at what loads at start-up, never a broken build (the owner's call, 1.7).
  const sizeWarns = warnings

  // The entry is the module script `index.html` loads — not "the `index-*` chunk": Rollup names a
  // shared chunk after its own entry module, so a dependency whose entry file is `index.js`
  // (imported by two lazy pages) is a second `index-<hash>.js`.
  const html = path.join(dist, 'index.html')
  const entry = existsSync(html)
    ? [...readFileSync(html, 'utf8').matchAll(/<script\b[^>]*>/g)]
        .filter(m => /\btype="module"/.test(m[0]))
        .map(m => /\bsrc="[^"]*\/assets\/([^"/]+\.js)"/.exec(m[0])?.[1])
        .filter(f => chunks.includes(f))
    : []
  if (entry.length !== 1) problems.push(`expected one eager entry chunk, found ${entry.length}`)
  else {
    // Every file of the start-up set, not the entry alone: `vite.config.ts` groups each start-up
    // `node_modules` module into the `vendor` chunk, so a static import of a forbidden library
    // lands there.
    for (const { file, name } of eagerForbiddenAt(dist, readFileSync(html, 'utf8'), entry[0])) {
      appWarns.push(
        file === entry[0]
          ? `the eager entry chunk carries ${name}`
          : `the start-up chunk ${file} carries ${name}`
      )
    }
  }
  // The run workspace is reached from a notification by people who may never open any other AI
  // surface, so the shell must not pay for it.
  if (runPage && chunks.filter(f => f.startsWith('RunPage-')).length !== 1) {
    appWarns.push('the run workspace is not its own lazy chunk (RunPage-*.js)')
  }
  for (const file of chunks) {
    const source = read(file)
    for (const needle of FORBIDDEN_ANYWHERE) {
      if (source.includes(needle)) problems.push(`${file} ships ${needle}`)
    }
  }
  if (entry.length !== 1) return problems

  const m = measureUiBundle(dist)
  if (m.problem) return [...problems, m.problem]
  for (const [lib, roots] of Object.entries(m.copies)) {
    if (roots.length > 1) {
      problems.push(`${roots.length} copies of ${lib} in the bundle: ${roots.join(', ')}`)
    }
  }
  // The ceilings are the app's to set, and a few hundred bytes over one is a prompt to look. A
  // view naming a module the build lacks is the budget's own entry gone stale (the app moved or
  // removed the page). Both go to `sizeWarns`: warnings everywhere.
  const over = (label, measured, ceiling) => {
    if (!ceiling) return
    const loads = `: it loads ${measured.loaded.map(l => `${l.file} (${l.gzipBytes} B gzip)`).join(', ')}`
    if (ceiling.files !== undefined && measured.files > ceiling.files) {
      sizeWarns.push(
        `${label} loads ${measured.files} files, above its ceiling of ${ceiling.files}${loads}`
      )
    }
    if (ceiling.jsGzipBytes !== undefined && measured.kitGzipBytes > ceiling.jsGzipBytes) {
      sizeWarns.push(
        `${label} loads ${measured.kitGzipBytes} gzip bytes of JavaScript, above its ceiling of ${ceiling.jsGzipBytes}${loads}`
      )
    }
  }
  const some = ids =>
    `${ids.slice(0, 5).join(', ')}${ids.length > 5 ? `, and ${ids.length - 5} more` : ''}`
  if (m.lazyOnly.length > 0) {
    appWarns.push(
      `the start-up set carries ${m.lazyOnly.length} module(s) only a lazy import reaches: ${some(m.lazyOnly)}`
    )
  }
  if (m.pluginsInEntry.length > 0) {
    appWarns.push(
      `the entry chunk carries ${m.pluginsInEntry.length} module(s) of installed plugins (keep the \`plugins\` group in vite.config.ts): ${some(m.pluginsInEntry)}`
    )
  }
  if (m.themes !== undefined) {
    const theme = themeListProblem(readFileSync(html, 'utf8'), m.themes)
    if (theme) appWarns.push(theme)
  }
  over('the start-up set (what index.html loads)', m.startUp, m.budget.startUp)
  for (const [name, view] of Object.entries(m.views)) {
    if (view.problem) sizeWarns.push(view.problem)
    else over(`the ${name} view, beyond the start-up set,`, view, m.budget.views[name])
  }
  return problems
}

/** One line per measure, for the success message. */
export function describeUiBundle(m) {
  const kb = n => `${(n / 1000).toFixed(1)} kB`
  const line = (label, w, c) => {
    // A view whose modules the build does not contain was not measured: its warning says why.
    if (w.problem) return `${label}: not measured (${w.problem})`
    const plugins = w.gzipBytes - w.cssGzipBytes - w.kitGzipBytes
    const ceiling = [
      c?.files !== undefined ? `${c.files} files` : null,
      c?.jsGzipBytes !== undefined ? kb(c.jsGzipBytes) : null,
    ].filter(Boolean)
    return `${label}: ${w.files} files, ${kb(w.kitGzipBytes)} JS gzip${plugins > 0 ? ` (+${kb(plugins)} of plugins)` : ''}, ${kb(w.cssGzipBytes)} CSS${ceiling.length ? ` — ceiling ${ceiling.join(', ')}` : ''}`
  }
  return [
    line('start-up', m.startUp, m.budget.startUp),
    ...Object.entries(m.views).map(([name, w]) =>
      line(`${name} (beyond start-up)`, w, m.budget.views[name])
    ),
    `one copy each of ${Object.keys(m.copies).filter(l => m.copies[l].length === 1).length} shared libraries in the bundle`,
  ]
}

/**
 * The command: checks `dist`, prints the result through `log` / `error`, and returns the exit
 * code — 1 only for a problem; a warning (a ceiling crossed, in the kit repository too) prints a
 * `⚠` line and returns 0.
 */
export function runUiBundleCheck(
  dist,
  { runPage = true, budget = 'fail', log = console.log, error = console.error } = {}
) {
  const warnings = []
  const problems = checkUiBundle(dist, { runPage, budget, warnings })
  if (problems.length) {
    error(`✖ ui bundle (.claude/rules/kit/ui.md, chunk discipline):\n  ${problems.join('\n  ')}`)
    return 1
  }
  const count = readdirSync(path.join(dist, 'assets')).filter(f => f.endsWith('.js')).length
  log(`✔ ui bundle: ${count} chunks, chunk discipline holds`)
  for (const l of describeUiBundle(measureUiBundle(dist))) log(`  ${l}`)
  for (const w of warnings) {
    if (THEME_WARNING.test(w)) {
      log(`  ⚠ [kit-check] theme-list: ${w}`)
      continue
    }
    log(
      w.startsWith('view ')
        ? `  ⚠ ${w}: the view's entry is stale and it was not measured (views in apps/web/vite.config.ts). Point it at the page's module, or remove it`
        : w.includes('above its ceiling')
          ? `  ⚠ ${w}. A warning, never a failure: look at what reached start-up and trim it, or raise the ceiling (startUp / views in apps/web/vite.config.ts) with a reason`
          : `  ⚠ ${w}: chunk discipline (.claude/rules/kit/ui.md). Every first visit pays for it; move the import behind a lazy one`
    )
  }
  return 0
}

if (isEntry(import.meta.url)) {
  const runPage = existsSync(
    new URL('../../../apps/web/src/ui/pages/agents/RunPage.tsx', import.meta.url)
  )
  // Chunk discipline is the kit's choice: it fails in the kit repository and warns in an app. The
  // ceilings warn on both sides (`checkUiBundle`).
  const budget = checkSeverity(
    'kit-choice',
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
  )
  process.exitCode = runUiBundleCheck(DIST, { runPage, budget })
}
