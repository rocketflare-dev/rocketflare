/**
 * The pure half of `packages/kit-tools/bin/plugin.mjs` (D31, Phase B): the plugin id rules, the six barrel
 * lines, the file-root classification, the requirement check, the surface builder and the plan
 * text. No I/O and nothing runs at import time, so `packages/kit-tools/tests/config/plugin-lib.test.ts` can
 * drive every rule against a FIXTURE — which matters because most of them are rules about a plugin
 * this checkout does not have installed.
 *
 * The barrel writer is the part to read twice. Installing a plugin IS six lines; if this file
 * writes them differently from the way a person would, every install produces a lint diff and the
 * gate stops passing by construction. So it inserts in sorted order, it is idempotent (running
 * `add` twice writes nothing), and `remove` is its exact inverse — the test asserts the round trip
 * returns the original bytes.
 *
 * `plugin-lib.d.mts` beside this file is the hand-written type surface (no `allowJs`).
 */
import fs from 'node:fs'
import { createRequire, isBuiltin } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { reservedSecretNameProblem } from '../../provision/app-secrets.mjs'
import { kitFile } from '../../repository/kit-files.mjs'
import { repoPathProblem } from '../../repository/repo-paths.mjs'
import { KIT } from '../../setup/internal/rename-lib.mjs'
import { compareVersions, fragmentsDir, isVendored } from '../../upgrade/internal/upgrade-lib.mjs'
import { packagePluginRoots, pluginPackageDir } from '../convert/places.mjs'
import { pluginDevProblems } from '../plugin-dev.mjs'
import { shapeExceptionProblems } from '../plugin-shape.mjs'
import { assemblyOf, sortManifestProblems } from '../plugin-sort.mjs'
import {
  importSpecifiers,
  isDeclaredForPlugins,
  missingFrom,
  normaliseModulePath,
  PLUGIN_REGISTRY_FILE,
  PLUGIN_REGISTRY_MODULES,
  PUBLISHED_PLUGIN_CROSSINGS,
  pluginIdOfPath,
  recordedCrossing,
  resolveSpecifier,
  suggestionFor,
} from './surface.mjs'

const require = createRequire(import.meta.url)
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../..')

/** @type {import('typescript6') | null} */
let cachedTs = null

/** The TypeScript parser, loaded on first use. */
function typescript() {
  if (!cachedTs) cachedTs = require('typescript6')
  return cachedTs
}

/**
 * A bare `X.Y.Z`, and nothing that resembles a range.
 *
 * **There is no range language anywhere in this file and there must never be one again.** A
 * malformed semver range threw out of the matcher and arrived at the caller as a generic failure
 * with nothing to act on — the exact shape of bug observed compatibility removes. A floor has one
 * way to be wrong, one comparison (`compareVersions`) and one sentence to say so.
 */
const BARE_VERSION = /^\d+\.\d+\.\d+$/

// ---------------------------------------------------------------- identity

/** The same rule `@rocketflare/shared/plugins` enforces at the type level. */
export const PLUGIN_ID_RE = /^[a-z][a-z0-9-]*$/

/**
 * Barrel FILENAMES. An id that collides with one makes `./<id>` ambiguous with a barrel import —
 * and worse, `apps/web/src/plugins/<name>.ts` would then read as the entry of a plugin called
 * `<name>` to every rule that derives a plugin id from a path. Add a barrel, add its stem here.
 */
export const RESERVED_PLUGIN_IDS = Object.freeze([
  'index',
  'server',
  'ui',
  'schema',
  'types',
  'worker-exports',
])

/** `null` when `id` is a legal plugin id, else the sentence saying why it is not. */
export function pluginIdProblem(id) {
  if (typeof id !== 'string' || id === '') return 'a plugin id is required'
  if (!PLUGIN_ID_RE.test(id)) return `'${id}' must match ${PLUGIN_ID_RE.source}`
  // The rename translator rewrites the kit's name everywhere; an id carrying it would be rewritten
  // along with everything else, and the plugin would arrive under a name nothing imports.
  if (id.includes(KIT.slug)) return `'${id}' must not contain the kit's name`
  if (RESERVED_PLUGIN_IDS.includes(id)) return `'${id}' is a barrel filename`
  // `plugins/api/**` is the host's plugin API (surface.mjs reserves it too): a plugin there would
  // install into the directory every plugin imports its context from.
  if (id === 'api') return `'api' is the host's plugin API directory (apps/web/src/plugins/api)`
  // Every unit's reserved ids (`RESERVED_UNIT_IDS` in `@rocketflare/shared/plugins`): the kit, its
  // event namespace, and the app's own lists of its domains.
  if (['core', 'kit', 'app'].includes(id)) return `'${id}' is a reserved unit id (core, kit, app)`
  // `rf-*` is the kit's skill namespace (`.claude/skills/rf-*`): a plugin `rf` or `rf-…` could ship
  // a skill under a kit skill's name, and with it the kit's authority.
  if (id === 'rf' || id.startsWith('rf-')) return `'${id}' is reserved: rf and rf-* are the kit's`
  return null
}

/** `example-feature` → `exampleFeature`. The stem of every barrel export name. */
export function camelId(id) {
  return id.replace(/-([a-z0-9])/g, (_, c) => c.toUpperCase())
}

// ---------------------------------------------------------------- the six barrels

/**
 * The six barrel lines, as data. `half` is the file under the plugin's tree whose PRESENCE means
 * the plugin ships that half — an install writes a line only for the halves that arrived, so a
 * plugin with no CLI command does not get a CLI import of a file that is not there.
 *
 * Two of the six are `export *` rather than a tuple entry, and both carry `empty`: a TypeScript
 * file with no top-level import or export is a SCRIPT, not a module, so removing the last plugin
 * from one would make its single importer TS2306 and stop the whole app typechecking.
 */
export const BARRELS = Object.freeze({
  shared: {
    file: 'packages/shared/src/plugins/index.ts',
    constName: 'SHARED_PLUGINS',
    suffix: 'Shared',
    // `@rocketflare/shared`'s `./*` export maps to a FILE, so the `/index` is load-bearing.
    specifier: id => `./${id}/index`,
    half: id => `packages/shared/src/plugins/${id}/index.ts`,
  },
  server: {
    file: 'apps/web/src/plugins/server.ts',
    constName: 'SERVER_PLUGINS',
    suffix: 'Server',
    specifier: id => `./${id}`,
    half: id => `apps/web/src/plugins/${id}/index.ts`,
  },
  ui: {
    file: 'apps/web/src/plugins/ui.ts',
    constName: 'UI_PLUGINS',
    suffix: 'Ui',
    specifier: id => `./${id}/ui`,
    half: id => `apps/web/src/plugins/${id}/ui/index.ts`,
  },
  schema: {
    file: 'apps/web/src/plugins/schema.ts',
    constName: null, // `export *`, not a tuple
    suffix: null,
    // With no plugin installed this file is a comment and nothing else, and a TypeScript file with
    // no top-level import or export is a SCRIPT, not a module — so `db/schema/index.ts`'s
    // `export * from '../plugins/schema'` is TS2306 "is not a module" and the whole app stops
    // typechecking. The four LIST barrels always declare a const; the two `export *` ones
    // (this and `worker`) are the ones that need the marker.
    empty: 'export {}',
    specifier: id => `./${id}/db/schema`,
    half: id => `apps/web/src/plugins/${id}/db/schema/index.ts`,
  },
  /**
   * Durable Object and Workflow CLASSES (D31). Cloudflare resolves a binding's `class_name`
   * against the named exports of the Worker's ENTRY module, so a plugin shipping one needs a line
   * in `src/worker.ts` — and this barrel is that line, written once and for ever, so no install
   * ever edits the entry itself. Before it, the class was a printed instruction in the plan, which
   * an unattended install simply did not perform.
   */
  worker: {
    file: 'apps/web/src/plugins/worker-exports.ts',
    constName: null, // `export *`, not a tuple
    suffix: null,
    empty: 'export {}',
    specifier: id => `./${id}/worker-exports`,
    half: id => `apps/web/src/plugins/${id}/worker-exports.ts`,
  },
  cli: {
    file: 'apps/cli/src/plugins/index.ts',
    constName: 'CLI_PLUGINS',
    suffix: 'Cli',
    specifier: id => `./${id}`,
    half: id => `apps/cli/src/plugins/${id}/index.ts`,
  },
})

export const BARREL_KINDS = Object.freeze(Object.keys(BARRELS))

/**
 * The subpath of a plugin package each barrel imports when the plugin declares no assembly file
 * for it: the package's public entries (`exports`), one per barrel.
 */
export const PACKAGE_BARREL_SUBPATHS = Object.freeze({
  shared: './contracts',
  server: './server',
  ui: './ui',
  schema: './schema',
  worker: './worker',
  cli: './cli',
})

/**
 * Where a barrel line points for a plugin, given its manifest: `{ specifier, half }`. A plugin that
 * declares a scaffold assembly (`scaffold.assembly.server|ui|cli`) is wired through those files —
 * the scaffold puts the engine together and the barrel imports the result — so the line imports
 * the assembly file and the half that must exist is that file. Every other plugin, and every other
 * barrel, keeps the fixed layout above.
 */
export function barrelTarget(kind, id, manifest = null) {
  const b = BARRELS[kind]
  const assembled = assemblyOf(manifest).find(([key]) => key === kind)?.[1]
  // A plugin that is a package (`packages/plugin-<id>/`): a barrel with no assembly file imports
  // the package's own subpath, by the name it is installed under (`@rocketflare/plugin-<id>/schema`).
  // `packageName` and `packageExports` are the package.json's, carried on the manifest view
  // `plugin add` builds (`packageBarrelView`).
  if (!assembled && typeof manifest?.packageName === 'string') {
    const subpath = PACKAGE_BARREL_SUBPATHS[kind]
    const target = manifest.packageExports?.[subpath]
    const file = typeof target === 'string' ? target : (target?.default ?? target?.types ?? '')
    return {
      specifier: `${manifest.packageName}/${subpath.slice(2)}`,
      half: `packages/plugin-${id}/${String(file).replace(/^\.\//, '')}`,
    }
  }
  if (!assembled) return { specifier: b.specifier(id), half: b.half(id) }
  const from = path.posix.dirname(b.file)
  const relative = path.posix
    .relative(from, assembled)
    .replace(/\.[cm]?[jt]sx?$/, '')
    .replace(/\/index$/, '')
  return { specifier: relative.startsWith('.') ? relative : `./${relative}`, half: assembled }
}

/** `exampleFeatureServer`, and so on. `null` for an `export *` barrel, which exports no name. */
export function barrelExportName(kind, id) {
  const { suffix } = BARRELS[kind]
  return suffix ? `${camelId(id)}${suffix}` : null
}

/** The one or two lines a barrel gains for `id`, as text — what the plan prints. */
export function barrelLines(kind, id, manifest = null) {
  const b = BARRELS[kind]
  const spec = barrelTarget(kind, id, manifest).specifier
  if (!b.constName) return [`export * from '${spec}'`]
  const name = barrelExportName(kind, id)
  return [`import { ${name} } from '${spec}'`, `${b.constName} entry: ${name}`]
}

const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** True when this barrel's text already names `id`. Both halves must be there. */
export function hasBarrelLine(text, kind, id, manifest = null) {
  const b = BARRELS[kind]
  const spec = escapeRe(barrelTarget(kind, id, manifest).specifier)
  if (!b.constName) return new RegExp(`^export \\* from '${spec}'$`, 'm').test(text)
  const name = barrelExportName(kind, id)
  const imported = new RegExp(`^import \\{ ${name} \\} from '${spec}'$`, 'm').test(text)
  return imported && tupleEntries(text, b.constName).includes(name)
}

/**
 * The identifiers inside `export const X = [ … ] as const`. `[]` when the const is not there.
 *
 * Anchored to the start of a LINE, and that is not fussiness: every barrel's header comment shows
 * the very line this matches (`export const SERVER_PLUGINS = [approvalsServer]`) as the example of
 * what an install writes, so an unanchored regex reads the documentation instead of the code.
 */
/** Biome's `lineWidth` (biome.json). A tuple wider than this is written one entry per line. */
const BARREL_LINE_WIDTH = 100

export function tupleEntries(text, constName) {
  const m = text.match(new RegExp(`^export const ${constName} = \\[([^\\]]*)\\]`, 'm'))
  if (!m) return []
  return m[1]
    .split(',')
    .map(s => s.trim())
    .filter(Boolean)
}

/**
 * Rewrite `export const X = [ … ]`, in the formatting Biome would choose.
 *
 * The line width matters, and it is not cosmetics: `removeBarrelLine` is documented as the exact
 * inverse of `addBarrelLine`, and `plugin-lib.test.ts` proves it against the REAL barrels — so if
 * the writer emits one line where the formatter would emit five, every round trip over a formatted
 * barrel reports a diff that is not there. One plugin fits on a line; two stopped fitting the day
 * analytics was extracted (D31, Phase C), which is how this was found.
 */
function replaceTuple(text, constName, entries) {
  return text.replace(
    new RegExp(`^(export const ${constName} = \\[)[^\\]]*(\\][^\\n]*)$`, 'm'),
    (_match, open, close) => {
      const oneLine = `${open}${entries.join(', ')}${close}`
      if (oneLine.length <= BARREL_LINE_WIDTH || entries.length === 0) return oneLine
      return `${open}\n${entries.map(e => `  ${e},`).join('\n')}\n${close}`
    }
  )
}

/**
 * The plugin import lines of a barrel, as `{ index, line, specifier }`.
 *
 * "A plugin import" is a VALUE import from a relative specifier that is not `./types` — which is
 * exactly what a barrel contains, because a barrel imports nothing else. `import type` lines are
 * left where they are: Biome sorts them after the value imports and moving one would produce a
 * formatting diff on every install.
 */
function pluginImports(text) {
  const lines = text.split('\n')
  const found = []
  for (const [index, line] of lines.entries()) {
    const m = line.match(
      /^(?:import \{ (\w+) \}|export \*) from '(\.\/[^']+|@[^/']+\/plugin-[^']+)'$/
    )
    if (m && m[2] !== './types') found.push({ index, line, name: m[1] ?? null, specifier: m[2] })
  }
  return found
}

/**
 * Every one-line import or `export *` in a barrel — the lines Biome sorts together: a package's
 * (`@rocketflare/kit-contracts/plugins/types`) before a relative one, each run by specifier.
 */
function sortedImports(text) {
  const found = []
  for (const [index, line] of text.split('\n').entries()) {
    const m = line.match(/^(?:import (?:type )?\{ [^}]+ \}|export \*) from '([^']+)'$/)
    if (m) found.push({ index, specifier: m[1] })
  }
  return found
}

/** Biome's import order: a package specifier before a relative one, then by specifier. */
const importOrder = (a, b) =>
  Number(a.startsWith('.')) - Number(b.startsWith('.')) || (a < b ? -1 : a > b ? 1 : 0)

/**
 * Write `id`'s line(s) into a barrel's text. Idempotent, and sorted by module specifier so the
 * result is byte-identical to what Biome's import sorting would produce — an install that leaves
 * `pnpm lint` unhappy is an install that cannot be committed.
 */
export function addBarrelLine(text, kind, id, manifest = null) {
  if (hasBarrelLine(text, kind, id, manifest)) return text
  const b = BARRELS[kind]
  // The first plugin displaces the "this is a module" marker the last one left behind.
  if (b.empty) text = dropLine(text, b.empty)
  const spec = barrelTarget(kind, id, manifest).specifier
  const name = barrelExportName(kind, id)
  const newLine = b.constName ? `import { ${name} } from '${spec}'` : `export * from '${spec}'`

  // Biome sorts by specifier across EVERY import, the `import type … from './types'` included — so
  // a plugin whose id sorts after `types` (`web-knowledge`) lands BELOW it, not above. Sorting
  // against the plugin lines alone put it above and failed the round trip the moment one existed.
  const existing = sortedImports(text)
  const lines = text.split('\n')
  if (existing.length === 0) {
    // The schema barrel has no imports at all, so its one line goes after the last non-empty line
    // of the header comment.
    const lastText = lines.reduce((acc, l, i) => (l.trim() === '' ? acc : i), 0)
    lines.splice(lastText + 1, 0, newLine)
  } else {
    const before = existing.find(e => importOrder(e.specifier, spec) > 0)
    lines.splice(before ? before.index : existing[existing.length - 1].index + 1, 0, newLine)
  }
  let next = lines.join('\n')
  if (b.constName) {
    const entries = [...tupleEntries(next, b.constName), name].sort()
    next = replaceTuple(next, b.constName, entries)
  }
  return next
}

/** The exact inverse of `addBarrelLine`: a round trip returns the original bytes. */
export function removeBarrelLine(text, kind, id, manifest = null) {
  const b = BARRELS[kind]
  const spec = barrelTarget(kind, id, manifest).specifier
  const name = barrelExportName(kind, id)
  const drop = b.constName ? `import { ${name} } from '${spec}'` : `export * from '${spec}'`
  let next = dropLine(text, drop)
  if (b.constName) {
    const entries = tupleEntries(next, b.constName).filter(e => e !== name)
    next = replaceTuple(next, b.constName, entries)
  }
  // Removing the LAST plugin from the schema barrel would leave a file with no exports at all,
  // which TypeScript reads as a script rather than a module (TS2306 at its one importer). A bare
  // kit has to typecheck, so the marker goes back exactly where the line was.
  if (b.empty && pluginImports(next).length === 0 && !next.includes(b.empty)) {
    next = appendAfterHeader(next, b.empty)
  }
  return next
}

/**
 * A plugin's edits to a CORE file, applied and reversed (D31, decision 12's sibling).
 *
 * **Retired in 0.50**: a manifest declaring `coreEdits` is refused (`pluginManifestProblems`), and
 * a plugin's dev wiring is its `dev` block, read by `packages/kit-tools/src/plugins/plugin-dev.mjs`. The REVERT half
 * stays for good — `plugin upgrade` and `remove` take out the lines an older release wrote — and
 * the apply half is kept only for the tests that round-trip it. What follows is the history of why
 * the edits existed.
 *
 * A plugin owns four directories and edits no core file — that rule is what lets two plugins share
 * one app. But some need a line in one: the analytics plugin cannot render at all unless
 * `apps/web/vite.config.ts` aliases `@nivo/heatmap` to the stub it ships, because drizzle-cube's
 * heat-map chunk names that OPTIONAL peer and Rolldown fails the whole build without it.
 *
 * Printing the line as a "by hand" step left `pnpm build` failing for anyone who did not read the
 * plan — including `plugin-ci.yml`, which runs the gate unattended and applies nothing. So a
 * plugin DECLARES the edit and the host writes it, exactly as `bindings[]` declares a resource
 * that `provision cloudflare` writes: the plugin still edits nothing, and the host still owns
 * every byte of its own files.
 *
 * An edit is `{ file, after, lines }` — insert `lines` on the line following the first occurrence
 * of `after`, at that anchor's indentation. Anchored rather than positional because a core file
 * moves underneath a plugin between kit releases, and a line number would silently land in the
 * wrong block.
 *
 * Idempotent (a line already present is left alone), and `revertCoreEdits` is its exact inverse,
 * so add → remove returns the original bytes. A missing anchor THROWS with the file and the text
 * it looked for: silently skipping it produces a build failure somewhere else entirely, which is
 * the failure mode this whole function exists to remove.
 */
export function applyCoreEdits(text, edits) {
  let next = text
  for (const edit of edits) {
    const anchorIndex = next.split('\n').findIndex(l => l.includes(edit.after))
    if (anchorIndex === -1) {
      throw new Error(
        `core edit for ${edit.file}: no line contains ${JSON.stringify(edit.after)} — ` +
          'the anchor moved, so the kit and the plugin disagree about this file'
      )
    }
    const lines = next.split('\n')
    const indent = lines[anchorIndex].match(/^\s*/)[0]
    const missing = edit.lines.filter(l => !findEditLine(lines, l))
    if (missing.length === 0) continue
    lines.splice(anchorIndex + 1, 0, ...missing.map(l => `${indent}${l}`))
    next = lines.join('\n')
  }
  return next
}

/**
 * The edits whose lines are PARTLY in the file already. `applyCoreEdits` inserts only the missing
 * lines, which is right when the edit was applied before (idempotence) — but when some lines are
 * there for another reason (a hand-written block, an older release's edit), the rest lands after
 * the anchor and the file reads wrong: a vite proxy left with two `'^/'` keys, one from each. Said
 * rather than guessed at, because only the person can tell which block they meant to keep.
 */
export function partialCoreEdits(text, edits) {
  const lines = text.split('\n')
  return edits.flatMap(edit => {
    const there = edit.lines.filter(l => findEditLine(lines, l)).length
    return there > 0 && there < edit.lines.length
      ? [
          `core edit for ${edit.file}: ${there} of its ${edit.lines.length} lines were already in ` +
            `the file, so only the rest went in after ${JSON.stringify(edit.after)} — check that ` +
            'block reads as one, and delete any older copy of it',
        ]
      : []
  })
}

/** The exact inverse of `applyCoreEdits`: a round trip returns the original bytes. */
export function revertCoreEdits(text, edits) {
  return revertCoreEditsKeeping(text, edits).text
}

/**
 * `revertCoreEdits`, except for the lines `hostOwns` claims: a line the host's own kit release
 * carries (or another installed plugin still declares) keeps ONE copy, and only a duplicate
 * goes. Analytics 3.11 declared `'/mcp': proxyTo(),` in the vite proxy table; kit 0.41.0 took the
 * line over, and an upgrade that dropped the edit deleted the kit's line with it, so the dev
 * server lost its `/mcp` proxy without a word. `pruneWorkerFirst` is the same rule for the tomls.
 * Returns the text and the lines kept.
 */
export function revertCoreEditsKeeping(text, edits, hostOwns = () => false) {
  let next = text
  const kept = []
  const declared = new Set(edits.flatMap(e => e.lines).map(l => l.trim()))
  for (const edit of edits) {
    for (const line of edit.lines) {
      if (hostOwns(line)) {
        const lines = next.split('\n')
        if (!findEditLine(lines, line)) continue
        const copies = lines.flatMap((l, i) => (l.trim() === line.trim() ? [i] : []))
        if (copies.length > 1) {
          // The kit's copy and the plugin's are the same bytes, so WHERE decides which goes: the
          // plugin's is the one in the run of declared lines straight after the edit's anchor.
          // Without that, the first copy stayed — the plugin's, after `'/ws'` — and the kit's,
          // under its own comment, went, so the file no longer read as the kit wrote it.
          const inserted = insertedRun(lines, edit.after, declared)
          const drop = copies.find(i => inserted.has(i)) ?? copies[1]
          next = lines.filter((_, i) => i !== drop).join('\n')
          // Any further duplicate (a line written twice) goes too, keeping one copy.
          let seen = 0
          next = next
            .split('\n')
            .filter(existing => existing.trim() !== line.trim() || ++seen === 1)
            .join('\n')
        }
        kept.push(line.trim())
        continue
      }
      const lines = next.split('\n')
      const rest = lines.filter(existing => existing.trim() !== line.trim())
      if (rest.length !== lines.length) {
        next = rest.join('\n')
        continue
      }
      // Not there as one line: the host's formatter may have wrapped it (#178).
      const span = findEditLine(lines, line)
      if (span) next = [...lines.slice(0, span.start), ...lines.slice(span.end)].join('\n')
    }
  }
  return { text: next, kept }
}

/**
 * The indices of the lines straight after the first line containing `after` that are among the
 * `declared` lines (trimmed): the block an anchored edit inserted, however many edits shared it.
 */
function insertedRun(lines, after, declared) {
  const out = new Set()
  const anchor = typeof after === 'string' ? lines.findIndex(l => l.includes(after)) : -1
  if (anchor === -1) return out
  for (let i = anchor + 1; i < lines.length && declared.has(lines[i].trim()); i++) out.add(i)
  return out
}

/**
 * A line of a core file the KIT owns whatever its release: an entry in the vite dev-proxy table
 * for a path core reserves (`isReservedPluginPath` — the MCP server, its authorization server, the
 * OAuth discovery documents). The fallback for `revertCoreEditsKeeping` when the kit's own copy of
 * the file cannot be read (no `.upgrade/kit.git` mirror, or the kit repository itself).
 */
export function kitOwnsCoreLine(file, line) {
  if (!/(^|\/)vite\.config\.[cm]?[jt]s$/.test(String(file))) return false
  const m = /^\s*(['"])(.+?)\1\s*:\s*proxyTo\(/.exec(String(line))
  if (!m) return false
  const key = m[2]
  return isReservedPluginPath(key) || key.startsWith('^/\\.well-known/')
}

/**
 * Who still owns a core-edit line once a plugin stops declaring it: the kit's own copy of the file
 * (`kitText`, at the host's kit release, null when unreadable), a path the kit reserves, or another
 * installed plugin's declared edits (`otherEdits`). The predicate `revertCoreEditsKeeping` takes.
 */
export function coreLineOwner(file, { kitText = null, otherEdits = [] } = {}) {
  const kitLines = typeof kitText === 'string' ? kitText.split('\n') : null
  const others = otherEdits.filter(e => e.file === file).flatMap(e => e.lines)
  return line =>
    kitOwnsCoreLine(file, line) ||
    (kitLines !== null && findEditLine(kitLines, line) !== null) ||
    others.some(o => editKey(o.trim()) === editKey(line.trim()))
}

/**
 * A core-edit line compared as code, not bytes: whitespace dropped, and the trailing comma a
 * formatter adds when it wraps a call or a literal (`,)` / `,]` / `,}`) folded away.
 */
const editKey = text => text.replace(/\s+/g, '').replace(/,([)\]}])/g, '$1')

/** How many lines a formatter may wrap one declared line into — a call with a few arguments. */
const MAX_WRAPPED_LINES = 8

/**
 * Where `line` sits in `lines`: `{ start, end }` (end exclusive) for the line itself, or for the
 * run of consecutive lines a formatter wrapped it into. `plugin upgrade` formats every core file it
 * edited, so a declared line longer than the host's column limit (the analytics `@nivo/heatmap`
 * alias) came back as four lines; matched line by line on `trim()`, the next upgrade wrote it
 * again beside them — a duplicate object key — and `plugin remove` left them behind (#178).
 */
export function findEditLine(lines, line) {
  const want = line.trim()
  const exact = lines.findIndex(l => l.trim() === want)
  if (exact !== -1) return { start: exact, end: exact + 1 }
  const key = editKey(want)
  if (key === '') return null
  for (let start = 0; start < lines.length; start++) {
    // A wrapped line starts with the declared line's own first characters.
    if (!key.startsWith(editKey(lines[start])) || editKey(lines[start]) === '') continue
    let joined = ''
    for (let end = start; end < Math.min(lines.length, start + MAX_WRAPPED_LINES); end++) {
      joined = editKey(joined + lines[end])
      if (joined === key) return { start, end: end + 1 }
      if (!key.startsWith(joined.replace(/,$/, ''))) break
    }
  }
  return null
}

/** Every core edit a manifest declares, grouped by the file it touches. */
export function coreEditsByFile(manifest) {
  const byFile = new Map()
  for (const edit of manifest.coreEdits ?? []) {
    if (!byFile.has(edit.file)) byFile.set(edit.file, [])
    byFile.get(edit.file).push(edit)
  }
  return byFile
}

const dropLine = (text, line) =>
  text
    .split('\n')
    .filter(l => l !== line)
    .join('\n')

/** Put `line` after the last non-empty line of a barrel with nothing else in it. */
function appendAfterHeader(text, line) {
  const lines = text.split('\n')
  const lastText = lines.reduce((acc, l, i) => (l.trim() === '' ? acc : i), 0)
  lines.splice(lastText + 1, 0, line)
  return lines.join('\n')
}

// ---------------------------------------------------------------- the plugin tree

/** What a file in a plugin's repository is, and what `add` does with it. */
export const FILE_ROLES = Object.freeze([
  'copy', // one of the three trees or docs/plugins/<id> — copied at the identical path
  'note', // docs/upgrades/*.md — copied to docs/plugins/<id>/upgrades/
  'fragment', // migrations/** — NEVER copied; pasted into a `--custom` migration by a human
  'meta', // the manifest, README/CHANGELOG/LICENSE — read, reported, not copied
  'repo-only', // the plugin repository's own tooling — belongs to it, not to the host
  'seed', // a declared hostFiles entry — copied once if absent, then the developer's
  'refused', // anywhere else: a plugin may not write outside its own roots
])

