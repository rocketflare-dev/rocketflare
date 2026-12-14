/**
 * The replant's config carry: the configuration files the app extended (the inventory's `edited`
 * files whose area is config and whose 1.0 home is the scaffold), the tomls and
 * `.dev.vars.example` aside (their own seams).
 *
 * - A `package.json`: the dependencies and scripts the app ADDED go onto 1.0's file. A version the
 *   app changed, or anything it removed or changed outside those sections, is an item: 1.0 moved
 *   most dependencies into its packages, and its versions are the ones its tests ran on. Adding a
 *   dependency leaves the lockfile behind, so that is an item too (`pnpm install`, then commit
 *   `pnpm-lock.yaml`). A version item carries its facts (`dependency`): the loop closes one by
 *   rule when the app only moved a caret range within its major (`auto-close.mjs`).
 * - Any other config file: taken whole when the kit's side is unchanged from the pin to 1.0;
 *   otherwise a proposal (`git merge-file`, beside the state) and an item. Never merged in place.
 *   No item where nothing of the app's is left to carry: a JSON file whose only change is its
 *   `$schema` URL (it followed the installed tool's version; 1.0's lock pins its own), and the test
 *   compose file and `.env.test` when the app changed only their ports (the dev-vars seam carried
 *   those).
 *
 * Kit repository only.
 */
import path from 'node:path'
import { formatJson } from '../../packages/kit-tools/src/repository/json-format.mjs'
import { COMPOSE_TEST, ENV_TEST, onlyTestPorts } from './carry-dev-vars.mjs'
import { leftover, sameText, threeWay } from './carry-lib.mjs'

export const SECTIONS = Object.freeze([
  'dependencies',
  'devDependencies',
  'optionalDependencies',
  'peerDependencies',
  'scripts',
])

/**
 * Lint, format and type-check tools: their version decides what the gate's lint and typecheck
 * accept (a rule a suppression names, a check a newer release added), so a range below the app's
 * floor can fail the gate the app passed. Never kept below the app's floor by rule.
 */
export const LINT_TOOLS = Object.freeze([
  '@biomejs/biome',
  'typescript',
  'typescript6',
  '@typescript/native-preview',
  'typescript-eslint',
  'eslint',
  'prettier',
  'oxlint',
  'dprint',
  'stylelint',
])

/** Whether a dependency is a lint, format or type-check tool (`LINT_TOOLS`, or an `eslint-*` one). */
export function isLintTool(name) {
  return LINT_TOOLS.includes(name) || /^(@[^/]+\/)?eslint-(plugin|config)\b/.test(String(name))
}

/** A caret range's floor as `[major, minor, patch]`, or null for anything but a plain caret. */
function caretFloor(range) {
  const m = /^\^(\d+)(?:\.(\d+))?(?:\.(\d+))?$/.exec(String(range ?? '').trim())
  return m ? [Number(m[1]), Number(m[2] ?? 0), Number(m[3] ?? 0)] : null
}

/**
 * Whether range `ten`'s floor is below range `app`'s (both plain carets); false when either is
 * not one.
 */
export function floorBelow(ten, app) {
  const t = caretFloor(ten)
  const a = caretFloor(app)
  if (!t || !a) return false
  for (let i = 0; i < 3; i++) if (t[i] !== a[i]) return t[i] < a[i]
  return false
}

/**
 * The versions a pnpm lockfile (`pnpm-lock.yaml`, format 9) resolved for the importer `dir` (`.`
 * for the root): `{ name: version }`, empty when the text is not one. A version's peer suffix
 * (`(…)`) is dropped.
 */
