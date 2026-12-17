/**
 * A three-way merge of a JSON file by key (`package.json` in the scaffold: `./upgrade-plan.mjs`
 * `planScaffold`), for when the line merge does not go in: an app that keeps its `scripts` sorted,
 * or ordered its own way, puts the kit's one changed line among lines the kit never wrote.
 *
 * Every object is merged key by key, at any depth: a key the kit changed and the app did not takes
 * the release's value (added, replaced or removed); a key the app changed and the kit did not
 * keeps the app's; a key both changed to different values recurses where all three are objects,
 * and is otherwise a conflict on that key alone, which keeps the app's value. Arrays and other
 * values are compared whole. The result is the app's text with only those keys edited: its key
 * order, indentation and line breaks are kept, a new key goes in sorted place when the app's
 * object is sorted, else after the key the release puts before it.
 *
 * Imports nothing: the upgrader runs with no `node_modules`.
 */

/**
 * @param {{ base: string, ours: string, theirs: string }} input
 * @returns {{ state: 'merged', text: string, conflicts: { path: string[], base: unknown,
 *   ours: unknown, theirs: unknown }[] } | { state: 'unparsable', why: string }}
 */
export function mergeJsonByKey({ base, ours, theirs }) {
  let baseValue
  let theirsValue
  let tree
  try {
    baseValue = JSON.parse(base)
    theirsValue = JSON.parse(theirs)
    tree = parseJson(ours)
  } catch (error) {
    return { state: 'unparsable', why: error instanceof Error ? error.message : String(error) }
  }
  if (tree.type !== 'object' || !isObject(baseValue) || !isObject(theirsValue)) {
    return { state: 'unparsable', why: 'not a JSON object on every side' }
  }
  const unit = indentUnit(ours)
  const edits = []
  const conflicts = []
  const merged = mergeNode(baseValue, tree, theirsValue, [], { text: ours, unit, edits, conflicts })
  const text = applyEdits(ours, edits)
  // The edited text must read back as the merged value: anything else is a defect here, and the
  // caller keeps the app's file.
  let reread
  try {
    reread = JSON.parse(text)
  } catch (error) {
    return { state: 'unparsable', why: `the merge does not parse: ${String(error)}` }
  }
  if (!deepEqual(reread, merged)) {
    return { state: 'unparsable', why: 'the merge does not read back as the merged value' }
  }
  return { state: 'merged', text, conflicts }
}

/** The conflicts as one text of marked blocks, one per key, for the report's `.conflict` file. */
export function jsonConflictText(rel, conflicts, labels = ['this app', 'release']) {
  const show = v => (v === undefined ? '(absent)' : JSON.stringify(v, null, 2))
  return conflicts
    .map(c =>
      [
        `${rel}: ${keyPath(c.path)}`,
        `<<<<<<< ${labels[0]}`,
        show(c.ours),
        '=======',
        show(c.theirs),
        `>>>>>>> ${labels[1]}`,
        '',
      ].join('\n')
    )
    .join('\n')
}

/** `['scripts', 'cli']` → `scripts.cli`. */
export function keyPath(path) {
  return path.join('.')
}

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v)

function deepEqual(a, b) {
  if (a === b) return true
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const ka = Object.keys(a)
  const kb = Object.keys(b)
  if (ka.length !== kb.length) return false
  return ka.every(k => Object.hasOwn(b, k) && deepEqual(a[k], b[k]))
}

