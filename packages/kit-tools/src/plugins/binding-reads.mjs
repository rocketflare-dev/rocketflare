/**
 * Binding reads (the boundary lint's second ratchet, `./kit-boundaries.mjs` "Binding reads"):
 * which Worker bindings a source file reads off an env object, by NAME. Shared with
 * `pnpm plugin check` (`./plugin-shape.mjs`), which warns when a plugin reads a binding the kit
 * declares rather than one its own `plugin.json` does. The rule, and what it misses, is stated in
 * `./kit-boundaries.mjs`'s header; this file is shipped to every copy, that one is kit-only.
 */

import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

// The parser, loaded on first use rather than at the top, so `pnpm plugin` still loads in a
// checkout with no `node_modules` (as `./surface.mjs` does). Only a parse needs it installed.
const require = createRequire(import.meta.url)
let cachedParseSync = null
const parseSync = (...args) => {
  cachedParseSync ??= require('oxc-parser').parseSync
  return cachedParseSync(...args)
}

export const WORKER_TYPES_FILE = 'apps/web/worker-configuration.d.ts'
/** The app's own binding type (shell): names it adds to the generated `Env` count as bindings. */
export const APP_ENV_FILE = 'apps/web/src/env.ts'

const SKIP_KEYS = new Set(['start', 'end', 'range', 'loc', 'parent'])

function walk(node, visit) {
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) {
    for (const child of node) walk(child, visit)
    return
  }
  if (typeof node.type === 'string') visit(node)
  for (const key in node) {
    if (SKIP_KEYS.has(key)) continue
    const value = node[key]
    if (value && typeof value === 'object') walk(value, visit)
  }
}

// ---------------------------------------------------------------- binding names

/**
 * The members whose type is not a string (`[vars]` and secrets are strings, bindings are objects)
 * of every interface named `Env` or `…_Env` and, unless `envOnly`, of every type literal: the
 * generated file declares much else, and the app's `src/env.ts` adds its extra bindings as a
 * literal (`& { HYPERDRIVE?: Hyperdrive }`) beside a registry interface that is not one.
 */
export function bindingMembers(file, text, { envOnly }) {
  const { program, errors } = parseSync(file, text, { sourceType: 'module' })
  if (errors.length > 0) throw new Error(`${file}: ${errors[0].message}`)
  const out = new Set()
  const members = body => {
    for (const m of body ?? []) {
      if (m.type !== 'TSPropertySignature' || m.computed || m.key?.type !== 'Identifier') continue
      if (m.typeAnnotation?.typeAnnotation?.type === 'TSStringKeyword') continue
      out.add(m.key.name)
    }
  }
  walk(program, node => {
    if (node.type === 'TSInterfaceDeclaration') {
      if (/(?:^|_)Env$/.test(node.id?.name ?? '')) members(node.body?.body)
    } else if (!envOnly && node.type === 'TSTypeLiteral') {
      members(node.members)
    }
  })
  return out
}

/**
 * The binding names: the non-string members of the generated `Env`, plus those the app's
 * `src/env.ts` adds (`HYPERDRIVE`, which `wrangler types` omits on the `neon` driver).
 */
export function bindingNames(repoRoot) {
  const workerTypes = path.join(repoRoot, WORKER_TYPES_FILE)
  if (!fs.existsSync(workerTypes)) {
    throw new Error(`${WORKER_TYPES_FILE} is missing: run \`pnpm types\` first`)
  }
  const names = bindingMembers(WORKER_TYPES_FILE, fs.readFileSync(workerTypes, 'utf8'), {
    envOnly: true,
  })
  const appEnv = path.join(repoRoot, APP_ENV_FILE)
  if (fs.existsSync(appEnv)) {
    const text = fs.readFileSync(appEnv, 'utf8')
    for (const n of bindingMembers(APP_ENV_FILE, text, { envOnly: false })) names.add(n)
  }
  return names
}

/**
 * Each installed plugin's own bindings, `Map<pluginId, Set<binding>>`, from the `bindings[]` of
 * its `plugin.json`: a tree plugin's in its server tree, a plugin package's at its package root
 * (`packages/plugin-<id>/`). A plugin reading one of these off `ctx.env` is by design.
 */
export function pluginBindings(repoRoot) {
  const out = new Map()
  const manifests = []
  const trees = path.join(repoRoot, 'apps/web/src/plugins')
  if (fs.existsSync(trees)) {
    for (const entry of fs.readdirSync(trees, { withFileTypes: true })) {
      if (entry.isDirectory())
        manifests.push([entry.name, path.join(trees, entry.name, 'plugin.json')])
    }
  }
  const packages = path.join(repoRoot, 'packages')
  if (fs.existsSync(packages)) {
    for (const entry of fs.readdirSync(packages, { withFileTypes: true })) {
      if (entry.isDirectory() && entry.name.startsWith('plugin-'))
        manifests.push([
          entry.name.slice('plugin-'.length),
          path.join(packages, entry.name, 'plugin.json'),
        ])
    }
  }
  for (const [id, manifest] of manifests) {
    if (!fs.existsSync(manifest)) continue
    let bindings
    try {
      bindings = JSON.parse(fs.readFileSync(manifest, 'utf8')).bindings
    } catch {
      continue
    }
    const own = new Set()
    for (const b of Array.isArray(bindings) ? bindings : []) {
      const name = b?.binding ?? b?.name
      if (typeof name === 'string') own.add(name)
    }
    out.set(id, own)
  }
  return out
}

