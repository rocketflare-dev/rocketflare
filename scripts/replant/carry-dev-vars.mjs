/**
 * The replant's local-settings carry: `apps/web/.dev.vars.example`, merged by key as the tomls are
 * (`mergeKeyed`, dotenv): the keys and values the app added or changed, onto 1.0's file with its
 * new keys (`EMAIL_SENDER` and the rest) and comments. The real `apps/web/.dev.vars` is untracked:
 * the replant reads the copy only through git, so it is never read here, and copying it is an
 * item with the exact steps (the one value that must change is `APP_DATABASE_URL`'s user, which
 * is `rocketflare_app` since the replant). Kit repository only.
 *
 * The app's test ports come over too, like its names: a copy that moved its test Postgres and Neon
 * proxy off the kit's :5433 / :4433 (so it never shares another checkout's) keeps them, in 1.0's
 * `docker-compose.test.yml` and `.env.test`, every mention of the kit's port in those two files
 * changed (`carryTestPorts`). The kit's own guidance in 1.0 names the kit's ports, so the app's
 * are an item for its own `CLAUDE.md`. The dev database's port is chosen when `pnpm dev:db:up`
 * runs and lives in the untracked `.dev.vars`, copied by hand.
 */
import { testPorts } from '../../packages/kit-tools/src/gate/internal/test-plan.mjs'
import { leftover, mergeKeyed, TOML } from './carry-lib.mjs'

export const EXAMPLE = 'apps/web/.dev.vars.example'
export const DEV_VARS = 'apps/web/.dev.vars'
export const COMPOSE_TEST = 'apps/web/docker-compose.test.yml'
export const ENV_TEST = 'apps/web/.env.test'

/** Every whole-number mention of a port in `text` changed by `map` (`{ 5433: 5633 }`). */
function movePorts(text, map) {
  let out = text
  for (const [from, to] of Object.entries(map))
    out = out.replace(new RegExp(`\\b${from}\\b`, 'g'), String(to))
  return out
}

/**
 * Per test file, whether moving the test ports is all the app changed in it (the pin's text, its
 * ports moved to the app's, is the app's text): `{ [path]: boolean }`, empty when the app kept the
 * kit's ports. Reads only the pin and the app, so it answers the same before and after the carry.
 */
export function onlyTestPorts({ old, pin }) {
  if (!old[COMPOSE_TEST] || !pin[COMPOSE_TEST]) return {}
  const ours = testPorts(old[COMPOSE_TEST])
  const atPin = testPorts(pin[COMPOSE_TEST])
  const pinMap = {}
  for (const k of ['postgres', 'proxy']) if (ours[k] !== atPin[k]) pinMap[atPin[k]] = ours[k]
  if (!Object.keys(pinMap).length) return {}
  const out = {}
  for (const file of [COMPOSE_TEST, ENV_TEST])
    out[file] = pin[file] != null && old[file] != null && movePorts(pin[file], pinMap) === old[file]
  return out
}

/**
 * The app's test ports onto 1.0's two files, pure: `{ map, writes, onlyPorts }`. `map` is 1.0's
 * port → the app's (empty when the app kept the kit's); `writes` the two texts changed;
 * `onlyPorts[path]` true when moving the ports is all the app changed in that file (the pin's
 * text, moved, is the app's), so the carry covers it.
 */
export function carryTestPorts({ old, pin, now }) {
  if (!old[COMPOSE_TEST] || !now[COMPOSE_TEST]) return { map: {}, writes: [], onlyPorts: {} }
  const ours = testPorts(old[COMPOSE_TEST])
  const theirs = testPorts(now[COMPOSE_TEST])
  const map = {}
  for (const k of ['postgres', 'proxy']) if (ours[k] !== theirs[k]) map[theirs[k]] = ours[k]
  if (!Object.keys(map).length) return { map, writes: [], onlyPorts: {} }
  const writes = []
  const only = onlyTestPorts({ old, pin })
  const onlyPorts = {}
  for (const file of [COMPOSE_TEST, ENV_TEST]) {
    if (now[file] == null) continue
    const text = movePorts(now[file], map)
    if (text !== now[file]) writes.push({ path: file, text, format: false })
    onlyPorts[file] = only[file] ?? false
  }
  return { map, writes, onlyPorts }
}

/** The `[vars]` keys of a toml text (none when it is absent or does not parse). */
export function tomlVarKeys(text) {
  if (!text) return []
  try {
    return Object.keys(TOML.parse(text).vars ?? {})
  } catch {
    return []
  }
}

/** The keys a dotenv text assigns (commented lines excluded). */
export const envKeys = text =>
  (text ?? '')
    .split('\n')
    .map(l => /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=/.exec(l)?.[1])
    .filter(Boolean)

/** The keys a plugin manifest declares in `vars` (`key`, or `name`); none when it does not parse. */
export function manifestVarKeys(text) {
  try {
    const vars = JSON.parse(text ?? 'null')?.vars
    return Array.isArray(vars)
      ? vars.map(v => v?.key ?? v?.name).filter(k => typeof k === 'string')
      : []
  } catch {
    return []
  }
}

/**
 * The keys the copy's plugins declare (every `plugin.json` of its 0.x tree), and those of the
 * plugin packages in the 1.0 tree: a key one of them declares is that plugin's to offer.
 */