/**
 * The four host directories a tree plugin owns, in the order the plan prints them. A plugin
 * package owns `packagePluginRoots(id)` instead (its package, its scaffold roots, the docs
 * folder): `pluginRootsOf` picks by the manifest or surface.
 */
export function pluginRootsOf(manifest, id = manifest?.id) {
  return typeof manifest?.package === 'string' ? packagePluginRoots(id) : pluginRoots(id)
}

/** The four host directories a tree plugin owns, in the order the plan prints them. */
export function pluginRoots(id) {
  return [
    `apps/web/src/plugins/${id}/`,
    `packages/shared/src/plugins/${id}/`,
    `apps/cli/src/plugins/${id}/`,
    `docs/plugins/${id}/`,
  ]
}

// ---------------------------------------------------------------- skills

/**
 * Where a plugin's agent skills land in a host (D34 follow-up). A plugin ships them at
 * `skills/<dir>/` in its OWN tree — never `.claude/`, which stays the plugin repository's own
 * tooling — and `add` copies each DECLARED one to `.claude/skills/<dir>/`, where Claude Code finds
 * it. The directory is the skill's name, so it is namespaced exactly like a table or a job type:
 * `<id>` or `<id>-<suffix>`, which is what keeps it from ever colliding with a kit `rf-*` skill.
 */
export const SKILLS_ROOT = '.claude/skills/'

/** The skill directories a manifest declares — `[]` when it declares none or declares nonsense. */
export function pluginSkillDirs(manifest) {
  const skills = manifest?.skills
  return Array.isArray(skills) ? skills.filter(s => typeof s === 'string') : []
}

/** The host directory one declared skill lands in. */
export function skillTarget(dir) {
  return `${SKILLS_ROOT}${dir}/`
}

/** `null` when `dir` is a legal skill directory for plugin `id`, else the sentence saying why. */
export function skillDirProblem(id, dir) {
  if (typeof dir !== 'string' || !PLUGIN_ID_RE.test(dir)) {
    return `skill ${JSON.stringify(dir)} must be a directory name matching ${PLUGIN_ID_RE.source}`
  }
  if (dir === 'rf' || dir.startsWith('rf-')) {
    return `skill '${dir}' is in the kit's namespace: rf and rf-* skills are the kit's alone`
  }
  if (dir !== id && !dir.startsWith(`${id}-`)) {
    return `skill '${dir}' is not namespaced — it must be '${id}' or start with '${id}-'`
  }
  return null
}

/**
 * `name` and `description` from a SKILL.md's YAML frontmatter, or null when there is none.
 *
 * Deliberately a line reader rather than a YAML parser: the two keys Claude Code needs are plain
 * scalars in every skill this kit ships, and the scripts run under bare Node with no dependency to
 * parse YAML with. A folded `description: >` is read as its continuation lines joined.
 */
