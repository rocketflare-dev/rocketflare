/**
 * What the replant's mechanical carries share (`./carry.mjs` runs them; one module per seam beside
 * it). Pure but for two git calls that only read temporary files (`threeWay`, `unifiedDiff`):
 * texts in, texts out.
 *
 * - `normWs`, `fixThemeNames`, `sameText`: comparison and the one rename the carries reverse.
 * - `unifiedDiff`, `threeWay`: a diff for an item, and `git merge-file` as a PROPOSAL (never
 *   written into the tree by a carry).
 * - `parseKeyed` / `mergeKeyed`: a three-way merge of a TOML or dotenv file entry by entry (a key
 *   in its table), the old file the truth for values, the new one for shape.
 * - `mergeCss`: a three-way merge of stylesheets declaration by declaration, by rule.
 * - `parseTs` and the AST helpers: the values a carry takes out of TypeScript, by parsing it with
 *   the parser the kit's tooling already uses (`oxc-parser`), never by a regex over code.
 * - `leftover`: one thing a carry could not do, which becomes an item for the agent loop.
 *
 * Kit repository only (`kitOnly`).
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseSync } from 'oxc-parser'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
/** postcss and the TOML parser are the web app's and kit-tools' dependencies, not the root's. */
const fromWeb = createRequire(path.join(ROOT, 'apps/web/package.json'))
const fromTools = createRequire(path.join(ROOT, 'packages/kit-tools/package.json'))
export const postcss = fromWeb('postcss')
export const TOML = fromTools('@iarna/toml')

/** The two theme names every 1.0 app has. */
export const THEMES = Object.freeze(['rocketflare-light', 'rocketflare-dark'])

/** A text with no whitespace, `;` or `,`, and `"` folded to `'`: equal texts differ only in layout. */
export const normWs = text => (text ?? '').replace(/[\s;,]+/g, '').replaceAll('"', "'")

/** True when two texts (either may be null) are the same once `normWs`. */
export const sameText = (a, b) => (a === null || b === null ? a === b : normWs(a) === normWs(b))

/** `<slug>-light` / `<slug>-dark` (whole names) back to the fixed `rocketflare-*` names. */
export function fixThemeNames(text, slug) {
  if (!text || !slug || `${slug}-light` === THEMES[0]) return text
  const esc = slug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return text.replace(new RegExp(`(?<![\\w-])${esc}-(light|dark)(?![\\w-])`, 'g'), 'rocketflare-$1')
}

/**
 * The prefix of the app's own theme names in its 0.x `ThemeToggle.tsx` (`THEMES = ['x-light',
 * 'x-dark']`): a copy that renamed its themes away from `<slug>-*` (several did) names them there.
 * Null when the text has no such list.
 */
