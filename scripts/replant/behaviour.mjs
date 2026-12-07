/**
 * The app's code that reads the same in 1.0 but behaves differently: found by reading the replanted
 * tree once every deterministic step has run (`next`, after the plugins step), each an item of its
 * own. No step changed these files, so no other item holds them, and nothing fails until a person
 * looks at the page.
 *
 * - `behaviour-nav-badge`: a `navBadges` source with no `count` reader whose path asks for no page
 *   (`pageSize=`). 1.0's badge reads `pagination.total` unless the source declares `count`; a 0.x
 *   route answering `{ count }` renders no badge, and the kit logs an error once per key.
 * - `behaviour-nav-root`: a unit's badge or rows source keyed under a root that is not the unit's
 *   (the kit's `agent-run`, another unit's). 1.0 refuses it when the UI assembles
 *   (`NavSourceError`), so every api and ui test fails at preload.
 * - `behaviour-side-nav`: the app's nav has groups with an `action` or a `section`. 1.0 draws both
 *   differently (the action under the label as `btn-primary`, a heading over every group naming a
 *   section). The owner chose 1.0's look: the item tells them.
 *
 * Read from the worktree: the app's own code (`apps/web/src`, the kit's examples aside) and the
 * packages of the plugins carried as the app's own (`carriedAs: 'own'`). Kit repository only.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { parseTs } from './carry-lib.mjs'
import { itemId } from './classify.mjs'
import { gitOut } from './common.mjs'

/** The 1.0 porting note on the side nav (its fragment's slug). */
export const SIDE_NAV_NOTE = 'side-nav-group-action-and-section'

const SOURCE = /\.(?:tsx?|mts)$/
const NOT_APP = [/^apps\/web\/src\/example-/, /\.test\.tsx?$/, /\.d\.ts$/]

/** The plugins carried as the app's own, from the plugin items' `carriedAs`. */
export function ownPluginIds(items) {
  return items
    .filter(i => i.kind === 'plugin' && i.source?.carriedAs === 'own' && i.source?.plugin)
    .map(i => i.source.plugin)
}

/**
 * The unit a file belongs to: a plugin package's id; null otherwise (an app folder may hold
 * several domains, so only a root with no unit at all is then judged).
 */
export function unitOfFile(file) {
  return /^packages\/plugin-([^/]+)\/src\//.exec(file)?.[1] ?? null
}

const keyName = p =>
  p.key?.type === 'Identifier' && !p.computed
    ? p.key.name
    : p.key?.type === 'Literal'
      ? String(p.key.value)
      : null

function propsOf(obj) {
  const out = new Map()
  for (const p of obj?.properties ?? []) {
    if (p.type !== 'Property') continue
    const k = keyName(p)
    if (k !== null) out.set(k, p)
  }
  return out
}

/** The text of a node's value as written: a string or template as its literal, anything else as source. */
function textOf(text, node) {
  if (!node) return null
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value
  return text.slice(node.start, node.end)
}

const lineAt = (text, at) => text.slice(0, at).split('\n').length

/** Every AST node under `node`, depth first. */
function eachNode(node, fn) {
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) {
    for (const n of node) eachNode(n, fn)
    return
  }
  if (typeof node.type === 'string') fn(node)
  for (const [k, v] of Object.entries(node)) {
    if (k !== 'type' && k !== 'start' && k !== 'end' && v && typeof v === 'object') eachNode(v, fn)
  }
}

/**
 * The variables a file's slots read by name: `const navBadges = {…}` passed by shorthand, or
 * `navBadges: badges`. Name → the key the variable's value sits under (`navBadges`, `rows`).
 */
function slotVariables(program) {
  const named = new Map([['navBadges', 'navBadges']])
  eachNode(program, n => {
    if (n.type !== 'Property' || n.value?.type !== 'Identifier') return
    const k = keyName(n)
    if (k === 'navBadges' || k === 'rows') named.set(n.value.name, k)
  })
  return named
}

/**
 * Every object expression under `node`, with the key of the property holding it. `vars`: the
 * variables whose initialiser sits under a key (`slotVariables`).
 */
function walk(node, visit, parentKey = null, vars = new Map()) {
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) {
    for (const n of node) walk(n, visit, parentKey, vars)
    return
  }
  if (
    node.type === 'VariableDeclarator' &&
    node.id?.type === 'Identifier' &&
    vars.has(node.id.name)
  ) {
    walk(node.init, visit, vars.get(node.id.name), vars)
    return
  }
  if (node.type === 'ObjectExpression') visit(node, parentKey)
  // \`x as const\`, \`x satisfies T\`, \`(x)\`, \`Object.freeze(x)\` keep the key they sit under.
  const through =
    TRANSPARENT.has(node.type) ||
    (node.type === 'CallExpression' &&
      node.callee?.type === 'MemberExpression' &&
      node.callee.object?.name === 'Object' &&
      node.callee.property?.name === 'freeze')
  for (const [k, v] of Object.entries(node)) {
    if (k === 'type' || k === 'start' || k === 'end' || !v || typeof v !== 'object') continue
    const key =
      node.type === 'Property' ? (k === 'value' ? keyName(node) : null) : through ? parentKey : null
    walk(v, visit, key, vars)
  }
}

const TRANSPARENT = new Set([
  'TSAsExpression',
  'TSSatisfiesExpression',
  'TSNonNullExpression',
  'ParenthesizedExpression',
])

/**
 * What one file holds that 1.0 reads differently: `{ badges, roots, groups }`. `badges`: each
 * `navBadges` source with no `count` and no `pageSize=` in its path (`{ key, path, line }`);
 * `roots`: each badge or rows source whose literal query-key root is not `<unit>:…` (a root with
 * no `:` when the unit is not known); `groups`: each nav group with an `action` or a `section`
 * (`{ line, action, section }`).
 */
