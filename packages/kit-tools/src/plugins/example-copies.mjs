/**
 * What `pnpm examples add` writes for one example (a surface with `copyFrom`): every file of the
 * example in `packages/kit-examples` (its `src/<id>/` roots and its `tests/<id>/`), each with the
 * app path it lands on (`exampleRootOf`, `./examples-copy.mjs`) and its text as the app spells it —
 * every specifier of `EXAMPLE_SPECIFIER_TABLE` rewritten (`appSpecifierFor`), relative ones left as
 * they are, and, in a renamed copy, translated with the rename's replacements as `kit:upgrade`
 * translates a kit file.
 *
 * `remove` reads the same answer to say which copied files the app has edited since (`isEdited`).
 * Pure apart from reading under the root it is handed.
 */
import fs from 'node:fs'
import path from 'node:path'
import { applyReplacements, requote, specifierLiterals } from '../repository/specifiers.mjs'
import { applyReplacements as translate } from '../setup/internal/rename-lib.mjs'
import { appSpecifierFor, EXAMPLES_DIR, EXAMPLES_PACKAGE, exampleRootOf } from './examples-copy.mjs'

/** Files whose specifiers the copy rewrites. */
const CODE = /\.(?:[cm]?[jt]sx?)$/
/** Directories never copied. */
const SKIP_DIRS = new Set(['node_modules', 'dist', '.turbo'])

/** The example id a surface copies: the last segment of its `copyFrom`. */
export const copiedIdOf = surface =>
  String(surface?.copyFrom ?? '')
    .replace(/\/+$/, '')
    .split('/')
    .pop() || null

/** Every file under `rel` (repo-relative), sorted; none when it is missing. */
function walk(root, rel) {
  const abs = path.join(root, rel)
  if (!fs.existsSync(abs)) return []
  const out = []
  for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
    const child = `${rel}/${entry.name}`
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) out.push(...walk(root, child))
    } else if (entry.isFile()) out.push(child)
  }
  return out.sort()
}

/** `text` of package file `file` (relative to `EXAMPLES_DIR`, in example root `root`) as the app spells it. */
export function rewriteForApp(file, text, root, names = null) {
  const problems = []
  let out = text
  if (CODE.test(file)) {
    const replacements = []
    for (const lit of specifierLiterals(file, text)) {
      const app = appSpecifierFor(lit.value, root)
      if (app) {
        replacements.push({
          start: lit.start,
          end: lit.end,
          text: requote(text.slice(lit.start, lit.end), app),
        })
      } else if (lit.value === EXAMPLES_PACKAGE || lit.value.startsWith(`${EXAMPLES_PACKAGE}/`)) {
        problems.push(
          `${EXAMPLES_DIR}/${file}: '${lit.value}' has no app spelling for a ${root} file`
        )
      }
    }
    out = applyReplacements(text, replacements)
  }
  if (names) out = translate(out, names).text
  return { text: out, problems }
}

/**
 * The copy of one example: `{ id, files: [{ from, to, root, text }], problems }` — `from` the package
 * file and `to` the app file (both repo-relative), `root` its example root (`EXAMPLE_ROOTS`), `text`
 * what is written. `problems`: nothing to
 * copy, a file in no example root, a package specifier with no app spelling.
 */
export function exampleCopy(root, surface, names = null) {
  const id = copiedIdOf(surface)
  const problems = []
  const files = []
  if (!id) return { id, files, problems: [`${surface?.id ?? '?'}: no copyFrom`] }
  const sources = [...walk(root, surface.copyFrom), ...walk(root, `${EXAMPLES_DIR}/tests/${id}`)]
  if (sources.length === 0) problems.push(`${surface.id}: nothing to copy at ${surface.copyFrom}`)
  for (const from of sources) {
    const inPackage = from.slice(EXAMPLES_DIR.length + 1)
    const at = exampleRootOf(inPackage)
    if (!at || at.id !== id) {
      problems.push(`${from} sits in no example root of ${id}, so add has nowhere to put it`)
      continue
    }
    const r = rewriteForApp(
      inPackage,
      fs.readFileSync(path.join(root, from), 'utf8'),
      at.root,
      names
    )
    problems.push(...r.problems)
    files.push({ from, to: at.destination, root: at.root, text: r.text })
  }
  return { id, files, problems }
}

/** Text compared without the layout Biome may change after the copy (wrapping, trailing commas). */
const layoutFree = s => s.replace(/,(\s*[}\])])/g, '$1').replace(/\s+/g, '')

/**
 * Does the app's `current` text differ from what the copy wrote (`copied`)? Not when only the
 * layout differs, nor when it equals `copied` as the app's Biome leaves it (`format`, which `add`
 * ran over every file it wrote: a rewritten specifier re-sorts the imports).
 */
export function isEdited(current, copied, format = s => s) {
  if (current === copied || layoutFree(current) === layoutFree(copied)) return false
  const formatted = format(copied)
  return current !== formatted && layoutFree(current) !== layoutFree(formatted)
}