// ---------------------------------------------------------------- binding reads

export const ENV_NAME = /^(?:env|bindings)$|(?:Env|Bindings)$/
/** What a read through a computed key (`c.env[target.binding]`) is recorded as: any binding. */
export const DYNAMIC_BINDING = '[computed]'

/** `x` under `(x)`, `x!`, `x as T`, `x satisfies T`, `<T>x`. */
function unwrap(node) {
  let n = node
  while (
    n &&
    (n.type === 'ParenthesizedExpression' ||
      n.type === 'TSNonNullExpression' ||
      n.type === 'TSAsExpression' ||
      n.type === 'TSSatisfiesExpression' ||
      n.type === 'TSTypeAssertion')
  ) {
    n = n.expression
  }
  return n
}

/** A member's static name: `a.NAME`, `a['NAME']`; null when computed from an expression. */
function memberName(node) {
  if (!node.computed) return node.property?.type === 'Identifier' ? node.property.name : null
  return node.property?.type === 'Literal' && typeof node.property.value === 'string'
    ? node.property.value
    : null
}

/** True for an expression the rule treats as a bindings object (see the file header). */
function isBindingsObject(node) {
  const n = unwrap(node)
  if (n?.type === 'Identifier') return ENV_NAME.test(n.name)
  if (n?.type === 'MemberExpression' && memberName(n) === 'env') {
    const owner = unwrap(n.object)
    return !(owner?.type === 'Identifier' && owner.name === 'process')
  }
  return false
}

/** The rightmost name of a type reference (`AppBindings`; `Cloudflare.Env` is `Env`). */
function typeName(node) {
  if (node?.type !== 'TSTypeReference') return null
  const t = node.typeName
  if (t?.type === 'Identifier') return t.name
  if (t?.type === 'TSQualifiedName') return t.right?.name ?? null
  return null
}

/** The string literals of `'A'` or `'A' | 'B'`. */
function literalKeys(node) {
  if (node?.type === 'TSLiteralType') {
    const v = node.literal?.value
    return typeof v === 'string' ? [v] : []
  }
  if (node?.type === 'TSUnionType') return node.types.flatMap(literalKeys)
  return []
}

/** The keys an object pattern takes: `{ AI, FILES: files, ['X']: x }` is AI, FILES, X. */
function patternKeys(pattern) {
  const out = []
  for (const p of pattern.properties ?? []) {
    if (p.type !== 'Property') continue
    if (!p.computed && p.key?.type === 'Identifier') out.push(p.key.name)
    else if (p.key?.type === 'Literal' && typeof p.key.value === 'string') out.push(p.key.value)
  }
  return out
}

/** Every binding read in a parsed file: `{ name, typeOnly, line }`, one per binding. */
export function readBindings(program, bindings, lineOf) {
  const seen = new Map()
  const read = (name, typeOnly, node) => {
    if (name !== DYNAMIC_BINDING && !bindings.has(name)) return
    const line = lineOf(node.start)
    const prev = seen.get(name)
    if (!prev) seen.set(name, { name, typeOnly, line })
    else {
      prev.typeOnly &&= typeOnly
      prev.line = Math.min(prev.line, line)
    }
  }
  const destructure = (pattern, node) => {
    for (const key of patternKeys(pattern)) read(key, false, node)
  }
  walk(program, node => {
    switch (node.type) {
      case 'MemberExpression': {
        if (!isBindingsObject(node.object)) break
        const name = memberName(node)
        if (name) read(name, false, node)
        // A computed key only off a `.env` member (`c.env[target.binding]`): a bare `env[key]` is
        // what Node code does with `process.env` copies, and is not a Worker's bindings.
        else if (node.computed && unwrap(node.object)?.type === 'MemberExpression') {
          read(DYNAMIC_BINDING, false, node)
        }
        break
      }
      case 'VariableDeclarator':
        if (node.id?.type === 'ObjectPattern' && node.init && isBindingsObject(node.init)) {
          destructure(node.id, node)
        }
        break
      case 'AssignmentExpression':
        if (node.left?.type === 'ObjectPattern' && isBindingsObject(node.right)) {
          destructure(node.left, node)
        }
        break
      case 'FunctionDeclaration':
      case 'FunctionExpression':
      case 'ArrowFunctionExpression':
        for (const p of node.params ?? []) {
          const param = p.type === 'AssignmentPattern' ? p.left : p
          if (param?.type !== 'ObjectPattern') continue
          const name = typeName(param.typeAnnotation?.typeAnnotation)
          if (name && ENV_NAME.test(name)) destructure(param, param)
        }
        break
      case 'TSTypeReference': {
        const args = node.typeArguments?.params ?? node.typeParameters?.params ?? []
        if (typeName(node) === 'Pick' && args.length === 2) {
          const from = typeName(args[0])
          if (from && ENV_NAME.test(from)) for (const k of literalKeys(args[1])) read(k, true, node)
        }
        break
      }
      case 'TSIndexedAccessType': {
        const from = typeName(node.objectType)
        if (from && ENV_NAME.test(from)) {
          for (const k of literalKeys(node.indexType)) read(k, true, node)
        }
        break
      }
    }
  })
  return [...seen.values()]
}