export function navFindings(file, text, unit = unitOfFile(file)) {
  const out = { badges: [], roots: [], groups: [] }
  let program
  try {
    program = parseTs(file, text)
  } catch {
    return out
  }
  const rootOf = src => {
    const qk = propsOf(src).get('queryKey')?.value
    const first = qk?.type === 'ArrayExpression' ? qk.elements[0] : null
    return first?.type === 'Literal' && typeof first.value === 'string' ? first.value : null
  }
  const foreign = root =>
    root !== null && (unit ? !root.startsWith(`${unit}:`) : !root.includes(':'))
  walk(
    program,
    (obj, parentKey) => {
      const props = propsOf(obj)
      if (parentKey === 'navBadges') {
        for (const p of obj.properties) {
          if (p.type !== 'Property' || p.value?.type !== 'ObjectExpression') continue
          const src = propsOf(p.value)
          const key = p.computed ? text.slice(p.key.start, p.key.end) : keyName(p)
          const route = textOf(text, src.get('path')?.value)
          if (!src.has('count') && !/[?&]pageSize=/.test(route ?? ''))
            out.badges.push({ key, path: route, line: lineAt(text, p.start) })
          const root = rootOf(p.value)
          if (foreign(root))
            out.roots.push({ what: `nav badge ${key}`, root, line: lineAt(text, p.start) })
        }
        return
      }
      if (parentKey === 'rows' && props.has('queryKey')) {
        const root = rootOf(obj)
        if (foreign(root)) out.roots.push({ what: 'nav rows', root, line: lineAt(text, obj.start) })
        return
      }
      const isGroup = props.has('items') || props.has('rows')
      const action = props.get('action')?.value?.type === 'ObjectExpression'
      if (isGroup && (action || props.has('section')))
        out.groups.push({ line: lineAt(text, obj.start), action, section: props.has('section') })
    },
    null,
    slotVariables(program)
  )
  return out
}

/** The files the scan reads in the worktree `wt`: the app's code and its own plugins' packages. */
export function scannedFiles(wt, ownPlugins) {
  const roots = ['apps/web/src', ...ownPlugins.map(id => `packages/plugin-${id}/src`)]
  return gitOut(wt, ['ls-files', '-z', '--', ...roots])
    .split('\0')
    .filter(f => f && SOURCE.test(f) && !NOT_APP.some(r => r.test(f)))
}

/**
 * The behaviour items of the replanted tree: `[{ id, kind, paths, source }]`. `read(file)` gives a
 * file's text (null when it cannot be read).
 */
export function behaviourItems(files, read) {
  const items = []
  const groups = []
  for (const file of files) {
    const text = read(file)
    if (!text || !/navBadges|section|action|rows/.test(text)) continue
    const unit = unitOfFile(file)
    const f = navFindings(file, text, unit)
    for (const b of f.badges) {
      items.push({
        id: itemId('behaviour-nav-badge', `${file}\0${b.key}`),
        kind: 'behaviour-nav-badge',
        paths: [file],
        source: {
          description: `${file}:${b.line}: nav badge ${b.key} reads ${b.path ?? 'its path'} with no \`count\` reader. 1.0's badge reads \`pagination.total\` unless the source declares \`count\`, so a route answering \`{ count }\` (0.x's shape) shows no badge and the kit logs an error. Declare \`count: body => <the route's response schema>.parse(body).count\`, parsing the route's zod contract (packages/shared or the plugin's contracts), or point \`path\` at a paginated list asking one row (\`?pageSize=1\`)`,
          badge: b,
        },
      })
    }
    for (const r of f.roots) {
      items.push({
        id: itemId('behaviour-nav-root', `${file}\0${r.what}\0${r.root}`),
        kind: 'behaviour-nav-root',
        paths: [file],
        source: {
          description: `${file}:${r.line}: ${r.what} is keyed under '${r.root}', ${unit ? `not the unit's own root ('${unit}:…')` : 'a kit query root'}. 1.0 refuses it when the UI assembles (\`NavSourceError\`: every api and ui test fails at preload). Key it on an entity of ${unit ? `'${unit}'` : 'the unit'} and nudge that from the server (\`ctx.nudge\`), or give the unit's agent runs a \`subject\` of that type, which the kit nudges at each state change`,
          root: r,
        },
      })
    }
    for (const g of f.groups) groups.push({ file, ...g })
  }
  if (groups.length) {
    const sites = groups.map(
      g =>
        `${g.file}:${g.line} (${[g.action && 'action', g.section && 'section'].filter(Boolean).join(', ')})`
    )
    items.push({
      id: itemId('behaviour-side-nav', 'side-nav'),
      kind: 'behaviour-side-nav',
      paths: [...new Set(groups.map(g => g.file))],
      source: {
        description: `1.0's side nav draws the app's group actions and sections differently: a group's \`action\` sits under its label, styled \`btn-primary\` (0.x: above it, in the app's style), and a heading is drawn over every group naming a \`section\` (0.x: once over a run). The owner chose to keep 1.0's look: tell the person, and name the section on the first group of a run only if the heading repeats. Groups: ${sites.join('; ')}. The 1.0 porting note: docs/upgrades/1.0.0.md, "${SIDE_NAV_NOTE}"`,
        groups,
      },
    })
  }
  return items
}

/** The behaviour items of the worktree `wt`, given the state's items (for the own plugins). */
export function scanBehaviour(wt, stateItems) {
  const files = scannedFiles(wt, ownPluginIds(stateItems))
  return behaviourItems(files, f => {
    try {
      return readFileSync(path.join(wt, f), 'utf8')
    } catch {
      return null
    }
  })
}
