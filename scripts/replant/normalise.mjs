/**
 * The drift normaliser, reborn from 0.52.3's `scripts/upgrade-drift.mjs` as a library: a kit file
 * at a copy's pin is put into the copy's names with the PIN's own rename library, and both it and
 * the copy's file go through one Biome before they are compared. So a file the copy never touched
 * compares equal despite the rename (a shorter app name re-wraps a line, a different scope re-sorts
 * the imports), and what is left is the copy's own edit.
 *
 * Three pieces:
 * - `loadPinRename(kitDir, pin)`: the pin's `scripts/lib/` read out of the kit's git
 *   (`git archive`, into a temporary directory OUTSIDE every checkout) and imported. The rename
 *   rules are the ones the copy was renamed and upgraded with, never today's.
 * - `pinTranslator(lib, names, context)`: a kit file's text as the pin's rename would leave it:
 *   the token pass (`applyReplacements`, or `renameKitManifest` for the Launch manifest), the
 *   kit-only wiring stripped from the package files and the settings hooks, the root version
 *   restarted, and the API-key handle lengths set for the app's prefix. Every step is the pin
 *   library's own function, used only when the pin has it.
 * - `createFormatter({ biome, config })`: many texts through one Biome run (`check --write` over a
 *   temporary tree), with the workbench's formatter settings and the linter off, the same for
 *   both sides, so the copy's own Biome version never matters.
 *
 * Kit repository only (`kitOnly`).
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

/** What Biome formats; a file of any other kind is compared as written. */
export const FORMATTED_FILE_RE = /\.(?:[cm]?[jt]sx?|mts|cts|jsonc?|css)$/

/** The two files whose API-key handle lengths the pin's rename sets (0.15 to 0.52 paths). */
export const HANDLE_FILES = Object.freeze({
  hash: 'apps/web/src/api/utils/core/hash.ts',
  cli: 'apps/cli/src/config.ts',
})

/** The package files and the settings file the pin's rename strips the kit-only wiring from. */
export const WIRED_PACKAGE_FILES = Object.freeze(['package.json', 'apps/web/package.json'])
export const SETTINGS_FILE = '.claude/settings.json'
export const LAUNCH_MANIFEST = 'launch.kit.json'

/**
 * The pin's rename library, `{ rename, upgrade, dir, cleanup }`: `rename` is the pin's
 * `rename-lib.mjs`, `upgrade` its `upgrade-lib.mjs` or null. Throws when the pin has no rename
 * library (every release from 0.15.0 has one).
 */