/** The merged value of `node` (the app's, with its offsets), recording the edits that make it. */
function mergeNode(baseValue, node, theirsValue, path, ctx) {
  if (node.type !== 'object' || !isObject(theirsValue)) return node.value
  const b = isObject(baseValue) ? baseValue : {}
  const oursKeys = node.members.map(m => m.key)
  const memberOf = new Map(node.members.map(m => [m.key, m]))
  const result = {}
  const removed = new Set()
  const inserted = []
  const order = [...new Set([...oursKeys, ...Object.keys(theirsValue)])]
  for (const key of order) {
    const m = memberOf.get(key)
    const hasO = m !== undefined
    const hasT = Object.hasOwn(theirsValue, key)
    const hasB = Object.hasOwn(b, key)
    const o = hasO ? m.value.value : undefined
    const t = hasT ? theirsValue[key] : undefined
    const bv = hasB ? b[key] : undefined
    const same = (x, hx, y, hy) => hx === hy && (!hx || deepEqual(x, y))
    if (same(o, hasO, t, hasT) || same(bv, hasB, t, hasT)) {
      // Both agree, or only the app changed it: the app's.
      if (hasO) result[key] = o
      continue
    }
    // An object on both sides is merged key by key, so the app's order of its keys is kept
    // (deep equality ignores order: a sorted `scripts` equals the base's).
    if (hasO && hasT && isObject(t) && m.value.type === 'object' && (!hasB || isObject(bv))) {
      result[key] = mergeNode(hasB ? bv : {}, m.value, t, [...path, key], ctx)
      continue
    }
    if (same(bv, hasB, o, hasO)) {
      // Only the kit changed it: the release's.
      if (!hasT) removed.add(key)
      else if (!hasO) {
        inserted.push(key)
        result[key] = t
      } else {
        ctx.edits.push({
          start: m.value.start,
          end: m.value.end,
          text: serialise(t, lineIndent(ctx.text, m.keyStart), ctx.unit),
        })
        result[key] = t
      }
      continue
    }
    // Both changed it, differently: the app's value stays, and the key is a conflict.
    ctx.conflicts.push({ path: [...path, key], base: bv, ours: o, theirs: t })
    if (hasO) result[key] = o
  }
  const kept = node.members.filter(m => !removed.has(m.key))
  if (kept.length === 0 && (removed.size > 0 || inserted.length > 0)) {
    // Nothing of the app's object is left to anchor on: write the object whole.
    const value = Object.fromEntries(Object.entries(result))
    ctx.edits.push({
      start: node.start,
      end: node.end,
      text: serialise(value, lineIndent(ctx.text, node.start), ctx.unit),
    })
    return value
  }
  planRemovals(node, removed, ctx)
  planInsertions(node, kept, inserted, theirsValue, result, ctx)
  // The merged object, in the order its text now has.
  const out = {}
  const after = textOrder(kept, inserted, theirsValue)
  for (const key of after) if (Object.hasOwn(result, key)) out[key] = result[key]
  return out
}

/** Each run of removed members, cut with the comma that joined it to a kept neighbour. */
function planRemovals(node, removed, ctx) {
  const ms = node.members
  for (let i = 0; i < ms.length; i++) {
    if (!removed.has(ms[i].key)) continue
    let j = i
    while (j + 1 < ms.length && removed.has(ms[j + 1].key)) j++
    if (i > 0) ctx.edits.push({ start: ms[i - 1].value.end, end: ms[j].value.end, text: '' })
    else ctx.edits.push({ start: ms[i].keyStart, end: ms[j + 1].keyStart, text: '' })
    i = j
  }
}

function sortedKeys(keys) {
  return keys.length > 1 && keys.every((k, i) => i === 0 || keys[i - 1] < k)
}

/** Where each new key goes: `{ after: member }` or `{ before: member }` (a kept one). */
function placeOf(key, kept, theirsValue) {
  const keys = kept.map(m => m.key)
  if (sortedKeys(keys)) {
    const next = kept.find(m => m.key > key)
    return next ? { before: next } : { after: kept.at(-1) }
  }
  const order = Object.keys(theirsValue)
  const at = order.indexOf(key)
  for (let i = at - 1; i >= 0; i--) {
    const m = kept.find(x => x.key === order[i])
    if (m) return { after: m }
  }
  for (let i = at + 1; i < order.length; i++) {
    const m = kept.find(x => x.key === order[i])
    if (m) return { before: m }
  }
  return { after: kept.at(-1) }
}

function planInsertions(node, kept, inserted, theirsValue, result, ctx) {
  // Each anchor's new keys, in the release's order (sorted, where the app's object is).
  const afterOf = new Map()
  const beforeOf = new Map()
  const keys = sortedKeys(kept.map(m => m.key)) ? [...inserted].sort() : inserted
  for (const key of keys) {
    const place = placeOf(key, kept, theirsValue)
    const map = place.after ? afterOf : beforeOf
    const anchor = place.after ?? place.before
    map.set(anchor, [...(map.get(anchor) ?? []), key])
  }
  const member = (anchor, key) => {
    const indent = lineIndent(ctx.text, anchor.keyStart)
    return `${JSON.stringify(key)}: ${serialise(result[key], indent, ctx.unit)}`
  }
  for (const [anchor, ks] of afterOf) {
    const indent = lineIndent(ctx.text, anchor.keyStart)
    const sep = sameLineMembers(ctx.text, node) ? ', ' : `,\n${indent}`
    ctx.edits.push({
      start: anchor.value.end,
      end: anchor.value.end,
      text: ks.map(k => `${sep}${member(anchor, k)}`).join(''),
    })
  }
  for (const [anchor, ks] of beforeOf) {
    const indent = lineIndent(ctx.text, anchor.keyStart)
    const sep = sameLineMembers(ctx.text, node) ? ', ' : `,\n${indent}`
    ctx.edits.push({
      start: anchor.keyStart,
      end: anchor.keyStart,
      text: ks.map(k => `${member(anchor, k)}${sep}`).join(''),
    })
  }
}

