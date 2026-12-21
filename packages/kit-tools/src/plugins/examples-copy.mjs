/**
 * Where the kit's worked examples sit in `packages/kit-examples`, where each part lands in an app,
 * and the import specifiers that cross from one part to another (issue #482). Data and two pure
 * lookups: `pnpm examples add` copies by these, and `apps/web/tests/kit-only/examples-imports.test.ts`
 * holds every import in the package to them.
 *
 * An example's id is the app domain's id, unchanged by the copy. Inside one root a file imports
 * relatively; across roots, or another example, only through `EXAMPLE_SPECIFIER_TABLE`, which the
 * copy rewrites to the app's spelling. Everything else an example imports is a kit public subpath.
 */

/** The package's folder and name. */
export const EXAMPLES_DIR = 'packages/kit-examples'
export const EXAMPLES_PACKAGE = '@rocketflare/kit-examples'

/**
 * Each root of an example in the package (under `EXAMPLES_DIR`) and the app root it is copied to,
 * `<id>` standing for the example's id. A file sits in exactly one. An example's eval suites,
 * datasets and baselines (`evals/`) land in the app's eval package as they are laid out under it
 * (`suites/`, `datasets/`, `baselines/`), so their names carry the id: `pnpm eval` runs them there,
 * and no kit test run collects them in the package.
 */
export const EXAMPLE_ROOTS = Object.freeze([
  Object.freeze({ root: 'web', from: 'src/<id>/web/', to: 'apps/web/src/<id>/' }),
  Object.freeze({ root: 'shared', from: 'src/<id>/shared/', to: 'packages/shared/src/<id>/' }),
  Object.freeze({ root: 'cli', from: 'src/<id>/cli/', to: 'apps/cli/src/<id>/' }),
  Object.freeze({ root: 'evals', from: 'src/<id>/evals/', to: 'apps/evals/' }),
  Object.freeze({ root: 'tests', from: 'tests/<id>/', to: 'apps/web/tests/<id>/' }),
])

/**
 * The specifiers that cross roots, as the package spells them and as the app does. A package
 * subpath mirrors the root it names (`<id>/shared/…`, `<id>/web/…`), as every kit package's
 * subpath is its file's path under `src/` (an `index` dropped: `<id>/shared` is the shared root's
 * `index.ts`, which the app's contracts package names `@rocketflare/shared/<id>/index`). A `*` entry is a prefix: the rest carries over. `roots`
 * names the roots that may use an entry (every root when absent): code reaches another root only
 * through the contracts and the doors (`public.ts`, `ui/public.ts`), a test into its domain's own
 * modules too. Earlier entries win.
 */
export const EXAMPLE_SPECIFIER_TABLE = Object.freeze([
  Object.freeze({
    package: `${EXAMPLES_PACKAGE}/<id>/shared`,
    app: '@rocketflare/shared/<id>/index',
  }),
  Object.freeze({
    package: `${EXAMPLES_PACKAGE}/<id>/shared/*`,
    app: '@rocketflare/shared/<id>/*',
  }),
  Object.freeze({ package: `${EXAMPLES_PACKAGE}/<id>/web/public`, app: '@/<id>/public' }),
  Object.freeze({ package: `${EXAMPLES_PACKAGE}/<id>/web/ui/public`, app: '@/<id>/ui/public' }),
  Object.freeze({
    package: `${EXAMPLES_PACKAGE}/<id>/web/*`,
    app: '@/<id>/*',
    roots: Object.freeze(['tests']),
  }),
  Object.freeze({
    package: '@rocketflare/kit-testkit/*',
    app: '@testkit/*',
    roots: Object.freeze(['tests']),
  }),
])

const ID = '([a-z][a-z0-9-]*)'
const escapeRegExp = s => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')

/** A table entry's package spelling as a matcher: groups are the id (when it names one) and the rest. */
function matcher(pattern) {
  const [head, tail] = pattern.split('*')
  const body = escapeRegExp(head).replace('<id>', ID)
  return new RegExp(`^${body}${tail === undefined ? '' : `(.+)${escapeRegExp(tail)}`}$`)
}

/**
 * The example root `file` (relative to `EXAMPLES_DIR`) sits in, its id, and where it lands in an
 * app, or null when it is in none.
 * @param {string} file
 */
export function exampleRootOf(file) {
  for (const { root, from, to } of EXAMPLE_ROOTS) {
    const m = matcher(`${from}*`).exec(file)
    if (m) return { root, id: m[1], rest: m[2], destination: `${to.replace('<id>', m[1])}${m[2]}` }
  }
  return null
}

/**
 * The app's spelling of a table specifier used from `root`, or null when `specifier` is not one
 * (or not one that root may use).
 * @param {string} specifier
 * @param {string} root
 */
export function appSpecifierFor(specifier, root) {
  for (const entry of EXAMPLE_SPECIFIER_TABLE) {
    if (entry.roots && !entry.roots.includes(root)) continue
    const m = matcher(entry.package).exec(specifier)
    if (!m) continue
    const hasId = entry.package.includes('<id>')
    const id = hasId ? m[1] : null
    const rest = m[hasId ? 2 : 1]
    let out = id ? entry.app.replace('<id>', id) : entry.app
    if (rest !== undefined) out = out.replace('*', rest)
    return out
  }
  return null
}