export async function loadPinRename(kitDir, pin) {
  const dir = mkdtempSync(path.join(tmpdir(), 'replant-pin-lib-'))
  try {
    const tar = path.join(dir, 'lib.tar')
    const r = spawnSync('git', ['-C', kitDir, 'archive', '-o', tar, pin, 'scripts/lib'], {
      encoding: 'utf8',
      env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
    })
    if (r.status !== 0) throw new Error(`the kit has no scripts/lib/ at ${pin}: ${r.stderr.trim()}`)
    const x = spawnSync('tar', ['-xf', tar, '-C', dir], { encoding: 'utf8' })
    if (x.status !== 0) throw new Error(`could not unpack the pin's scripts/lib/: ${x.stderr}`)
    const lib = path.join(dir, 'scripts', 'lib')
    let rename
    try {
      rename = await import(pathToFileURL(path.join(lib, 'rename-lib.mjs')).href)
    } catch (e) {
      throw new Error(`the pin ${pin} has no usable rename library: ${e.message}`)
    }
    let upgrade = null
    try {
      upgrade = await import(pathToFileURL(path.join(lib, 'upgrade-lib.mjs')).href)
    } catch {
      upgrade = null
    }
    return { rename, upgrade, dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
  } catch (e) {
    rmSync(dir, { recursive: true, force: true })
    throw e
  }
}

/**
 * A kit file's text as the pin's rename leaves it in the copy, `(rel, text) → text`.
 * `context.kitOnly` is the pin's kit-only glob list and `context.kitVersion` the version the pin's
 * root `package.json` carries. A path the pin's rename excludes comes back unchanged.
 */
export function pinTranslator(lib, names, { kitOnly = [], kitVersion = null } = {}) {
  const { rename, upgrade } = lib
  const tokens = (rel, text) =>
    rel === LAUNCH_MANIFEST && typeof rename.renameKitManifest === 'function'
      ? rename.renameKitManifest(text, names).text
      : rename.applyReplacements(text, names).text
  return (rel, text) => {
    if (rename.isExcluded(rel)) return text
    let out = tokens(rel, text)
    if (WIRED_PACKAGE_FILES.includes(rel) && upgrade?.stripKitOnlyWiring) {
      try {
        out = upgrade.stripKitOnlyWiring(out, kitOnly).text
      } catch {
        // Not JSON: compared as translated.
      }
    }
    if (rel === 'package.json' && typeof rename.restartAppVersion === 'function') {
      try {
        out = rename.restartAppVersion(out, kitVersion)?.packageJson ?? out
      } catch {
        // Not JSON: compared as translated.
      }
    }
    if (rel === SETTINGS_FILE && upgrade?.stripKitOnlyHooks) {
      try {
        out = upgrade.stripKitOnlyHooks(out, kitOnly).text
      } catch {
        // Not JSON: compared as translated.
      }
    }
    if ((rel === HANDLE_FILES.hash || rel === HANDLE_FILES.cli) && rename.prefixGuard) {
      out = handleLengths(rename, names, rel, out)
    }
    return out
  }
}

/** The rename's row (a): the handle-length constants set for the app's key prefix. */
function handleLengths(rename, names, rel, text) {
  const isHash = rel === HANDLE_FILES.hash
  const constant = isHash ? 'API_KEY_PREFIX_LENGTH' : 'REDACTED_KEY_CHARS'
  const current = rename.readIntConstant(text, constant)
  if (current === null) return text
  const guard = rename.prefixGuard(
    names,
    isHash ? { apiKeyPrefixLength: current } : { redactedKeyChars: current }
  )
  const want = isHash ? guard.apiKeyPrefixLength : guard.redactedKeyChars
  if (!want.change) return text
  const margin = isHash ? rename.API_KEY_HANDLE_MARGIN : rename.REDACTED_KEY_MARGIN
  const out = rename.rewriteIntConstant(text, constant, want.required, guard.prefix, margin)
  return isHash ? out : rename.rewritePrefixComments(out, guard.prefix, margin)
}

/**
 * The Biome configuration the normaliser uses for both sides: the workbench's own formatter,
 * language and assist settings (the import order), with the linter, the VCS integration and every
 * file filter off, so each text handed to it is formatted whatever its path.
 */
export function normaliserConfig(workbenchConfig) {
  const keep = ['formatter', 'javascript', 'json', 'css', 'assist']
  const out = {}
  for (const k of keep) if (workbenchConfig?.[k] !== undefined) out[k] = workbenchConfig[k]
  out.linter = { enabled: false }
  out.vcs = { enabled: false }
  out.files = { maxSize: 16 * 1024 * 1024 }
  return out
}

/**
 * Many texts through one Biome run. `formatAll(entries)` takes `{ key, rel, text }` and answers
 * key → formatted text; a text Biome cannot parse, or one it does not format, comes back as it
 * was. Every run writes only under a fresh temporary directory, removed after.
 */
export function createFormatter({ biome, config }) {
  return {
    formatAll(entries) {
      const out = new Map()
      const todo = entries.filter(e => {
        if (typeof e.text !== 'string' || !FORMATTED_FILE_RE.test(e.rel)) {
          out.set(e.key, e.text)
          return false
        }
        return true
      })
      if (todo.length === 0) return out
      const dir = mkdtempSync(path.join(tmpdir(), 'replant-format-'))
      try {
        writeFileSync(path.join(dir, 'biome.json'), JSON.stringify(config))
        const placed = todo.map((e, i) => {
          // One folder per entry keeps every file's own name (and so its language) and keeps two
          // entries for one path apart.
          // A file named like Biome's own configuration would be read as a nested one: renamed,
          // keeping its language.
          const base = path.posix.basename(e.rel).replace(/^biome(\.jsonc?)$/, 'config$1')
          const rel = path.posix.join('t', String(i), base)
          mkdirSync(path.join(dir, path.dirname(rel)), { recursive: true })
          writeFileSync(path.join(dir, rel), e.text)
          return { ...e, file: path.join(dir, rel) }
        })
        spawnSync(
          biome,
          [
            'check',
            '--write',
            `--config-path=${dir}`,
            '--no-errors-on-unmatched',
            '--max-diagnostics=0',
            '--log-level=none',
            't',
          ],
          { cwd: dir, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }
        )
        for (const e of placed) {
          let text = e.text
          try {
            text = readFileSync(e.file, 'utf8')
          } catch {
            text = e.text
          }
          // An empty answer to a non-empty file is Biome declining, never the formatted form.
          out.set(e.key, text === '' && e.text !== '' ? e.text : text)
        }
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
      return out
    },
  }
}

/** The loosest of the comparisons: no whitespace, no `;` or `,`, and `"` read as `'`. */
export function whitespaceFold(text) {
  return text.replace(/[\s;,]+/g, '').replaceAll('"', "'")
}