export function themePrefixOf(text) {
  const m = /THEMES\s*=\s*\[\s*['"]([\w-]+)-light['"]\s*,\s*['"]\1-dark['"]/.exec(text ?? '')
  return m ? m[1] : null
}

/** One thing a carry could not do: `{ key, paths, title, detail? }`, the agent loop's item. */
export function leftover(key, paths, title, detail, extra = {}) {
  return {
    key,
    paths: [paths].flat().filter(Boolean),
    title,
    ...(detail ? { detail } : {}),
    ...extra,
  }
}

function withTemp(fn) {
  const dir = mkdtempSync(path.join(tmpdir(), 'rf-replant-carry-'))
  try {
    return fn(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** A unified diff of `a` → `b` (texts; null is an empty file), labelled. '' when equal. */
export function unifiedDiff(a, b, { from = 'a', to = 'b' } = {}) {
  if ((a ?? '') === (b ?? '')) return ''
  return withTemp(dir => {
    writeFileSync(path.join(dir, 'a'), a ?? '')
    writeFileSync(path.join(dir, 'b'), b ?? '')
    const r = spawnSync('git', ['diff', '--no-index', '--no-color', '-U3', 'a', 'b'], {
      cwd: dir,
      encoding: 'utf8',
    })
    return (r.stdout ?? '')
      .split('\n')
      .filter(l => !/^(diff --git|index [0-9a-f])/.test(l))
      .join('\n')
      .replace(/^--- a\/a$/m, `--- ${from}`)
      .replace(/^\+\+\+ b\/b$/m, `+++ ${to}`)
  })
}

/**
 * `git merge-file` of `ours` (the app's file), `base` (the kit's at the pin, in the app's names)
 * and `theirs` (1.0's): `{ text, conflicts }`, `conflicts` the number of conflicted regions. A
 * proposal for a person or the agent to read, never a write.
 */
export function threeWay({ base, ours, theirs }, labels = {}) {
  return withTemp(dir => {
    writeFileSync(path.join(dir, 'ours'), ours ?? '')
    writeFileSync(path.join(dir, 'base'), base ?? '')
    writeFileSync(path.join(dir, 'theirs'), theirs ?? '')
    const r = spawnSync(
      'git',
      [
        'merge-file',
        '-p',
        '--diff3',
        '-L',
        labels.ours ?? 'the app (0.x)',
        '-L',
        labels.base ?? 'the kit at the pin',
        '-L',
        labels.theirs ?? 'the kit at 1.0',
        'ours',
        'base',
        'theirs',
      ],
      { cwd: dir, encoding: 'utf8' }
    )
    if (r.status === null || r.status < 0 || r.status > 127) {
      throw new Error(`git merge-file failed: ${r.stderr}`)
    }
    return { text: r.stdout, conflicts: r.status }
  })
}

// ------------------------------------------------------------------ keyed files: TOML, dotenv

const TOML_HEADER = /^\s*(\[\[?)\s*([^\]]+?)\s*\]\]?\s*(#.*)?$/
const TOML_KEY = /^\s*([A-Za-z0-9_.-]+|"[^"]*")\s*=/
const ENV_KEY = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=/
/** The keys that tell one `[[x]]` block from another of the same name, in order. */
const IDENTITY_KEYS = [
  'binding',
  'name',
  'queue',
  'class_name',
  'tag',
  'bucket_name',
  'pattern',
  'id',
]

/** A TOML value's text without its trailing comment (outside strings), whitespace collapsed. */
function tomlValue(lines, first) {
  const parts = []
  lines.forEach((line, i) => {
    let s = i === 0 ? line.slice(first) : line
    let quote = null
    for (let j = 0; j < s.length; j++) {
      const c = s[j]
      if (quote) {
        if (c === '\\' && quote === '"') j++
        else if (c === quote) quote = null
      } else if (c === '"' || c === "'") quote = c
      else if (c === '#') {
        s = s.slice(0, j)
        break
      }
    }
    parts.push(s)
  })
  return parts
    .join(' ')
    .replace(/\s+/g, ' ')
    .replace(/,\s*]/g, ']')
    .replace(/\[\s+/g, '[')
    .replace(/\s+]/g, ']')
    .trim()
}

/** Bracket depth change of a TOML line, outside strings and comments; and an open `"""`. */
function tomlDepth(line, state) {
  let depth = 0
  for (let j = 0; j < line.length; j++) {
    if (state.triple) {
      if (line.startsWith(state.triple, j)) {
        j += 2
        state.triple = null
      }
      continue
    }
    const c = line[j]
    if (line.startsWith('"""', j) || line.startsWith("'''", j)) {
      state.triple = line.slice(j, j + 3)
      j += 2
    } else if (c === '"' || c === "'") {
      const end = line.indexOf(c, j + 1)
      if (end === -1) break
      j = end
    } else if (c === '#') break
    else if (c === '[') depth++
    else if (c === ']') depth--
  }
  return depth
}

/**
 * A TOML (`flavor: 'toml'`) or dotenv (`'dotenv'`) text as blocks of entries:
 * `{ blocks: [{ key, header: { lead, line } | null, entries: [{ key, lead, lines, value }], tail }],
 * final }`. A comment or blank line belongs to the entry or header after it (`lead`); those after
 * a block's last entry are its `tail`. A `[[x]]` block's key is `x#<its binding/name/queue/…>`.
 */
export function parseKeyed(text, flavor = 'toml') {
  const lines = (text ?? '').split('\n')
  const final = lines.at(-1) === '' ? lines.pop() === '' : false
  const blocks = [{ key: '', header: null, entries: [], tail: [] }]
  let pending = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const block = blocks.at(-1)
    const header = flavor === 'toml' ? TOML_HEADER.exec(line) : null
    if (header && !TOML_KEY.test(line)) {
      // The comment lines just above a header describe the table it opens.
      blocks.push({
        name: header[2],
        array: header[1] === '[[',
        key: header[2],
        header: { lead: pending, line },
        entries: [],
        tail: [],
      })
      pending = []
      continue
    }
    const m = (flavor === 'toml' ? TOML_KEY : ENV_KEY).exec(line)
    if (m && !/^\s*#/.test(line)) {
      const entryLines = [line]
      if (flavor === 'toml') {
        const st = { triple: null }
        let depth = tomlDepth(line.slice(m[0].length), st)
        while ((depth > 0 || st.triple) && i + 1 < lines.length) {
          i++
          entryLines.push(lines[i])
          depth += tomlDepth(lines[i], st)
        }
      }
      const key = m[1].replace(/^"|"$/g, '')
      const value =
        flavor === 'toml' ? tomlValue(entryLines, m[0].length) : line.slice(m[0].length).trim()
      block.entries.push({ key, lead: pending, lines: entryLines, value })
      pending = []
      continue
    }
    pending.push(line)
  }
  blocks.at(-1).tail = pending
  // `[[x]]` blocks: identity from their entries, else their position among blocks of that name.
  const seen = new Map()
  for (const b of blocks) {
    if (!b.header || !b.array) continue
    const id = IDENTITY_KEYS.map(k => b.entries.find(e => e.key === k)?.value).find(Boolean)
    const n = seen.get(b.name) ?? 0
    seen.set(b.name, n + 1)
    b.key = `${b.name}#${id ?? n}`
  }
  return { blocks, final }
}

/** The keyed document back as text. */
export function renderKeyed(doc) {
  const out = []
  for (const b of doc.blocks) {
    if (b.header) out.push(...b.header.lead, b.header.line)
    for (const e of b.entries) out.push(...e.lead, ...e.lines)
    out.push(...b.tail)
  }
  return `${out.join('\n')}${doc.final ? '\n' : ''}`
}

const blockValues = b => JSON.stringify(b.entries.map(e => [e.key, e.value]))

/**
 * The lead of a block the app added, less the kit's comment lines it starts with: the pin's
 * trailing comment (a table's tail) reads as the lead of a table the app appended after it, and
 * 1.0 may have dropped or moved it. Blank lines between are kept to one.
 */
function ownLead(lead, base) {
  const kit = new Set(
    base.blocks.flatMap(b => b.tail).filter(l => l.trim() !== '' && /^\s*#/.test(l))
  )
  let i = 0
  while (i < lead.length && (lead[i].trim() === '' || kit.has(lead[i]))) i++
  if (i === 0) return lead
  return ['', ...lead.slice(i)]
}

function insertAfter(list, item, precedingKeys) {
  for (let i = precedingKeys.length - 1; i >= 0; i--) {
    const at = list.findIndex(x => x.key === precedingKeys[i])
    if (at !== -1) {
      list.splice(at + 1, 0, item)
      return
    }
  }
  list.push(item)
}

/**
 * The three-way merge of a keyed file: `base` the kit's at the pin in the app's names, `ours` the
 * app's, `theirs` 1.0's in the app's names. The result is 1.0's text (its comments, its new keys
 * with their defaults, its order) with every change the app made to the pin's file applied: a
 * value it changed, a key or block it added (after the one it follows in the app's file), a key
 * it removed. Where 1.0 changed the same entry differently, the app's value is kept (the app's
 * file is the truth for values) and the clash is listed. `{ text, added, changed, removed, kept,
 * fresh, held, conflicts }`, each a list of `<block>.<key>` names (`conflicts`: `{ name, base,
 * ours, theirs, kept }`).
 *
 * `appValues(blockKey)` names the blocks whose every value is the app's whatever the pin said (a
 * toml's `[vars]`: its tagline, its login art): there the app's value is kept even where it equals
 * the pin's and 1.0 changed it (listed in `held`), and an entry the app removed stays removed even
 * where 1.0 changed its default (a conflict, `kept: 'ours'`). Elsewhere an unchanged entry takes
 * 1.0's value, as a three-way merge does.
 */
export function mergeKeyed(
  { base, ours, theirs },
  flavor = 'toml',
  { appValues = () => false } = {}
) {
  const P = parseKeyed(base, flavor)
  const O = parseKeyed(ours, flavor)
  const N = parseKeyed(theirs, flavor)
  const report = {
    added: [],
    changed: [],
    removed: [],
    kept: [],
    fresh: [],
    held: [],
    conflicts: [],
  }
  const name = (b, k) => (b ? `[${b}] ${k}` : k)
  const find = (doc, key) => doc.blocks.find(b => b.key === key)
  const oKeys = O.blocks.map(b => b.key)
  for (const bN of N.blocks) {
    const bP = find(P, bN.key)
    for (const e of bN.entries) {
      if (
        !bP?.entries.some(x => x.key === e.key) &&
        !find(O, bN.key)?.entries.some(x => x.key === e.key)
      ) {
        report.fresh.push(name(bN.key, e.key))
      }
    }
  }
  for (const [i, bO] of O.blocks.entries()) {
    const bP = find(P, bO.key)
    let bN = find(N, bO.key)
    if (!bP) {
      if (!bN) {
        const added = structuredClone(bO)
        if (added.header) added.header.lead = ownLead(added.header.lead, P)
        insertAfter(N.blocks, added, oKeys.slice(0, i))
        report.added.push(bO.key ? `[${bO.key}]` : '(top)')
        continue
      }
    } else if (!bN) {
      if (blockValues(bO) !== blockValues(bP)) {
        insertAfter(N.blocks, structuredClone(bO), oKeys.slice(0, i))
        report.conflicts.push({
          name: `[${bO.key}]`,
          base: blockValues(bP),
          ours: blockValues(bO),
          theirs: null,
          kept: 'ours',
        })
      }
      continue
    }
    bN = find(N, bO.key)
    const pE = new Map((bP?.entries ?? []).map(e => [e.key, e]))
    const oOrder = bO.entries.map(e => e.key)
    for (const [j, eO] of bO.entries.entries()) {
      const eP = pE.get(eO.key)
      const at = bN.entries.findIndex(e => e.key === eO.key)
      const eN = at === -1 ? null : bN.entries[at]
      const nm = name(bO.key, eO.key)
      if (eP && eP.value === eO.value) {
        if (appValues(bO.key) && eN && eN.value !== eO.value) {
          bN.entries[at] = { ...eO, lead: eN.lead }
          report.held.push(nm)
        }
        continue
      }
      if (!eN) {
        insertAfter(bN.entries, structuredClone(eO), oOrder.slice(0, j))
        ;(eP ? report.kept : report.added).push(nm)
        continue
      }
      if (eN.value === eO.value) continue
      if (!eP || eN.value !== eP.value) {
        report.conflicts.push({
          name: nm,
          base: eP?.value ?? null,
          ours: eO.value,
          theirs: eN.value,
          kept: 'ours',
        })
      } else report.changed.push(nm)
      bN.entries[at] = { ...eO, lead: eN.lead }
    }
    for (const eP of bP?.entries ?? []) {
      if (bO.entries.some(e => e.key === eP.key)) continue
      const at = bN.entries.findIndex(e => e.key === eP.key)
      if (at === -1) continue
      const ownsValues = appValues(bO.key)
      if (bN.entries[at].value === eP.value || ownsValues) {
        if (ownsValues && bN.entries[at].value !== eP.value) {
          report.conflicts.push({
            name: name(bO.key, eP.key),
            base: eP.value,
            ours: null,
            theirs: bN.entries[at].value,
            kept: 'ours',
          })
        } else report.removed.push(name(bO.key, eP.key))
        const [gone] = bN.entries.splice(at, 1)
        // Its comment stays with the entry after it, so nothing of 1.0's documentation is lost.
        if (gone.lead.length && bN.entries[at])
          bN.entries[at].lead = [...gone.lead, ...bN.entries[at].lead]
      } else {
        report.conflicts.push({
          name: name(bO.key, eP.key),
          base: eP.value,
          ours: null,
          theirs: bN.entries[at].value,
          kept: 'theirs',
        })
      }
    }
  }
  for (const bP of P.blocks) {
    if (find(O, bP.key)) continue
    const at = N.blocks.findIndex(b => b.key === bP.key)
    if (at === -1) continue
    if (blockValues(N.blocks[at]) === blockValues(bP)) {
      N.blocks.splice(at, 1)
      report.removed.push(`[${bP.key}]`)
    } else {
      report.conflicts.push({
        name: `[${bP.key}]`,
        base: blockValues(bP),
        ours: null,
        theirs: blockValues(N.blocks[at]),
        kept: 'theirs',
      })
    }
  }
  return { text: renderKeyed(N), ...report }
}

// ------------------------------------------------------------------ stylesheets

const normValue = v =>
  String(v ?? '')
    .replace(/\s+/g, ' ')
    .trim()

/** The decl key list of a container: `prop`, or `prop#n` for the n-th repeat. */
function declsOf(node) {
  const out = new Map()
  const n = new Map()
  for (const child of node.nodes ?? []) {
    if (child.type !== 'decl') continue
    const k = n.get(child.prop) ?? 0
    n.set(child.prop, k + 1)
    out.set(k ? `${child.prop}#${k}` : child.prop, child)
  }
  return out
}

const declValue = d => (d ? `${normValue(d.value)}${d.important ? ' !important' : ''}` : undefined)

/**
 * Every rule and block at-rule of a stylesheet by a key that survives the move between files
 * (`@layer components > .btn`, `@plugin "daisyui/theme"[rocketflare-light]`), and every
 * statement at-rule (`@import …`). `{ containers: Map<key, node>, statements: Map<key, node> }`.
 */
export function cssIndex(root) {
  const containers = new Map()
  const statements = new Map()
  const walk = (parent, prefix) => {
    const seen = new Map()
    const unique = k => {
      const n = seen.get(k) ?? 0
      seen.set(k, n + 1)
      return n ? `${k}#${n}` : k
    }
    for (const node of parent.nodes ?? []) {
      if (node.type === 'rule') {
        const key = unique(`${prefix}${node.selector.replace(/\s+/g, ' ').trim()}`)
        containers.set(key, node)
        walk(node, `${key} > `)
      } else if (node.type === 'atrule') {
        let head = `@${node.name} ${normValue(node.params)}`.trim()
        if (node.nodes === undefined) {
          statements.set(unique(`${prefix}${head}`), node)
          continue
        }
        const themeName = node.nodes.find(d => d.type === 'decl' && d.prop === 'name')
        if (themeName) head += `[${normValue(themeName.value).replace(/^"|"$/g, '')}]`
        const key = unique(`${prefix}${head}`)
        if (node.nodes.some(d => d.type === 'decl')) containers.set(key, node)
        walk(node, `${key} > `)
      }
    }
  }
  walk(root, '')
  return { containers, statements }
}

/** The at-rule chain a key sits in (`@layer components > .x` → ['@layer components']). */
const parentsOf = key => {
  const parts = key.split(' > ')
  parts.pop()
  return parts.filter(p => p.startsWith('@'))
}

/**
 * The three-way merge of stylesheets, declaration by declaration. `base` is the kit's stylesheet
 * at the pin and `ours` the app's (both with the fixed theme names), `targets` the 1.0 files the
 * same rules live in now (`{ path: text }`), `appendTo` the target where a rule the app added
 * goes, and `filter(key)` which rules this merge takes. Each declaration the app changed, added or
 * removed is applied to the same rule in whichever target has it; a rule the app added is appended
 * (inside the same at-rules); a change to a rule no target has (it moved into a sealed stylesheet)
 * or that clashes with 1.0's own change is returned in `leftovers`. `{ texts, applied, leftovers }`.
 */
export function mergeCss({ base, ours, targets, appendTo, filter = () => true }) {
  const P = cssIndex(postcss.parse(base ?? ''))
  const O = cssIndex(postcss.parse(ours ?? ''))
  const roots = Object.fromEntries(
    Object.entries(targets).map(([p, text]) => [p, postcss.parse(text ?? '')])
  )
  const T = Object.fromEntries(Object.entries(roots).map(([p, r]) => [p, cssIndex(r)]))
  const touched = new Set()
  const applied = []
  const leftovers = []
  const targetOf = key => Object.keys(T).find(p => T[p].containers.has(key))
  const container = (p, key) => T[p].containers.get(key)

  /** The at-rule chain for `key` in `appendTo`, made where missing; the innermost container. */
  const chainIn = key => {
    let parent = roots[appendTo]
    for (const head of parentsOf(key)) {
      const plain = head.replace(/#\d+$/, '').replace(/\[[^\]]*\]$/, '')
      const [, name, params = ''] = /^@(\S+)\s*(.*)$/.exec(plain) ?? []
      let next = parent.nodes.find(
        n => n.type === 'atrule' && n.name === name && normValue(n.params) === normValue(params)
      )
      if (!next) {
        next = postcss.atRule({ name, params })
        parent.append(next)
      }
      parent = next
    }
    return parent
  }

  for (const [key, cO] of O.containers) {
    if (!filter(key)) continue
    const cP = P.containers.get(key)
    const dO = declsOf(cO)
    const dP = cP ? declsOf(cP) : new Map()
    const changes = []
    for (const dk of new Set([...dO.keys(), ...dP.keys()])) {
      const to = declValue(dO.get(dk))
      const from = declValue(dP.get(dk))
      if (to !== from) changes.push({ dk, from, to, node: dO.get(dk) })
    }
    if (cP && changes.length === 0) continue
    const at = targetOf(key)
    if (!at) {
      if (!cP) {
        const parent = chainIn(key)
        const clone = cO.clone()
        // A rule nested in a rule the app added is appended with its parent.
        if (cO.parent?.type === 'rule') continue
        parent.append(clone)
        touched.add(appendTo)
        applied.push(`added ${key}`)
      } else {
        leftovers.push({
          key,
          changes: changes.map(c => ({ prop: c.dk, from: c.from ?? null, to: c.to ?? null })),
        })
      }
      continue
    }
    const target = container(at, key)
    const dN = declsOf(target)
    for (const c of changes) {
      const n = dN.get(c.dk)
      const prop = c.dk.replace(/#\d+$/, '')
      if (c.to === undefined) {
        if (n && declValue(n) === c.from) {
          n.remove()
          applied.push(`removed ${key} { ${prop} }`)
          touched.add(at)
        } else if (n) {
          leftovers.push({ key, changes: [{ prop, from: c.from, to: null, theirs: declValue(n) }] })
        }
        continue
      }
      if (n) {
        if (declValue(n) === c.to) continue
        const clash = c.from !== undefined && declValue(n) !== c.from
        n.value = c.node.value
        n.important = c.node.important
        touched.add(at)
        applied.push(`${clash ? 'kept the app’s value over 1.0’s for' : 'set'} ${key} { ${prop} }`)
      } else {
        target.append(postcss.decl({ prop, value: c.node.value, important: c.node.important }))
        touched.add(at)
        applied.push(`added ${key} { ${prop} }`)
      }
    }
  }
  for (const [key, sO] of O.statements) {
    if (!filter(key) || P.statements.has(key)) continue
    if (Object.values(T).some(t => t.statements.has(key))) continue
    const parent = chainIn(key)
    const same = parent.nodes.filter(n => n.type === 'atrule' && n.name === sO.name && !n.nodes)
    if (same.length) same.at(-1).after(sO.clone())
    else parent.prepend(sO.clone())
    touched.add(appendTo)
    applied.push(`added ${key}`)
  }
  for (const key of [...P.containers.keys(), ...P.statements.keys()]) {
    if (!filter(key) || O.containers.has(key) || O.statements.has(key)) continue
    if (Object.values(T).some(t => t.containers.has(key) || t.statements.has(key))) {
      leftovers.push({ key, removed: true })
    }
  }
  const texts = {}
  for (const p of touched) texts[p] = roots[p].toString()
  return { texts, applied, leftovers }
}

// ------------------------------------------------------------------ TypeScript

/** A TypeScript or TSX text parsed: the program, or a thrown error naming the file. */
export function parseTs(file, text) {
  const r = parseSync(file, text ?? '')
  if (r.errors?.length) {
    throw new Error(`${file} does not parse: ${r.errors[0].message ?? r.errors[0]}`)
  }
  return r.program
}

/** The initialiser of the top-level `const <name>` (exported or not), or null. */
export function constInit(program, name) {
  for (const stmt of program.body) {
    const decl = stmt.type === 'ExportNamedDeclaration' ? stmt.declaration : stmt
    if (decl?.type !== 'VariableDeclaration') continue
    for (const d of decl.declarations) if (d.id?.name === name) return d.init ?? null
  }
  return null
}

/** The expression under `as const`, `satisfies`, `Object.freeze(…)` and parentheses. */
export function unwrap(node) {
  let n = node
  for (;;) {
    if (!n) return null
    if (
      n.type === 'TSAsExpression' ||
      n.type === 'TSSatisfiesExpression' ||
      n.type === 'ParenthesizedExpression' ||
      n.type === 'TSTypeAssertion'
    ) {
      n = n.expression
    } else if (
      n.type === 'CallExpression' &&
      n.callee?.type === 'MemberExpression' &&
      n.callee.object?.name === 'Object' &&
      n.callee.property?.name === 'freeze'
    ) {
      n = n.arguments[0]
    } else return n
  }
}

/** A string literal's value (a template with no expression counts), or undefined. */
export function stringOf(node) {
  if (node?.type === 'Literal' && typeof node.value === 'string') return node.value
  if (node?.type === 'TemplateLiteral' && node.expressions.length === 0) {
    return node.quasis[0].value.cooked
  }
  return undefined
}

/** An object literal's properties by name: `{ name: { node, value } }` (`value` the AST node). */
export function propsOf(node) {
  const out = {}
  for (const p of unwrap(node)?.properties ?? []) {
    if (p.type !== 'Property') continue
    const key = p.key?.name ?? stringOf(p.key)
    if (key !== undefined) out[key] = { node: p, value: p.value }
  }
  return out
}

/** A top-level function declaration (exported or not) by name, or null. */
export function functionDecl(program, name) {
  for (const stmt of program.body) {
    const decl = stmt.type === 'ExportNamedDeclaration' ? stmt.declaration : stmt
    if (decl?.type === 'FunctionDeclaration' && decl.id?.name === name) return { decl, stmt }
  }
  return null
}

/** A JavaScript string literal for `value`, single-quoted as the kit writes them. */
export function jsString(value) {
  const s = JSON.stringify(String(value))
  if (!s.slice(1, -1).includes("'")) return `'${s.slice(1, -1).replaceAll('\\"', '"')}'`
  return s
}

/** `text` with each `[start, end, replacement]` applied (non-overlapping, any order). */
export function splice(text, edits) {
  let out = text
  // From the end; at one start, the wider edit first, so an insertion there lands before it.
  for (const [start, end, by] of [...edits].sort((a, b) => b[0] - a[0] || b[1] - a[1])) {
    out = out.slice(0, start) + by + out.slice(end)
  }
  return out
}

/**
 * `text` with the spans of `nodes` replaced by `‹›` (the parts a carry takes as values), so what
 * remains can be compared: two files equal after masking differ only in those values.
 */
export function masked(text, nodes) {
  return splice(
    text,
    nodes.filter(Boolean).map(n => [n.start, n.end, '‹›'])
  )
}