export function lockedVersions(lockText, dir = '.') {
  const out = {}
  const lines = String(lockText ?? '').split(/\r?\n/)
  const start = lines.findIndex(l => l === `  ${dir}:` || l === `  '${dir}':`)
  if (start < 0) return out
  let name = null
  for (let i = start + 1; i < lines.length; i++) {
    const l = lines[i]
    if (/^ {0,2}\S/.test(l)) break
    const dep = /^ {6}'?([^':\s][^']*?)'?:\s*$/.exec(l)
    if (dep) {
      name = dep[1]
      continue
    }
    const v = /^ {8}version: (\S+)/.exec(l)
    if (v && name) {
      out[name] = v[1].replace(/\(.*$/, '')
      name = null
    }
  }
  return out
}

/**
 * The sentence a lint tool's version item adds when 1.0's range sits below the app's floor.
 * `locked`: the version the app's lockfile resolved, when known. A caret raised to the app's floor
 * takes the newest patch on `pnpm install` (2.6.10 for `^2.6.6`), whose lint can differ from the
 * app's (a suppression now unused), and so does a tilde: pin exactly the version the app ran.
 */
export function lintFloorNote(name, app, ten, locked = null) {
  if (!isLintTool(name) || !ten || !floorBelow(ten, app)) return null
  const pin = /^\d+\.\d+\.\d+$/.test(String(locked ?? '')) ? locked : app.replace(/^\^/, '')
  return `${name} is a lint/format tool and 1.x's ${ten} is below the app's floor ${app}: the app's suppressions or config may name what only ${app} knows, and the gate's lint fails at finish. Pin it to the version the app ran, exactly \`${pin}\`, not a range (a caret or a tilde): \`${app}\` takes the newest patch on \`pnpm install\` (a tilde would too), whose lint can differ (a suppression it no longer needs is an error). Then \`pnpm install\` and commit pnpm-lock.yaml, or remove what only the newer version knows. Its \`done\` lints the whole tree as the gate does`
}

const withNote = (title, note) => (note ? `${title}. ${note}` : title)

/** Handled by their own seams. */
const ELSEWHERE = new Set([
  'apps/web/wrangler.toml',
  'apps/web/wrangler.staging.toml',
  'apps/web/.dev.vars.example',
])

/**
 * A `package.json` carried: `{ text, added, items, stale }`. `base`, `ours`, `theirs` are the kit's
 * file at the pin (in the app's names), the app's and 1.0's; `history` the kit's file at earlier
 * releases (in the app's names). `items`: `{ key, title }` for each change not taken. A field
 * outside the sections whose value is the kit's own at some earlier release is no app change (a
 * 0.x upgrader left the old wording behind): 1.0's is kept and the key is listed in `stale`.
 */
export function carryPackageJson({ base, ours, theirs, history = [], locked = {} }) {
  const P = JSON.parse(base ?? '{}')
  const O = JSON.parse(ours)
  const N = JSON.parse(theirs)
  const added = []
  const items = []
  const stale = []
  const earlier = history.flatMap(t => {
    try {
      return [JSON.parse(t)]
    } catch {
      return []
    }
  })
  for (const section of SECTIONS) {
    const o = O[section] ?? {}
    const p = P[section] ?? {}
    for (const [name, value] of Object.entries(o)) {
      if (name in p) {
        if (p[name] !== value) {
          items.push({
            key: `${section}.${name}`,
            title: withNote(
              `${section}.${name}: the app changed it from ${p[name]} to ${value}; 1.x has ${N[section]?.[name] ?? 'none'} — kept 1.x's`,
              lintFloorNote(name, value, N[section]?.[name], locked[name])
            ),
            dependency: {
              section,
              name,
              pin: p[name],
              app: value,
              ten: N[section]?.[name] ?? null,
              change: 'changed',
            },
          })
        }
        continue
      }
      if (N[section] && name in N[section]) {
        if (N[section][name] !== value) {
          items.push({
            key: `${section}.${name}`,
            title: withNote(
              `${section}.${name}: the app added ${value}; 1.x brings ${N[section][name]} — kept 1.x's`,
              lintFloorNote(name, value, N[section][name], locked[name])
            ),
            dependency: {
              section,
              name,
              pin: null,
              app: value,
              ten: N[section][name],
              change: 'added',
            },
          })
        }
        continue
      }
      N[section] = { ...(N[section] ?? {}), [name]: value }
      added.push(`${section}.${name}`)
    }
    for (const name of Object.keys(p)) {
      if (!(name in o) && N[section] && name in N[section]) {
        items.push({
          key: `${section}.${name}:removed`,
          title: `${section}.${name}: the app removed it; 1.x still has it — kept`,
        })
      }
    }
  }
  for (const key of new Set([...Object.keys(O), ...Object.keys(P)])) {
    // `bin` is the runtime-names seam's (the CLI's command name).
    if (SECTIONS.includes(key) || ['version', 'name', 'bin'].includes(key)) continue
    if (JSON.stringify(O[key]) !== JSON.stringify(P[key])) {
      if (
        O[key] !== undefined &&
        earlier.some(e => JSON.stringify(e[key]) === JSON.stringify(O[key]))
      ) {
        stale.push(key)
        continue
      }
      items.push({
        key,
        title: `\`${key}\`: the app changed it (${JSON.stringify(O[key] ?? null)}); not carried`,
      })
    }
  }
  for (const section of SECTIONS) {
    if (N[section])
      N[section] = Object.fromEntries(
        Object.entries(N[section]).sort(([a], [b]) => (a < b ? -1 : 1))
      )
  }
  return { text: formatJson(N), added, items, stale }
}

/** A JSON text without its `$schema`, for comparing; null when it does not parse. */
function withoutSchema(text) {
  try {
    const { $schema, ...rest } = JSON.parse(text ?? '')
    return JSON.stringify(rest)
  } catch {
    return null
  }
}

/** Whether the app's only change to a JSON file is its `$schema` URL. */
export function onlySchemaChanged(base, ours) {
  if (base == null || ours == null || sameText(base, ours)) return false
  const b = withoutSchema(base)
  return b !== null && b === withoutSchema(ours)
}

export const seam = {
  id: 'config',
  title: 'the configuration files the app extended',
  run(ctx) {
    const writes = []
    const leftovers = []
    const notes = []
    const covers = []
    let deps = false
    const read = g => ({ [COMPOSE_TEST]: g(COMPOSE_TEST), [ENV_TEST]: g(ENV_TEST) })
    const portsOnly = onlyTestPorts({ old: read(ctx.old), pin: read(ctx.pin) })
    for (const f of ctx.inventory.files) {
      if (f.class !== 'edited' || f.area !== 'config' || ELSEWHERE.has(f.path)) continue
      if (f.home?.kind !== 'scaffold' || f.home.path !== f.path) continue
      const ours = ctx.old(f.path)
      const theirs = ctx.now(f.path)
      const base = ctx.pin(f.path)
      if (theirs === null) {
        leftovers.push(
          leftover(f.path, f.path, `${f.path}: the app edited it and 1.x has no such file`, null, {
            inventory: f.id,
          })
        )
        continue
      }
      if (f.path.endsWith('package.json')) {
        const dir = path.posix.dirname(f.path)
        const r = carryPackageJson({
          base,
          ours,
          theirs,
          history: ctx.pinHistory?.(f.path) ?? [],
          locked: lockedVersions(ctx.old('pnpm-lock.yaml'), dir),
        })
        if (r.stale.length)
          notes.push(
            `${f.path}: ${r.stale.map(k => `\`${k}\``).join(', ')} held an earlier kit release's text, not the app's: 1.x's kept`
          )
        if (r.added.length) {
          if (r.text !== theirs) writes.push({ path: f.path, text: r.text })
          notes.push(`${f.path}: added ${r.added.join(', ')}`)
          if (r.added.some(a => !a.startsWith('scripts.'))) deps = true
        }
        for (const i of r.items)
          leftovers.push(
            leftover(`${f.path}:${i.key}`, f.path, `${f.path} ${i.title}`, null, {
              inventory: f.id,
              // The version's facts, for the loop's rule that closes a range kept in its major.
              ...(i.dependency ? { dependency: { file: f.path, ...i.dependency } } : {}),
            })
          )
        if (r.items.length === 0) covers.push(f.id)
        continue
      }
      if (portsOnly[f.path]) {
        notes.push(`${f.path}: only the app's test ports, which the dev-vars seam carried`)
        covers.push(f.id)
        continue
      }
      if (f.path.endsWith('.json') && onlySchemaChanged(base, ours)) {
        notes.push(
          `${f.path}: only its \`$schema\` URL changed (the installed tool's version): 1.x's kept`
        )
        covers.push(f.id)
        continue
      }
      if (sameText(base, theirs)) {
        writes.push({ path: f.path, text: ours, format: false })
        notes.push(`${f.path}: taken whole (the kit's side is unchanged since the pin)`)
        covers.push(f.id)
        continue
      }
      const proposal = threeWay({ base, ours, theirs })
      leftovers.push(
        leftover(
          f.path,
          f.path,
          `${f.path}: the app edited it and 1.x changed it too: re-apply the app's edit (${proposal.conflicts ? `the proposal has ${proposal.conflicts} conflict(s)` : 'the proposal merged cleanly: check it, then take it'})`,
          null,
          {
            inventory: f.id,
            proposal: { path: f.path, text: proposal.text, conflicts: proposal.conflicts },
          }
        )
      )
    }
    if (deps) {
      leftovers.push(
        leftover(
          'install',
          'pnpm-lock.yaml',
          'the app’s dependencies were added to package.json: run `pnpm install` in the worktree and commit pnpm-lock.yaml'
        )
      )
    }
    return { writes, leftovers, notes, covers }
  },
}