function pluginVarKeys(ctx) {
  const keys = new Set()
  const manifests = (paths, read) => {
    for (const p of paths ?? []) {
      if (!/(^|\/)plugin\.json$/.test(p)) continue
      for (const k of manifestVarKeys(read(p))) keys.add(k)
    }
  }
  manifests(ctx.oldPaths?.(), ctx.old)
  manifests(ctx.nowPaths?.(), ctx.now)
  return keys
}

export const seam = {
  id: 'dev-vars',
  title: 'apps/web/.dev.vars.example, and the steps for the untracked .dev.vars',
  run(ctx) {
    const writes = []
    const leftovers = []
    const notes = []
    const ours = ctx.old(EXAMPLE)
    const theirs = ctx.now(EXAMPLE)
    const covers = []
    if (ours !== null && theirs !== null) {
      const r = mergeKeyed({ base: ctx.pin(EXAMPLE), ours, theirs }, 'dotenv')
      if (r.text !== theirs) writes.push({ path: EXAMPLE, text: r.text, format: false })
      notes.push(
        `${EXAMPLE}: ${
          [
            r.added.length && `added ${r.added.join(', ')}`,
            r.changed.length && `set ${r.changed.join(', ')}`,
            r.removed.length && `removed ${r.removed.join(', ')}`,
            r.fresh.length && `new in 1.0: ${r.fresh.join(', ')}`,
          ]
            .filter(Boolean)
            .join('; ') || 'nothing of the app’s to apply'
        }`
      )
      for (const c of r.conflicts) {
        leftovers.push(
          leftover(
            `conflict:${c.name}`,
            EXAMPLE,
            `${EXAMPLE} ${c.name}: the app and 1.0 both changed it; kept ${c.kept === 'ours' ? 'the app’s' : '1.0’s'}`,
            `the kit at the pin: ${c.base ?? '(absent)'}\nthe app: ${c.ours ?? '(removed)'}\n1.0: ${c.theirs ?? '(absent)'}`
          )
        )
      }
      const id = ctx.inventoryId(EXAMPLE)
      if (id && r.conflicts.length === 0) covers.push(id)
      // A key the app added may be a Worker secret its code reads. 1.0 declares those in
      // `.rocketflare.json` `secrets`, so `provision secrets`, preflight and the bootstrap know
      // them; a 0.x app had nowhere to say so (or faked a plugin manifest for it). A key the
      // app's own toml declares in `[vars]` is that var set locally, not a secret.
      const vars = new Set(
        ['apps/web/wrangler.toml', 'apps/web/wrangler.staging.toml'].flatMap(f =>
          tomlVarKeys(ctx.old(f))
        )
      )
      // A key an installed plugin declares (its `plugin.json` `vars`, a secret or not) is the
      // plugin's: its install offers it, so the app declares nothing.
      const pluginVars = pluginVarKeys(ctx)
      const unvarred = r.added.filter(k => !vars.has(k) && !pluginVars.has(k))
      if (unvarred.length) {
        leftovers.push(
          leftover(
            'app-secrets',
            '.rocketflare.json',
            `the app added ${unvarred.join(', ')} to ${EXAMPLE}: declare each that is a Worker secret in .rocketflare.json \`secrets\` ({ "name", "description", "required"?, "unit"? }), so \`pnpm provision secrets <env>\` offers it and preflight checks .dev.vars for it; a plugin.json the app wrote only to declare one is no longer needed: remove it`
          )
        )
      }
    }
    const read = f => ({ [COMPOSE_TEST]: f(COMPOSE_TEST), [ENV_TEST]: f(ENV_TEST) })
    const ports = carryTestPorts({ old: read(ctx.old), pin: read(ctx.pin), now: read(ctx.now) })
    if (Object.keys(ports.map).length) {
      writes.push(...ports.writes)
      const moved = Object.entries(ports.map)
        .map(([a, b]) => `:${a} → :${b}`)
        .join(', ')
      notes.push(`the app's test ports kept (${moved}) in ${COMPOSE_TEST} and ${ENV_TEST}`)
      for (const [file, only] of Object.entries(ports.onlyPorts)) {
        const id = ctx.inventoryId(file)
        if (only && id) covers.push(id)
      }
      leftovers.push(
        leftover(
          'test-ports',
          'CLAUDE.md',
          `the app's test database is not on the kit's ports (${moved}); 1.0's kit guidance (KIT.md, .claude/rules/kit/testing.md) names the kit's: say the app's ports in its own CLAUDE.md, where an agent reads them before the kit's`
        )
      )
    }
    const fresh = envKeys(theirs).filter(k => !envKeys(ctx.pin(EXAMPLE)).includes(k))
    leftovers.push(
      leftover(
        'local-dev-vars',
        DEV_VARS,
        `copy the app's untracked ${DEV_VARS} into the worktree by hand (never committed): change APP_DATABASE_URL's user from ${ctx.legacyRole} to rocketflare_app${fresh.length ? `, and add the keys 1.0's example has that it lacks (${fresh.join(', ')})` : ''}`,
        `cp <copy>/${DEV_VARS} <worktree>/${DEV_VARS}`
      )
    )
    return { writes, leftovers, notes, covers }
  },
}
