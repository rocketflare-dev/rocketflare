/**
 * The replant's config carry: the configuration files the app extended (the inventory's `edited`
 * files whose area is config and whose 1.0 home is the scaffold), the tomls and
 * `.dev.vars.example` aside (their own seams).
 *
 * - A `package.json`: the dependencies and scripts the app ADDED go onto 1.0's file. A version the
 *   app changed, or anything it removed or changed outside those sections, is an item: 1.0 moved
 *   most dependencies into its packages, and its versions are the ones its tests ran on. Adding a
 *   dependency leaves the lockfile behind, so that is an item too (`pnpm install`, then commit
 *   `pnpm-lock.yaml`).
 * - Any other config file: taken whole when the kit's side is unchanged from the pin to 1.0;
 *   otherwise a proposal (`git merge-file`, beside the state) and an item. Never merged in place.
 *
 * Kit repository only.
 */
import { formatJson } from '../../packages/kit-tools/src/repository/json-format.mjs'
import { leftover, sameText, threeWay } from './carry-lib.mjs'

export const SECTIONS = Object.freeze([
  'dependencies',
  'devDependencies',
  'optionalDependencies',
  'peerDependencies',
  'scripts',
])

/** Handled by their own seams. */
const ELSEWHERE = new Set([
  'apps/web/wrangler.toml',
  'apps/web/wrangler.staging.toml',
  'apps/web/.dev.vars.example',
])

/**
 * A `package.json` carried: `{ text, added, items }`. `base`, `ours`, `theirs` are the kit's file
 * at the pin (in the app's names), the app's and 1.0's. `items`: `{ key, title }` for each change
 * not taken.
 */
export function carryPackageJson({ base, ours, theirs }) {
  const P = JSON.parse(base ?? '{}')
  const O = JSON.parse(ours)
  const N = JSON.parse(theirs)
  const added = []
  const items = []
  for (const section of SECTIONS) {
    const o = O[section] ?? {}
    const p = P[section] ?? {}
    for (const [name, value] of Object.entries(o)) {
      if (name in p) {
        if (p[name] !== value) {
          items.push({
            key: `${section}.${name}`,
            title: `${section}.${name}: the app changed it from ${p[name]} to ${value}; 1.0 has ${N[section]?.[name] ?? 'none'} — kept 1.0's`,
          })
        }
        continue
      }
      if (N[section] && name in N[section]) {
        if (N[section][name] !== value) {
          items.push({
            key: `${section}.${name}`,
            title: `${section}.${name}: the app added ${value}; 1.0 brings ${N[section][name]} — kept 1.0's`,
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
          title: `${section}.${name}: the app removed it; 1.0 still has it — kept`,
        })
      }
    }
  }
  for (const key of new Set([...Object.keys(O), ...Object.keys(P)])) {
    // `bin` is the runtime-names seam's (the CLI's command name).
    if (SECTIONS.includes(key) || ['version', 'name', 'bin'].includes(key)) continue
    if (JSON.stringify(O[key]) !== JSON.stringify(P[key])) {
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
  return { text: formatJson(N), added, items }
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
    for (const f of ctx.inventory.files) {
      if (f.class !== 'edited' || f.area !== 'config' || ELSEWHERE.has(f.path)) continue
      if (f.home?.kind !== 'scaffold' || f.home.path !== f.path) continue
      const ours = ctx.old(f.path)
      const theirs = ctx.now(f.path)
      const base = ctx.pin(f.path)
      if (theirs === null) {
        leftovers.push(
          leftover(f.path, f.path, `${f.path}: the app edited it and 1.0 has no such file`, null, {
            inventory: f.id,
          })
        )
        continue
      }
      if (f.path.endsWith('package.json')) {
        const r = carryPackageJson({ base, ours, theirs })
        if (r.added.length) {
          if (r.text !== theirs) writes.push({ path: f.path, text: r.text })
          notes.push(`${f.path}: added ${r.added.join(', ')}`)
          if (r.added.some(a => !a.startsWith('scripts.'))) deps = true
        }
        for (const i of r.items)
          leftovers.push(
            leftover(`${f.path}:${i.key}`, f.path, `${f.path} ${i.title}`, null, {
              inventory: f.id,
            })
          )
        if (r.items.length === 0) covers.push(f.id)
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
          `${f.path}: the app edited it and 1.0 changed it too: re-apply the app's edit (${proposal.conflicts ? `the proposal has ${proposal.conflicts} conflict(s)` : 'the proposal merged cleanly: check it, then take it'})`,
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