export function skillFrontmatter(text) {
  const m = String(text).match(/^---\r?\n([\s\S]*?)\r?\n---\s*(?:\r?\n|$)/)
  if (!m) return null
  const lines = m[1].split(/\r?\n/)
  const fields = {}
  for (let i = 0; i < lines.length; i += 1) {
    const kv = lines[i].match(/^([A-Za-z][\w-]*):\s*(.*)$/)
    if (!kv) continue
    let value = kv[2].trim()
    if (value === '>' || value === '|' || value === '>-' || value === '|-') {
      const block = []
      while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1])) block.push(lines[++i].trim())
      value = block.join(' ')
    }
    fields[kv[1]] = value.replace(/^(["'])(.*)\1$/, '$2')
  }
  return { name: fields.name ?? null, description: fields.description ?? null }
}

/** Everything wrong with one skill's SKILL.md, as sentences. `text` null means it is missing. */
export function skillFileProblems(dir, text) {
  if (text === null || text === undefined) return [`skill '${dir}' has no SKILL.md`]
  const fm = skillFrontmatter(text)
  if (!fm) return [`skill '${dir}' SKILL.md has no frontmatter (--- name / description ---)`]
  const problems = []
  if (fm.name !== dir) {
    problems.push(
      `skill '${dir}' SKILL.md names itself ${JSON.stringify(fm.name)} — "name" must equal the directory`
    )
  }
  if (!fm.description || fm.description.trim() === '') {
    problems.push(
      `skill '${dir}' SKILL.md has no description — it is what decides when the skill is used`
    )
  }
  return problems
}

/**
 * The host skill directories that look like `id`'s — `<id>` or `<id>-*` — but that `id` does not
 * declare. When another installed plugin's id is a LONGER match (`example` vs `example-feature`)
 * the directory is that plugin's, not this one's.
 */
export function undeclaredSkillDirs(id, declared, hostDirs, installedIds = []) {
  const owner = dir =>
    [...installedIds, id]
      .filter(p => dir === p || dir.startsWith(`${p}-`))
      .sort((a, b) => b.length - a.length)[0]
  return hostDirs.filter(d => !declared.includes(d) && owner(d) === id)
}

// ---------------------------------------------------------------- Claude Code hooks

/**
 * Where a plugin's Claude Code hooks land: the host's PROJECT settings, which a coding agent in
 * the host reads (a Stop hook that nudges it to keep a guide in sync, say). Never
 * `settings.local.json`, which is the developer's.
 */
export const CLAUDE_SETTINGS_FILE = '.claude/settings.json'

/** The hook events a plugin may declare — Claude Code's own names. */
export const CLAUDE_HOOK_EVENTS = Object.freeze([
  'PreToolUse',
  'PostToolUse',
  'Notification',
  'UserPromptSubmit',
  'Stop',
  'SubagentStop',
  'PreCompact',
  'SessionStart',
  'SessionEnd',
])

/** The longest timeout (seconds) a plugin hook may ask for. Claude Code's own default is 60. */
export const MAX_CLAUDE_HOOK_TIMEOUT = 600

/**
 * The one command shape a plugin hook may have: `node "$CLAUDE_PROJECT_DIR/.claude/skills/<dir>/<script>"`,
 * optionally followed by plain flags. Nothing else — no `cd`, no `&&`, no pipe, no `pnpm` — so a
 * hook can only run a script the plugin itself ships in one of its declared skill directories,
 * which `remove` deletes with the hook and `plugin check` can read. Captures the skill directory
 * and the script path inside it.
 */
const CLAUDE_HOOK_COMMAND_RE =
  /^node "\$CLAUDE_PROJECT_DIR\/\.claude\/skills\/([a-z][a-z0-9-]*)\/((?:[A-Za-z0-9_][A-Za-z0-9._-]*\/)*[A-Za-z0-9_][A-Za-z0-9._-]*\.(?:mjs|cjs|js))"((?: --?[a-z0-9][a-z0-9-]*(?:=[A-Za-z0-9._:/-]+)?)*)$/

/** `{ dir, script }` of a legal plugin hook command, or null. Pure over the string. */
export function parseClaudeHookCommand(command) {
  if (typeof command !== 'string') return null
  const m = command.match(CLAUDE_HOOK_COMMAND_RE)
  if (!m || m[2].split('/').some(s => s === '..' || s === '.')) return null
  return { dir: m[1], script: m[2] }
}

/**
 * The plugin a hook command belongs to, among `ids`: the one whose namespace holds the skill
 * directory the command names — the LONGEST match, as for skill directories (`example` vs
 * `example-feature`). Null for a command no plugin owns (the kit's, the developer's).
 */
export function claudeHookOwner(command, ids) {
  const parsed =
    parseClaudeHookCommand(command) ??
    // An owned command that no longer parses (edited by hand) is still recognised by its path, so
    // `remove` takes it out rather than leaving it pointing at a deleted directory.
    (typeof command === 'string'
      ? (() => {
          const m = command.match(/\.claude\/skills\/([a-z][a-z0-9-]*)\//)
          return m ? { dir: m[1] } : null
        })()
      : null)
  if (!parsed) return null
  return (
    ids
      .filter(id => parsed.dir === id || parsed.dir.startsWith(`${id}-`))
      .sort((a, b) => b.length - a.length)[0] ?? null
  )
}

/** A manifest's `claudeHooks`, flattened to `[{ event, matcher?, command, timeout? }]`. */
export function pluginClaudeHooks(manifest) {
  const declared = manifest?.claudeHooks
  if (!isObj(declared)) return []
  return Object.entries(declared).flatMap(([event, entries]) =>
    Array.isArray(entries)
      ? entries
          .filter(e => isObj(e) && typeof e.command === 'string')
          .map(e => ({
            event,
            ...(typeof e.matcher === 'string' ? { matcher: e.matcher } : {}),
            command: e.command,
            ...(typeof e.timeout === 'number' ? { timeout: e.timeout } : {}),
          }))
      : []
  )
}

/** Everything wrong with a manifest's `claudeHooks`, as sentences. */
export function claudeHookProblems(manifest) {
  const declared = manifest?.claudeHooks
  if (declared === undefined) return []
  if (!isObj(declared)) {
    return [
      'claudeHooks must be an object of { "<Event>": [{ "command", "matcher"?, "timeout"? }] }',
    ]
  }
  const id = manifest.id
  const skills = pluginSkillDirs(manifest)
  const problems = []
  for (const [event, entries] of Object.entries(declared)) {
    if (!CLAUDE_HOOK_EVENTS.includes(event)) {
      problems.push(
        `claudeHooks event '${event}' is not a Claude Code hook event (${CLAUDE_HOOK_EVENTS.join(', ')})`
      )
      continue
    }
    if (!Array.isArray(entries) || entries.length === 0) {
      problems.push(`claudeHooks.${event} must be a non-empty array of hooks`)
      continue
    }
    for (const e of entries) {
      if (!isObj(e) || typeof e.command !== 'string') {
        problems.push(
          `claudeHooks.${event} carries ${JSON.stringify(e)} — each hook has a "command"`
        )
        continue
      }
      const extra = Object.keys(e).filter(k => !['command', 'matcher', 'timeout'].includes(k))
      if (extra.length > 0) {
        problems.push(
          `claudeHooks.${event} hook declares ${extra.join(', ')} — only command, matcher, timeout`
        )
      }
      if (e.matcher !== undefined && typeof e.matcher !== 'string') {
        problems.push(`claudeHooks.${event} hook has a non-string matcher`)
      }
      if (
        e.timeout !== undefined &&
        !(Number.isInteger(e.timeout) && e.timeout > 0 && e.timeout <= MAX_CLAUDE_HOOK_TIMEOUT)
      ) {
        problems.push(
          `claudeHooks.${event} hook timeout ${JSON.stringify(e.timeout)} must be a whole number of seconds, 1–${MAX_CLAUDE_HOOK_TIMEOUT}`
        )
      }
      const parsed = parseClaudeHookCommand(e.command)
      if (!parsed) {
        problems.push(
          `claudeHooks.${event} command ${JSON.stringify(e.command)} may only be ` +
            'node "$CLAUDE_PROJECT_DIR/.claude/skills/<skill>/<script>.mjs" (plus plain --flags)'
        )
        continue
      }
      if (typeof id === 'string' && skillDirProblem(id, parsed.dir) !== null) {
        problems.push(
          `claudeHooks.${event} command runs .claude/skills/${parsed.dir}/, which is not in '${id}'s namespace`
        )
      } else if (!skills.includes(parsed.dir)) {
        problems.push(
          `claudeHooks.${event} command runs .claude/skills/${parsed.dir}/, which "skills" does not declare`
        )
      }
    }
  }
  return problems
}

/** The hook groups `settings.hooks[event]` holds, as an array (anything else reads as none). */
const hookGroups = (settings, event) =>
  Array.isArray(settings?.hooks?.[event]) ? settings.hooks[event] : []

/** The `{ event, matcher?, command, timeout? }` entries in a settings object that `id` owns. */
export function ownedClaudeHooks(settings, id, installedIds = [id]) {
  const ids = [...new Set([...installedIds, id])]
  const found = []
  for (const event of Object.keys(isObj(settings?.hooks) ? settings.hooks : {})) {
    for (const group of hookGroups(settings, event)) {
      for (const h of Array.isArray(group?.hooks) ? group.hooks : []) {
        if (claudeHookOwner(h?.command, ids) !== id) continue
        found.push({
          event,
          ...(typeof group.matcher === 'string' ? { matcher: group.matcher } : {}),
          command: h.command,
          ...(typeof h.timeout === 'number' ? { timeout: h.timeout } : {}),
        })
      }
    }
  }
  return found
}

const hookKey = h => JSON.stringify([h.event, h.matcher ?? null, h.command, h.timeout ?? null])

/** The settings file's indent, so a write keeps the developer's style. */
const jsonIndent = text => text.match(/^[ \t]+(?=")/m)?.[0] ?? '  '

/**
 * `settingsText` (null = the file is absent) with plugin `id`'s hooks set to exactly `hooks`.
 *
 * The plugin's existing entries — found by the skill directory their command names — are taken
 * out first, then each wanted one is appended as its own matcher group at the end of its event.
 * Everything else keeps its place. When nothing would change the input comes back as it was
 * (idempotent `add`, a no-op `upgrade`). A group or event the removal empties goes, and so does an
 * empty `hooks`; a file left as `{}` answers `null` — delete it — so add → remove over an absent
 * file leaves no file, and over a present one the original bytes (the kit's file is
 * `JSON.stringify` at two spaces with a trailing newline, which is what this writes).
 *
 * Answers `{ text, added, removed }`, `text` null meaning "no file".
 */
export function setClaudeHooks(settingsText, id, hooks, { installedIds = [id] } = {}) {
  const settings = settingsText === null ? {} : JSON.parse(settingsText)
  if (!isObj(settings)) throw new Error(`${CLAUDE_SETTINGS_FILE} is not a JSON object`)
  const ids = [...new Set([...installedIds, id])]
  const before = ownedClaudeHooks(settings, id, ids)
  const want = hooks.map(h => ({ ...h }))
  // Compared as sets, per event in declared order: the settings file's event order is the
  // developer's, so a reordering of events alone is not a change.
  const perEvent = list =>
    JSON.stringify(
      Object.entries(Object.groupBy(list, h => h.event))
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([e, hs]) => [e, hs.map(hookKey)])
    )
  const same = perEvent(before) === perEvent(want)
  if (same) return { text: settingsText, added: [], removed: [] }

  const events = isObj(settings.hooks) ? settings.hooks : {}
  for (const event of Object.keys(events)) {
    if (!Array.isArray(events[event])) continue
    const kept = []
    for (const group of events[event]) {
      const inner = Array.isArray(group?.hooks) ? group.hooks : null
      if (!inner) {
        kept.push(group)
        continue
      }
      const rest = inner.filter(h => claudeHookOwner(h?.command, ids) !== id)
      if (rest.length > 0 || inner.length === 0) kept.push({ ...group, hooks: rest })
    }
    if (kept.length > 0) events[event] = kept
    else delete events[event]
  }
  for (const h of want) {
    const group = {
      ...(h.matcher !== undefined ? { matcher: h.matcher } : {}),
      hooks: [
        {
          type: 'command',
          command: h.command,
          ...(h.timeout !== undefined ? { timeout: h.timeout } : {}),
        },
      ],
    }
    events[h.event] = [...(Array.isArray(events[h.event]) ? events[h.event] : []), group]
  }
  if (Object.keys(events).length > 0) settings.hooks = events
  else delete settings.hooks

  const wantKeys = new Set(want.map(hookKey))
  const beforeKeys = new Set(before.map(hookKey))
  const added = want.filter(h => !beforeKeys.has(hookKey(h)))
  const removed = before.filter(h => !wantKeys.has(hookKey(h)))
  if (Object.keys(settings).length === 0) return { text: null, added, removed }
  const indent = settingsText === null ? '  ' : jsonIndent(settingsText)
  return { text: `${JSON.stringify(settings, null, indent)}\n`, added, removed }
}

/** One hook as the plan prints it. */
export const describeClaudeHook = h =>
  `${h.event}${h.matcher ? ` [${h.matcher}]` : ''}  ${h.command}${h.timeout ? `  (timeout ${h.timeout}s)` : ''}`

// ---------------------------------------------------------------- host files

/**
 * Files a plugin SEEDS into the host once and then hands to the developer — a guide's markdown,
 * its generated content module, its images. Unlike a plugin root they are never the plugin's again:
 * `add` copies each only if it is absent, `upgrade` never touches one, `remove` leaves them all.
 *
 * Three host roots, each namespaced by the id: `docs/<id>/` (content), `apps/web/public/<id>/`
 * (static assets the UI serves) and `apps/web/src/host/<id>/` (code the plugin imports as
 * `@/host/<id>/…` — the one host import a plugin may make outside the declared entries, and only
 * of its own id).
 */
export function hostFileRoots(id) {
  return [`docs/${id}/`, `apps/web/public/${id}/`, `apps/web/src/host/${id}/`]
}

/** A manifest's `hostFiles` entries that are well-formed `{ path, from }` objects. */
export function pluginHostFiles(manifest) {
  const declared = manifest?.hostFiles
  return Array.isArray(declared)
    ? declared
        .filter(e => isObj(e) && typeof e.path === 'string' && typeof e.from === 'string')
        .map(e => ({ path: e.path.replace(/\/+$/, ''), from: e.from.replace(/\/+$/, '') }))
    : []
}

/** Everything wrong with a manifest's `hostFiles`, as sentences. */
export function hostFileProblems(manifest) {
  const declared = manifest?.hostFiles
  if (declared === undefined) return []
  if (!Array.isArray(declared)) return ['hostFiles must be an array of { "path", "from" }']
  const id = manifest.id
  const roots = typeof id === 'string' ? hostFileRoots(id) : []
  const problems = []
  const seen = new Set()
  for (const e of declared) {
    if (!isObj(e) || !isStr(e.path) || !isStr(e.from)) {
      problems.push(`hostFiles carries ${JSON.stringify(e)} — each entry is { "path", "from" }`)
      continue
    }
    const target = e.path.replace(/\/+$/, '')
    const from = e.from.replace(/\/+$/, '')
    const targetProblem = repoPathProblem(target)
    if (targetProblem) {
      problems.push(`hostFiles path ${JSON.stringify(e.path)} ${targetProblem}`)
    } else if (!roots.some(r => target === r.slice(0, -1) || target.startsWith(r))) {
      problems.push(
        `hostFiles path ${JSON.stringify(e.path)} is outside ${roots.join(', ') || 'the host-file roots'}`
      )
    }
    const fromProblem = repoPathProblem(from)
    if (fromProblem) problems.push(`hostFiles from ${JSON.stringify(e.from)} ${fromProblem}`)
    else if (from === PLUGIN_MANIFEST_FILE || from.startsWith('.git/') || from === '.git') {
      problems.push(`hostFiles from ${JSON.stringify(e.from)} is not seedable content`)
    } else if (from === 'skills' || from.startsWith('skills/')) {
      problems.push(
        `hostFiles from ${JSON.stringify(e.from)} is under skills/, which "skills" owns`
      )
    }
    if (seen.has(target)) problems.push(`hostFiles declares ${target} twice`)
    seen.add(target)
  }
  return problems
}

/**
 * The host path a plugin-repo file seeds, or null when no `hostFiles` entry covers it. An entry's
 * `from` is a file (exact match) or a directory (everything beneath it, at the same relative path
 * under `path`).
 */
export function hostFileTarget(relPath, hostFiles) {
  for (const e of hostFiles) {
    if (relPath === e.from) return { target: e.path, entry: e }
    if (relPath.startsWith(`${e.from}/`)) {
      return { target: `${e.path}/${relPath.slice(e.from.length + 1)}`, entry: e }
    }
  }
  return null
}

/**
 * Built from `KIT.slug` for the reason `MANIFEST_FILE` is (see `manifest.mjs`): this is the
 * ECOSYSTEM's filename, the same in every plugin repository, so a renamed copy that looked for
 * `<slug>-plugin.json` could never install any plugin at all.
 */
export const PLUGIN_MANIFEST_FILE = `${KIT.slug}-plugin.json`

const META_FILES = ['README.md', 'CHANGELOG.md', 'LICENSE', 'LICENSE.md', 'SECURITY.md']
/**
 * Files that belong to the plugin's own REPOSITORY and have no place in a host tree. They are not
 * a refusal — a plugin repo needs a CI workflow (that is half of decision 5) and a `.gitignore` —
 * but nothing under here is ever copied, including a `package.json`: dependencies are declared in
 * the manifest and installed into the HOST's packages.
 */
const REPO_ONLY = [
  '.gitignore',
  '.gitattributes',
  '.editorconfig',
  '.npmrc',
  '.nvmrc',
  'package.json',
  'pnpm-lock.yaml',
  'biome.json',
]
/**
 * `scripts/` is on this list because a plugin repository carries its own release entry point: there
 * is no `pnpm plugin:release`, so a plugin repo keeps a thin `scripts/` of its own that DELEGATES to
 * a kit checkout — `release.mjs` takes `--repo-root <path>`, so the machinery lives in one place and
 * the plugin repo holds the shim rather than a copy that drifts. They are the plugin repo's OWN
 * tooling in exactly the sense `.github/` is — and without this entry the first real plugin was refused at install for
 * carrying the very files the kit told it to carry, which is how this was found (D31, Phase C).
 * Nothing under here is ever copied into a host, where `scripts/` is the kit's.
 */
const REPO_ONLY_DIRS = ['.github/', '.git/', 'node_modules/', '.claude/', 'scripts/']

/**
 * What `add` does with one repo-relative path of a plugin's tree.
 *
 * The rule this exists to enforce: **a plugin writes only inside its own four roots.** Anything
 * else is a refusal rather than a warning, because the alternative is a plugin that edits
 * `api/index.ts` on the way in and an install nobody can reverse by deleting a directory.
 */
export function classifyPluginFile(relPath, id, { skills = [], hostFiles = [] } = {}) {
  // Stated on the path itself, before any prefix test below can be fooled by a `..` segment. The
  // repository's own top-level `.git/` is excepted: it is never copied, and a local source has one.
  const pathProblem = relPath.startsWith('.git/') ? null : repoPathProblem(relPath)
  if (pathProblem) return { role: 'refused', reason: `the path ${pathProblem}` }
  if (relPath === PLUGIN_MANIFEST_FILE) return { role: 'meta', reason: "the plugin's manifest" }
  // A declared host file is SEEDED: copied once if absent, the developer's from then on. Checked
  // before the roots, so a `from` inside one is seeded rather than also copied as plugin code.
  const seeded = hostFileTarget(relPath, hostFiles)
  if (seeded) return { role: 'seed', target: seeded.target, hostFile: seeded.entry.path }
  // A skill is copied OUT of the plugin's roots, into `.claude/skills/<dir>/` — the one place
  // outside them a plugin may write, and only for a directory its manifest names. An undeclared
  // one is refused rather than skipped: shipping a skill nobody declared is how a plugin would
  // claim `.claude/skills/rf-plugin/`.
  if (relPath.startsWith('skills/')) {
    const [, dir, ...rest] = relPath.split('/')
    if (dir && rest.length > 0 && skills.includes(dir)) {
      return {
        role: 'copy',
        target: `${skillTarget(dir)}${rest.join('/')}`,
        root: skillTarget(dir),
        skill: dir,
      }
    }
    return {
      role: 'refused',
      reason: `skills/${dir ?? ''} is not declared in the manifest's "skills"`,
    }
  }
  if (META_FILES.includes(relPath)) return { role: 'meta', reason: 'repository documentation' }
  if (REPO_ONLY.includes(relPath) || REPO_ONLY_DIRS.some(d => relPath.startsWith(d))) {
    return { role: 'repo-only', reason: "belongs to the plugin's repository, not to a host" }
  }
  if (relPath.startsWith('migrations/')) {
    return {
      role: 'fragment',
      reason: 'a data fragment — the HOST generates every migration (`pnpm db:generate`)',
    }
  }
  // A pending porting-note FRAGMENT is the plugin repository's own release machinery, folded into
  // a released note by its next release; a host only ever reads released notes.
  if (relPath.startsWith(`${fragmentsDir('docs/upgrades')}/`)) {
    return { role: 'repo-only', reason: 'a pending note fragment, folded in by the next release' }
  }
  if (relPath.startsWith('docs/upgrades/')) {
    return { role: 'note', target: `docs/plugins/${id}/upgrades/${relPath.split('/').pop()}` }
  }
  const root = pluginRoots(id).find(r => relPath.startsWith(r))
  if (root) return { role: 'copy', target: relPath, root }
  return {
    role: 'refused',
    reason: `outside the plugin's own roots (${pluginRoots(id).join(', ')})`,
  }
}

// ---------------------------------------------------------------- platform declarations

/**
 * The binding types provisioning knows how to write (D31, decision 12).
 *
 * **This list exists twice and the duplication is pinned, not silent.**
 * `packages/kit-tools/src/provision/internal/plugin-resources.ts` owns the TypeScript half and is what
 * `pnpm provision cloudflare <env>` reads; this is the `.mjs` half, because `packages/kit-tools/bin/plugin.mjs`
 * runs under plain Node and cannot import a `.ts` module. `plugin-lib.test.ts` asserts the two are
 * identical, so narrowing or widening one without the other fails the suite. Checking it HERE is
 * what makes an unsupported type stop an INSTALL, rather than surface as a 503 on the first
 * request after a deploy that silently skipped the binding.
 */
export const SUPPORTED_PLUGIN_BINDING_TYPES = Object.freeze([
  'kv',
  'queue',
  'r2',
  'workflow',
  'durable_object',
  'images',
])

/**
 * The subset an account has to CREATE before a deploy. `workflow` and `durable_object` are not
 * here because `wrangler deploy` registers both from the toml — there is nothing to find-or-create
 * — so `PLUGIN_RESOURCES` never carries one and `cf-provision.sh` never sees one.
 */
export const CREATED_PLUGIN_BINDING_TYPES = Object.freeze(['kv', 'queue', 'r2'])

/** Types whose block names a CLASS exported from the Worker's entry module (the sixth barrel). */
export const CLASS_PLUGIN_BINDING_TYPES = Object.freeze(['workflow', 'durable_object'])

/**
 * Types whose block is a binding name and nothing else: no account-scoped resource, no class, the
 * same line in both tomls. `images` is here because the Images binding is a service the account
 * already has. Its block is the single table `[images]`, not an array, so a Worker holds exactly one.
 */
export const BARE_PLUGIN_BINDING_TYPES = Object.freeze(['images'])

/** Types carrying an account-scoped resource NAME, which must differ between the environments. */
export const NAMED_PLUGIN_BINDING_TYPES = Object.freeze(['kv', 'queue', 'r2', 'workflow'])

/** How a Durable Object's storage is created. Irreversible, so it is declared rather than guessed. */
export const DO_STORAGE_KINDS = Object.freeze(['sqlite', 'none'])

/**
 * Everything wrong with a plugin's platform declarations, as sentences. Empty means installable.
 *
 * Only what `add` can usefully refuse. The full shape validation — binding-name casing, resource
 * names, duplicate keys across plugins — belongs to `plugin-resources.ts`, which runs at provision
 * time with the whole installed set in view.
 */
export function pluginPlatformProblems(manifest) {
  return [...pluginBindingProblems(manifest), ...publicSitesProblems(manifest)]
}

function pluginBindingProblems(manifest) {
  const problems = []
  if ((manifest.bindings ?? []).filter(b => b?.type === 'images').length > 1) {
    problems.push(
      'declares more than one images binding, and [images] is a single table in the toml'
    )
  }
  for (const b of manifest.bindings ?? []) {
    const who = b.binding ?? b.name ?? '?'
    if (!SUPPORTED_PLUGIN_BINDING_TYPES.includes(b.type)) {
      problems.push(
        `binding ${who} declares type '${b.type}', which provisioning cannot ` +
          `write (supported: ${SUPPORTED_PLUGIN_BINDING_TYPES.join(', ')})`
      )
      continue
    }
    // A class binding is only writable because the sixth barrel makes the class reachable from
    // `src/worker.ts`; the manifest has to say WHICH class, or the block points at nothing and
    // `wrangler deploy` refuses the whole script.
    if (CLASS_PLUGIN_BINDING_TYPES.includes(b.type) && !b.className) {
      problems.push(`binding ${who} is a ${b.type} and declares no className`)
    }
    if (!CLASS_PLUGIN_BINDING_TYPES.includes(b.type) && b.className) {
      problems.push(
        `binding ${who} declares className, which is only meaningful on a class binding`
      )
    }
    // A Durable Object's storage kind cannot be changed after the namespace exists, so it is
    // declared rather than defaulted: guessing it wrong is not a thing anyone can undo.
    if (b.type === 'durable_object' && !DO_STORAGE_KINDS.includes(b.storage)) {
      problems.push(
        `binding ${who} must declare storage as one of ${DO_STORAGE_KINDS.join(' | ')} — ` +
          'it picks new_sqlite_classes vs new_classes and cannot be changed later'
      )
    }
    if (b.type !== 'durable_object' && b.storage) {
      problems.push(`binding ${who} declares storage, which only a durable_object has`)
    }
    if (NAMED_PLUGIN_BINDING_TYPES.includes(b.type) && !b.name) {
      problems.push(`binding ${who} declares no name (the account-scoped half of the resource)`)
    }
    if (BARE_PLUGIN_BINDING_TYPES.includes(b.type) && b.name) {
      problems.push(`binding ${who} declares name, which a ${b.type} binding does not have`)
    }
  }
  return problems
}

/** The paths a manifest hands to the developer: `remove` and `upgrade` treat them as theirs. */
export function pluginAppOwned(manifest) {
  return Array.isArray(manifest?.appOwned)
    ? manifest.appOwned.filter(p => typeof p === 'string')
    : []
}

/** Is this host-relative file one of the developer's? */
export const isAppOwnedPath = (file, owned) =>
  owned.some(p => file === p || file.startsWith(`${p}/`))

/** Everything wrong with a manifest's `appOwned`. Each entry is a path inside its `paths`. */
export function appOwnedProblems(manifest) {
  const declared = manifest.appOwned
  if (declared === undefined) return []
  if (!Array.isArray(declared) || declared.some(p => typeof p !== 'string')) {
    return ['appOwned must be an array of paths']
  }
  const roots = surfaceDirectories({
    paths: manifest.paths ?? pluginRoots(manifest.id).map(r => `${r}**`),
  })
  const anchor = manifest.anchor ?? `apps/web/src/plugins/${manifest.id}/plugin.json`
  return declared.flatMap(p => {
    if (p === '' || /[*?]|\/\/|\/$|^\/|(^|\/)\.\.?(\/|$)/.test(p)) {
      return [`appOwned entry ${JSON.stringify(p)} must be a plain relative path, with no glob`]
    }
    if (!isAppOwnedPath(p, roots)) {
      return [`appOwned entry ${JSON.stringify(p)} is outside the plugin's paths`]
    }
    return isAppOwnedPath(anchor, [p])
      ? [`appOwned entry ${JSON.stringify(p)} covers the anchor ${anchor}`]
      : []
  })
}

/**
 * Everything wrong with a manifest's `publicSites`. The hosts var has to be a declared, non-secret
 * `vars[]` entry: that is what puts the key in both tomls, and provisioning reads each
 * environment's hosts from that key.
 */
export function publicSitesProblems(manifest) {
  const declared = manifest.publicSites
  if (declared === undefined) return []
  const hostsVar = declared?.hostsVar
  if (typeof hostsVar !== 'string' || !/^[A-Z][A-Z0-9_]*$/.test(hostsVar)) {
    return [`publicSites.hostsVar ${JSON.stringify(hostsVar)} must name a [vars] key (A_B_C)`]
  }
  const entry = (manifest.vars ?? []).find(v => (v?.key ?? v?.name ?? v) === hostsVar)
  if (!entry) return [`publicSites.hostsVar ${hostsVar} is not declared in vars[]`]
  if (entry.secret === true) return [`publicSites.hostsVar ${hostsVar} is marked secret`]
  return []
}

/**
 * `[images]` is one table, so a second plugin declaring it cannot be given its own binding, and
 * renaming does not help. Refused at install rather than shared by name: sharing would leave the
 * table's lifetime depending on which of two plugins is removed first.
 */
export function imagesBindingProblems(manifest, installedManifests = []) {
  if (!(manifest.bindings ?? []).some(b => b?.type === 'images')) return []
  return installedManifests
    .filter(other => (other.bindings ?? []).some(b => b?.type === 'images'))
    .map(
      other =>
        `declares an images binding and '${other.id}' already has one; [images] is a single ` +
        'table in the toml, so only one installed plugin can declare it'
    )
}

// ---------------------------------------------------------------- worker-first routing

/**
 * What `[assets] run_worker_first` holds while an installed plugin serves public sites: `/assets/*`
 * is the admin bundle and `/site-assets/*` the bundle shipped to public sites.
 */
export const PUBLIC_SITES_WORKER_FIRST = Object.freeze(['/*', '!/assets/*', '!/site-assets/*'])

/**
 * `[assets] not_found_handling` while an installed plugin serves public sites. A miss under an
 * excluded prefix never reaches the Worker, and `single-page-application` would answer it with the
 * app's `index.html` on any host. An absent key is also `none`, wrangler's default.
 */
export const PUBLIC_SITES_NOT_FOUND_HANDLING = 'none'

const NOT_FOUND_KEY = 'not_found_handling'
const WORKER_FIRST_KEY = 'run_worker_first'
const keptBegin = key => `# BEGIN original ${key} (\`pnpm plugin remove\` restores it)`
const keptEnd = key => `# END original ${key}`

/** Does this manifest serve public sites? Its presence is the whole switch. */
export const declaresPublicSites = manifest => Boolean(manifest?.publicSites)

/**
 * The byte range of a top-level `key = [ … ]`, skipping strings and comments, or null. The regex
 * patchers elsewhere stop at the first `]`; an array whose comments mention one needs this.
 */
export function tomlArrayExtent(text, key) {
  const head = new RegExp(`^${key}\\s*=\\s*\\[`, 'm').exec(text)
  if (!head) return null
  let depth = 1
  let i = head.index + head[0].length
  while (i < text.length) {
    const c = text[i]
    if (c === '#') {
      while (i < text.length && text[i] !== '\n') i++
      continue
    }
    if (c === '"' || c === "'") {
      i++
      while (i < text.length && text[i] !== c) i += c === '"' && text[i] === '\\' ? 2 : 1
    } else if (c === '[') depth++
    else if (c === ']' && --depth === 0) return { start: head.index, end: i + 1 }
    i++
  }
  return null
}

const workerFirstValues = text => {
  const extent = tomlArrayExtent(text, 'run_worker_first')
  if (!extent) return null
  const body = text.slice(extent.start, extent.end).replace(/#[^\n]*/g, '')
  return [...body.matchAll(/"([^"]*)"/g)].map(m => m[1])
}

/** Is `run_worker_first` already the public-sites value? */
export function isWorkerFirstAll(text) {
  const values = workerFirstValues(text)
  return (
    values !== null &&
    values.length === PUBLIC_SITES_WORKER_FIRST.length &&
    values.every((v, i) => v === PUBLIC_SITES_WORKER_FIRST[i])
  )
}

/**
 * The `run_worker_first` patterns `prefixes` need and `text` lacks: each prefix and everything
 * beneath it. None under `/*`, which already sends every prefix to the Worker.
 */
export function missingWorkerFirstPatterns(text, prefixes) {
  const values = workerFirstValues(text)
  if (values === null || values.includes('/*')) return []
  return workerFirstPatterns(prefixes).filter(p => !values.includes(p))
}

/** The `run_worker_first` patterns an API prefix needs: the prefix and everything beneath it. */
export const workerFirstPatterns = prefixes => prefixes.flatMap(p => [p, `${p}/*`])

/** The byte range of a top-level `key = value` line, or null. */
function tomlLineExtent(text, key) {
  const line = new RegExp(`^${key}\\s*=[^\\n]*`, 'm').exec(text)
  return line ? { start: line.index, end: line.index + line[0].length } : null
}

/**
 * Replace `extent` with `replacement`, keeping what was there verbatim in a marked comment. A value
 * already kept stays kept: what is in the toml now is ours, and keeping it would lose the original.
 */
function replaceKeepingOriginal(text, extent, key, replacement) {
  if (text.includes(`${keptBegin(key)}\n`)) {
    return text.slice(0, extent.start) + replacement + text.slice(extent.end)
  }
  const kept = text
    .slice(extent.start, extent.end)
    .split('\n')
    .map(l => (l === '' ? '#' : `# ${l}`))
    .join('\n')
  return `${text.slice(0, extent.start)}${keptBegin(key)}\n${kept}\n${keptEnd(key)}\n${replacement}${text.slice(extent.end)}`
}

/** Put a kept value back, byte for byte; a key with no marked comment is returned untouched. */
function restoreOriginal(text, key, extent) {
  const beginMarker = `${keptBegin(key)}\n`
  const begin = text.indexOf(beginMarker)
  const end = text.indexOf(`${keptEnd(key)}\n`, begin)
  if (begin === -1 || end === -1 || !extent) return text
  const original = text
    .slice(begin + beginMarker.length, end - 1)
    .split('\n')
    .map(l => (l === '#' ? '' : l.slice(2)))
    .join('\n')
  return text.slice(0, begin) + original + text.slice(extent.end)
}

/**
 * The toml half of serving public sites: every request but the two asset prefixes goes to the
 * Worker, and a miss under those prefixes is a plain 404. Both previous values are kept verbatim in
 * marked comments, because a copy's list carries its own prefixes and comments and no rule could
 * rebuild those bytes on removal. Idempotent, and each key is handled alone, so a toml widened
 * before one of them existed is brought up to date.
 */
export function applyWorkerFirstAll(text) {
  let out = text
  if (!isWorkerFirstAll(out)) {
    const extent = tomlArrayExtent(out, WORKER_FIRST_KEY)
    if (!extent) {
      throw new Error(
        'no `run_worker_first = [...]` array found under [assets], so public-site routing cannot be written'
      )
    }
    const wide = `${WORKER_FIRST_KEY} = [${PUBLIC_SITES_WORKER_FIRST.map(p => `"${p}"`).join(', ')}]`
    out = replaceKeepingOriginal(out, extent, WORKER_FIRST_KEY, wide)
  }
  const line = tomlLineExtent(out, NOT_FOUND_KEY)
  const none = `${NOT_FOUND_KEY} = "${PUBLIC_SITES_NOT_FOUND_HANDLING}"`
  if (line && out.slice(line.start, line.end).trim() !== none) {
    out = replaceKeepingOriginal(out, line, NOT_FOUND_KEY, none)
  }
  return out
}

/** The exact inverse of `applyWorkerFirstAll`; a toml it did not mark is returned untouched. */
export function revertWorkerFirstAll(text) {
  const routing = restoreOriginal(text, WORKER_FIRST_KEY, tomlArrayExtent(text, WORKER_FIRST_KEY))
  return restoreOriginal(routing, NOT_FOUND_KEY, tomlLineExtent(routing, NOT_FOUND_KEY))
}

const REPROVISION_TAG = '# rocketflare:reprovision'
const REPROVISION_LINE = new RegExp(`^${REPROVISION_TAG}\\b[^\\n]*\\n`, 'm')

/** Mark a restored `run_worker_first` as missing prefixes that provisioning puts back. */
export function markReprovision(text) {
  const head = new RegExp(`^${WORKER_FIRST_KEY}\\s*=`, 'm').exec(text)
  if (!head || awaitsReprovision(text)) return text
  const line = `${REPROVISION_TAG} — this list was restored without the API prefixes provisioned since: run \`pnpm provision cloudflare <env>\``
  return `${text.slice(0, head.index)}${line}\n${text.slice(head.index)}`
}

/** Has a restore left this toml waiting for `provision cloudflare`? */
export const awaitsReprovision = text => REPROVISION_LINE.test(text)

/** The mark gone once nothing `prefixes` need is missing; otherwise `text` unchanged. */
export const settleReprovision = (text, prefixes) =>
  missingWorkerFirstPatterns(text, prefixes).length === 0
    ? text.replace(REPROVISION_LINE, '')
    : text

/**
 * `run_worker_first` without the patterns of API prefixes a plugin release stopped declaring —
 * `dropped`, already net of what any other installed plugin still needs. A pattern listed more
 * than once loses every copy but the first (the kit's own block comes first in the array); one
 * listed once goes, unless it is a path the KIT owns (`isReservedPluginPath`: `/mcp`, `/oauth`, the
 * discovery documents), whose single entry is the kit's. Analytics 3.4.x declared `/mcp`; after
 * kit 0.41.0 took the path over, an upgrade that dropped it left both tomls listing it twice
 * (#178). Returns the text and the patterns removed; a toml with no such array is unchanged.
 */
export function pruneWorkerFirst(text, dropped) {
  const extent = tomlArrayExtent(text, WORKER_FIRST_KEY)
  const patterns = workerFirstPatterns(dropped)
  if (!extent || patterns.length === 0) return { text, removed: [] }
  const body = text.slice(extent.start, extent.end)
  const seen = new Map()
  const removed = []
  const counts = new Map()
  for (const m of body.matchAll(/^\s*"([^"]*)"\s*,?\s*(#[^\n]*)?$/gm)) {
    counts.set(m[1], (counts.get(m[1]) ?? 0) + 1)
  }
  const lines = body.split('\n').filter(line => {
    const m = /^\s*"([^"]*)"\s*,?\s*(#[^\n]*)?$/.exec(line)
    if (!m || !patterns.includes(m[1])) return true
    const nth = (seen.get(m[1]) ?? 0) + 1
    seen.set(m[1], nth)
    const keepOne = isReservedPluginPath(m[1]) || counts.get(m[1]) > 1
    if (keepOne && nth === 1) return true
    removed.push(m[1])
    return false
  })
  if (removed.length === 0) return { text, removed }
  return {
    text: text.slice(0, extent.start) + lines.join('\n') + text.slice(extent.end),
    removed,
  }
}

// ---------------------------------------------------------------- removals

/** The source files whose imports {@link importersOf} reads: code, and stylesheets. */
const IMPORTING_FILE = /\.(?:[cm]?[jt]sx?|css|scss)$/
const STYLESHEET = /\.s?css$/

/**
 * The module names a file reaches without an `import` statement: `require('…')`, a test's
 * `vi.mock('…')` (and `doMock`, `importActual`, `importMock`, `jest.mock`), each with a literal
 * name. Read by pattern: a call the parser would not count as an import edge still keeps a file.
 */
const CALL_SPECIFIER =
  /\b(?:require(?:\.resolve)?|(?:vi|jest)\.(?:mock|doMock|unmock|importActual|importMock|requireActual))\s*\(\s*(['"`])([^'"`\n]+)\1/g

/** A stylesheet's `@import '…'` / `@import url(…)` targets. */
const CSS_IMPORT = /@import\s+(?:url\(\s*)?(['"]?)([^'")\s;]+)\1/g

/**
 * Which of `targets` (repo-relative files an upgrade is about to remove) something in `files`
 * still imports: `Map<target, importer[]>`, only the targets with an importer. `read(file)` gives
 * a file's text as the upgrade will leave it (null: skip it). A specifier is resolved as the
 * boundary check resolves one (`resolveSpecifier`: relative, `@/`, `@rocketflare/shared/`), with
 * or without its extension, and `x/index` as `x` (so `'.'` and `'..'` too). Counted: static and
 * dynamic imports and re-exports, `require()`, a test's `vi.mock()`, and a stylesheet's
 * `@import`. A file that cannot be parsed is read by pattern only: the gate reports it on its own.
 *
 * One pass: an importer that is itself among `targets` is not counted. The caller iterates to a
 * fixpoint when a target it keeps may import another (`a.ts` kept re-exports the removed `b.ts`).
 */
export function importersOf(targets, files, read) {
  const key = rel => normaliseModulePath(rel.replace(/\.[cm]js$/, '.js'))
  const wanted = new Map(targets.map(t => [key(t), t]))
  const stems = [...new Set(targets.map(t => path.posix.basename(t).replace(/\.[^.]+$/, '')))]
  // `x/index.ts` is imported as `x`, `.` or `..`: no stem of its own to look for.
  const anyIndex = stems.includes('index')
  const out = new Map()
  for (const file of files) {
    if (!IMPORTING_FILE.test(file) || targets.includes(file)) continue
    const text = read(file)
    if (text == null) continue
    const source = String(text)
    if (!anyIndex && !stems.some(stem => source.includes(stem))) continue
    const specifiers = []
    if (STYLESHEET.test(file)) {
      for (const m of source.matchAll(CSS_IMPORT)) specifiers.push(m[2])
    } else {
      try {
        for (const { specifier } of importSpecifiers(source, file)) specifiers.push(specifier)
      } catch {
        // Unparseable: the calls below still count.
      }
      for (const m of source.matchAll(CALL_SPECIFIER)) specifiers.push(m[2])
    }
    for (const specifier of specifiers) {
      const resolved = resolveSpecifier(file, specifier)
      if (!resolved) continue
      const target = wanted.get(key(resolved))
      if (!target) continue
      out.set(target, [...new Set([...(out.get(target) ?? []), file])])
    }
  }
  return out
}

// ---------------------------------------------------------------- crons

/**
 * The kit's own `[triggers] crons` as the kit ships them: the nightly prune and the hourly
 * agent-run sweep. Only the FALLBACK for a checkout with no kit packages to read: what a plugin
 * upgrade or removal keeps is {@link kitCronsIn}, the expressions the kit units in THIS checkout
 * declare, so a copy that patched a kit unit's schedule keeps its own and not this list.
 * `tests/kit-only/cron-rules.test.ts` keeps it equal to the kit's tomls and to `kitCronsIn`.
 */
export const KIT_CRONS = Object.freeze(['0 4 * * *', '16 * * * *'])

/**
 * The keys of every `scheduledTasks: { '<cron>': [...] }` object literal in `source`: the cron
 * expressions a unit's source declares. Read by bracket matching, so a nested object's keys are
 * not taken for the unit's.
 */
export function scheduledTaskKeys(source) {
  const text = String(source)
  const out = []
  for (const m of text.matchAll(/\bscheduledTasks\s*:\s*\{/g)) {
    let depth = 0
    // Whether the next string at depth 1 sits where a key does: right after `{` or `,`.
    let keyPosition = false
    for (let i = m.index + m[0].length - 1; i < text.length; i++) {
      const ch = text[i]
      if (ch === '/' && text[i + 1] === '/') {
        i = text.indexOf('\n', i)
        if (i === -1) break
        continue
      }
      if (ch === '/' && text[i + 1] === '*') {
        i = text.indexOf('*/', i + 2)
        if (i === -1) break
        i += 1
        continue
      }
      if (/\s/.test(ch)) continue
      if (ch === "'" || ch === '"' || ch === '`') {
        let close = i + 1
        while (close < text.length && text[close] !== ch) close += text[close] === '\\' ? 2 : 1
        if (close >= text.length) break
        if (depth === 1 && keyPosition && /^\s*:/.test(text.slice(close + 1)))
          out.push(
            text
              .slice(i + 1, close)
              .replace(/\\(.)/g, '$1')
              .trim()
          )
        keyPosition = false
        i = close
        continue
      }
      if (ch === '{' || ch === '[' || ch === '(') depth += 1
      else if (ch === '}' || ch === ']' || ch === ')') {
        depth -= 1
        if (depth === 0) break
      }
      keyPosition = depth === 1 && (ch === '{' || ch === ',')
    }
  }
  return out
}

/**
 * The cron expressions the kit owns in the checkout at `repoRoot`: every string-literal
 * `scheduledTasks` key in `packages/kit-*\/src/` (the sealed packages a copy carries, a patched
 * one as patched), ALWAYS with {@link KIT_CRONS} — a key the reader cannot see (a constant, a
 * variable holding the object) must not make a kit cron look like a plugin's to strip, so this
 * only ever adds to the shipped list. Null when the checkout holds no kit packages, so a caller
 * falls back to {@link KIT_CRONS}. Never a plugin's or a domain's: those have their own records.
 */
export function kitCronsIn(repoRoot) {
  // Tooling and test fixtures, not units the Worker runs.
  const NOT_UNITS = ['kit-tools', 'kit-testkit']
  const packages = path.join(repoRoot, 'packages')
  let dirs
  try {
    dirs = fs
      .readdirSync(packages, { withFileTypes: true })
      .filter(e => e.isDirectory() && e.name.startsWith('kit-') && !NOT_UNITS.includes(e.name))
      .map(e => path.join(packages, e.name, 'src'))
      .filter(d => fs.existsSync(d))
  } catch {
    return null
  }
  if (dirs.length === 0) return null
  const found = new Set()
  const visit = dir => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name === 'node_modules') continue
      const full = path.join(dir, e.name)
      if (e.isDirectory()) visit(full)
      else if (/\.tsx?$/.test(e.name) && !/\.(test|d)\.tsx?$/.test(e.name)) {
        const text = fs.readFileSync(full, 'utf8')
        if (!text.includes('scheduledTasks')) continue
        for (const key of scheduledTaskKeys(text)) found.add(key)
      }
    }
  }
  for (const d of dirs) visit(d)
  for (const c of KIT_CRONS) found.add(c)
  return [...found].sort()
}

/** The expressions a manifest's `crons` declare (a string, or `{ cron }`). */
export const manifestCrons = m =>
  (Array.isArray(m?.crons) ? m.crons : [])
    .map(c => (typeof c === 'object' && c !== null ? c.cron : c))
    .filter(c => typeof c === 'string')
    .map(c => c.trim())

/**
 * Does a five-field cron fire more often than once an hour? Only a minute field that is ONE value
 * (`17`) fires once an hour or less; `*`, a step (`*\/15`), a list (`0,30`) or a range (`0-5`)
 * fires several times. Sub-hourly is the costly case: every trigger that touches Postgres wakes
 * the Neon compute, and one every 15 minutes means it never suspends.
 */
export function isSubHourlyCron(expression) {
  const minute = String(expression ?? '')
    .trim()
    .split(/\s+/)[0]
  const n = /^\d{1,2}$/.test(minute) ? Number(minute) : Number.NaN
  return !(n >= 0 && n <= 59)
}

/** The sentence and the fix for one sub-hourly cron a unit declares, or null. */
export function subHourlyCronProblem(expression) {
  if (!isSubHourlyCron(expression)) return null
  return {
    problem: `declares cron "${expression}", which fires more often than hourly — each trigger that touches Postgres wakes the database compute, so a deployed Neon one never suspends`,
    fix: 'run it hourly at a fixed minute ("17 * * * *") or less often; if it truly must run more often, say why in the unit\'s README',
  }
}

/**
 * The crons a plugin release stopped declaring that no one else still needs: what `before`
 * declared and `after` does not (`after` null = the plugin is being removed), less any expression
 * another installed unit declares (`others`: their manifests), the kit owns (`kitCrons`: what the
 * checkout's kit units declare, {@link kitCronsIn}; {@link KIT_CRONS} when not given), or `protectedCrons`
 * names (the kit's toml at its release, an app domain's expressions). A shared expression stays
 * while anybody still runs a task on it.
 */
export function droppedCrons(
  before,
  after,
  { others = [], protectedCrons = [], kitCrons = KIT_CRONS } = {}
) {
  const keep = new Set([
    ...manifestCrons(after),
    ...others.flatMap(manifestCrons),
    ...kitCrons,
    ...protectedCrons,
  ])
  return [...new Set(manifestCrons(before))].filter(c => !keep.has(c))
}

/**
 * `[triggers] crons` without the entries in `dropped`, every other line (comments, the kit's own
 * entries and their notes) exactly as it was. Returns the text and the expressions removed; a toml
 * with no such array is unchanged. Applied to both tomls, the two stay identical.
 */
export function pruneCrons(text, dropped) {
  const extent = tomlArrayExtent(text, 'crons')
  if (!extent || dropped.length === 0) return { text, removed: [] }
  const body = text.slice(extent.start, extent.end)
  const removed = []
  let next
  if (!body.includes('\n')) {
    const items = [...body.matchAll(/"([^"]*)"/g)].map(m => m[1])
    const kept = items.filter(v => {
      if (!dropped.includes(v)) return true
      removed.push(v)
      return false
    })
    next = `crons = [${kept.map(v => `"${v}"`).join(', ')}]`
  } else {
    next = body
      .split('\n')
      .filter(line => {
        const m = /^\s*"([^"]*)"\s*,?\s*(#[^\n]*)?$/.exec(line)
        if (!m || !dropped.includes(m[1])) return true
        removed.push(m[1])
        return false
      })
      .join('\n')
  }
  if (removed.length === 0) return { text, removed }
  return { text: text.slice(0, extent.start) + next + text.slice(extent.end), removed }
}

/**
 * `revertWorkerFirstAll`, marked for `provision cloudflare` when the restored list lacks patterns
 * `prefixes` need — it predates every prefix provisioned while `/*` was in force.
 */
export function restoreWorkerFirst(text, prefixes) {
  const restored = revertWorkerFirstAll(text)
  const lost = missingWorkerFirstPatterns(restored, prefixes)
  return { text: lost.length > 0 ? markReprovision(restored) : restored, lost }
}

/**
 * The `[[migrations]]` tag an install writes for a plugin's Durable Object classes.
 *
 * **DO migrations are to `worker.ts` what SQL migrations are to `db/schema`**: an append-only
 * record of what this Worker has already told Cloudflare, numbered in the HOST's file. A tag is
 * never renumbered and never rewritten — replaying one under a different meaning loses a namespace
 * and everything stored in it. Install is always `v1`; a later change (a removal's
 * `deleted_classes`) takes the next free number.
 */
export function pluginMigrationTag(pluginId, n = 1) {
  return `plugin-${pluginId}-v${n}`
}

/** The next free `plugin-<id>-v<n>`, given every tag already in the toml. */
export function nextPluginMigrationTag(existingTags, pluginId) {
  const re = new RegExp(`^plugin-${pluginId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-v(\\d+)$`)
  const used = existingTags.map(t => Number(re.exec(t)?.[1])).filter(n => Number.isInteger(n))
  return pluginMigrationTag(pluginId, used.length === 0 ? 1 : Math.max(...used) + 1)
}

// ---------------------------------------------------------------- requirements

/**
 * Every unmet entry of `requires`, as a sentence. An empty array means the plugin may be installed.
 *
 * All three are checked and ALL failures are returned, never the first: somebody about to pin a
 * different version wants the whole list, and finding the second requirement only after fixing the
 * first is two round trips for no reason.
 *
 * `vendored` skips the kit range. A plugin whose `source.repo` is the kit's own repository with no
 * subdirectory ships INSIDE the kit — the same release cut both, so the range describes the kit it
 * came from rather than a compatibility claim, and checking it makes the kit fail against itself
 * for the whole of the release in which the plugin's range is raised.
 */
export function checkRequirements({
  requires = {},
  minKit = null,
  uses = null,
  ledger = null,
  kitVersion,
  presentSurfaces = [],
  installedPlugins = [],
  vendored = false,
}) {
  const problems = []
  // (a) The FLOOR. One version, no ceiling: a plugin can say how old a kit it still works with,
  // and cannot predict which future kit will break it — that is what the ledger diff below
  // measures instead of guessing.
  if (minKit && !vendored) {
    if (!BARE_VERSION.test(minKit)) {
      problems.push(
        `minKit '${minKit}' is not a bare X.Y.Z version — minKit is a floor, not a range`
      )
    } else if (compareVersions(kitVersion, minKit) < 0) {
      problems.push(
        `kit ${kitVersion} is older than this plugin's minKit ${minKit} — upgrade the kit, or install an earlier release of the plugin`
      )
    }
  }
  for (const id of requires.surfaces ?? []) {
    if (!presentSurfaces.includes(id)) problems.push(`surface '${id}' is not present in this app`)
  }
  for (const req of requires.plugins ?? []) {
    const { id, minVersion } = parsePluginRequirement(req)
    const found = installedPlugins.find(p => p.id === id)
    if (!found) {
      problems.push(`plugin '${id}' is required and not installed`)
      continue
    }
    if (!minVersion) continue
    if (!BARE_VERSION.test(minVersion)) {
      problems.push(
        `plugin '${id}' is required at minVersion '${minVersion}', which is not a bare X.Y.Z version`
      )
      continue
    }
    if (compareVersions(found.version ?? '0.0.0', minVersion) < 0) {
      problems.push(
        `plugin '${id}' is ${found.version ?? 'unversioned'}, older than the minVersion ${minVersion} this plugin needs`
      )
    }
  }
  // (d) **The ledger diff — the whole of the compatibility question.** `uses` is what this plugin
  // names of the host surface (derived from its own imports, never typed by an author); `ledger`
  // is what this kit provides. The answer is a set difference over strings: deterministic, with no
  // grammar to get wrong, and with no path out of it that can throw. Whatever is missing names
  // itself and carries the replacement import when the symbol has merely moved entry.
  for (const m of missingFrom(uses, ledger)) {
    problems.push(
      `${m.entry} :: ${m.symbol} is not in this kit's public API — ` +
        (m.suggestion ?? 'no replacement: it is gone (see docs/plugin-api.md)')
    )
  }
  return problems
}

/**
 * The installed plugins a move to kit `version` would leave unsupported.
 *
 * Shared by `plugin add|check` and by `kit:upgrade` because it has to answer the same, and once did
 * not: `plugin check` printed "vendored — the floor is not checked" and exited 0 while
 * `kit:upgrade`, in the same checkout, refused with exit 6 over the same plugin. A VENDORED plugin
 * ships inside the kit, so its floor describes the kit it came out of rather than a compatibility
 * claim about a kit it has never seen — the release that moves the kit moves it too.
 */
export function unsupportedForKit(plugins, { kitRepo, version }) {
  if (!version) return []
  return plugins.filter(p => {
    const floor = floorOf(p)
    if (!floor || isVendored(p.source, kitRepo)) return false
    // A floor this kit cannot READ counts as unsupported: "I cannot check this plugin against the
    // target" is not a reason to wave it through.
    if (!BARE_VERSION.test(floor)) return true
    return compareVersions(version, floor) < 0
  })
}

/**
 * A plugin's declared floor, from a manifest or from a surface.
 *
 * **Top level ONLY, and the strictness is the point.** `minKit` is a sibling of `id` and
 * `version`; a fallback to `requires.minKit` would mean this reader and
 * `.github/workflows/plugin-ci.yml` — which reads the top-level key and nothing else — disagreed
 * about one spelling, so a misplaced floor would pass `pnpm plugin check` here and fail in CI
 * there. Quietly repairing the wrong shape is the silent drift this whole change removes;
 * `pluginManifestProblems` fails it loudly instead, naming where the field belongs.
 */
export function floorOf(m) {
  return m?.minKit ?? null
}

/**
 * `{ id, minVersion }` — a FLOOR, never a range.
 *
 * A bare `"approvals"` asks only for presence. The old `"approvals@>=1.0.0 <2.0.0"` spelling is
 * gone: `pluginManifestProblems` refuses it by name, so it can never reach here silently.
 */
export function parsePluginRequirement(entry) {
  if (typeof entry === 'object' && entry !== null)
    return { id: entry.id, minVersion: entry.minVersion ?? null }
  return { id: String(entry), minVersion: null }
}

/**
 * True when this plugin ships inside the kit itself (`example-feature` is the one that does).
 *
 * **Re-exported, not reimplemented.** There were two of these and they disagreed about a URL with a
 * trailing slash or without `.git`, so one plugin could read as vendored for `kit:release` and as
 * third-party for `plugin check` in the same checkout. `upgrade-lib.mjs` owns it — this file
 * already imports that one, and the reverse direction would be a cycle.
 */
export { isVendored }

// ---------------------------------------------------------------- the surface

/**
 * The `.rocketflare.json` entry an install writes. Deliberately built from the plugin's own
 * manifest plus the three facts only the host knows — where it fetched it from, at what commit and
 * when — so a surface never carries a field the plugin did not declare.
 */
export function buildPluginSurface(
  manifest,
  { repo, subdir = '', commit = null, at, addedDependencies }
) {
  const id = manifest.id
  return {
    id,
    kind: 'plugin',
    label: manifest.label ?? id,
    anchor: pluginAnchor({ ...manifest, id }),
    // `docs/plugins/<id>/**` is always included, declared or not: `add` copies the plugin's release
    // notes there, and if the surface did not name them `kit-manifest.test.ts` would report them as
    // unclassified files and `remove` would leave them behind. A plugin's own `paths` name its CODE
    // trees, which is what an author thinks about — the notes are the host's doing, so the host
    // adds them (D31, found in Phase C the first time a plugin shipped notes).
    // Each declared skill's host directory too, for the same reason as the notes: `add` writes it,
    // so `remove` must find it and `kit-manifest.test.ts` must be able to classify it.
    paths: [
      ...new Set([
        ...(manifest.paths ?? pluginRoots(id).map(r => `${r}**`)),
        `docs/plugins/${id}/**`,
        ...pluginSkillDirs(manifest).map(d => `${skillTarget(d)}**`),
      ]),
    ],
    registries: manifest.registries ?? Object.values(BARRELS).map(b => b.file),
    source: { repo, subdir, version: manifest.version ?? null, commit },
    installedAt: at,
    // `null`, not a wildcard. A plugin that declares no floor has said nothing, and recording
    // "anything" puts it beyond every gate there is: `checkRequirements` skips it,
    // `unsupportedForKit` skips it, and `kit:upgrade` would carry it across a major version
    // without a word. Null is the same silence, but it is VISIBLE — `plugin check` and the
    // install plan both say so.
    minKit: floorOf(manifest),
    requires: {
      surfaces: manifest.requires?.surfaces ?? [],
      plugins: manifest.requires?.plugins ?? [],
    },
    // The fourth host fact: which packages this install brought into the host, as opposed to ones
    // the host already declared. `plugin upgrade` removes a package a release stops declaring only
    // when some plugin's record says a plugin put it there (`dependencyDelta`).
    ...(addedDependencies ? { addedDependencies } : {}),
    // The host files it seeded, as globs: NOT in `paths`, because `remove` deletes `paths` and these
    // are the developer's. Recorded so the kit's file classification knows whose they are.
    ...(pluginHostFiles(manifest).length > 0
      ? { hostFiles: pluginHostFiles(manifest).flatMap(e => [e.path, `${e.path}/**`]) }
      : {}),
    history: [],
  }
}

/** The directory prefix of each `paths` glob — what `remove` deletes. */
export function surfaceDirectories(surface) {
  return (surface.paths ?? [])
    .map(g => g.replace(/\/?\*\*.*$/, ''))
    .filter(p => p !== '' && !p.includes('*'))
}

/**
 * The directories of a surface that hold the source the host compiles: the plugin's trees under
 * `apps/web`, `packages/shared` and `apps/cli`. Never `docs/plugins/<id>/` (an example there is
 * code a reader copies elsewhere, its imports relative to where it will land) or a skill
 * directory, which no workspace package typechecks.
 */
export function pluginCodeDirectories(surface) {
  const code = pluginRootsOf(surface).filter(root => !root.startsWith('docs/'))
  return surfaceDirectories(surface).filter(d => code.some(root => `${d}/`.startsWith(root)))
}

/** Where a plugin's manifest copy lands in a host. */
export function pluginAnchor(manifest) {
  return manifest.anchor ?? `apps/web/src/plugins/${manifest.id}/plugin.json`
}

/**
 * Every path a manifest can steer, checked before any of them is used.
 *
 * `anchor` and `paths` must stay inside the plugin's own roots (a declared skill directory counts,
 * by its name, for `paths` — `remove` deletes those directories). `coreEdits[].file` and the
 * workspace directories named by `dependencies` must be plain paths inside the repository. Pure:
 * each entry is `{ field, path, problem }`, and a symlink on disk is the caller's half.
 */
export function manifestPathProblems(manifest, id = manifest?.id) {
  const out = []
  const m = manifest ?? {}
  const refuse = (field, value, problem) => out.push({ field, path: String(value), problem })
  // A package surface (`package` set) owns its package and scaffold roots; a tree its three trees.
  const roots = pluginRootsOf(m, id)
  const owned = rel => {
    if (roots.some(root => rel === root.slice(0, -1) || rel.startsWith(root))) return true
    if (!rel.startsWith(SKILLS_ROOT)) return false
    return skillDirProblem(id, rel.slice(SKILLS_ROOT.length).split('/')[0]) === null
  }
  const OUTSIDE = `is outside the plugin's own roots (${roots.join(', ')})`

  if (m.anchor !== undefined) {
    const problem = repoPathProblem(m.anchor)
    if (problem) refuse('anchor', m.anchor, problem)
    else if (!owned(m.anchor) || m.anchor.startsWith(SKILLS_ROOT))
      refuse('anchor', m.anchor, OUTSIDE)
  }
  for (const edit of Array.isArray(m.coreEdits) ? m.coreEdits : []) {
    const problem = repoPathProblem(edit?.file)
    if (problem) refuse('coreEdits', edit?.file, problem)
  }
  for (const pkg of isObj(m.dependencies) ? Object.keys(m.dependencies) : []) {
    const problem = repoPathProblem(pkg)
    if (problem) refuse('dependencies', pkg, problem)
  }
  for (const glob of Array.isArray(m.paths) ? m.paths : []) {
    if (typeof glob !== 'string') {
      refuse('paths', glob, 'is not a repository-relative path')
      continue
    }
    if (glob.split('/').includes('..')) {
      refuse('paths', glob, "has a '..' path segment")
      continue
    }
    for (const dir of surfaceDirectories({ paths: [glob] })) {
      const problem = repoPathProblem(dir)
      if (problem) refuse('paths', glob, problem)
      else if (!owned(dir)) refuse('paths', glob, OUTSIDE)
    }
  }
  return out
}

/**
 * `CREATE TABLE archive.<t> AS TABLE public.<t>` per table — `pnpm plugin remove --archive`.
 *
 * A copy into another SCHEMA rather than a rename in place, so the next `pnpm db:generate` sees
 * exactly what it should: the plugin's tables gone from `public`, and nothing it has ever heard of
 * in `archive`. `rls-coverage.test.ts` scopes every one of its catalog queries to `public`, so the
 * copies are invisible to it — and invisible to `typeof schema`, which is the point.
 */
export function archiveSql(id, tables) {
  return [
    `-- Archive of the '${id}' plugin's tables, taken by \`pnpm plugin remove ${id} --archive\`.`,
    '-- Data only: no indexes, no constraints, no RLS policy. Drop the schema when you are sure.',
    'CREATE SCHEMA IF NOT EXISTS archive;',
    ...tables.map(t => `CREATE TABLE IF NOT EXISTS archive."${t}" AS TABLE public."${t}";`),
    '',
  ].join('\n')
}

// ---------------------------------------------------------------- the plan

const pad = (s, n) => String(s).padEnd(n)

/**
 * The install plan, as lines. Pure over a plain object so a test can pin the whole text for a
 * fixture manifest — this is the thing a human reads before saying yes, and the one output where
 * an omission ("it also needs a binding") is a broken deploy rather than a wrong sentence.
 */
export function renderAddPlan(plan) {
  const m = plan.manifest
  const lines = [
    `Plugin      ${m.id}@${m.version ?? '?'} — ${m.label ?? m.id}`,
    `Source      ${plan.source.repo}${plan.source.subdir ? `#${plan.source.subdir}` : ''}` +
      `${plan.source.ref ? ` @ ${plan.source.ref}` : ''}${plan.source.commit ? ` (${plan.source.commit.slice(0, 12)})` : ''}`,
    `Host        ${plan.host.label} at kit ${plan.host.kitVersion} — records into ${plan.host.recordsIn}`,
    `Names       ${plan.host.translated ? `translated into ${plan.host.label}'s vocabulary on the way in` : 'kit vocabulary, copied verbatim'}`,
    '',
    'Requirements',
  ]
  if (plan.problems.length === 0) {
    const floor = floorOf(m)
    const symbols = Object.values(m.uses ?? {}).reduce((n, names) => n + names.length, 0)
    lines.push(
      // An undeclared floor is stated rather than ticked: it means no kit version is ever checked
      // against this plugin, which is worth reading before saying yes.
      floor === null
        ? `  ⚠ kit ${plan.host.kitVersion} — this plugin declares no minKit, so no kit version is ever checked against it`
        : `  ✔ kit ${plan.host.kitVersion} is at or above minKit ${floor}` +
            (plan.vendored
              ? ' (vendored — shipped with the kit, so the floor is not checked)'
              : ''),
      // The measured half: every symbol this plugin names is one this kit still provides. It is
      // the answer a version number used to guess at.
      `  ✔ surface: all ${symbols} symbol(s) it uses are in this kit's ledger` +
        (m.hashes ? `, ${Object.keys(m.hashes).length} hash(es) recorded` : ''),
      `  ✔ surfaces: ${(m.requires?.surfaces ?? []).join(', ') || 'none required'}`,
      `  ✔ plugins:  ${(m.requires?.plugins ?? []).map(p => p?.id ?? p).join(', ') || 'none required'}`
    )
  } else {
    for (const p of plan.problems) lines.push(`  ✖ ${p}`)
  }
  for (const w of plan.hashWarnings ?? []) lines.push(`  ⚠ ${w}`)
  for (const n of plan.apiNotes ?? []) lines.push(`  · ${n}`)

  lines.push('', `Files (${plan.files.filter(f => f.role === 'copy' || f.role === 'note').length})`)
  for (const [root, count] of Object.entries(plan.byRoot)) lines.push(`  ${pad(root, 44)}${count}`)
  const notes = plan.files.filter(f => f.role === 'note').length
  if (notes > 0)
    lines.push(`  ${pad(`docs/upgrades/ → docs/plugins/${m.id}/upgrades/`, 44)}${notes}`)
  const fragments = plan.files.filter(f => f.role === 'fragment')
  if (fragments.length > 0) {
    lines.push(`  ${pad('(not copied) migrations/', 44)}${fragments.length} install fragment(s)`)
  }

  lines.push('', 'Manifest copy (the anchor `plugin check` reads)', `  ${pluginAnchor(m)}`)

  const skills = pluginSkillDirs(m)
  if (skills.length > 0) {
    lines.push('', 'Skills (Claude Code finds them here — nothing to do)')
    for (const dir of skills) lines.push(`  ${skillTarget(dir)}`)
  }

  const hooks = pluginClaudeHooks(m)
  if (hooks.length > 0) {
    lines.push(
      '',
      `Claude Code hooks (merged into ${CLAUDE_SETTINGS_FILE}${plan.settingsExists === false ? ', which is created' : ''}; ` +
        '`plugin remove` takes out exactly these)'
    )
    for (const h of hooks) lines.push(`  + ${describeClaudeHook(h)}`)
  }

  const seeds = plan.hostSeeds ?? []
  if (seeds.length > 0) {
    lines.push(
      '',
      'Host files (seeded once, then YOURS — upgrade never touches them, remove leaves them)'
    )
    for (const s of seeds) {
      lines.push(`  ${pad(s.state === 'keep' ? 'kept' : 'seeded', 8)}${s.target}`)
    }
  }

  lines.push('', 'Barrel lines')
  for (const kind of plan.barrels) {
    lines.push(`  ${pad(BARRELS[kind].file, 44)}${barrelLines(kind, m.id, m).join('  +  ')}`)
  }
  if (plan.barrels.length === 0) lines.push('  (none — this plugin ships no half the host wires)')

  const deps = Object.entries(m.dependencies ?? {}).filter(
    ([, d]) => Object.keys(d ?? {}).length > 0
  )
  lines.push('', 'Dependencies')
  if (deps.length === 0) lines.push('  none declared')
  for (const [pkg, d] of deps) {
    lines.push(
      `  ${pad(pkg, 44)}${Object.entries(d)
        .map(([n, v]) => `${n}@${v}`)
        .join(' ')}`
    )
  }

  const secrets = pluginDeclaredSecrets(m)
  if (secrets.length > 0) {
    lines.push(
      '',
      'Secrets (Worker secrets this plugin reads; `pnpm provision secrets <env>` asks you for each value)'
    )
    for (const s of secrets) lines.push(`  ${pad(s.key, 44)}${s.description ?? '(no description)'}`)
  }

  const dev = devPlanLines(m)
  if (dev.length > 0) {
    lines.push('', 'Dev wiring (read from the manifest by the kit; no kit file is edited)', ...dev)
  }

  if (declaresPublicSites(m)) {
    lines.push(
      '',
      'Worker-first routing (applied for you in both tomls; `plugin remove` restores it)',
      `  run_worker_first = ${JSON.stringify(PUBLIC_SITES_WORKER_FIRST)}`,
      `  not_found_handling = "${PUBLIC_SITES_NOT_FOUND_HANDLING}"`
    )
  }

  const clashes = plan.clashes ?? []
  if (clashes.length > 0) {
    lines.push('', 'Dependency clashes (nothing is overwritten until you say so)')
    for (const c of clashes) lines.push(`  ⚠ ${describeClash(c)}`)
  }

  lines.push(...renderSteps(planSteps(m, { fragments: fragments.map(f => f.path), clashes })))

  if (plan.verify) lines.push('', "Verify (from the plugin's own note)", ...indent(plan.verify))
  return lines
}

// ---------------------------------------------------------------- the step taxonomy

/**
 * What a step COSTS somebody, and why "by hand" is retired as a phrase.
 *
 * It answers neither of the two questions that matter to whatever performs the step, and installs
 * are performed by AGENTS as often as by people now. Prose an agent may skim is not a control —
 * that is precisely how `workerExports` and `coreEdits` each produced a tree that built and then
 * failed somewhere else entirely. So every remaining step declares which of three it is:
 *
 *   - `declarative` — nobody does it; the tooling does. These do not appear at all. Everything
 *     Parts 1 and 2 moved (the barrel lines, bindings, crons, prefixes, vars, the DO migration
 *     tag) left this list by BECOMING declarative, which is the only honest way to shorten it.
 *   - `agent`       — an instruction PLUS a check that proves it was done. Without the check it is
 *     a sentence, and a sentence is the thing being replaced.
 *   - `human`       — a DECISION: a secret's value, a migration that drops something, retiring a
 *     Durable Object namespace, deleting a live resource. Not automatable in PRINCIPLE rather than
 *     merely unimplemented — that distinction is what stops this list collecting excuses.
 *
 * Every step carries the exact `command`, the observable `expect` and the `assert` that proves it,
 * so `--json` can make a human step structurally unmissable rather than a sentence in a paragraph.
 */
export const STEP_KINDS = Object.freeze(['declarative', 'agent', 'human'])

const mkStep = (kind, id, title, command, expected, assertion) => ({
  kind,
  id,
  title,
  command,
  expect: expected,
  assert: assertion,
})

const GATE = 'pnpm gate'

/** Provisioning again, for the `run_worker_first` patterns a restored list lost. */
export const reprovisionStep = lost =>
  mkStep(
    'agent',
    'reprovision',
    `Put ${lost.join(', ')} back into run_worker_first`,
    'pnpm provision cloudflare staging && pnpm provision cloudflare production',
    `run_worker_first in both tomls carries ${lost.join(', ')}`,
    'pnpm plugin check'
  )

/** The platform declarations one `pnpm provision cloudflare <env>` run will write, as phrases. */
function platformSummary(m) {
  return [
    ...(m.bindings ?? []).map(b => `${b.type} binding ${b.binding ?? b.name}`),
    ...(m.crons ?? []).map(c => `cron "${c.cron ?? c}"`),
    ...(m.apiPrefixes ?? []).map(p => `route prefix ${p}`),
    ...(m.vars ?? []).filter(v => !v.secret).map(v => `[vars] ${v.key ?? v.name ?? v}`),
  ]
}

const varKey = v => v.key ?? v.name ?? v

/**
 * Every step an INSTALL still needs once the tooling has done its half, classified.
 *
 * `fragments` is the repo-relative path of each `migrations/` file the plugin ships, which is
 * never copied — the host pastes it into a `--custom` migration of its own.
 */
export function planSteps(m, { fragments = [], clashes = [] } = {}) {
  const steps = []
  const version = m.version ?? '0.0.0'
  if (clashes.length > 0) {
    // HUMAN, and first: `pnpm add` would overwrite the existing range without a word, and the
    // host's `package.json` is `manual` in `.rocketflare.json`, so nothing reconciles it later.
    // Choosing a range two dependants can both live with is a judgement, not a command.
    steps.push(
      mkStep(
        'human',
        'dependency-clash',
        `Decide the range for ${[...new Set(clashes.map(c => c.name))].join(', ')}`,
        clashes.map(describeClash).join('; '),
        'one range in the host package.json that every dependant can live with',
        'a person chooses — `pnpm add` silently overwrites the existing range, and no kit upgrade' +
          ' ever reconciles a package.json'
      )
    )
  }
  const tables = m.schema?.tables ?? []
  if (tables.length > 0) {
    steps.push(
      mkStep(
        'agent',
        'schema-migration',
        `Generate and apply the migration for ${tables.join(', ')}`,
        `pnpm db:generate --name plugin-${m.id}-${version}   # read the SQL, then: pnpm db:migrate`,
        `one new migration whose SQL is CREATE TABLE ${tables.join(', ')} and nothing else`,
        'pnpm plugin check   # fails while a plugin declares tables and no migration names it'
      )
    )
  }
  if (fragments.length > 0) {
    steps.push(
      mkStep(
        'agent',
        'data-fragment',
        `Paste the plugin's ${fragments.length} install fragment(s) into a --custom migration`,
        `pnpm db:generate --custom --name plugin-${m.id}-install   # paste ${fragments.join(', ')}`,
        'an empty migration file, then the fragment SQL inside it',
        'pnpm db:migrate   # it applies, and the rows the fragment seeds are there'
      )
    )
  }
  const platform = platformSummary(m)
  if (platform.length > 0) {
    // ONE command per environment rather than a hand edit of two tomls (decision 12). An AGENT
    // step and not a declarative one because somebody still has to RUN it, against an account,
    // with credentials — what disappeared is every byte of the toml, not the invocation.
    steps.push(
      mkStep(
        'agent',
        'provision',
        "Create and declare this plugin's platform resources, per environment",
        'pnpm provision cloudflare staging && pnpm provision cloudflare production',
        `${platform.join(', ')} written into BOTH tomls; ids patched per environment`,
        'REQUIRE_PROVISIONED=1 pnpm --filter ./apps/web test:config'
      )
    )
  }
  if (declaresPublicSites(m)) {
    const hostsVar = m.publicSites.hostsVar
    steps.push(
      mkStep(
        'agent',
        'site-routes',
        `Give every host in ${hostsVar} a route, per environment`,
        'pnpm provision urls',
        `the app host and every ${hostsVar} host in that toml's routes; each host's zone in this account`,
        'pnpm --filter ./apps/web test:config   # fails on a host with no route'
      )
    )
  }
  for (const v of (m.vars ?? []).filter(v => v.secret)) {
    const key = varKey(v)
    // The KEY and the VALUE are two different kinds, and splitting them is the point: declaring
    // the key is mechanical and checkable, while the value is a credential only a person has.
    steps.push(
      mkStep(
        'agent',
        `secret-key:${key}`,
        `Declare the secret ${key} — the key only, never a [vars] entry`,
        `add \`${key}=\` to apps/web/.dev.vars.example`,
        `${key} listed in .dev.vars.example and in NEITHER wrangler toml`,
        `grep -q '^${key}=' apps/web/.dev.vars.example`
      ),
      mkStep(
        'human',
        `secret-value:${key}`,
        `Set a value for ${key}`,
        'pnpm provision secrets <env>   # read from your shell or apps/web/.provision.env',
        `${key} in \`wrangler secret list\` for that environment`,
        'a person supplies the credential; nothing can derive it'
      )
    )
  }
  steps.push(
    mkStep('agent', 'gate', 'Run the gate', GATE, 'every step passes', 'the exit code is 0')
  )
  return steps
}

/**
 * The steps a REMOVE still needs. Most are human, and each destroys something: a migration full of
 * `DROP TABLE`, the `--archive` copy taken (or knowingly not taken) before it, a `deleted_classes`
 * migration that takes a Durable Object namespace and everything stored in it, and live Cloudflare
 * resources that may still hold somebody's data.
 */
export function removeSteps(m, { archive = false, migrationTag = null, lostPatterns = [] } = {}) {
  const steps = []
  const tables = m.schema?.tables ?? []
  if (tables.length > 0 && archive) {
    steps.push(
      mkStep(
        'human',
        'archive',
        `Copy ${tables.join(', ')} into schema "archive" BEFORE they are dropped`,
        'pnpm db:migrate   # applies the --custom archive migration `plugin remove --archive` wrote',
        'each table copied into schema "archive"; `public` untouched until the drop',
        'a person decides whether this data is worth keeping — skipping it is not reversible'
      )
    )
  }
  if (tables.length > 0) {
    steps.push(
      mkStep(
        'human',
        'drop-migration',
        `Generate and apply the migration that DROPS ${tables.join(', ')}`,
        `pnpm db:generate --name plugin-${m.id}-remove   # read the SQL, then: pnpm db:migrate`,
        `DROP TABLE for ${tables.join(', ')} and nothing else`,
        'a person reads a migration containing DROP before it runs'
      )
    )
  }
  const doBindings = (m.bindings ?? []).filter(b => b.type === 'durable_object')
  if (doBindings.length > 0) {
    // Both halves are why this is a decision. A DO class that leaves the code with no
    // `deleted_classes` migration makes `wrangler deploy` REFUSE the whole script — and the
    // migration itself deletes the namespace and its storage.
    steps.push(
      mkStep(
        'human',
        'do-migration',
        `Retire the Durable Object class(es) ${doBindings.map(b => b.className).join(', ')}`,
        `add to BOTH tomls:  [[migrations]] tag = "${migrationTag ?? `plugin-${m.id}-v2`}"  ` +
          `deleted_classes = [${doBindings.map(b => `"${b.className}"`).join(', ')}]`,
        'the tag appended AFTER every existing one — never renumbered, never rewritten',
        'a person accepts that this deletes the namespace and everything stored in it'
      )
    )
  }
  const platform = platformSummary(m)
  // `platformSummary` already names every binding, a Durable Object's included.
  if (platform.length > 0) {
    steps.push(
      mkStep(
        'human',
        'deprovision',
        "Remove this plugin's blocks from both tomls and its resources from Cloudflare",
        `remove ${platform.join(', ')} from BOTH tomls, then delete the resources`,
        "both tomls free of the plugin's blocks; the parity test still green",
        'a live queue or bucket may hold data — nothing deletes one because a directory went'
      )
    )
  }
  if (declaresPublicSites(m)) {
    steps.push(
      mkStep(
        'human',
        'site-routes',
        `Remove the routes of the hosts in ${m.publicSites.hostsVar}`,
        'delete those entries from `routes` in both tomls, then deploy',
        'the app host is the only route left',
        'a host still routed here answers with the app; whether it goes elsewhere is a decision'
      )
    )
  }
  const deps = Object.entries(m.dependencies ?? {}).filter(
    ([, d]) => Object.keys(d ?? {}).length > 0
  )
  for (const [pkg, d] of deps) {
    steps.push(
      mkStep(
        'agent',
        `dependencies:${pkg}`,
        `Drop ${pkg}'s dependencies on this plugin, if nothing else uses them`,
        `pnpm --dir ${pkg} remove ${Object.keys(d).join(' ')}`,
        'the packages gone from that package.json',
        GATE
      )
    )
  }
  if (lostPatterns.length > 0) steps.push(reprovisionStep(lostPatterns))
  steps.push(
    mkStep('agent', 'gate', 'Run the gate', GATE, 'every step passes', 'the exit code is 0')
  )
  return steps
}

const KIND_HEADING = {
  agent: 'Agent steps — run the command, then check the assertion',
  human: 'Human steps — a DECISION. Nothing here is automatable; the tooling stops',
}

/** The steps as plan lines, grouped by kind so a human step cannot read as one more command. */
export function renderSteps(steps, heading = 'Steps — nothing below is done for you') {
  const lines = ['', heading]
  for (const kind of ['human', 'agent']) {
    const group = steps.filter(s => s.kind === kind)
    if (group.length === 0) continue
    lines.push('', `  ${KIND_HEADING[kind]}`)
    group.forEach((s, i) => {
      lines.push(
        `    ${i + 1}. ${s.title}`,
        `       run     ${s.command}`,
        `       expect  ${s.expect}`,
        `       assert  ${s.assert}`
      )
    })
  }
  return lines
}

/**
 * The version of every document `pnpm plugin … --json` prints, and of `plugin upgrade`'s
 * `plan.json`: the first key of each. Frozen at 1.0.0: a later release adds fields under the same
 * number and raises it only when a field changes meaning, and a reader (the `rf-plugin` skill)
 * refuses a number above the one it knows.
 */
export const PLUGIN_JSON_OUTPUT_FORMAT = 1

/**
 * The install plan as DATA — `pnpm plugin add --json`. The same facts as the text, in a shape
 * where a `human` step is a field rather than a paragraph somebody has to notice.
 */
export function addPlanJson(plan) {
  const m = plan.manifest
  const fragments = plan.files.filter(f => f.role === 'fragment').map(f => f.path)
  return {
    format: PLUGIN_JSON_OUTPUT_FORMAT,
    plugin: { id: m.id, version: m.version ?? null, label: m.label ?? m.id },
    source: plan.source,
    host: plan.host,
    vendored: plan.vendored,
    problems: plan.problems,
    hashWarnings: plan.hashWarnings ?? [],
    apiNotes: plan.apiNotes ?? [],
    installable: plan.problems.length === 0,
    files: {
      copied: plan.files.filter(f => f.role === 'copy' || f.role === 'note').length,
      byRoot: plan.byRoot,
      fragments,
      refused: plan.files.filter(f => f.role === 'refused').map(f => f.path),
    },
    anchor: pluginAnchor(m),
    skills: pluginSkillDirs(m).map(dir => ({ name: dir, target: skillTarget(dir) })),
    claudeHooks: {
      file: CLAUDE_SETTINGS_FILE,
      creates: pluginClaudeHooks(m).length > 0 && plan.settingsExists === false,
      hooks: pluginClaudeHooks(m),
    },
    hostFiles: (plan.hostSeeds ?? []).map(s => ({
      target: s.target,
      action: s.state === 'keep' ? 'kept' : 'seeded',
    })),
    barrels: plan.barrels.map(kind => ({
      kind,
      file: BARRELS[kind].file,
      lines: barrelLines(kind, m.id, m),
    })),
    dependencies: m.dependencies ?? {},
    secrets: pluginDeclaredSecrets(m),
    dependencyClashes: (plan.clashes ?? []).map(c => ({ ...c, message: describeClash(c) })),
    coreEdits: [...coreEditsByFile(m)].map(([file, edits]) => ({
      file,
      lines: edits.flatMap(e => e.lines),
    })),
    workerFirstAll: declaresPublicSites(m),
    steps: planSteps(m, { fragments, clashes: plan.clashes ?? [] }),
    verify: plan.verify ?? null,
  }
}

const indent = text =>
  text
    .trim()
    .split('\n')
    .map(l => `  ${l}`)

/** `pnpm plugin list` — one line per installed plugin. */
export function renderList(
  surfaces,
  { sidecarIds = [], api = new Map(), kinds = new Map(), appOwned = new Set() } = {}
) {
  if (surfaces.length === 0) return ['No plugins installed.']
  return surfaces.map(s => {
    const src = s.source ?? {}
    const from = appOwned.has(s.id)
      ? "this app's own"
      : `${src.repo ?? '?'}${src.subdir ? `#${src.subdir}` : ''}`
    return (
      `${pad(s.id, 24)}${pad(src.version ?? '?', 10)}` +
      `${kinds.size > 0 ? pad(kinds.get(s.id) ?? 'tree', 20) : ''}` +
      `${pad(from, 56)}` +
      `${pad(s.installedAt ?? '?', 12)}${api.has(s.id) ? pad(api.get(s.id), 22) : ''}` +
      `${sidecarIds.includes(s.id) ? '  (local)' : ''}`
    ).trimEnd()
  })
}

/** A repository URL as two spellings of one remote compare: no trailing `/` or `.git`, lower case. */
const sameRepo = (a, b) => {
  const norm = u =>
    u
      .trim()
      .replace(/\/+$/, '')
      .replace(/\.git$/, '')
      .toLowerCase()
  return norm(a) === norm(b)
}

/**
 * Why an installed TREE plugin is the app's own (written in this app, so no release of it exists
 * to upgrade from), or null when it came from somewhere else: its surface is recorded `appOwned`
 * (the replant records the app's own plugin so), or its source is the app itself (no repository,
 * `.` or `local`, or one of this checkout's own remotes, `remotes`; never the kit's repository,
 * which a copy cloned without detaching may still have as a remote).
 */
export function appOwnedTreeReason(surface, { kitRepo = null, remotes = [] } = {}) {
  if (surface.appOwned === true) return 'its surface is recorded appOwned'
  const repo = surface.source?.repo
  if (!repo) return 'its surface records no source repository'
  if (repo === '.' || repo === 'local') return `its recorded repo is \`${repo}\`, this app`
  if (!(kitRepo && sameRepo(repo, kitRepo)) && remotes.some(r => sameRepo(r, repo))) {
    return `its recorded repo, ${repo}, is this app's own remote`
  }
  return null
}

// ---------------------------------------------------------------- the catalogue

/**
 * Where `pnpm plugin list --available` looks: the published plugin repositories, read at their
 * newest release tag every time. Nothing about their contents is copied into the kit, so the list
 * cannot go stale; a repository the person's git credentials cannot read is left out without a
 * word, which is how the commercial one appears only to the people licensed to see it.
 *
 * The `rocketflare-dev` org is upstream and survives the rename (`KIT.preservedPattern`).
 */
export const PLUGIN_CATALOGUES = [
  { repo: 'https://github.com/rocketflare-dev/rocketflare-plugins.git', commercial: false },
  {
    repo: 'https://github.com/rocketflare-dev/rocketflare-commercial-plugins.git',
    commercial: true,
  },
]

/** Where a person browsing, rather than installing, should look. */
export const PLUGIN_CATALOGUE_URL = 'https://rocketflare.dev/plugins'

/** `https://github.com/org/repo.git` → `github.com/org/repo`; anything else as it is. */
export function repoDisplayName(repo) {
  return String(repo)
    .replace(/^https?:\/\//, '')
    .replace(/^git@([^:]+):/, '$1/')
    .replace(/\.git$/, '')
}

/** `https://github.com/org/repo/blob/<ref>/<file>` for a GitHub repository, otherwise null. */
function blobUrl(repo, ref, file) {
  const name = repoDisplayName(repo)
  return name.startsWith('github.com/') ? `https://${name}/blob/${ref}/${file}` : null
}

/**
 * The lede of a plugin README, on one line with link targets and code ticks dropped: its first
 * paragraph after the title — whole when it is a `>` blockquote (every first-party README opens
 * `# <id>` then that one sentence), else only its first sentence.
 */
export function readmeLede(text) {
  if (typeof text !== 'string') return null
  const lines = text.split('\n')
  const start = lines.findIndex(l => l.trim() !== '' && !/^\s*(#|!\[|\[!\[|<)/.test(l))
  if (start === -1) return null
  const quote = lines[start].startsWith('>')
  const para = []
  for (const l of lines.slice(start)) {
    if (l.trim() === '' || (quote && !l.startsWith('>'))) break
    para.push(quote ? l.replace(/^>\s?/, '') : l)
  }
  const flat = para
    .join(' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[`*]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  const lede = quote ? flat : flat.split(/(?<=[.!?])\s+(?=[A-Z])/)[0]
  return lede === '' ? null : lede
}

/**
 * Every plugin in one repository tree: each `<dir>/rocketflare-plugin.json` (or one at the root),
 * at most three directories deep and never inside another plugin, as
 * `{ id, label, version, subdir, description }` sorted by id.
 *
 * The description is the manifest's own `description` when it carries one, else the lede of the
 * README beside it, else its `label` — never text the kit holds. `read(rel)` answers the file's
 * text or null; a manifest that does not parse, or names no valid id, is left out.
 */
export function catalogueEntries(files, read) {
  const dirs = pluginManifestDirs(files)
    .map(({ dir }) => dir)
    .filter(d => d === '' || d.split('/').length <= 3)
    .sort((a, b) => a.length - b.length)
  const shapes = new Map(pluginManifestDirs(files).map(({ dir, file }) => [dir, file]))
  const kept = []
  for (const d of dirs) {
    if (kept.some(k => k === '' || d.startsWith(`${k}/`))) continue
    kept.push(d)
  }
  const entries = []
  for (const subdir of kept) {
    const at = rel => (subdir === '' ? rel : `${subdir}/${rel}`)
    const file = shapes.get(subdir)
    let m
    try {
      m = JSON.parse(read(at(file)) ?? '')
    } catch {
      continue
    }
    if (!m || pluginIdProblem(m.id)) continue
    const own = typeof m.description === 'string' && m.description.trim() !== ''
    entries.push({
      id: m.id,
      ...(file === PLUGIN_MANIFEST_FILE ? {} : { shape: 'package' }),
      label: typeof m.label === 'string' ? m.label : m.id,
      version: typeof m.version === 'string' ? m.version : null,
      subdir,
      description: own
        ? m.description.trim()
        : (readmeLede(read(at('README.md'))) ?? (typeof m.label === 'string' ? m.label : '')),
    })
  }
  return entries.sort((a, b) => a.id.localeCompare(b.id))
}

/** The files `catalogueEntries` and `licenceTerms` may read, so a mirror can fetch them at once. */
export function catalogueReads(files) {
  const wanted = new Set([
    ...LICENCE_FILES,
    'README.md',
    ...pluginManifestDirs(files).flatMap(({ dir, file }) => {
      const at = dir === '' ? '' : `${dir}/`
      return [`${at}${file}`, `${at}README.md`]
    }),
  ])
  return files.filter(f => wanted.has(f))
}

const LICENCE_FILES = ['LICENSE', 'LICENSE.md', 'LICENCE', 'LICENCE.md']

/**
 * Every folder of a plugin repository that holds a plugin, with the manifest that makes it one:
 * `rocketflare-plugin.json` (a plugin copied into the app), or a `plugin.json` beside a
 * `package.json` (a plugin package). A folder with both is the first kind.
 */
function pluginManifestDirs(files) {
  const has = new Set(files)
  const dirOf = (f, name) => (f === name ? '' : f.slice(0, -name.length - 1))
  const out = new Map()
  for (const f of files) {
    if (f === PLUGIN_MANIFEST_FILE || f.endsWith(`/${PLUGIN_MANIFEST_FILE}`))
      out.set(dirOf(f, PLUGIN_MANIFEST_FILE), PLUGIN_MANIFEST_FILE)
  }
  for (const f of files) {
    if (!(f === 'plugin.json' || f.endsWith('/plugin.json'))) continue
    const dir = dirOf(f, 'plugin.json')
    if (out.has(dir) || !has.has(dir === '' ? 'package.json' : `${dir}/package.json`)) continue
    out.set(dir, 'plugin.json')
  }
  return [...out].map(([dir, file]) => ({ dir, file }))
}

/**
 * Where a commercial repository states its terms: its LICENSE file, else a "Licence"/"License"
 * section of its README, else nothing (and the heading says to ask the maintainers).
 */
export function licenceTerms(files, read, { repo, ref }) {
  const licence = LICENCE_FILES.find(f => files.includes(f) && (read(f) ?? '').trim() !== '')
  if (licence) return { file: licence, url: blobUrl(repo, ref, licence) }
  if (files.includes('README.md') && /^#+\s+Licen[cs]e\b/im.test(read('README.md') ?? '')) {
    return { file: 'README.md', url: blobUrl(repo, ref, 'README.md') }
  }
  return null
}

/**
 * `pnpm plugin list --available`: one block per readable repository, one line per plugin — id,
 * version, whether it is installed here, and its description. `catalogues` is
 * `[{ repo, tag, commercial, licence, plugins }]`; `installed` is the host's surfaces.
 */
export function renderCatalogue(catalogues, installed = []) {
  const lines = []
  for (const c of catalogues) {
    if (lines.length > 0) lines.push('')
    // One tag for a lockstep repository; per-plugin tags (#181) are each plugin's own.
    const where = c.plugins.every(p => (p.tag ?? c.tag) === c.tag)
      ? `${repoDisplayName(c.repo)} at ${c.tag}`
      : `${repoDisplayName(c.repo)}, each at its newest release`
    if (c.commercial) {
      lines.push(
        `Commercial plugins (${where}) — licensed separately, not under the kit's licence.`
      )
      lines.push(
        c.licence
          ? `  licence: ${c.licence.url ?? `${c.licence.file} in ${repoDisplayName(c.repo)}`}`
          : '  licence: ask the maintainers'
      )
    } else {
      lines.push(`Plugins (${where})`)
    }
    if (c.plugins.length === 0) lines.push('  (none at this tag)')
    for (const p of c.plugins) {
      const surface = installed.find(s => s.id === p.id)
      const have = surface?.source?.version
      const mark = surface ? (have && have !== p.version ? `installed ${have}` : 'installed') : ''
      const shape = p.shape === 'package' ? ' (package)' : ''
      lines.push(
        `  ${pad(p.id, 16)}${pad(p.version ?? '?', 10)}${pad(mark, 18)}${p.description}${shape}`.trimEnd()
      )
    }
  }
  lines.push(
    '',
    'Install one with `/rf-plugin add <id>` (or `pnpm plugin add <id>`, which',
    `prints the plan; --apply installs). Browse them at ${PLUGIN_CATALOGUE_URL}.`
  )
  return lines
}

/** The same facts as `renderCatalogue`, as one JSON document. */
export function catalogueJson(catalogues, installed = []) {
  return {
    format: PLUGIN_JSON_OUTPUT_FORMAT,
    catalogues: catalogues.map(c => ({
      repo: c.repo,
      tag: c.tag,
      commercial: c.commercial,
      licence: c.commercial ? (c.licence ?? null) : undefined,
      plugins: c.plugins.map(p => {
        const surface = installed.find(s => s.id === p.id)
        return {
          ...p,
          repo: c.repo,
          installed: Boolean(surface),
          installedVersion: surface?.source?.version ?? null,
        }
      }),
    })),
  }
}

// ---------------------------------------------------------------- the audit

/**
 * **`pnpm plugin check` is the agent's oracle, so every failure carries the EDIT.**
 *
 * It used to say what was wrong and stop there, which is right for a person with `reference.md`
 * open beside them and useless to an agent, who has only the line. Installs are performed by
 * agents as often as by people now — the same observation that retired "by hand" from the step
 * taxonomy above — so a diagnostic naming a problem without naming its fix is the same non-control
 * as a printed instruction nobody performs.
 *
 * One line: `<file>:<line> <what is wrong> — <the exact change>`. The line number is there
 * whenever the thing complained about is IN a file at a place (a manifest key), and absent when
 * the complaint is that a file, a test or an export does not exist at all: a fabricated line
 * number sends a reader somewhere real and wrong, which is worse than sending them nowhere.
 */
export function renderDiagnostic({ file, line = null, problem, fix }) {
  return `${line ? `${file}:${line}` : file} ${problem} — ${fix}`
}

/**
 * The 1-based line of `"a"."b"."c"` in a JSON source, or `null` when the path is not there.
 *
 * Textual rather than a parse, deliberately: `JSON.parse` throws position away, and the whole
 * point of this number is to put a cursor on the key somebody has to edit. It walks the path
 * FORWARDS, so `schema.tables` is found after the `"schema"` line rather than wherever the word
 * first appears, and it answers the deepest segment it reached — a partially present path still
 * points somewhere useful instead of nowhere.
 */
export function jsonKeyLine(source, keyPath) {
  const lines = String(source).split('\n')
  let from = 0
  let found = null
  for (const part of String(keyPath).split('.')) {
    const re = new RegExp(`"${escapeRe(part)}"\\s*:`)
    const at = lines.findIndex((l, i) => i >= from && re.test(l))
    if (at === -1) return found
    found = at + 1
    from = at
  }
  return found
}

const isStr = v => typeof v === 'string' && v.trim() !== ''
const isStrArray = v => Array.isArray(v) && v.every(x => typeof x === 'string')
const isObj = v => typeof v === 'object' && v !== null && !Array.isArray(v)

/**
 * The plugin's declared secrets whose NAME is reserved: a kit config key, a secret the kit sets, a
 * provisioning token, or a well-known credential (`GITHUB_TOKEN`, `AWS_*`…) the app has not named
 * in `.rocketflare.json` `allowedSecretNames` (`reservedSecretNameProblem`). `provision secrets`
 * reads a secret's value by its name, so a plugin naming `CLOUDFLARE_API_TOKEN` would be handed
 * the operator's token. `{ field, problem, fix }` per name, as `pluginManifestProblems` reports.
 */
export function pluginSecretProblems(manifest, { allowedSecretNames = [] } = {}) {
  if (!isObj(manifest) || !Array.isArray(manifest.vars)) return []
  const by = `the ${isStr(manifest.id) ? manifest.id : 'plugin'} plugin`
  const out = []
  for (const v of manifest.vars) {
    if (!isObj(v) || v.secret !== true) continue
    const key = v.key ?? v.name
    if (!isStr(key)) continue
    const problem = reservedSecretNameProblem(key, { allowed: allowedSecretNames, by })
    if (problem)
      out.push({ field: 'vars', problem, fix: `rename ${key} to a name of the plugin's own` })
  }
  return out
}

/**
 * The secrets a plugin declares (`vars` with `secret: true`): `{ key, description }` each, for the
 * plan a person reads before `--apply`. `description` is the var's own, or null.
 */
export function pluginDeclaredSecrets(manifest) {
  if (!isObj(manifest) || !Array.isArray(manifest.vars)) return []
  return manifest.vars
    .filter(v => isObj(v) && v.secret === true && isStr(v.key ?? v.name))
    .map(v => ({ key: v.key ?? v.name, description: isStr(v.description) ? v.description : null }))
}

/**
 * Every field of a plugin manifest that is missing, mistyped or unreadable — each naming the FIELD
 * and its legal values, never "invalid manifest".
 *
 * A manifest is the one file in a plugin that nothing else validates: the trees are typechecked,
 * the barrels are written by the tooling, the tables are migrated by the host. This is read with
 * `JSON.parse` and then indexed into, so a key spelled wrong is silence — and the silence surfaces
 * as a binding missing after a deploy, or a plugin nothing ever gates against a kit version.
 * `pluginPlatformProblems` owns the `bindings[]` half and is called from here, so a caller asks
 * once and gets one list.
 */
export function pluginManifestProblems(manifest, { allowedSecretNames = [] } = {}) {
  const out = []
  const bad = (field, problem, fix) => out.push({ field, problem, fix })
  if (!isObj(manifest)) {
    bad('', 'is not a JSON object', 'the manifest is one object with an "id" at its top level')
    return out
  }
  const m = manifest

  const idProblem = pluginIdProblem(m.id)
  if (idProblem) {
    bad(
      'id',
      `has no usable id (${idProblem})`,
      `set "id" to a namespace matching ${PLUGIN_ID_RE.source}`
    )
  }

  if (m.version === undefined) {
    bad(
      'version',
      'declares no version',
      'add "version": "0.1.0" — defaultPlugins pins it and the surface is compared to it'
    )
  } else if (!(isStr(m.version) && /^\d+\.\d+\.\d+/.test(m.version))) {
    bad(
      'version',
      `declares version ${JSON.stringify(m.version)}`,
      'set "version" to "MAJOR.MINOR.PATCH"'
    )
  }

  for (const [field, label] of [
    ['repo', 'the git URL this plugin is fetched from again'],
    ['subdir', 'the directory inside that repository, or ""'],
    ['label', 'the human name the plan prints'],
    ['anchor', 'the manifest path inside a host'],
  ]) {
    if (m[field] !== undefined && typeof m[field] !== 'string') {
      bad(field, `declares ${field} as ${typeof m[field]}`, `set "${field}" to a string — ${label}`)
    }
  }
  if (typeof m.repo === 'string' && m.repo.trim() === '') {
    bad(
      'repo',
      'declares an empty repo',
      'set "repo" — a plugin nobody can fetch again cannot be upgraded'
    )
  }

  for (const field of ['paths', 'registries', 'apiPrefixes', 'workerExports', 'migrations']) {
    if (m[field] !== undefined && !isStrArray(m[field])) {
      bad(field, `declares ${field} as other than an array of strings`, `set "${field}" to []`)
    }
  }
  if (isStrArray(m.apiPrefixes)) {
    for (const prefix of m.apiPrefixes.filter(isReservedPluginPath)) {
      bad(
        'apiPrefixes',
        `declares the prefix ${prefix}, which core reserves for the MCP server and its authorization server`,
        'move it under /api/<plugin id> — a plugin tool reaches MCP clients through ServerPlugin.tools, with no mount of its own'
      )
    }
  }

  // **The floor, and the two fields it replaces.** A manifest still carrying `requires.kit` or
  // `requires.pluginApi` is a LOUD error naming the replacement, never a field quietly ignored:
  // both were PREDICTIONS, both went stale, and a manifest that still declares one was written
  // against a contract this kit no longer honours. Silence here would install it and let the
  // staleness surface later as something else entirely.
  if (m.minKit !== undefined && !isStr(m.minKit)) {
    bad('minKit', 'declares a non-string minKit', 'set "minKit" to a bare version like "0.8.0"')
  } else if (isStr(m.minKit) && !BARE_VERSION.test(m.minKit.trim())) {
    bad(
      'minKit',
      `declares minKit ${JSON.stringify(m.minKit)}, which is not a bare X.Y.Z version`,
      'set "minKit" to one version — it is a FLOOR, not a range: no >=, no ^, no ceiling'
    )
  } else if (m.minKit === undefined) {
    bad(
      'minKit',
      'declares no minKit',
      'add "minKit": "0.8.0" at the TOP level — the oldest kit release this plugin supports'
    )
  }
  // One spelling, and a misplaced one is loud. Reading both here would mean this and
  // `plugin-ci.yml` — which reads the top-level key alone — disagreed about the same manifest.
  if (isObj(m.requires) && m.requires.minKit !== undefined) {
    bad(
      'requires.minKit',
      'declares minKit under "requires"',
      'move it to the TOP level, beside "id" and "version" — that is the only place it is read'
    )
  }
  if (m.uses !== undefined && !isObj(m.uses)) {
    bad(
      'uses',
      'declares uses as other than an object',
      'set "uses" to { "<entry>": ["<symbol>"] } — derived, never hand-written: `pnpm plugin export` writes it'
    )
  } else {
    for (const [entry, names] of Object.entries(m.uses ?? {})) {
      if (!isStrArray(names)) {
        bad(
          'uses',
          `declares ${entry} as other than an array of symbol names`,
          `set "uses"."${entry}" to an array of the symbols this plugin imports from it`
        )
      }
    }
  }
  // Beside `uses`, never inside it: a kit older than the one that writes `hashes` reads `uses` as
  // arrays of names and ignores a field it does not know, so a plugin exported here still installs
  // there.
  if (m.hashes !== undefined) {
    const valid =
      isObj(m.hashes) &&
      Object.entries(m.hashes).every(
        ([key, hash]) =>
          key.includes('#') && typeof hash === 'string' && /^[0-9a-f]{12}$/.test(hash)
      )
    if (!valid) {
      bad(
        'hashes',
        'declares hashes as other than { "<entry>#<name>": "<12 hex>" }',
        'delete it and re-run `pnpm plugin export` — derived, never hand-written'
      )
    }
  }
  // The kit release `hashes` were taken from: written by `plugin export` beside them.
  if (
    m.hashesFrom !== undefined &&
    !(isStr(m.hashesFrom) && /^\d+\.\d+\.\d+$/.test(m.hashesFrom))
  ) {
    bad(
      'hashesFrom',
      `declares hashesFrom ${JSON.stringify(m.hashesFrom)}`,
      'delete it and re-run `pnpm plugin export` — it is the kit version the hashes came from'
    )
  }

  if (m.requires !== undefined && !isObj(m.requires)) {
    bad(
      'requires',
      'declares requires as other than an object',
      'set "requires" to { "surfaces": [], "plugins": [] }'
    )
  } else {
    const r = m.requires ?? {}
    if (r.kit !== undefined) {
      bad(
        'requires.kit',
        'declares requires.kit, a semver RANGE this kit no longer reads',
        'replace it with a top-level "minKit": "X.Y.Z" — one floor, no ceiling, no range language'
      )
    }
    if (r.pluginApi !== undefined) {
      bad(
        'requires.pluginApi',
        'declares requires.pluginApi, a contract version this kit no longer reads',
        'delete it — compatibility is now OBSERVED from "uses" against the kit\'s ledger (docs/plugin-api.md)'
      )
    }
    if (r.surfaces !== undefined && !isStrArray(r.surfaces)) {
      bad(
        'requires.surfaces',
        'declares surfaces as other than an array of strings',
        'set "requires.surfaces" to []'
      )
    }
    if (r.plugins !== undefined && !Array.isArray(r.plugins)) {
      bad(
        'requires.plugins',
        'declares plugins as other than an array',
        'set "requires.plugins" to []'
      )
    } else {
      for (const entry of r.plugins ?? []) {
        if (!isStr(entry) && !(isObj(entry) && isStr(entry.id))) {
          bad(
            'requires.plugins',
            `carries the entry ${JSON.stringify(entry)}`,
            'each entry is "<id>" or { "id": "<id>", "minVersion": "X.Y.Z" }'
          )
          continue
        }
        // The old range spellings, refused by name rather than parsed: `"<id>@<range>"` and a
        // `range` key are both range language, and a floor is the only thing read now.
        if (isStr(entry) && entry.includes('@')) {
          bad(
            'requires.plugins',
            `carries the entry ${JSON.stringify(entry)}, which pins a RANGE`,
            `write { "id": "${entry.split('@')[0]}", "minVersion": "X.Y.Z" } — a floor, not a range`
          )
          continue
        }
        if (isObj(entry) && entry.range !== undefined) {
          bad(
            'requires.plugins',
            `declares a range for '${entry.id}'`,
            `replace "range" with "minVersion": "X.Y.Z" — one floor, no ceiling`
          )
          continue
        }
        if (isObj(entry) && entry.minVersion !== undefined) {
          if (!isStr(entry.minVersion) || !BARE_VERSION.test(entry.minVersion.trim())) {
            bad(
              'requires.plugins',
              `declares minVersion ${JSON.stringify(entry.minVersion)} for '${entry.id}'`,
              'set "minVersion" to a bare X.Y.Z version'
            )
          }
        }
      }
    }
  }

  if (m.dependencies !== undefined && !isObj(m.dependencies)) {
    bad(
      'dependencies',
      'declares dependencies as other than an object',
      'set "dependencies" to { "apps/web": {} }'
    )
  } else {
    for (const [pkg, deps] of Object.entries(m.dependencies ?? {})) {
      if (!isObj(deps) || Object.values(deps).some(v => typeof v !== 'string')) {
        bad(
          'dependencies',
          `declares ${pkg} as other than a name → version map`,
          `set "dependencies"."${pkg}" to { "<package>": "<range>" }`
        )
      }
    }
  }

  if (m.bindings !== undefined && !Array.isArray(m.bindings)) {
    bad('bindings', 'declares bindings as other than an array', 'set "bindings" to []')
  } else {
    for (const b of m.bindings ?? []) {
      if (!isObj(b)) {
        bad(
          'bindings',
          `carries the entry ${JSON.stringify(b)}`,
          'each binding is { "type", "binding", … }'
        )
      }
    }
    for (const problem of pluginBindingProblems(m)) {
      bad('bindings', problem, `supported types are ${SUPPORTED_PLUGIN_BINDING_TYPES.join(', ')}`)
    }
  }

  // The engine / scaffold sort: its TYPES fail like any field's; what it claims only warns
  // (`./plugin-sort.mjs`, `pnpm plugin check`), and a kit older than this one ignores both keys.
  for (const p of sortManifestProblems(m)) bad(p.field, p.problem, p.fix)
  // A recorded exception to a shape rule: a file whose words are not what the rule takes them for.
  for (const p of shapeExceptionProblems(m)) bad(p.field, p.problem, p.fix)

  for (const problem of appOwnedProblems(m)) {
    bad(
      'appOwned',
      problem,
      'list paths inside "paths", e.g. "apps/web/src/plugins/<id>/app", and never the anchor'
    )
  }

  for (const problem of claudeHookProblems(m)) {
    bad(
      'claudeHooks',
      problem,
      'each hook is { "command": "node \\"$CLAUDE_PROJECT_DIR/.claude/skills/<id>/<script>.mjs\\"", "matcher"?, "timeout"? } under a Claude Code event, running a script shipped in a declared skill'
    )
  }

  for (const problem of hostFileProblems(m)) {
    bad(
      'hostFiles',
      problem,
      `each entry is { "path": "<one of ${isStr(m.id) ? hostFileRoots(m.id).join(' | ') : 'docs/<id>/ | apps/web/public/<id>/ | apps/web/src/host/<id>/'}>…", "from": "<path in the plugin repository>" }`
    )
  }

  for (const problem of publicSitesProblems(m)) {
    bad(
      'publicSites',
      problem,
      'set "publicSites" to { "hostsVar": "<KEY>" } and declare <KEY> in "vars"'
    )
  }

  if (m.crons !== undefined && !Array.isArray(m.crons)) {
    bad('crons', 'declares crons as other than an array', 'set "crons" to []')
  } else {
    for (const c of m.crons ?? []) {
      const expression = isObj(c) ? c.cron : c
      if (!isStr(expression) || expression.trim().split(/\s+/).length !== 5) {
        bad(
          'crons',
          `carries the expression ${JSON.stringify(expression ?? c)}`,
          'a cron is five whitespace-separated fields ("15 * * * *") — the string the toml gets'
        )
      }
    }
  }

  if (m.events !== undefined && !isStrArray(m.events)) {
    bad('events', 'declares events as other than an array of strings', 'set "events" to []')
  } else {
    const seen = new Set()
    for (const name of m.events ?? []) {
      const problem = isStr(m.id) ? eventNameProblem(m.id, name) : null
      if (problem) {
        bad(
          'events',
          `declares ${problem}`,
          `rename it '${m.id}.<name>' in "events" AND in the shared entry's \`events\``
        )
      }
      if (seen.has(name)) bad('events', `declares event '${name}' twice`, 'list each event once')
      seen.add(name)
    }
  }

  if (m.skills !== undefined && !isStrArray(m.skills)) {
    bad('skills', 'declares skills as other than an array of strings', 'set "skills" to []')
  } else {
    const seen = new Set()
    for (const dir of m.skills ?? []) {
      const problem = isStr(m.id) ? skillDirProblem(m.id, dir) : null
      if (problem) {
        bad(
          'skills',
          problem,
          `rename skills/${dir}/ (and its SKILL.md "name") to '${m.id}' or '${m.id}-<what>'`
        )
      }
      if (seen.has(dir)) bad('skills', `declares skill '${dir}' twice`, 'list each skill once')
      seen.add(dir)
    }
  }

  if (m.vars !== undefined && !Array.isArray(m.vars)) {
    bad('vars', 'declares vars as other than an array', 'set "vars" to []')
  } else {
    for (const v of m.vars ?? []) {
      const key = isObj(v) ? (v.key ?? v.name) : v
      if (!isStr(key)) {
        bad(
          'vars',
          `carries the entry ${JSON.stringify(v)}`,
          'each var is { "key", "example"?, "secret"?, "description"? }'
        )
        continue
      }
      if (isObj(v) && v.secret !== undefined && typeof v.secret !== 'boolean') {
        bad(
          'vars',
          `declares ${key} with a non-boolean secret`,
          `set ${key}'s "secret" to a boolean`
        )
      }
    }
  }

  out.push(...pluginSecretProblems(m, { allowedSecretNames }))

  if (m.schema !== undefined && !isObj(m.schema)) {
    bad(
      'schema',
      'declares schema as other than an object',
      'set "schema" to { "tables": [], "rlsExcluded": [] }'
    )
  } else {
    for (const field of ['tables', 'rlsExcluded']) {
      const value = m.schema?.[field]
      if (value !== undefined && !isStrArray(value)) {
        bad(
          `schema.${field}`,
          `declares ${field} as other than an array of strings`,
          `set "schema"."${field}" to []`
        )
      }
    }
  }

  if (isStr(m.id)) {
    for (const p of manifestPathProblems(m)) {
      bad(
        p.field,
        `declares ${p.path}, which ${p.problem}`,
        'keep it inside the repository, and "anchor" and "paths" inside the plugin\'s own roots'
      )
    }
  }

  // **A plugin never edits a kit file.** `coreEdits` (lines anchored into a core file, written by
  // `plugin add`) is refused by name: the dev wiring it carried is the `dev` block, which the kit's
  // tools read from the manifest at start-up (packages/kit-tools/src/plugins/plugin-dev.mjs). An empty array is
  // harmless and passes. `plugin upgrade` and `plugin remove` still revert the lines an OLDER
  // release wrote, from that release's manifest.
  if (m.coreEdits !== undefined && !Array.isArray(m.coreEdits)) {
    bad('coreEdits', 'declares coreEdits as other than an array', 'delete "coreEdits"')
  } else if ((m.coreEdits ?? []).length > 0) {
    bad(
      'coreEdits',
      'declares coreEdits, which this kit refuses: a plugin never edits a kit file',
      'delete "coreEdits" and declare the dev wiring in the "dev" block instead ' +
        '(proxy, aliases, siteHosts, processes — docs/CONCEPTS.md §16); a host on the old ' +
        'release runs `pnpm plugin upgrade <id>`, which removes the lines it wrote'
    )
  }

  out.push(...pluginDevProblems(m.dev))

  return out
}

/** The dev wiring a manifest declares, as plan lines (empty when it declares none). */
export function devPlanLines(m) {
  const dev = isObj(m?.dev) ? m.dev : {}
  const lines = []
  const proxies = [...(m?.apiPrefixes ?? []), ...(dev.proxy ?? [])]
  if (proxies.length > 0) lines.push(`  dev proxy        ${[...new Set(proxies)].join(', ')}`)
  for (const [name, target] of Object.entries(dev.aliases ?? {})) {
    lines.push(`  alias            ${name} → ${target}`)
  }
  if (dev.siteHosts === true)
    lines.push('  site hosts       *.localhost on the UI port → wrangler dev')
  for (const p of dev.processes ?? []) {
    if (p.dev) lines.push(`  dev process      ${p.name}: ${p.dev.join(' ')}`)
    if (p.build) lines.push(`  build step       ${p.name}: ${p.build.join(' ')}`)
  }
  return lines
}

/**
 * The value names a `worker-exports.ts` exports, and whether they can be known at all.
 *
 * Parsed with the TypeScript compiler AST, requiring real code declarations or exports rather
 * than names inside comments or string literals.
 *
 * `opaque` is an `export * from './x'`, whose names need the module resolved to enumerate. Both
 * directions of the worker-barrel check are skipped for one rather than guessed: reporting
 * "declares OrdersHub and does not export it" against a star re-export that plainly does would
 * teach an author to distrust the whole audit.
 */
export function workerExportNames(source, fileName = 'worker-exports.ts') {
  const ts = typescript()
  const sf = ts.createSourceFile(fileName, String(source), ts.ScriptTarget.Latest, true)
  const names = new Set()
  let opaque = false

  function collectFromBinding(pattern) {
    for (const elem of pattern.elements) {
      if (ts.isOmittedExpression(elem)) continue
      if (ts.isIdentifier(elem.name)) {
        names.add(elem.name.text)
      } else if (ts.isObjectBindingPattern(elem.name) || ts.isArrayBindingPattern(elem.name)) {
        collectFromBinding(elem.name)
      }
    }
  }

  for (const node of sf.statements) {
    if (ts.isExportDeclaration(node)) {
      if (!node.exportClause) {
        opaque = true
      } else if (ts.isNamedExports(node.exportClause)) {
        if (!node.isTypeOnly) {
          for (const elem of node.exportClause.elements) {
            if (!elem.isTypeOnly) {
              names.add(elem.name.text)
            }
          }
        }
      }
    } else if (
      (ts.canHaveModifiers?.(node) ? ts.getModifiers(node) : node.modifiers)?.some(
        m => m.kind === ts.SyntaxKind.ExportKeyword
      )
    ) {
      if (ts.isClassDeclaration(node) && node.name) {
        names.add(node.name.text)
      } else if (ts.isFunctionDeclaration(node) && node.name) {
        names.add(node.name.text)
      } else if (ts.isVariableStatement(node)) {
        for (const decl of node.declarationList.declarations) {
          if (ts.isIdentifier(decl.name)) {
            names.add(decl.name.text)
          } else if (ts.isObjectBindingPattern(decl.name) || ts.isArrayBindingPattern(decl.name)) {
            collectFromBinding(decl.name)
          }
        }
      } else if (ts.isEnumDeclaration(node) && node.name) {
        names.add(node.name.text)
      }
    }
  }

  names.delete('')
  return { names: [...names], opaque }
}

/**
 * A source with its comments removed.
 *
 * **Shared by every check that SCANS source**, because the failure mode is one and it is
 * invisible: a check a comment can talk its way past reports SUCCESS. The fixture written to prove
 * the `onTenantDeleted` rule carried the sentence "declares no `hooks.onTenantDeleted`" in its own
 * doc comment and passed on it. Prose about a rule is not the rule being kept. The checks that
 * matter most (`workerExportNames`, `declaresProperty`, `isolationEvidence`) parse instead.
 */
function stripComments(source) {
  return (
    String(source)
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      // `[^:]` so a `https://…` inside a string is not mistaken for a line comment.
      .replace(/(^|[^:])\/\/[^\n]*/g, '$1')
  )
}

const SECOND_TENANT_RE = /\b(?:other|second|another|foreign)[A-Za-z]*[Tt]enant|\btenantB\b/

/**
 * Structural evidence that a test file proves cross-tenant isolation.
 *
 * Parsed with the TypeScript compiler AST: requires genuine executable AST evidence (actual
 * createTestTenant call expressions, describe call expressions with 'isolation' title, and
 * AST identifier tokens), refusing comments and string literals.
 *
 * **This proves a test EXISTS, not that it is right**, and the diagnostic says so. A structural
 * check cannot read a predicate — but it does not have to be alone: `@testkit`'s builders refuse a
 * fake `db` (they require a handle blessed by `setupTestDatabase`, tracked in a `WeakSet` rather
 * than by shape), so the cheap wrong version — a stub answering `[]` to "tenant B sees no rows" —
 * is already hard to write. Two signals together, because either alone is noise: the file must
 * CREATE at least two organisations, and it must NAME the second one or the property.
 *
 * An organisation made through a helper counts as the helper makes it: a helper defined in the
 * file (`tenantMakers`), or one `imported` from a test-support file (`isolationEvidenceFollowing`
 * reads those) — each call counts its weight, and the creations inside a local helper's body count
 * only through its calls, so one helper called once is one organisation.
 */
export function isolationEvidence(
  source,
  fileName = 'isolation.test.ts',
  { imported = new Map() } = {}
) {
  const ts = typescript()
  const sf = ts.createSourceFile(fileName, String(source), ts.ScriptTarget.Latest, true)
  let named = false
  let secondTenant = false
  let tenantsCreated = 0
  const bodies = localFunctionBodies(ts, sf)
  const local = makerWeights(ts, bodies, imported)
  const makerBodies = new Set([...local.keys()].map(name => bodies.get(name)))
  const weightOf = name => local.get(name) ?? imported.get(name) ?? 0

  function isDescribe(expr) {
    if (ts.isIdentifier(expr)) return expr.text === 'describe'
    if (ts.isPropertyAccessExpression(expr)) return isDescribe(expr.expression)
    return false
  }

  function isTenantCreation(expr) {
    let name = null
    if (ts.isIdentifier(expr)) name = expr.text
    else if (ts.isPropertyAccessExpression(expr)) name = expr.name.text
    return name === 'createTestTenant' || name === 'createTestTenantWithUser'
  }

  function checkStringForIsolation(node) {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      return /isolation/i.test(node.text)
    }
    if (ts.isTemplateExpression(node)) {
      if (/isolation/i.test(node.head.text)) return true
      for (const span of node.templateSpans) {
        if (/isolation/i.test(span.literal.text)) return true
      }
    }
    return false
  }

  function walk(node, inMaker = false) {
    const inside = inMaker || makerBodies.has(node)
    if (ts.isCallExpression(node)) {
      if (isTenantCreation(node.expression)) {
        if (!inside) tenantsCreated++
      } else if (ts.isIdentifier(node.expression) && weightOf(node.expression.text) > 0) {
        if (!inside) tenantsCreated += weightOf(node.expression.text)
      } else if (isDescribe(node.expression) && node.arguments.length > 0) {
        if (checkStringForIsolation(node.arguments[0])) {
          named = true
        }
      }
    } else if (ts.isIdentifier(node)) {
      if (SECOND_TENANT_RE.test(node.text)) {
        secondTenant = true
      }
    }
    ts.forEachChild(node, child => walk(child, inside))
  }

  walk(sf)
  return { named, secondTenant, tenantsCreated, ok: tenantsCreated >= 2 && (named || secondTenant) }
}

/**
 * The tenant-making helpers a test-support source defines: `Map<name, weight>`, where `weight` is
 * how many organisations one call makes (`createTestTenant` / `createTestTenantWithUser` calls in
 * its body, and the weights of the helpers it calls, local or `imported`). A top-level function
 * declaration or a `const` bound to an arrow / function expression is a helper; one that makes
 * no tenant is not listed. Pure; `isolationEvidence` counts a call to one as its weight.
 */
export function tenantMakers(source, fileName = 'fixtures.ts', imported = new Map()) {
  const ts = typescript()
  const sf = ts.createSourceFile(fileName, String(source), ts.ScriptTarget.Latest, true)
  const bodies = localFunctionBodies(ts, sf)
  return makerWeights(ts, bodies, imported)
}

/** Top-level helpers: name → body node. */
function localFunctionBodies(ts, sf) {
  const bodies = new Map()
  for (const stmt of sf.statements) {
    if (ts.isFunctionDeclaration(stmt) && stmt.name && stmt.body) {
      bodies.set(stmt.name.text, stmt.body)
    } else if (ts.isVariableStatement(stmt)) {
      for (const d of stmt.declarationList.declarations) {
        const init = d.initializer
        if (
          ts.isIdentifier(d.name) &&
          init &&
          (ts.isArrowFunction(init) || ts.isFunctionExpression(init))
        ) {
          bodies.set(d.name.text, init.body)
        }
      }
    }
  }
  return bodies
}

const TENANT_CREATORS = new Set(['createTestTenant', 'createTestTenantWithUser'])

function calleeName(ts, expr) {
  if (ts.isIdentifier(expr)) return expr.text
  if (ts.isPropertyAccessExpression(expr)) return expr.name.text
  return null
}

/** Each local helper's weight, to a fixpoint (a helper calling a helper), helpers of weight 0 out. */
function makerWeights(ts, bodies, imported) {
  const weights = new Map()
  const weightOf = name => (weights.has(name) ? weights.get(name) : (imported.get(name) ?? 0))
  for (let round = 0; round < 4; round++) {
    let changed = false
    for (const [name, body] of bodies) {
      let w = 0
      const visit = node => {
        if (ts.isCallExpression(node)) {
          const callee = calleeName(ts, node.expression)
          if (TENANT_CREATORS.has(callee)) w += 1
          else if (callee && callee !== name && ts.isIdentifier(node.expression))
            w += weightOf(callee)
        }
        ts.forEachChild(node, visit)
      }
      visit(body)
      if ((weights.get(name) ?? 0) !== w) {
        weights.set(name, w)
        changed = true
      }
    }
    if (!changed) break
  }
  for (const [name, w] of weights) if (w === 0) weights.delete(name)
  return weights
}

/** The relative imports of a source: `{ specifier, names: [[imported, local]] }`. */
export function relativeImports(source, fileName = 'x.ts') {
  const ts = typescript()
  const sf = ts.createSourceFile(fileName, String(source), ts.ScriptTarget.Latest, true)
  const out = []
  for (const stmt of sf.statements) {
    if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue
    const specifier = stmt.moduleSpecifier.text
    if (!specifier.startsWith('.')) continue
    const names = []
    const bindings = stmt.importClause?.namedBindings
    if (bindings && ts.isNamedImports(bindings)) {
      for (const el of bindings.elements) {
        names.push([(el.propertyName ?? el.name).text, el.name.text])
      }
    }
    out.push({ specifier, names })
  }
  return out
}

/**
 * `isolationEvidence` for a test file whose tenant-making helpers may live in a test-support file
 * it imports (`tenantWithOwner()` in `../fixtures.ts`): relative imports are followed up to `hops`
 * deep, but only to files `within` accepts (the plugin's own tests tree), and each imported helper
 * counts as the organisations it makes. `read(file)` returns a repo-relative file's text, or null.
 */
export function isolationEvidenceFollowing(file, read, { within = () => true, hops = 2 } = {}) {
  const resolve = (from, specifier) => {
    const base = path.posix.normalize(path.posix.join(path.posix.dirname(from), specifier))
    for (const candidate of [
      base,
      `${base}.ts`,
      `${base}.tsx`,
      `${base}/index.ts`,
      base.replace(/\.js$/, '.ts'),
    ]) {
      if (!within(candidate)) continue
      const text = read(candidate)
      if (text !== null && text !== undefined) return { file: candidate, text }
    }
    return null
  }
  const importedMakers = (from, text, depth) => {
    const out = new Map()
    if (depth <= 0) return out
    for (const imp of relativeImports(text, from)) {
      const target = resolve(from, imp.specifier)
      if (!target) continue
      const makers = tenantMakers(
        target.text,
        target.file,
        importedMakers(target.file, target.text, depth - 1)
      )
      for (const [name, local] of imp.names) {
        if (makers.has(name)) out.set(local, makers.get(name))
      }
    }
    return out
  }
  const text = read(file)
  if (text === null || text === undefined) return isolationEvidence('', file)
  return isolationEvidence(text, file, { imported: importedMakers(file, text, hops) })
}

/**
 * Whether a TypeScript source really DECLARES `name` as a property or method, rather than merely
 * mentioning it.
 *
 * Parsed with the TypeScript compiler AST to check for actual property assignments, method
 * declarations, property declarations, signatures, or labeled statements. Comments and string
 * literals are ignored by the AST, preventing doc comments or string values from satisfying the check.
 */
export function declaresProperty(source, name, fileName = 'file.ts') {
  const ts = typescript()

  function checkSf(sf) {
    let found = false
    function walk(node) {
      if (found) return
      if (
        (ts.isPropertyAssignment(node) ||
          ts.isShorthandPropertyAssignment(node) ||
          ts.isMethodDeclaration(node) ||
          ts.isPropertyDeclaration(node) ||
          ts.isMethodSignature(node) ||
          ts.isPropertySignature(node) ||
          ts.isGetAccessor(node) ||
          ts.isSetAccessor(node)) &&
        node.name &&
        ((ts.isIdentifier(node.name) && node.name.text === name) ||
          (ts.isStringLiteral(node.name) && node.name.text === name))
      ) {
        found = true
        return
      }
      if (ts.isLabeledStatement(node) && node.label.text === name) {
        found = true
        return
      }
      ts.forEachChild(node, walk)
    }
    walk(sf)
    return found
  }

  const sf1 = ts.createSourceFile(fileName, String(source), ts.ScriptTarget.Latest, true)
  if (checkSf(sf1)) return true
  // Support object literal fragments like `async onTenantDeleted(db) {}` without surrounding `({ ... })`
  try {
    const sf2 = ts.createSourceFile(
      'fragment.ts',
      `({\n${source}\n})`,
      ts.ScriptTarget.Latest,
      true
    )
    return checkSf(sf2)
  } catch {
    return false
  }
}

const ASSET_SPECIFIER_RE =
  /\.(css|scss|sass|less|styl|stylus|pcss|sss|svg|png|jpe?g|gif|webp|avif|ico|bmp|wasm)($|\?)/i

const VITE_QUERY_RE = /^[?&](raw|url|worker|inline)($|[?&=])/

const WORKERD_AMBIENT_MODULES = new Set([
  'cloudflare:workers',
  'cloudflare:workflows',
  'cloudflare:durable-objects',
  'cloudflare:email',
  'cloudflare:node',
  'cloudflare:sockets',
  'cloudflare:pipelines',
  'cloudflare:test',
])

/**
 * Loads and parses TypeScript compiler options from a tsconfig.json file.
 *
 * Uses ts.readConfigFile and ts.parseJsonConfigFileContent so inherited settings,
 * base URLs, path aliases, and module resolution match project configuration.
 */
export function loadProjectCompilerOptions(tsconfigPath, options = {}) {
  const ts = options.ts ?? typescript()
  const baseDir = options.repoRoot ?? REPO_ROOT
  const absPath = path.isAbsolute(tsconfigPath)
    ? tsconfigPath
    : fs.existsSync(path.resolve(tsconfigPath))
      ? path.resolve(tsconfigPath)
      : path.resolve(baseDir, tsconfigPath)
  const normPath = absPath.replace(/\\/g, '/')
  if (!fs.existsSync(normPath)) {
    throw new Error(`TypeScript configuration not found at '${normPath}'`)
  }

  const readResult = ts.readConfigFile(normPath, ts.sys.readFile)
  if (readResult.error) {
    const msg = ts.flattenDiagnosticMessageText
      ? ts.flattenDiagnosticMessageText(readResult.error.messageText, '\n')
      : String(readResult.error.messageText ?? readResult.error)
    throw new Error(`Failed to read TypeScript configuration at '${normPath}': ${msg}`)
  }

  const parsed = ts.parseJsonConfigFileContent(
    readResult.config,
    ts.sys,
    path.dirname(normPath).replace(/\\/g, '/')
  )
  if (parsed.errors && parsed.errors.length > 0) {
    const fatal = parsed.errors.filter(e => e.category === ts.DiagnosticCategory.Error)
    if (fatal.length > 0) {
      const msg = fatal
        .map(e =>
          ts.flattenDiagnosticMessageText
            ? ts.flattenDiagnosticMessageText(e.messageText, '\n')
            : String(e.messageText ?? e)
        )
        .join('; ')
      throw new Error(`Failed to parse TypeScript configuration at '${normPath}': ${msg}`)
    }
  }

  return parsed.options
}

/**
 * The tsconfig.json of the workspace package a file belongs to (`apps/web`, `apps/cli`,
 * `packages/shared`): the nearest directory up from the file that holds a `package.json`.
 * Defaults to apps/web/tsconfig.json.
 *
 * Keyed on `package.json` rather than the nearest tsconfig: a plugin that ships its own
 * `tsconfig.json` inside its tree would otherwise be resolved without the host's `@/*` aliases,
 * and every one of its host imports would read as missing.
 */
export function findProjectTsconfig(filePath, repoRoot = REPO_ROOT) {
  const normFile = path.resolve(repoRoot, filePath).replace(/\\/g, '/')
  let dir = path.dirname(normFile)
  const resolvedRepoRoot = path.resolve(repoRoot).replace(/\\/g, '/')

  while (dir.startsWith(resolvedRepoRoot)) {
    const candidate = path.posix.join(dir, 'tsconfig.json')
    if (fs.existsSync(path.posix.join(dir, 'package.json')) && fs.existsSync(candidate)) {
      return candidate
    }
    const parent = path.posix.dirname(dir)
    if (parent === dir) break
    dir = parent
  }

  const webConfig = path.posix.join(resolvedRepoRoot, 'apps/web/tsconfig.json')
  if (fs.existsSync(webConfig)) return webConfig

  const rootConfig = path.posix.join(resolvedRepoRoot, 'tsconfig.json')
  if (fs.existsSync(rootConfig)) return rootConfig
  const baseConfig = path.posix.join(resolvedRepoRoot, 'tsconfig.base.json')
  if (fs.existsSync(baseConfig)) return baseConfig

  return webConfig
}

/**
 * Resolves a module specifier against path aliases defined in compilerOptions.paths.
 */
function resolvePathAlias(specifier, compilerOptions) {
  if (!compilerOptions.paths) return []
  // No `baseUrl` since TypeScript 7: `./`-relative `paths` resolve from the tsconfig that
  // declared them, which the parser records as `pathsBasePath`.
  const baseUrl = compilerOptions.baseUrl ?? compilerOptions.pathsBasePath ?? '.'
  const matches = []
  for (const [pattern, substitutions] of Object.entries(compilerOptions.paths)) {
    const starIdx = pattern.indexOf('*')
    if (starIdx === -1) {
      if (specifier === pattern) {
        for (const sub of substitutions) {
          matches.push(path.resolve(baseUrl, sub))
        }
      }
    } else {
      const prefix = pattern.slice(0, starIdx)
      const suffix = pattern.slice(starIdx + 1)
      if (specifier.startsWith(prefix) && specifier.endsWith(suffix)) {
        const matched = specifier.slice(prefix.length, specifier.length - suffix.length)
        for (const sub of substitutions) {
          matches.push(path.resolve(baseUrl, sub.replace('*', matched)))
        }
      }
    }
  }
  return matches
}

function fileOrHostExists(filePath, host, isVirtual, virtualMap) {
  const norm = path.resolve(filePath)
  if (isVirtual && virtualMap?.has(norm)) return true
  return (
    fs.existsSync(norm) || (host && typeof host.fileExists === 'function' && host.fileExists(norm))
  )
}

function makeHost(compilerOptions, virtualMap, ts) {
  const baseHost = ts.createCompilerHost(compilerOptions)
  if (!virtualMap || virtualMap.size === 0) return baseHost

  return {
    ...baseHost,
    getSourceFile: (fileName, languageVersion, onError, shouldCreateNewSourceFile) => {
      const norm = path.resolve(fileName)
      if (virtualMap.has(norm)) {
        return ts.createSourceFile(norm, virtualMap.get(norm), languageVersion, true)
      }
      return baseHost.getSourceFile(fileName, languageVersion, onError, shouldCreateNewSourceFile)
    },
    fileExists: fileName => {
      const norm = path.resolve(fileName)
      if (virtualMap.has(norm)) return true
      return baseHost.fileExists(fileName)
    },
    directoryExists: directoryName => {
      const norm = path.resolve(directoryName)
      for (const k of virtualMap.keys()) {
        if (k.startsWith(`${norm}${path.sep}`) || k.startsWith(`${norm}/`)) return true
      }
      return typeof baseHost.directoryExists === 'function'
        ? baseHost.directoryExists(directoryName)
        : true
    },
    readFile: fileName => {
      const norm = path.resolve(fileName)
      if (virtualMap.has(norm)) return virtualMap.get(norm)
      return baseHost.readFile(fileName)
    },
  }
}

/**
 * Checks for unresolved imports across plugin files.
 *
 * When dependencies cannot resolve, TypeScript degrades types to `any`, causing false
 * passes on type-level checks. This fails closed explicitly when any import cannot resolve.
 */
export function unresolvedPluginImports(files, options = {}) {
  const ts = typescript()
  const repoRoot = options.repoRoot ?? REPO_ROOT

  if (!fs.existsSync(path.join(repoRoot, 'node_modules'))) {
    return [
      {
        file: 'node_modules',
        line: null,
        specifier: 'node_modules',
        message: 'node_modules is missing — run `pnpm install` first, or every type reads as `any`',
      },
    ]
  }

  const isVirtual = typeof files === 'object' && !Array.isArray(files) && files !== null
  const virtualMap = new Map()

  if (isVirtual) {
    for (const [filePath, content] of Object.entries(files)) {
      const norm = path.resolve(repoRoot, filePath)
      virtualMap.set(norm, String(content))
    }
  }

  const targetFiles = isVirtual ? Object.keys(files) : (files ?? [])
  const unresolved = []

  const projectConfigCache = new Map()
  const hostCache = new Map()

  function getProjectEnv(normFile) {
    const tsconfigPath = options.tsconfigPath ?? findProjectTsconfig(normFile, repoRoot)
    const normConfig = path.resolve(tsconfigPath).replace(/\\/g, '/')
    let compilerOptions = projectConfigCache.get(normConfig)
    if (!compilerOptions) {
      const loaded = loadProjectCompilerOptions(normConfig, { ts })
      compilerOptions = { ...loaded, ...(options.compilerOptions ?? {}) }
      projectConfigCache.set(normConfig, compilerOptions)
    }
    let host = hostCache.get(normConfig)
    if (!host) {
      host = makeHost(compilerOptions, virtualMap, ts)
      hostCache.set(normConfig, host)
    }
    return { compilerOptions, host }
  }

  for (const relOrAbs of targetFiles) {
    const norm = path.resolve(repoRoot, relOrAbs)
    const content = isVirtual
      ? virtualMap.get(norm)
      : fs.existsSync(norm)
        ? fs.readFileSync(norm, 'utf8')
        : null
    if (content === null) continue

    const { compilerOptions, host } = getProjectEnv(norm)
    const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true)

    function checkImport(specifierNode) {
      if (!specifierNode || !ts.isStringLiteral(specifierNode)) return
      const specifier = specifierNode.text

      const qIndex = specifier.indexOf('?')
      const hasQuery = qIndex !== -1
      const cleanSpecifier = hasQuery ? specifier.slice(0, qIndex) : specifier
      const queryString = hasQuery ? specifier.slice(qIndex) : ''
      const isViteQuery = hasQuery && VITE_QUERY_RE.test(queryString)

      if (
        isBuiltin(cleanSpecifier) ||
        WORKERD_AMBIENT_MODULES.has(cleanSpecifier) ||
        cleanSpecifier.startsWith('cloudflare:') ||
        cleanSpecifier.startsWith('assets:')
      ) {
        return
      }

      if (!hasQuery) {
        const res = ts.resolveModuleName(specifier, norm, compilerOptions, host)
        if (res.resolvedModule) return
      } else if (isViteQuery) {
        const res = ts.resolveModuleName(cleanSpecifier, norm, compilerOptions, host)
        if (res.resolvedModule) return
      }

      const canBeFileOnDisk =
        isViteQuery || ASSET_SPECIFIER_RE.test(specifier) || ASSET_SPECIFIER_RE.test(cleanSpecifier)

      if (canBeFileOnDisk) {
        if (cleanSpecifier.startsWith('.') || cleanSpecifier.startsWith('/')) {
          const targetPath = path.resolve(path.dirname(norm), cleanSpecifier)
          if (fileOrHostExists(targetPath, host, isVirtual, virtualMap)) {
            return
          }
        } else {
          const aliasPaths = resolvePathAlias(cleanSpecifier, compilerOptions)
          for (const p of aliasPaths) {
            if (fileOrHostExists(p, host, isVirtual, virtualMap)) {
              return
            }
          }
          if (!isVirtual) {
            try {
              createRequire(norm).resolve(cleanSpecifier)
              return
            } catch {}
          }
        }
      }

      const line = sf.getLineAndCharacterOfPosition(specifierNode.getStart(sf)).line + 1
      unresolved.push({
        file: isVirtual ? relOrAbs : path.relative(repoRoot, norm).replace(/\\/g, '/'),
        line,
        specifier,
        message: `Cannot find module '${specifier}' or its corresponding type declarations.`,
      })
    }

    function walk(node) {
      if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) {
        checkImport(node.moduleSpecifier)
      } else if (
        ts.isCallExpression(node) &&
        node.expression.kind === ts.SyntaxKind.ImportKeyword &&
        node.arguments.length > 0
      ) {
        checkImport(node.arguments[0])
      }
      ts.forEachChild(node, walk)
    }
    walk(sf)
  }

  return unresolved
}

// ---------------------------------------------------------------- the plugin import rule

/**
 * **A plugin imports only from declared entries, and receives everything else as injected
 * context.** One rule, here, read by `pnpm plugin check` (over the plugin's own files, at install
 * and on demand) and by the host's `tests/config/plugins.test.ts` (over every installed plugin,
 * through `packages/kit-testkit/src/fixtures/plugins.ts`), so the two can never disagree about what a deep import is.
 * The predicate is `isDeclaredForPlugins` (`./surface.mjs`): under `@/plugins/api/` only the
 * entries themselves, never the SDK file behind them.
 */

/** Places in the repository a plugin could reach into. Anything else is a third-party package. */
export const PLUGIN_HOST_ROOTS = Object.freeze([
  'apps/web/src/',
  'apps/web/tests/',
  // The app's scripts: a relative climb to the migrator or the seeder is kit internals too.
  'apps/web/scripts/',
  'apps/cli/src/',
  'apps/cli/tests/',
  'packages/shared/src/',
  // The kit's workspace packages: reached only through a declared one (`DECLARED_PACKAGE_ENTRIES`).
  'packages/kit-',
])

/** Every file a plugin owns — its source AND its tests (`@testkit` is where its tests point). */
export function isPluginFile(repoPath) {
  return pluginIdOfPath(repoPath) !== null
}

/** Where a plugin's seeded host code lives: `apps/web/src/host/<id>/`, imported as `@/host/<id>/…`. */
export const HOST_FILES_DIR = 'apps/web/src/host/'

/** The plugin id a resolved `apps/web/src/host/<id>/…` path belongs to, or null. */
export function hostDirIdOf(repoPath) {
  if (!repoPath.startsWith(HOST_FILES_DIR)) return null
  return repoPath.slice(HOST_FILES_DIR.length).split('/')[0] || ''
}

/**
 * The host module a plugin file's import reaches past the declared entries — `{ target, message }`
 * — or null when the import is allowed: a third-party package, the plugin's own files, another
 * plugin (that is the inter-plugin rule's), its OWN `@/host/<id>/` directory, or a declared entry.
 */
export function pluginImportCrossing(importer, specifier, line) {
  if (!isPluginFile(importer)) return null
  // A package's registry file augments the registries where they are declared (type-level only).
  if (isPluginRegistryFile(importer) && PLUGIN_REGISTRY_MODULES.includes(specifier)) return null
  const target = resolveSpecifier(importer, specifier)
  // A bare specifier that is not `@/` or `@rocketflare/shared/` — an ordinary dependency.
  if (!target) return null
  // Its own files are always fine; another plugin's are the inter-plugin rule's to report.
  if (pluginIdOfPath(target) !== null) return null
  const normalised = normaliseModulePath(target)
  const where = `${importer.split('/').pop()}${line === undefined ? '' : `:${line}`}`
  // `@/host/<id>/…` is the developer's half of a plugin — files it seeded (`hostFiles`) and the
  // developer owns since — so a plugin may import its OWN id's directory and nobody else's.
  const hostId = hostDirIdOf(normalised)
  if (hostId !== null) {
    const own = pluginIdOfPath(importer)
    if (hostId === own) return null
    return {
      target: normalised,
      message: `${where} imports '${specifier}' — a plugin imports only its own host files, '@/host/${own}/…'`,
    }
  }
  if (isDeclaredForPlugins(normalised)) return null
  if (
    !PLUGIN_HOST_ROOTS.some(
      root => `${normalised}/`.startsWith(root) || normalised.startsWith(root)
    )
  ) {
    return null
  }
  return {
    target: normalised,
    message: `${where} imports '${specifier}' — replace with: ${suggestionFor(normalised)}`,
  }
}

/** True for a plugin package's registry file, `packages/plugin-<id>/src/registry.test-d.ts`. */
export function isPluginRegistryFile(file) {
  const id = pluginIdOfPath(file)
  return id !== null && file === `packages/plugin-${id}/${PLUGIN_REGISTRY_FILE}`
}

/** The import rule as one message, or null: `pluginImportCrossing`'s message. */
export function pluginImportIssue(importer, specifier, line) {
  return pluginImportCrossing(importer, specifier, line)?.message ?? null
}

/**
 * Every crossing in a plugin's files, each `{ file, line, specifier, target, message, recorded }`:
 * `recorded` is the `PUBLISHED_PLUGIN_CROSSINGS` line covering this release (`version`), reported
 * and never failed, or null — a FAILURE. `files` are repo-relative; `read(file)` gives a source.
 * Every module specifier counts (`importSpecifiers`): a `typeof import('…')` reaches as far as an
 * import declaration does.
 */
export function pluginImportFindings(
  files,
  read,
  { pluginId, version, crossings = PUBLISHED_PLUGIN_CROSSINGS } = {}
) {
  const out = []
  for (const file of files) {
    if (!/\.[cm]?[jt]sx?$/.test(file)) continue
    const id = pluginId ?? pluginIdOfPath(file)
    for (const { specifier, line } of importSpecifiers(read(file), file)) {
      const crossing = pluginImportCrossing(file, specifier, line)
      if (!crossing) continue
      out.push({
        file,
        line,
        specifier,
        target: crossing.target,
        message: crossing.message,
        recorded: id ? recordedCrossing(id, version, crossing.target, crossings) : null,
      })
    }
  }
  return out
}

/**
 * `ServerPlugin` members a plugin should stop declaring, each with the member that replaced it.
 * The kit still reads every one of them, so `pnpm plugin check` WARNS rather than fails; a later
 * kit release removes the old name with a porting-note step.
 */
export const DEPRECATED_SERVER_MEMBERS = [
  {
    name: 'agentTools',
    replacement: 'tools',
    fix:
      'rename `agentTools:` to `tools:` in the ServerPlugin — same signature; a tool picks its ' +
      "surfaces with `surfaces: ['chat' | 'agents' | 'mcp']` (absent = all)",
  },
]

/**
 * The deprecated members a source declares as a property or method (`agentTools: …`,
 * `agentTools(ctx) {…}`) — never a mention in a comment, and never a property ACCESS
 * (`plugin.agentTools(ctx)`), which is a caller rather than a declaration.
 */
export function deprecatedServerMembers(source) {
  const text = stripComments(source)
  return DEPRECATED_SERVER_MEMBERS.filter(m =>
    new RegExp(`(?<![.\\w$])${escapeRe(m.name)}\\s*[:(]`).test(text)
  )
}

/**
 * The tool-name rule every surface accepts — a copy of `MCP_TOOL_NAME_PATTERN` in
 * `packages/shared/src/mcp.ts` (this script cannot import TypeScript), pinned equal by
 * `packages/kit-tools/tests/config/plugin-lib.test.ts`. MCP allows `.` and 128 characters; the chat models' APIs do
 * not, and one tool goes to both.
 */
export const TOOL_NAME_RE = /^[A-Za-z0-9_-]{1,64}$/

/** The names core's own tools answer to (`KNOWLEDGE_TOOLS`), pinned equal by the same test. */
export const CORE_TOOL_NAMES = [
  'search_knowledge',
  'get_document',
  'list_documents',
  'lookup_facts',
]

/**
 * The paths core reserves for the MCP server, its authorization server and the OAuth discovery
 * documents — `isReservedPath` in `apps/web/src/api/utils/routes/api-prefixes.ts`, which refuses
 * them at load; this is the static half `pnpm plugin check` reports before anything boots.
 */
export function isReservedPluginPath(path) {
  const p = String(path).toLowerCase()
  return (
    p === '/mcp' ||
    p.startsWith('/mcp/') ||
    p === '/oauth' ||
    p.startsWith('/oauth/') ||
    p.startsWith('/.well-known/oauth-') ||
    p === '/.well-known/openid-configuration'
  )
}

/**
 * Mount paths a plugin source claims on a reserved path: the first element of a `[path, …]` tuple
 * (`mounts`, `publicMounts`) that is a string literal on one of them. Comments are stripped first.
 */
export function reservedMountPaths(source) {
  const text = stripComments(source)
  const out = new Set()
  for (const m of text.matchAll(/\[\s*(['"`])(\/[^'"`\s]*)\1\s*,/g)) {
    if (isReservedPluginPath(m[2])) out.add(m[2])
  }
  return [...out]
}

/** Every `const NAME = 'literal'` in a source — how a tool's `name: SOME_CONST` is resolved. */
export function stringConstants(source) {
  const out = new Map()
  for (const m of stripComments(source).matchAll(
    /\bconst\s+([A-Za-z_$][\w$]*)\s*=\s*(['"`])([^'"`\n]*)\2/g
  )) {
    // `const X = \`a${b}\`` is not a constant this read can know.
    if (m[2] === '`' && m[3].includes('${')) continue
    out.set(m[1], m[3])
  }
  return out
}

/** The text between `open` and its matching `)`, skipping strings — or null when unbalanced. */
function callBody(text, open) {
  let depth = 0
  let quote = null
  for (let i = open; i < text.length; i++) {
    const c = text[i]
    if (quote) {
      if (c === '\\') i++
      else if (c === quote) quote = null
      continue
    }
    if (c === "'" || c === '"' || c === '`') quote = c
    else if (c === '(') depth++
    else if (c === ')' && --depth === 0) return text.slice(open + 1, i)
  }
  return null
}

/** A run of `'a' + "b" + `c`` literals as one string (no `${}` evaluation), or null. */
function concatenatedLiterals(text) {
  const run = /^\s*((?:(['"`])(?:\\.|(?!\2)[^\\])*\2\s*\+?\s*)+)/.exec(text)
  if (!run) return null
  return [...run[1].matchAll(/(['"`])((?:\\.|(?!\1)[^\\])*)\1/g)].map(m => m[2]).join('')
}

/**
 * The tools a plugin source declares through `defineTool({ … })`: each one's `name` (a literal,
 * or an identifier found in `constants`; `null` when neither — the runtime check still sees it),
 * and its `title` / `description` text when written as literals. Best effort by design: a static
 * read cannot evaluate a builder, so this catches the declarations that are written plainly —
 * which is every one the kit's reference plugin and its docs show — and the tool builder refuses
 * the rest at runtime.
 */
export function declaredTools(source, constants = new Map()) {
  const text = stripComments(source)
  const out = []
  for (const m of text.matchAll(/\bdefineTool\s*(?:<[^>]*>)?\s*\(/g)) {
    const body = callBody(text, m.index + m[0].length - 1)
    if (body === null) continue
    const nameMatch = /(?:^|[,{\s])name\s*:\s*(?:(['"`])([^'"`]*)\1|([A-Za-z_$][\w$]*))/.exec(body)
    // A template literal with a `${}` cannot be read statically: left to the runtime check.
    const literal = nameMatch?.[2]
    const interpolated = nameMatch?.[1] === '`' && literal?.includes('${')
    const name = nameMatch
      ? interpolated
        ? null
        : (literal ?? constants.get(nameMatch[3]) ?? null)
      : null
    const text_ = key => {
      const k = new RegExp(`(?:^|[,{\\s])${key}\\s*:`).exec(body)
      return k ? concatenatedLiterals(body.slice(k.index + k[0].length)) : null
    }
    out.push({ name, title: text_('title'), description: text_('description') })
  }
  return out
}

/**
 * Which `defineTool({ … })` calls in a source write an `egress:` key — the STATIC half of the
 * egress check. The value check only sees the tools a builder returns under its stub context,
 * and a builder gated on a connection or a configured secret returns fewer (often none), so
 * every defined tool the values did not show is judged from this. Best effort, like
 * {@link declaredTools}: a key inside the call is taken as the answer.
 *
 * Each entry also carries the facts the trifecta reads, where the call writes them as literals:
 * `egress` and `readsContent` (`true` / `false`, else `null` — not a literal, or absent),
 * `approval` (`requiresApproval: true`) and `answered` (an `egressGuard: { … }` source rule, or an
 * `egressAccepted:` reason that is not an empty string). {@link staticTrifectaFindings} judges a
 * unit from them when its builder could not be called.
 */
export function declaredToolEgress(source, constants = new Map()) {
  const text = stripComments(source)
  const names = declaredTools(source, constants).map(t => t.name)
  const literal = (body, key) => {
    const m = new RegExp(`(?:^|[,{\\s])${key}\\s*:\\s*(true|false)\\b`).exec(body)
    return m ? m[1] === 'true' : null
  }
  const out = []
  let i = 0
  for (const m of text.matchAll(/\bdefineTool\s*(?:<[^>]*>)?\s*\(/g)) {
    const body = callBody(text, m.index + m[0].length - 1)
    if (body === null) continue
    out.push({
      name: names[i] ?? null,
      answers: /(?:^|[,{\s])egress\s*:/.test(body),
      egress: literal(body, 'egress'),
      readsContent: literal(body, 'readsContent'),
      approval: literal(body, 'requiresApproval') === true,
      answered:
        /(?:^|[,{\s])egressGuard\s*:\s*\{/.test(body) ||
        /(?:^|[,{\s])egressAccepted\s*:\s*(?!['"`]\s*['"`])\S/.test(body),
    })
    i++
  }
  return out
}

/**
 * The `defineTool({ … })` declarations of each unit, read from its own source tree — the static
 * half the gate unions with the value check (`apps/web/tests/config/tool-egress.test.ts`), the
 * same read `pnpm plugin check` makes over the plugins. A tree plugin's tree is
 * `apps/web/src/plugins/<id>/` and a domain's `apps/web/src/<id>/`, each with its contracts under
 * `packages/shared/src/…` for the name constants. A plugin package (`packages/plugin-<id>/`, its
 * `plugin.json` beside the package) is read from its engine, `src/`, with its contracts at
 * `src/contracts/`, and its scaffold in the app as well. Tests are never read.
 *
 * @param {string} root the repository root
 * @param {readonly { kind: string, id: string }[]} units
 * @returns {{ pluginId: string, kind: string, file: string, tools: ReturnType<typeof declaredToolEgress> }[]}
 */
export function unitToolDeclarations(root, units) {
  const out = []
  const list = dir => {
    const abs = path.join(root, dir)
    if (!fs.existsSync(abs)) return []
    const found = []
    const visit = rel => {
      for (const entry of fs.readdirSync(path.join(abs, rel), { withFileTypes: true })) {
        const child = rel ? `${rel}/${entry.name}` : entry.name
        if (entry.isDirectory()) {
          if (entry.name !== 'node_modules' && !/^tests?$/.test(entry.name)) visit(child)
        } else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
          found.push(`${dir}/${child}`)
        }
      }
    }
    visit('')
    return found
  }
  for (const unit of units) {
    if (unit.kind !== 'plugin' && unit.kind !== 'domain') continue
    const tree =
      unit.kind === 'plugin' ? `apps/web/src/plugins/${unit.id}` : `apps/web/src/${unit.id}`
    const shared =
      unit.kind === 'plugin'
        ? `packages/shared/src/plugins/${unit.id}`
        : `packages/shared/src/${unit.id}`
    const pkg = unit.kind === 'plugin' ? pluginPackageDir(unit.id) : null
    const packaged = pkg !== null && fs.existsSync(path.join(root, pkg, 'plugin.json'))
    const trees = packaged ? [`${pkg}/src`, tree] : [tree]
    const sources = trees.flatMap(list).map(file => ({
      file,
      text: fs.readFileSync(path.join(root, file), 'utf8'),
    }))
    const sharedText = [...list(shared), ...(packaged ? list(`${pkg}/src/contracts`) : [])]
      .map(file => fs.readFileSync(path.join(root, file), 'utf8'))
      .join('\n')
    const constants = stringConstants([sharedText, ...sources.map(x => x.text)].join('\n'))
    for (const { file, text } of sources) {
      const tools = declaredToolEgress(text, constants)
      if (tools.length > 0) out.push({ pluginId: unit.id, kind: unit.kind, file, tools })
    }
  }
  return out
}

/**
 * Whether a plugin's server entry declares a tool builder (`tools` or the deprecated
 * `agentTools`) — the static stand-in for the value check's `units`, used when it could not run.
 */
export function declaresToolBuilder(source) {
  return /(?:^|[,{\s])(?:async\s+)?(?:tools|agentTools)\s*[:(]/.test(stripComments(source))
}

const EGRESS_QUESTION =
  'can this tool send your data outside your organisation — by email, a webhook, a web request, or by publishing a page?'

/**
 * The egress warnings `plugin check` raises, so that zero warnings means every tool answers:
 *
 * - one per tool with no `egress` answer read from the VALUES the value check got back by calling
 *   each unit's `tools(ctx)` with a stub context (`report`, from `apps/web/scripts/tool-egress.ts`);
 * - one per `defineTool({ … })` call (`declarations`, `{ pluginId, file, tools: declaredToolEgress(…) }`)
 *   the values did NOT show — a builder that threw, one gated on a connection or a secret the stub
 *   lacks, or every plugin when `report` is null — that writes no `egress:` key. A call whose name
 *   the static read cannot resolve is paired with a returned tool it could not name, if any;
 * - one `<unit>:egress-unverifiable` per plugin that has a tool builder (from `report.units`, else
 *   `builders`, `{ pluginId, builder }` read by {@link declaresToolBuilder}) but showed no tool
 *   either way: its tools are built some way neither read can see, so nothing says they answer.
 *
 * Always `fail`: `egress` is required, so a tool without an answer is refused here, in the gate
 * and at run time alike (`.claude/rules/kit/tools.md`). The id is `<unit>:egress:<tool>`. A tool from
 * a non-plugin unit (the kit's own list, an app's tools) is reported under its unit id.
 */
export function egressProblems(report, declarations = [], builders = []) {
  const out = []
  const fileOf = (unit, tool, kind) =>
    declarations.find(d => d.pluginId === unit && d.tools.some(t => t.name === tool))?.file ??
    (unit === 'core'
      ? kitFile('kit-ai/knowledge/tools')
      : kind === 'domain'
        ? `apps/web/src/${unit}/`
        : `apps/web/src/plugins/${unit}/`)
  const fix =
    `set \`egress: true\` or \`egress: false\` on it, answering "${EGRESS_QUESTION}" from what ` +
    'its handler does — fetch, email, a webhook or a publish is true; reading or writing this ' +
    "organisation's own records is false. Never default it to false (.claude/rules/kit/tools.md). " +
    'Read the handler through every call it makes, into another unit too (a `public.ts` ' +
    "function, a plugin's service): a write that reaches an outside system through one is true. " +
    'Where a call cannot be followed, say so rather than answer false'
  const warn = (unit, tool, file, how) =>
    out.push({
      severity: 'fail',
      unit,
      tool,
      file,
      kind: 'egress',
      problem: `declares the tool "${tool}" with no \`egress\` answer (${how})`,
      fix,
    })
  const seen = new Map()
  for (const t of report?.tools ?? []) {
    if (!seen.has(t.unit)) seen.set(t.unit, new Set())
    seen.get(t.unit).add(t.tool)
    if (t.egress === undefined)
      warn(
        t.unit,
        t.tool,
        fileOf(t.unit, t.tool, t.kind),
        'read from the value tools(ctx) returned'
      )
  }
  const unreadable = new Set((report?.unreadable ?? []).map(u => u.unit))
  const why = unit =>
    !report
      ? 'read statically: the value check could not run'
      : unreadable.has(unit)
        ? 'read statically: tools(ctx) could not be called with the stub context'
        : 'read statically: tools(ctx) did not return it under the stub context'
  const units = new Map()
  for (const b of builders) units.set(b.pluginId, b.builder)
  for (const u of report?.units ?? []) if (u.kind === 'plugin') units.set(u.unit, u.builder)
  for (const d of declarations) if (!units.has(d.pluginId)) units.set(d.pluginId, true)
  for (const [unit, builder] of units) {
    const mine = declarations.filter(d => d.pluginId === unit)
    const shown = seen.get(unit) ?? new Set()
    const named = new Set(mine.flatMap(d => d.tools.map(t => t.name)).filter(Boolean))
    // Returned tools the static read could not name stand for that many unnamed calls.
    let unnamedShown = [...shown].filter(name => !named.has(name)).length
    let defined = 0
    for (const d of mine) {
      for (const t of d.tools) {
        defined++
        if (t.name !== null && shown.has(t.name)) continue
        if (t.name === null && unnamedShown > 0) {
          unnamedShown--
          continue
        }
        if (!t.answers) warn(unit, t.name ?? '?', d.file, why(unit))
      }
    }
    if (builder && defined === 0 && shown.size === 0) {
      out.push({
        severity: 'fail',
        unit,
        tool: '*',
        file: `apps/web/src/plugins/${unit}/`,
        kind: 'egress-unverifiable',
        problem:
          'has a tool builder, but neither read showed a tool: tools(ctx) returned none under the ' +
          'stub context (or could not be called) and no `defineTool({ … })` call was found, so ' +
          'nothing says whether its tools answer `egress`',
        fix:
          'build each tool with `defineTool({ … })` from `@/plugins/api` and answer `egress` on it ' +
          '(.claude/rules/kit/tools.md)',
      })
    }
  }
  return out
}

/**
 * The governance warnings `plugin check` raises from the value check's `governance` findings
 * (`apps/web/src/api/services/agents/inventory.ts`, `governanceFindings`):
 *
 * - `<unit>:trifecta` — the unit's tools, or chat's or the agents' whole set through one of its
 *   egress tools, hold organisation content (`readsContent`, absent = true) and egress nothing
 *   answers: no `requiresApproval: true`, no source rule (`egressGuard`), no recorded acceptance
 *   (`egressAccepted`). A tool that reads a web page and sends a request is both. A FAILURE —
 *   the runtime refuses the same set;
 * - `<unit>:autonomy:<agent>` — the agent asserts `maxAutonomy` below the tier of the tools it is
 *   offered; its run is refused if a loop really hands them to the model.
 *
 * The second is a `warn`: only run time can prove a loop hands the model those tools. A finding
 * for `chat` / `agents` with no owning unit is reported under that name.
 *
 * `declarations` (the static `defineTool` read, `declaredToolEgress`) adds the trifecta over the
 * tools the values did not show — {@link staticTrifectaFindings} — so a unit whose builder reads
 * the database before it builds is judged too, not left out of the warning.
 */
export function governanceProblems(report, declarations = []) {
  const out = []
  const fileOf = f =>
    f.unitKind === 'core'
      ? kitFile('kit-ai/knowledge/tools')
      : f.unitKind === 'domain'
        ? `apps/web/src/${f.unit}/`
        : `apps/web/src/plugins/${f.unit}/`
  for (const f of [
    ...(report?.governance ?? []),
    ...staticTrifectaFindings(report, declarations),
  ]) {
    if (f.kind === 'trifecta') {
      out.push({
        severity: 'fail',
        id: `${f.unit}:trifecta`,
        file: fileOf(f),
        problem: f.message,
        fix:
          'answer the egress tool: a tool that requests a URL takes a source rule ' +
          "(`egressGuard: { urlInput: 'url', urlFrom: ['user', '<search tool>'] }`); one that " +
          'sends only to a party the organisation chose records why (`egressAccepted: ' +
          "'<who receives it and why>'`); anything else takes `requiresApproval: true` (chat " +
          'then drops it; agents ask a person first). Or answer `readsContent: false` / ' +
          '`egress: false` where the handler really returns no organisation text / sends ' +
          'nothing out (.claude/rules/kit/tools.md)',
      })
    } else if (f.kind === 'autonomy') {
      out.push({
        severity: 'warn',
        id: `${f.unit}:autonomy:${f.agent}`,
        file: fileOf(f),
        problem: f.message,
        fix:
          'hand the loop only the tools it needs, gate the write or egress tools with ' +
          '`requiresApproval: true`, or raise `maxAutonomy`',
      })
    }
  }
  return out
}

/**
 * The trifecta over what only the STATIC read saw: for each unit, the `defineTool` declarations
 * the value check did not return (its builder threw under the stub context — it reads a settings
 * row first — or was gated on something the stub lacks), judged with the tools it did return.
 * The value check's own findings already cover a unit it fully read, so a unit it reported is
 * skipped, and so is one whose every declaration it saw.
 *
 * The facts are the literals the call writes: an `egress` that is not literally `false` counts as
 * egress and a `readsContent` that is not literally `false` as content (fail closed, as at run
 * time); only `requiresApproval: true` is approval, and an `egressGuard` / `egressAccepted` key
 * answers the tool as the value check's `answered` does. A unit is reported when its own set breaks
 * the rule, or when one of its unapproved egress tools meets content anywhere — chat's and the
 * agents' sets join every unit's tools. Returns findings in the value check's shape.
 */
export function staticTrifectaFindings(report, declarations = []) {
  const out = []
  const reported = new Set(
    (report?.governance ?? []).filter(f => f.kind === 'trifecta').map(f => f.unit)
  )
  const shown = new Map()
  for (const t of report?.tools ?? []) {
    if (!shown.has(t.unit)) shown.set(t.unit, [])
    shown.get(t.unit).push(t)
  }
  const anyReader = [...shown.values()].flat().some(t => t.readsContent !== false)
  const units = [...new Set(declarations.map(d => d.pluginId))]
  for (const unit of units) {
    if (reported.has(unit)) continue
    const returned = shown.get(unit) ?? []
    const names = new Set(returned.map(t => t.tool))
    const unseen = declarations
      .filter(d => d.pluginId === unit)
      .flatMap(d => d.tools.map(t => ({ ...t, kind: d.kind })))
      .filter(t => t.name === null || !names.has(t.name))
    if (unseen.length === 0) continue
    const set = [
      ...returned.map(t => ({
        name: t.tool,
        egress: t.egress ?? null,
        readsContent: t.readsContent ?? null,
        approval: t.requiresApproval === true,
        answered: t.answered === true,
      })),
      ...unseen.map(t => ({ ...t, name: t.name ?? '?' })),
    ]
    const readers = set.filter(t => t.readsContent !== false).map(t => t.name)
    const egress = unseen
      .filter(t => t.egress !== false && !t.approval && !t.answered)
      .map(t => t.name ?? '?')
    const unitKind = unseen[0]?.kind ?? 'plugin'
    if (egress.length === 0) continue
    if (readers.length > 0) {
      out.push({
        kind: 'trifecta',
        unit,
        unitKind,
        message:
          `${unitKind} ${unit} holds organisation content (${readers.join(', ')}) and egress that ` +
          `nothing answers (${egress.join(', ')}) in one tool set (read from its ` +
          'defineTool calls: its builder could not be called with the stub context)',
      })
    } else if (anyReader) {
      out.push({
        kind: 'trifecta',
        unit,
        unitKind,
        message:
          `${unitKind} ${unit}'s tool ${egress[0]} sends data out and nothing answers it, and chat's ` +
          "and the agents' tool sets also hold organisation content (read from its defineTool " +
          'calls: its builder could not be called with the stub context)',
      })
    }
  }
  return out
}

/** The request-body readers that take a form: Hono's `c.req.parseBody()`, `Request.formData()`. */
const FORM_BODY_READERS = new Set(['parseBody', 'formData'])
/** What lifts the host's 1 MB body cap for a plugin: the upload seams and a public body limit. */
const BODY_CAP_DECLARATIONS = ['uploadTargets', 'uploadPaths', 'uploadLimits', 'bodyLimitBytes']

/**
 * A plugin route that reads a form body while the plugin declares nothing that lifts the host's
 * 1 MB body cap (`apiBodyLimit`): no `uploadTargets`, no deprecated `uploadPaths` / `uploadLimits`,
 * no public mount `bodyLimitBytes`. Such a route answers 413 for any file above 1 MB, whatever its
 * own `bodyLimit` allows — and nothing says so until somebody uploads a large file.
 *
 * A `warn`, never a `fail`: a small urlencoded form is a fine use of `parseBody`. Parsed (the
 * TypeScript AST), so a comment or a string naming either reader is not a read, and a comment
 * naming `uploadPaths` is not a declaration. One finding per plugin, at the first read.
 *
 * @param {string} pluginId
 * @param {readonly { file: string, text: string }[]} sources the plugin's non-test sources
 */
export function uploadBodyProblems(pluginId, sources) {
  const ts = typescript()
  if (sources.some(s => BODY_CAP_DECLARATIONS.some(name => declaresProperty(s.text, name)))) {
    return []
  }
  for (const { file, text } of sources) {
    const sf = ts.createSourceFile(file, String(text), ts.ScriptTarget.Latest, true)
    let at = null
    const walk = node => {
      if (at) return
      if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        FORM_BODY_READERS.has(node.expression.name.text)
      ) {
        at = node
        return
      }
      ts.forEachChild(node, walk)
    }
    walk(sf)
    if (!at) continue
    const reader = at.expression.name.text
    return [
      {
        severity: 'warn',
        pluginId,
        file,
        line: sf.getLineAndCharacterOfPosition(at.getStart(sf)).line + 1,
        kind: 'upload-body-cap',
        problem:
          `reads a form body (\`${reader}()\`) but declares no uploadTargets, uploadPaths or ` +
          'uploadLimits, so the host caps that request at 1 MB: a larger file is a 413 whatever ' +
          "the route's own bodyLimit allows",
        fix:
          'move the upload to an `uploadTargets` entry (docs/CONCEPTS.md §16). For a route that ' +
          "must keep taking the bytes until then, declare its prefix in the deprecated `uploadPaths` (`'/api/" +
          `${pluginId}/upload'\`, 10 MB) or its exact path in \`uploadLimits\` (up to 50 MiB). ` +
          'A small text-only form needs neither: ignore this warning',
      },
    ]
  }
  return []
}

/**
 * The kit's own name in a plugin tool's title or description. Built from parts so the rename
 * leaves it alone: in a copy too, a plugin's tool text must not carry the kit's name (a client
 * shows it under the deployment's own name).
 */
const KIT_NAME_IN_TEXT = new RegExp(['rocket', 'flare'].join(''), 'i')

/**
 * What is wrong with the tools every installed plugin declares, across all of them at once:
 * a name outside {@link TOOL_NAME_RE} or one of {@link CORE_TOOL_NAMES} or another plugin's
 * (`fail`), and the product's own name in a title or description (`warn` — a client shows that
 * text under the DEPLOYMENT's name, never the kit's).
 */
export function toolProblems(declarations) {
  const out = []
  const owners = new Map(CORE_TOOL_NAMES.map(n => [n, 'core']))
  for (const { pluginId, file, tools } of declarations) {
    for (const t of tools) {
      if (t.name !== null && !TOOL_NAME_RE.test(t.name)) {
        out.push({
          severity: 'fail',
          pluginId,
          file,
          tool: t.name,
          kind: 'name',
          problem: `declares the tool "${t.name}", whose name is not 1–64 of A–Z a–z 0–9 _ -`,
          fix: `rename it snake_case, prefixed with the plugin's namespace (e.g. "${pluginId.split('-')[0]}_${t.name.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 40)}") — chat models and MCP clients both refuse other names`,
        })
      } else if (t.name !== null && owners.has(t.name) && owners.get(t.name) !== pluginId) {
        const owner = owners.get(t.name)
        out.push({
          severity: 'fail',
          pluginId,
          file,
          tool: t.name,
          kind: 'clash',
          others: owner === 'core' ? [] : [owner],
          problem: `declares the tool "${t.name}", which ${owner === 'core' ? 'is a core tool' : `'${owner}' also declares`}`,
          fix: `rename it with the plugin's namespace ("${pluginId.split('-')[0]}_…") — the tool builder keeps the first and leaves this one out`,
        })
      } else if (t.name !== null && !owners.has(t.name)) {
        owners.set(t.name, pluginId)
      }
      for (const [field, value] of [
        ['title', t.title],
        ['description', t.description],
      ]) {
        if (value && KIT_NAME_IN_TEXT.test(value)) {
          out.push({
            severity: 'warn',
            pluginId,
            file,
            tool: t.name ?? '?',
            kind: `brand-${field}`,
            problem: `names the kit in the ${field} of the tool "${t.name ?? '?'}"`,
            fix: 'a client shows tool text under the deployment\'s own name — say "this workspace" or "the organisation" instead',
          })
        }
      }
    }
  }
  return out
}

/**
 * Where an install's `subdir` comes from, in precedence order: the flag somebody typed, then the
 * manifest, then where the source was opened.
 *
 * **`||` and not `??`, and that is the whole function.** Nullish-coalescing falls through only on
 * `null`/`undefined`, so a manifest shipping `"subdir": ""` — which every root-level plugin does —
 * BEAT an explicit `--subdir`, and the surface was recorded as root-relative. Nothing fails at
 * install; it fails at the next `pnpm plugin upgrade`, which diffs and applies against that path
 * and finds the plugin nowhere. Hit for real installing from a monorepo.
 */
export function resolveSubdir({ flag = null, manifest = null, source = null } = {}) {
  const trim = v => (typeof v === 'string' ? v.replace(/^\/+|\/+$/g, '') : '')
  return trim(flag) || trim(manifest) || trim(source) || ''
}

/** The range a package is pinned at in a host `package.json`, either section, or null. */
const rangeIn = (json, name) => json?.dependencies?.[name] ?? json?.devDependencies?.[name] ?? null

// ---------------------------------------------------------------- semver ranges (subset only)

const VERSION = /^v?(\d+|[xX*])(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?$/
const wild = p => p === undefined || /^[xX*]$/.test(p)
const cmpV = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]
/** The version a partial `x.y` / `x` ends just below. */
const bumpPartial = parts =>
  wild(parts[1]) ? [+parts[0] + 1, 0, 0] : [+parts[0], +parts[1] + 1, 0]

/** One comparator applied to the interval being narrowed; false for one this does not model. */
function applyComparator(iv, op, parts) {
  const raise = (v, inc) => {
    const c = cmpV(v, iv.lo)
    if (c > 0 || (c === 0 && !inc)) Object.assign(iv, { lo: v, loInc: inc })
  }
  const lower = (v, inc) => {
    const c = iv.hi === null ? -1 : cmpV(v, iv.hi)
    if (c < 0 || (c === 0 && !inc)) Object.assign(iv, { hi: v, hiInc: inc })
  }
  if (wild(parts[0])) return op !== '<' && op !== '>' // `*`, `x`, `>=*`: no bound at all
  const firstWild = parts.findIndex(wild)
  const exact = firstWild === -1
  const base = parts.map(p => (wild(p) ? 0 : +p))
  const [maj, min, pat] = base
  if (op === '^') {
    raise(base, true)
    if (maj > 0 || firstWild === 1) lower([maj + 1, 0, 0], false)
    else if (min > 0 || firstWild === 2) lower([0, min + 1, 0], false)
    else lower([0, 0, pat + 1], false)
  } else if (op === '~') {
    raise(base, true)
    lower(firstWild === 1 ? [maj + 1, 0, 0] : [maj, min + 1, 0], false)
  } else if (op === '' || op === '=') {
    raise(base, true)
    if (exact) lower(base, true)
    else lower(bumpPartial(parts), false)
  } else if (op === '>=') raise(base, true)
  else if (op === '>') {
    if (exact) raise(base, false)
    else raise(bumpPartial(parts), true)
  } else if (op === '<') lower(base, false)
  else if (exact)
    lower(base, true) // `<=`
  else lower(bumpPartial(parts), false)
  return true
}

/**
 * One npm comparator set (`^1.2.3`, `~1.2`, `1.x`, `>=1.2.3 <2`, `1.2.3`, `*`) as an interval
 * `{ lo, loInc, hi, hiInc }` (`hi: null` is unbounded), or null for anything this does not model
 * — a prerelease, a hyphen range, a dist-tag, `workspace:`, `npm:`, a URL. Null makes the caller
 * fall back to string equality, so an unmodelled range can only ever be judged MORE strictly.
 */
function intervalOf(set) {
  const iv = { lo: [0, 0, 0], loInc: true, hi: null, hiInc: false }
  const tokens = set
    .trim()
    .replace(/(>=|<=|>|<|=|\^|~)\s+/g, '$1')
    .split(/\s+/)
    .filter(Boolean)
  for (const token of tokens) {
    const [, op = '', rest] = /^(>=|<=|>|<|=|\^|~)?(.*)$/.exec(token)
    const m = VERSION.exec(rest)
    if (!m || !applyComparator(iv, op, [m[1], m[2], m[3]])) return null
  }
  return iv
}

/** Every version `inner` admits, `outer` admits too. */
function intervalWithin(inner, outer) {
  const lo = cmpV(inner.lo, outer.lo)
  if (lo < 0 || (lo === 0 && inner.loInc && !outer.loInc)) return false
  if (outer.hi === null) return true
  if (inner.hi === null) return false
  const hi = cmpV(inner.hi, outer.hi)
  return hi < 0 || (hi === 0 && !(inner.hiInc && !outer.hiInc))
}

/**
 * Whether the host's range `have` admits only versions the plugin's declared `range` admits too —
 * `^2.3.0` within `^2.2.4`, `2.2.5` within `^2.2.4`, but not `^3.0.0`, `*` or `>=2.2.4`.
 *
 * **This is what "the host has the dependency at a range the plugin can live with" means**, and
 * string equality was a stand-in for it that broke the day an upstream released: `pnpm add
 * name@^2.2.4` saves the RESOLVED version behind the save-prefix (`^2.3.0`), so every install of a
 * plugin whose dependency had published a minor since the plugin's release failed its own audit
 * (kit CI, 2026-10-05, react-grid-layout 2.3.0). A NARROWER range is also exactly what an operator
 * pinning a package themselves writes, which `package.json` being `manual` entitles them to. A
 * wider or disjoint one stays a failure: that is the host admitting a version the plugin never
 * claimed to work with.
 *
 * Zero dependencies, so a deliberately small model: comparator sets joined by `||` (each inner set
 * must fit inside one outer set), with prereleases and anything exotic judged by string equality.
 */
export function rangeWithin(have, range) {
  if (typeof have !== 'string' || typeof range !== 'string') return false
  if (have.trim() === range.trim()) return true
  const outer = range.split('||').map(intervalOf)
  const inner = have.split('||').map(intervalOf)
  if (outer.includes(null) || inner.includes(null)) return false
  return inner.every(i => outer.some(o => intervalWithin(i, o)))
}

/**
 * Per host package, the declared dependencies an install still has to add — the ones the host
 * lacks, or holds at a range outside the declared one. A dependency the host already holds inside
 * the declared range is left alone: re-adding it would only let `pnpm add` widen an operator's
 * pin back out, or move it to whatever happened to be newest that minute.
 */
export function dependenciesToInstall(manifest, packageJsons = {}) {
  const out = {}
  for (const [pkg, deps] of Object.entries(manifest?.dependencies ?? {})) {
    const want = Object.entries(deps ?? {}).filter(([name, range]) => {
      const have = rangeIn(packageJsons[pkg], name)
      return have === null || !rangeWithin(have, range)
    })
    if (want.length > 0) out[pkg] = Object.fromEntries(want)
  }
  return out
}

/**
 * A host `package.json`'s text with each named dependency set to the range given, in whichever
 * section holds it; the text unchanged when every range already matches (or the name is absent).
 *
 * **Why it exists: `pnpm add name@^2.2.4` does not write `^2.2.4`.** It writes the version it
 * resolved behind the save-prefix — `^2.3.0` the day 2.3.0 is published — and no pnpm 10 flag
 * keeps a spec verbatim (`--save-prefix` only swaps the prefix, `--save-exact` drops it). So the
 * install writes the DECLARED range back here and runs `pnpm install` to re-key the lockfile, which
 * keeps the resolved version and records the declared specifier: the diff a reviewer reads is what
 * the plugin asked for, not what the registry looked like at that minute.
 */
export function pinDeclaredRanges(source, ranges = {}) {
  const json = JSON.parse(source)
  let changed = false
  for (const [name, range] of Object.entries(ranges)) {
    const section = ['dependencies', 'devDependencies'].find(s => json[s]?.[name] !== undefined)
    if (!section || json[section][name] === range) continue
    json[section][name] = range
    changed = true
  }
  if (!changed) return source
  const indent = /^[ \t]+(?=")/m.exec(source)?.[0] ?? '  '
  return `${JSON.stringify(json, null, indent)}${source.endsWith('\n') ? '\n' : ''}`
}

/**
 * Declared dependencies that are not in the host package's `package.json`, or are at a range that
 * is not inside the declared one (`rangeWithin`).
 *
 * **Nothing checked this, and both halves fail silently.** `plugin add --apply` really runs
 * `pnpm --dir <pkg> add <name>@<range>`, so a plugin whose install failed part-way — or whose
 * dependency was dropped later by `remove`, which deliberately only PRINTS `pnpm remove` — reports
 * as perfectly healthy while its imports cannot resolve. `have: null` is the missing case and is a
 * failure; a range outside the declared one is reported separately, because the host's
 * `package.json` is listed under `manual` in `.rocketflare.json` and an operator is entitled to
 * have pinned it themselves — which is also why a NARROWER range (an operator's pin, or the
 * `^<resolved>` a `pnpm add` used to leave behind) passes.
 */
export function missingDependencies(manifest, packageJsons = {}) {
  const out = []
  for (const [pkg, deps] of Object.entries(manifest?.dependencies ?? {})) {
    for (const [name, range] of Object.entries(deps ?? {})) {
      const have = rangeIn(packageJsons[pkg], name)
      if (have === null) out.push({ pkg, name, range, have: null })
      // Inside the declared range is satisfied — `rangeWithin` says why equality was wrong.
      else if (!rangeWithin(have, range)) out.push({ pkg, name, range, have })
    }
  }
  return out
}

/**
 * A dependency this plugin wants at a range the host, or another installed plugin, already has
 * pinned differently.
 *
 * **`pnpm add` silently overwrites the range in the host's `package.json`**, so two plugins wanting
 * different majors of one package is last-install-wins with nothing said — at the exact moment
 * somebody is being asked to approve an install that carries full Worker and database access. And
 * `package.json` is `manual` in `.rocketflare.json`, so no kit upgrade ever reconciles it for
 * anyone afterwards.
 *
 * It WARNS rather than refusing, and the reason is not timidity: a clash is very often the intended
 * change — a plugin that legitimately needs a newer major of a shared package is how a dependency
 * moves forward at all — so refusing would make an ordinary upgrade impossible without editing
 * somebody else's manifest. What it must not be is quiet, so it is surfaced as a **human** step,
 * where the taxonomy already makes a decision structurally unmissable rather than a sentence in a
 * paragraph.
 */
export function dependencyClashes(manifest, { packageJsons = {}, installed = [] } = {}) {
  const out = []
  for (const [pkg, deps] of Object.entries(manifest?.dependencies ?? {})) {
    for (const [name, range] of Object.entries(deps ?? {})) {
      const hostRange = rangeIn(packageJsons[pkg], name)
      // A host range inside the declared one is not a clash: the install leaves it alone.
      if (hostRange && !rangeWithin(hostRange, range)) {
        out.push({ pkg, name, range, holder: `${pkg}/package.json`, theirs: hostRange })
      }
      for (const other of installed) {
        if (other.id === manifest.id) continue
        const theirs = other.dependencies?.[pkg]?.[name]
        if (theirs && theirs !== range) {
          out.push({ pkg, name, range, holder: `the '${other.id}' plugin`, theirs })
        }
      }
    }
  }
  return out
}

/** One clash as the sentence both the plan and `--json` show. */
export const describeClash = c =>
  `${c.pkg}: ${c.name} — this plugin wants ${c.range}, ${c.holder} has ${c.theirs}`

// ---------------------------------------------------------------- dependencies across an upgrade

/**
 * What `plugin upgrade` does to the host's dependencies, from the plugin's declared dependencies at
 * the version installed (`before`) and the one being installed (`after`). Pure: the host's
 * `package.json`s and every OTHER installed plugin's declarations are passed in.
 *
 * **`upgrade` never touched dependencies before**, so a release that added one, moved its range
 * (`^2.2.4` → `^3.0.0`) or dropped one left the host failing `plugin check` until somebody edited
 * `package.json` by hand. The rules, per `(package dir, name)` whose declaration changed — an
 * unchanged declaration is not this function's business (`plugin check` audits it):
 *
 * - **added / changed** → `install`, unless the host already holds a range inside the new one
 *   (`none`), exactly as `plugin add` decides (`dependenciesToInstall`).
 * - **removed** → `remove` only when no other installed plugin declares it AND the host holds
 *   exactly the range this plugin declared — so it was the plugin's. Anything else is `keep` with
 *   the reason: another plugin's, or a range the operator or the kit chose. Not in the host: `none`.
 * - **a clash**: an `install` whose range would sit OUTSIDE what another installed plugin declares
 *   (`rangeWithin`) — writing it would fail that plugin's `plugin check`, so `upgrade` refuses.
 */
export function dependencyDelta(
  before,
  after,
  { packageJsons = {}, installed = [], addedByPlugins = null } = {}
) {
  const id = after?.id ?? before?.id ?? null
  const peers = installed.filter(p => p?.id && p.id !== id)
  const declared = m => m?.dependencies ?? {}
  const pkgs = [...new Set([...Object.keys(declared(before)), ...Object.keys(declared(after))])]
  const changes = []
  const install = {}
  const remove = {}
  const clashes = []
  for (const pkg of pkgs.sort()) {
    const was = declared(before)[pkg] ?? {}
    const now = declared(after)[pkg] ?? {}
    const names = [...new Set([...Object.keys(was), ...Object.keys(now)])].sort()
    for (const name of names) {
      const from = was[name] ?? null
      const to = now[name] ?? null
      if (from === to) continue
      const have = rangeIn(packageJsons[pkg], name)
      const holders = peers
        .map(p => ({ id: p.id, range: p.dependencies?.[pkg]?.[name] ?? null }))
        .filter(p => p.range !== null)
      const change = from === null ? 'added' : to === null ? 'removed' : 'changed'
      let action
      let reason = null
      if (to !== null) {
        if (have !== null && rangeWithin(have, to)) {
          action = 'none'
          reason = `${pkg}/package.json already holds ${have}`
        } else {
          action = 'install'
          if (have !== null) reason = `replaces the ${have} in ${pkg}/package.json`
          for (const h of holders) {
            if (!rangeWithin(to, h.range)) {
              clashes.push({
                pkg,
                name,
                range: to,
                holder: `the '${h.id}' plugin`,
                theirs: h.range,
              })
            }
          }
          install[pkg] = { ...install[pkg], [name]: to }
        }
      } else if (holders.length > 0) {
        action = 'keep'
        reason = `also declared by ${holders.map(h => `the '${h.id}' plugin`).join(', ')}`
      } else if (have === null) {
        action = 'none'
        reason = `not in ${pkg}/package.json`
      } else if (have.trim() !== from.trim()) {
        action = 'keep'
        reason = `${pkg}/package.json pins ${have}, not the ${from} ${id ?? 'the plugin'} declared — not the plugin's to remove`
      } else if (!addedByPlugins) {
        action = 'keep'
        reason = `no record of who added it (installed before the kit kept one) — remove it yourself if nothing imports it`
      } else if (!(addedByPlugins[pkg] ?? []).includes(name)) {
        action = 'keep'
        reason = `${pkg}/package.json declared it before a plugin did — not the plugin's to remove`
      } else {
        action = 'remove'
        remove[pkg] = [...(remove[pkg] ?? []), name]
      }
      changes.push({ pkg, name, change, from, to, have, action, reason })
    }
  }
  return { changes, install, remove, clashes }
}

/**
 * The `addedDependencies` record after an upgrade's delta is applied: what it installed into a host
 * that did not declare the package at all joins the record, what it removed leaves it. A package a
 * release stops declaring stays recorded while it is kept (another plugin still declares it), so
 * the LAST plugin to drop it can still remove it. Empty lists are dropped; never null.
 */
export function nextAddedDependencies(record, delta) {
  const out = Object.fromEntries(
    Object.entries(record ?? {}).map(([pkg, names]) => [pkg, [...(names ?? [])]])
  )
  for (const c of delta?.changes ?? []) {
    const names = out[c.pkg] ?? []
    if (c.action === 'install' && c.have === null && !names.includes(c.name)) names.push(c.name)
    out[c.pkg] = c.action === 'remove' ? names.filter(n => n !== c.name) : names
  }
  return Object.fromEntries(
    Object.entries(out)
      .filter(([, names]) => names.length > 0)
      .map(([pkg, names]) => [pkg, [...names].sort()])
      .sort(([a], [b]) => a.localeCompare(b))
  )
}

/**
 * Per host package, the names an install is about to bring in that the host does not declare at
 * all (`install` is `dependenciesToInstall`'s answer) — the record `buildPluginSurface` keeps. A
 * name the host already holds, at any range, was the host's first and stays the host's.
 */
export function newlyAddedDependencies(install = {}, packageJsons = {}) {
  const out = {}
  for (const [pkg, deps] of Object.entries(install)) {
    const names = Object.keys(deps ?? {})
      .filter(name => rangeIn(packageJsons[pkg], name) === null)
      .sort()
    if (names.length > 0) out[pkg] = names
  }
  return out
}

/**
 * Who brought each package in, for `dependencyDelta`'s `addedByPlugins`: the union of every plugin
 * surface's `addedDependencies`, so a package one plugin added and another later stopped needing is
 * still known to be a plugin's. `null` when the plugin being upgraded has no record at all — it was
 * installed before records were kept, so nothing can be said about its packages and none is removed.
 */
export function addedByPlugins(surfaces = [], id) {
  const self = surfaces.find(s => s?.id === id)
  if (!self?.addedDependencies) return null
  const out = {}
  for (const s of surfaces) {
    for (const [pkg, names] of Object.entries(s?.addedDependencies ?? {})) {
      out[pkg] = [...new Set([...(out[pkg] ?? []), ...(names ?? [])])].sort()
    }
  }
  return out
}

const DELTA_MARK = { added: '+', changed: '~', removed: '-' }
const DELTA_ACTION = {
  install: 'install',
  none: 'nothing to do',
  remove: 'remove',
  keep: 'keep',
}

/** A dependency delta as the plan's `Dependencies` block. */
export function renderDependencyDelta(delta) {
  const changes = delta?.changes ?? []
  if (changes.length === 0) return ['Dependencies  unchanged']
  const lines = ['Dependencies']
  for (const c of changes) {
    const range = c.change === 'changed' ? `${c.from} → ${c.to}` : (c.to ?? c.from)
    lines.push(
      `  ${DELTA_MARK[c.change]} ${c.pkg}  ${c.name} ${range}  — ${DELTA_ACTION[c.action]}` +
        (c.reason ? ` (${c.reason})` : '')
    )
  }
  return lines
}

/** A host `package.json`'s text without the named dependencies (either section); unchanged if absent. */
export function withoutDependencies(source, names = []) {
  const json = JSON.parse(source)
  let changed = false
  for (const name of names) {
    for (const section of ['dependencies', 'devDependencies']) {
      if (json[section]?.[name] === undefined) continue
      delete json[section][name]
      changed = true
    }
  }
  if (!changed) return source
  const indent = /^[ \t]+(?=")/m.exec(source)?.[0] ?? '  '
  return `${JSON.stringify(json, null, indent)}${source.endsWith('\n') ? '\n' : ''}`
}

// ---------------------------------------------------------------- events (D42)

/** The rule `eventNameProblem` in `@rocketflare/shared/plugins` applies; kept in step by a test. */
export const EVENT_NAME_RE = /^[a-z][a-z0-9-]*(\.[a-z0-9][a-z0-9_-]*)+$/

/** `null` when `name` is an event `pluginId` may declare, else why not. Mirrors the shared rule. */
export function eventNameProblem(pluginId, name) {
  if (typeof name !== 'string' || name === '') return 'an empty event name'
  if (name.startsWith('kit.')) return `'${name}', which is in the core kit. namespace`
  if (!name.startsWith(`${pluginId}.`)) return `'${name}', which does not start with '${pluginId}.'`
  if (!EVENT_NAME_RE.test(name)) {
    return `'${name}', which is not lower-case dot-separated segments after '${pluginId}.'`
  }
  return null
}

/**
 * Events two installed plugins both declare — impossible while every name carries its plugin's id,
 * and checked anyway, because a manifest the name rule refused is still on disk: the second
 * declaration would be silently ignored by the host (the first wins), so its emits would validate
 * against the OTHER plugin's schema. One entry per plugin involved, like `tableClashes`.
 */
export function eventClashes(manifests = []) {
  const holders = new Map()
  for (const m of manifests) {
    if (!m?.id) continue
    for (const name of Array.isArray(m.events) ? m.events : []) {
      if (typeof name !== 'string' || name.trim() === '') continue
      const ids = holders.get(name) ?? []
      if (!ids.includes(m.id)) ids.push(m.id)
      holders.set(name, ids)
    }
  }
  const out = []
  for (const [event, ids] of [...holders].sort(([a], [b]) => a.localeCompare(b))) {
    if (ids.length < 2) continue
    for (const id of [...ids].sort()) {
      out.push({ event, id, others: ids.filter(other => other !== id).sort() })
    }
  }
  return out
}

/**
 * The manifest's `events` that the plugin's shared entry never NAMES — read from comment-free
 * source, as a quoted literal. A manifest is what `check` can read without evaluating TypeScript;
 * this keeps it honest about the code. The other direction (an event the shared entry declares and
 * the manifest omits) is `tests/config/plugins.test.ts`'s, which evaluates the barrel.
 */
export function undeclaredManifestEvents(events = [], sharedSource = '') {
  const code = stripComments(sharedSource)
  return events.filter(
    name =>
      typeof name === 'string' &&
      !code.includes(`'${name}'`) &&
      !code.includes(`"${name}"`) &&
      !code.includes(`\`${name}\``)
  )
}

/**
 * Tables that two installed plugins both declare.
 *
 * **This is the only part of the table-naming rule that is mechanical, and it is the only part that
 * has to be.** The prefix convention — every table starting with the first hyphen-separated segment
 * of the plugin's id — is a convention a human picks: nothing anywhere derives a table name from an
 * id or an id from a table name, so there is no key to check a shape against. What CAN be checked,
 * and what actually breaks a host, is two plugins claiming one name.
 *
 * **Nothing else sees it.** `db/schema/index.ts` answers TS2308 for a duplicated EXPORT NAME, which
 * is a different fault: two plugins spelling `pgTable('orders', …)` under the symbols `orders` and
 * `orderRows` compile cleanly, and then drizzle-kit emits DDL for one name twice, `rls-coverage`
 * reads one policy as covering both, and `pnpm plugin remove` takes the other plugin's table with
 * it — `archiveSql` and the generated `DROP TABLE` both name the table verbatim, so neither can
 * tell whose it is.
 *
 * It fails whoever is installed, and it always did: the audit's old two tiers asked "can a plugin
 * released before this rule existed retroactively satisfy it", and neither plugin here is
 * non-compliant on its own. The fault is in the COMBINATION, and the host cannot run it either way.
 *
 * One entry per plugin involved, so every finding is filed against a manifest somebody can edit.
 */
export function tableClashes(manifests = []) {
  const holders = new Map()
  for (const m of manifests) {
    if (!m?.id) continue
    for (const table of m.schema?.tables ?? []) {
      if (typeof table !== 'string' || table.trim() === '') continue
      const ids = holders.get(table) ?? []
      if (!ids.includes(m.id)) ids.push(m.id)
      holders.set(table, ids)
    }
  }
  const out = []
  for (const [table, ids] of [...holders].sort(([a], [b]) => a.localeCompare(b))) {
    if (ids.length < 2) continue
    for (const id of [...ids].sort()) {
      out.push({ table, id, others: ids.filter(other => other !== id).sort() })
    }
  }
  return out
}
