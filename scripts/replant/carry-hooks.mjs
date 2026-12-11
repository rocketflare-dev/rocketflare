/**
 * The replant's agent-settings carry: `.claude/settings.json`. 1.0's file is planted with the
 * kit's hooks, which now run `packages/kit-tools/bin/guard.mjs` and `update-check.mjs` (0.x ran
 * `scripts/kit-guard.mjs` and `scripts/kit-update-check.mjs`). The app's own hooks (a command the
 * kit's file at the pin does not have) are added to 1.0's under the same event and matcher, and
 * every other setting the app added (permissions, env, …) is merged in. A kit hook the app removed,
 * a setting the app changed that 1.0 also changed, and an own hook that runs a `scripts/` file 1.0
 * no longer has are items. Kit repository only.
 */
import { formatJson } from '../../packages/kit-tools/src/repository/json-format.mjs'
import { leftover } from './carry-lib.mjs'

export const SETTINGS = '.claude/settings.json'

/** Every hook in a settings object: `{ event, matcher, hook }`. */
export function hooksOf(settings) {
  const out = []
  for (const [event, groups] of Object.entries(settings?.hooks ?? {})) {
    for (const group of Array.isArray(groups) ? groups : []) {
      for (const hook of group?.hooks ?? [])
        out.push({ event, matcher: group.matcher ?? null, hook })
    }
  }
  return out
}

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v)

/** `ours` merged onto `theirs` against `base`, key by key (arrays as sets). Returns clashes. */
function mergeSettings(base, ours, theirs, at, clashes) {
  for (const [k, o] of Object.entries(ours ?? {})) {
    const p = base?.[k]
    const n = theirs[k]
    const here = at ? `${at}.${k}` : k
    if (JSON.stringify(o) === JSON.stringify(p)) continue
    if (n === undefined) theirs[k] = structuredClone(o)
    else if (isObject(o) && isObject(n)) mergeSettings(isObject(p) ? p : {}, o, n, here, clashes)
    else if (Array.isArray(o) && Array.isArray(n)) {
      for (const x of o)
        if (!n.some(y => JSON.stringify(y) === JSON.stringify(x))) n.push(structuredClone(x))
    } else if (JSON.stringify(n) !== JSON.stringify(p))
      clashes.push({ key: here, ours: o, theirs: n })
    else theirs[k] = structuredClone(o)
  }
}

/**
 * The settings carried, pure: `base` the kit's file at the pin in the app's names, `ours` the
 * app's, `theirs` 1.0's (texts), `exists(path)` whether 1.0's tree (or the app's own carried
 * files) has a path. `{ text, added, leftovers }`.
 */
export function carryHooks({ base, ours, theirs, exists }) {
  const P = JSON.parse(base ?? '{}')
  const O = JSON.parse(ours)
  const N = JSON.parse(theirs)
  const kit = new Set(hooksOf(P).map(h => h.hook.command))
  const added = []
  const leftovers = []
  for (const { event, matcher, hook } of hooksOf(O)) {
    if (kit.has(hook.command)) continue
    if (/scripts\/kit-(guard|update-check)\.mjs/.test(hook.command)) continue
    N.hooks ??= {}
    N.hooks[event] ??= []
    if (hooksOf(N).some(h => h.event === event && h.hook.command === hook.command)) continue
    let group = N.hooks[event].find(g => (g.matcher ?? null) === matcher)
    if (!group) {
      group = matcher === null ? { hooks: [] } : { matcher, hooks: [] }
      N.hooks[event].push(group)
    }
    group.hooks.push(structuredClone(hook))
    added.push(`${event}${matcher ? ` (${matcher})` : ''}: ${hook.command}`)
    for (const m of String(hook.command).matchAll(
      /(?:\$CLAUDE_PROJECT_DIR\/|\s|^|")(scripts\/[\w./-]+\.[cm]?[jt]s)/g
    )) {
      if (!exists(m[1])) {
        leftovers.push(
          leftover(
            `script:${m[1]}`,
            SETTINGS,
            `the app's ${event} hook runs ${m[1]}, which the 1.x tree does not have: carry the script or change the hook`
          )
        )
      }
    }
  }
  const mine = new Set(hooksOf(O).map(h => h.hook.command))
  for (const { event, hook } of hooksOf(P)) {
    if (!mine.has(hook.command)) {
      leftovers.push(
        leftover(
          `removed:${event}:${hook.command}`,
          SETTINGS,
          `the app removed the kit's ${event} hook \`${hook.command}\`; 1.x's equivalent is kept — remove it by hand if the app means to`
        )
      )
    }
  }
  const clashes = []
  const { hooks: _o, ...oRest } = O
  const { hooks: _p, ...pRest } = P
  mergeSettings(pRest, oRest, N, '', clashes)
  for (const c of clashes) {
    leftovers.push(
      leftover(
        `setting:${c.key}`,
        SETTINGS,
        `${SETTINGS} \`${c.key}\`: the app and 1.x both changed it; kept 1.x's`,
        `the app: ${JSON.stringify(c.ours)}\n1.0: ${JSON.stringify(c.theirs)}`
      )
    )
  }
  return { text: formatJson(N), added, leftovers }
}

export const seam = {
  id: 'hooks',
  title: 'the agent settings: the app’s own hooks and permissions on 1.x’s file',
  run(ctx) {
    const ours = ctx.old(SETTINGS)
    const theirs = ctx.now(SETTINGS)
    if (ours === null) {
      return {
        writes: [],
        leftovers: [],
        notes: ['the app has no .claude/settings.json: 1.x’s stands'],
        covers: ctx.carryIds('hooks'),
      }
    }
    if (theirs === null) {
      return {
        writes: [],
        leftovers: [leftover('missing', SETTINGS, '1.x planted no .claude/settings.json')],
        notes: [],
        covers: [],
      }
    }
    const r = carryHooks({
      base: ctx.pin(SETTINGS),
      ours,
      theirs,
      exists: p => ctx.nowExists(p) || ctx.isOwn(p),
    })
    const writes =
      r.text === theirs || r.text === formatJson(JSON.parse(theirs))
        ? []
        : [{ path: SETTINGS, text: r.text }]
    const notes = r.added.length ? r.added.map(a => `hook: ${a}`) : ['no hook of the app’s own']
    return {
      writes,
      leftovers: r.leftovers,
      notes,
      covers: r.leftovers.length ? [] : ctx.carryIds('hooks'),
    }
  },
}