/** The keys in the order the edited text holds them. */
function textOrder(kept, inserted, theirsValue) {
  const out = []
  const before = new Map()
  const after = new Map()
  const keys = sortedKeys(kept.map(m => m.key)) ? [...inserted].sort() : inserted
  for (const key of keys) {
    const place = placeOf(key, kept, theirsValue)
    const map = place.after ? after : before
    const anchor = (place.after ?? place.before).key
    map.set(anchor, [...(map.get(anchor) ?? []), key])
  }
  for (const m of kept) {
    out.push(...(before.get(m.key) ?? []), m.key, ...(after.get(m.key) ?? []))
  }
  return out
}

/** True when an object's members share one line (`{ "a": 1, "b": 2 }`). */
function sameLineMembers(text, node) {
  return !text.slice(node.start, node.end).includes('\n')
}

/** `value` as JSON, its later lines indented under a member at `indent`. */
function serialise(value, indent, unit) {
  return JSON.stringify(value, null, unit).replace(/\n/g, `\n${indent}`)
}

/** The whitespace before the first non-blank character of the line holding `at`. */
function lineIndent(text, at) {
  const start = text.lastIndexOf('\n', at - 1) + 1
  return /^[ \t]*/.exec(text.slice(start))[0]
}

/** The file's indentation step: the first indented line's leading whitespace, else two spaces. */
function indentUnit(text) {
  const m = /\n([ \t]+)\S/.exec(text)
  return m ? m[1] : '  '
}

function applyEdits(text, edits) {
  const sorted = [...edits].sort((a, b) => b.start - a.start || b.end - a.end)
  let out = text
  for (const e of sorted) out = out.slice(0, e.start) + e.text + out.slice(e.end)
  return out
}

// ------------------------------------------------------------------ a JSON parser with offsets

/**
 * Strict JSON (RFC 8259) to a tree with offsets: an object node holds `members` (`key`,
 * `keyStart`, `value`), every node its `start`, `end` and plain `value`. A key repeated in one
 * object throws, as no merge by key can say which one the app meant.
 */
export function parseJson(text) {
  let i = 0
  const fail = what => {
    throw new SyntaxError(`${what} at offset ${i}`)
  }
  const ws = () => {
    while (i < text.length && ' \t\n\r'.includes(text[i])) i++
  }
  const string = () => {
    const start = i
    if (text[i] !== '"') fail('expected a string')
    i++
    while (i < text.length && text[i] !== '"') {
      if (text[i] === '\\') i++
      i++
    }
    if (text[i] !== '"') fail('unterminated string')
    i++
    return { start, end: i, value: JSON.parse(text.slice(start, i)) }
  }
  const value = () => {
    ws()
    const start = i
    const c = text[i]
    if (c === '{') {
      i++
      const members = []
      const seen = new Set()
      ws()
      if (text[i] === '}') {
        i++
        return { type: 'object', start, end: i, members, value: {} }
      }
      for (;;) {
        ws()
        const key = string()
        if (seen.has(key.value)) fail(`the key ${JSON.stringify(key.value)} twice`)
        seen.add(key.value)
        ws()
        if (text[i] !== ':') fail("expected ':'")
        i++
        const v = value()
        members.push({ key: key.value, keyStart: key.start, value: v })
        ws()
        if (text[i] === ',') {
          i++
          continue
        }
        if (text[i] === '}') {
          i++
          break
        }
        fail("expected ',' or '}'")
      }
      const obj = {}
      for (const m of members) obj[m.key] = m.value.value
      return { type: 'object', start, end: i, members, value: obj }
    }
    if (c === '[') {
      i++
      const items = []
      ws()
      if (text[i] === ']') {
        i++
        return { type: 'array', start, end: i, value: [] }
      }
      for (;;) {
        items.push(value().value)
        ws()
        if (text[i] === ',') {
          i++
          continue
        }
        if (text[i] === ']') {
          i++
          break
        }
        fail("expected ',' or ']'")
      }
      return { type: 'array', start, end: i, value: items }
    }
    if (c === '"') {
      const s = string()
      return { type: 'string', ...s }
    }
    const m = /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(text.slice(i))
    if (!m) fail('unexpected character')
    i += m[0].length
    return { type: 'literal', start, end: i, value: JSON.parse(m[0]) }
  }
  const root = value()
  ws()
  if (i !== text.length) fail('unexpected text after the value')
  return root
}
