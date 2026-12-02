/**
 * The actor rule's measure (docs/plans/hybrid-kit-1-0-step-8.md §3, "The checkable form"): which
 * exported functions of the server packages touch a tenant's data without an actor. Kit repository
 * only (`kitOnly`); `pnpm kit:ledger --actors` prints it.
 *
 * - **A function** is an exported declaration with a body in a file of a server package
 *   (`SERVER_PACKAGES`): `export function f`, `export const f = (…) => …` / `function (…)`. Each
 *   of its call signatures is judged (an overloaded function fails when any overload does).
 * - **Touches tenant data**: its parameter types reach, to depth 2 (a parameter's type, the
 *   types of its properties, theirs), a **database view** (a type with `select`, `insert` and
 *   `transaction`) AND a **tenant** (a parameter or property named `tenantId` or `tenant`).
 *   Neither a view nor a function type is walked into.
 * - **Reaches the actor**: one of those types is `Actor`, `PersonActor`, `SystemActor` or
 *   `PublicActor` (`apps/web/src/permissions/actor.ts`), by TYPE IDENTITY (a union holding one
 *   counts; `null` and `undefined` are stripped first). A parameter typed by a `CARRIER_TYPES`
 *   entry counts as reaching it: the carrier holds the actor deeper than depth 2.
 * - **Exempt**: a constructor (its return type reaches `Actor`), and `ACTOR_EXEMPT` by file and
 *   name, each with its reason; an entry no failing function matches is `stale`.
 *
 * **Tier** is the best tier of any package entry exporting the declaration (`public`,
 * `kit-internal`), else `private`. **Reach** is who imports it, resolved to the declaration:
 * `app` (a shell, domain or plugin file, or a published plugin's recorded `uses` when given),
 * `kit` (only files of other kit packages), `none`.
 */

import fs from 'node:fs'
import path from 'node:path'
import { analyse } from './kit-boundaries.mjs'
import { packageEntries } from './ledger-entries.mjs'
import { createProgram, loadTypeScript } from './ledger-hash.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '../..')

/** The packages whose exports may touch a tenant's rows (the rule judges these). */
export const SERVER_PACKAGES = Object.freeze([
  'kit-core',
  'kit-ai',
  'kit-agents',
  'kit-mcp',
  'kit-sdk',
  'kit-platform-cloudflare',
])

/** Where `Actor` and its kinds are declared. */
export const ACTOR_FILE = 'apps/web/src/permissions/actor.ts'
export const ACTOR_TYPES = Object.freeze(['Actor', 'PersonActor', 'SystemActor', 'PublicActor'])

/**
 * Types that HOLD the actor deeper than the walk's depth: a parameter of one counts as reaching
 * it. Matched by name and declaring file.
 */
export const CARRIER_TYPES = Object.freeze([
  Object.freeze({
    name: 'Context',
    file: 'node_modules/hono/',
    reason:
      "a Hono request context: its `var.auth` is the request's `AuthContext`, whose `actor` is the request's person (depth 3)",
  }),
])

/**
 * Named exemptions: a function that touches a tenant's rows with no actor BY DESIGN, matched by
 * file and name. Add one only with the reason a checker can confirm.
 */
export const ACTOR_EXEMPT = Object.freeze([
  Object.freeze({
    file: 'apps/web/src/api/services/activity.ts',
    name: 'recordActivity',
    reason:
      'the deprecated form of `recordActivityAs`, kept unchanged for published plugins: it is handed no context, so it records no actor (the three columns stay null, as every row before them)',
  }),
  Object.freeze({
    file: 'apps/web/src/api/services/notifications.ts',
    name: 'notify',
    reason:
      'a notification is a message TO `userId`, with no actor columns; the act that caused it is recorded by the caller’s own activity or audit row',
  }),
  Object.freeze({
    file: 'apps/web/src/api/services/notifications.ts',
    name: 'notifyMany',
    reason: 'as `notify`: messages to people, the act recorded by the caller’s own row',
  }),
  Object.freeze({
    file: 'apps/web/src/api/services/ai/usage.ts',
    name: 'recordUsage',
    reason:
      'a meter: `userId` is who is billed and whose daily cap it counts against, `domain` the unit; who acted is on the activity or audit row of the same work',
  }),
  Object.freeze({
    file: 'apps/web/src/api/services/domain-switch.ts',
    name: 'requireUnitOn',
    reason:
      'a guard whose answer is the same for every caller by design: a unit switched off runs no code whoever calls',
  }),
  Object.freeze({
    file: 'apps/web/src/api/services/ai/ingest.ts',
    name: 'ingestText',
    reason:
      'the step under the doors that admit a caller (the documents route’s `create Document`, the SDK’s `ingestDocument(ctx, …)`, an agent’s tool); the jobs it queues are stamped by the producer it is handed',
  }),
  Object.freeze({
    file: 'apps/web/src/plugins/api/ai.ts',
    name: 'chatModelAvailableWith',
    reason:
      'read-only, and its answer is the organisation’s configuration: the same for every caller',
  }),
])

const DEPTH = 2
const TENANT_NAMES = new Set(['tenantId', 'tenant'])
const VIEW_MEMBERS = ['select', 'insert', 'transaction']

/**
 * The measure over the web program. `uses` is the published plugins' recorded `uses`
 * (`[{ plugin, uses: { entry: [names] } }]`) that count as reached from the app.
 */
export function measureActorRule({ repoRoot = REPO_ROOT, cache = new Map(), uses = [] } = {}) {
  const ts = loadTypeScript()
  const SF = ts.SymbolFlags
  const TF = ts.TypeFlags
  const placed = analyse(repoRoot).files
  const placement = new Map(placed.map(f => [f.file, f]))
  const rel = abs => path.relative(repoRoot, abs).split(path.sep).join('/')

  const entries = packageEntries(repoRoot)
  const program = createProgram(ts, {
    configPath: path.join(repoRoot, 'apps/web/tsconfig.json'),
    repoRoot,
    cache,
  })
  const checker = program.getTypeChecker()
  const options = program.getCompilerOptions()
  const resolveAlias = s => (s && s.flags & SF.Alias ? checker.getAliasedSymbol(s) : s)
  const originOf = decl => {
    const name = decl.name && ts.isIdentifier(decl.name) ? decl.name.text : null
    return name ? `${rel(decl.getSourceFile().fileName)}#${name}` : null
  }

  // -- tiers: every package entry's exports, resolved to their declarations
  const tierOf = new Map()
  const rank = { public: 2, 'kit-internal': 1 }
  for (const [pkg, list] of entries) {
    if (!SERVER_PACKAGES.includes(pkg)) continue
    for (const e of list) {
      const sf = program.getSourceFile(path.join(repoRoot, e.file))
      const mod = sf && checker.getSymbolAtLocation(sf)
      if (!mod) continue
      for (const s of checker.getExportsOfModule(mod)) {
        for (const d of resolveAlias(s).declarations ?? []) {
          const o = originOf(d)
          if (o && (rank[e.tier] ?? 0) > (rank[tierOf.get(o)] ?? 0)) tierOf.set(o, e.tier)
        }
      }
    }
  }

  // -- reach: every import (and re-export) in a classified file, resolved to its declaration
  const reach = new Map() // origin -> Set of 'app' | 'kit:<pkg>'
  const mark = (origin, who) => {
    if (!origin) return
    if (!reach.has(origin)) reach.set(origin, new Set())
    reach.get(origin).add(who)
  }
  const markSymbol = (s, who) => {
    for (const d of resolveAlias(s)?.declarations ?? []) mark(originOf(d), who)
  }
  for (const sf of program.getSourceFiles()) {
    const file = rel(sf.fileName)
    const p = placement.get(file)
    if (!p?.kind) continue
    const who = p.kind === 'package' ? `kit:${p.group}` : 'app'
    for (const stmt of sf.statements) {
      if (ts.isImportDeclaration(stmt) && stmt.importClause) {
        const { namedBindings, name } = stmt.importClause
        if (name) markSymbol(checker.getSymbolAtLocation(name), who)
        if (namedBindings && ts.isNamedImports(namedBindings)) {
          for (const el of namedBindings.elements) {
            markSymbol(checker.getSymbolAtLocation(el.name), who)
          }
        }
        if (namedBindings && ts.isNamespaceImport(namedBindings)) {
          const mod = checker.getSymbolAtLocation(stmt.moduleSpecifier)
          for (const s of mod ? checker.getExportsOfModule(mod) : []) markSymbol(s, who)
        }
      }
      if (ts.isExportDeclaration(stmt) && stmt.moduleSpecifier) {
        if (stmt.exportClause && ts.isNamedExports(stmt.exportClause)) {
          for (const el of stmt.exportClause.elements) {
            markSymbol(checker.getSymbolAtLocation(el.name), who)
          }
        } else {
          const mod = checker.getSymbolAtLocation(stmt.moduleSpecifier)
          for (const s of mod ? checker.getExportsOfModule(mod) : []) markSymbol(s, who)
        }
      }
    }
  }
  // A published plugin's recorded `uses`, resolved through the entry it spells.
  const anchor = path.join(repoRoot, 'apps/web/src/app.ts')
  for (const { uses: byEntry } of uses) {
    for (const [entry, names] of Object.entries(byEntry ?? {})) {
      const resolved = ts.resolveModuleName(entry, anchor, options, ts.sys).resolvedModule
      const sf = resolved && program.getSourceFile(resolved.resolvedFileName)
      const mod = sf && checker.getSymbolAtLocation(sf)
      if (!mod) continue
      const wanted = new Set(names)
      for (const s of checker.getExportsOfModule(mod)) {
        if (wanted.has(s.name)) markSymbol(s, 'app')
      }
    }
  }

  // -- the type walk
  const actorSymbols = new Set()
  {
    const sf = program.getSourceFile(path.join(repoRoot, ACTOR_FILE))
    const mod = sf && checker.getSymbolAtLocation(sf)
    if (!mod) throw new Error(`${ACTOR_FILE}: not in the program`)
    for (const s of checker.getExportsOfModule(mod)) {
      if (ACTOR_TYPES.includes(s.name)) actorSymbols.add(resolveAlias(s))
    }
    if (actorSymbols.size !== ACTOR_TYPES.length) throw new Error('the actor types moved')
  }
  const isActorType = t =>
    (t.aliasSymbol && actorSymbols.has(t.aliasSymbol)) || (t.symbol && actorSymbols.has(t.symbol))
  const parts = t => {
    const out = []
    for (const p of t.flags & TF.Union ? t.types : [t]) {
      if (p.flags & (TF.Null | TF.Undefined | TF.Void)) continue
      out.push(p)
    }
    return out
  }
  // An alias of a carrier (`type AppContext = Context<AppEnv>`) is the carrier: both symbols count.
  const isCarrier = t =>
    [t.aliasSymbol, t.symbol].some(
      s =>
        s &&
        CARRIER_TYPES.some(
          c =>
            c.name === s.name &&
            (s.declarations ?? []).some(d => rel(d.getSourceFile().fileName).includes(c.file))
        )
    )
  const isView = t => VIEW_MEMBERS.every(m => t.getProperty(m))
  const isFunction = t => t.getCallSignatures().length > 0 && t.getProperties().length < 3
  const PRIMITIVE =
    TF.StringLike |
    TF.NumberLike |
    TF.BooleanLike |
    TF.BigIntLike |
    TF.ESSymbolLike |
    TF.Never |
    TF.Unknown |
    TF.Any

  /** What a type reaches to `DEPTH`: `{ view, tenant, actor, carrier }`. */
  function walk(type, name, depth, found, seen) {
    if (name && TENANT_NAMES.has(name)) found.tenant = true
    if (!type) return
    if (isActorType(type)) found.actor = true
    for (const t of parts(type)) {
      if (isActorType(t)) {
        found.actor = true
        continue
      }
      if (t.flags & PRIMITIVE) continue
      if (isCarrier(t)) {
        found.carrier = true
        found.actor = true
      }
      if (isView(t)) {
        found.view = true
        continue
      }
      if (isFunction(t) || depth >= DEPTH || seen.has(t)) continue
      seen.add(t)
      for (const prop of checker.getPropertiesOfType(t)) {
        const decl = prop.valueDeclaration ?? prop.declarations?.[0]
        const pt = decl
          ? checker.getTypeOfSymbolAtLocation(prop, decl)
          : checker.getTypeOfSymbol(prop)
        walk(pt, prop.name, depth + 1, found, seen)
      }
      seen.delete(t)
    }
  }
  const unwrapPromise = t => {
    const s = t.symbol ?? t.aliasSymbol
    if (s?.name === 'Promise') return checker.getTypeArguments(t)?.[0] ?? t
    return t
  }

  // -- the functions
  const functions = []
  for (const sf of program.getSourceFiles()) {
    const file = rel(sf.fileName)
    const p = placement.get(file)
    if (p?.kind !== 'package' || !SERVER_PACKAGES.includes(p.group)) continue
    for (const stmt of sf.statements) {
      const exported = ts.getCombinedModifierFlags(stmt) & ts.ModifierFlags.Export
      if (!exported) continue
      const decls = []
      if (ts.isFunctionDeclaration(stmt) && stmt.body && stmt.name) decls.push([stmt.name, stmt])
      if (ts.isVariableStatement(stmt)) {
        for (const d of stmt.declarationList.declarations) {
          if (
            ts.isIdentifier(d.name) &&
            d.initializer &&
            (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer))
          ) {
            decls.push([d.name, d])
          }
        }
      }
      for (const [id, decl] of decls) {
        const name = id.text
        const origin = `${file}#${name}`
        const sym = checker.getSymbolAtLocation(id)
        const type = sym && checker.getTypeOfSymbolAtLocation(sym, id)
        const sigs = type?.getCallSignatures() ?? []
        let touches = false
        let fails = false
        let constructs = false
        let carrier = false
        for (const sig of sigs) {
          const found = { view: false, tenant: false, actor: false, carrier: false }
          for (const param of sig.getParameters()) {
            const pd = param.valueDeclaration
            const pt = pd
              ? checker.getTypeOfSymbolAtLocation(param, pd)
              : checker.getTypeOfSymbol(param)
            walk(pt, param.name, 0, found, new Set())
          }
          const ret = { view: false, tenant: false, actor: false, carrier: false }
          walk(unwrapPromise(sig.getReturnType()), null, 0, ret, new Set())
          if (ret.actor) constructs = true
          if (found.carrier) carrier = true
          if (found.view && found.tenant) {
            touches = true
            if (!found.actor) fails = true
          }
        }
        const reachers = reach.get(origin) ?? new Set()
        const kitReach = [...reachers].filter(r => r !== 'app' && r !== `kit:${p.group}`)
        functions.push({
          file,
          name,
          line: sf.getLineAndCharacterOfPosition(decl.getStart()).line + 1,
          group: p.group,
          tier: tierOf.get(origin) ?? 'private',
          reach: reachers.has('app') ? 'app' : kitReach.length > 0 ? 'kit' : 'none',
          touches,
          fails: fails && !constructs,
          constructor: fails && constructs,
          carrier,
          readOnly: !/\.(insert|update|delete|transaction)\(/.test(decl.getText()),
        })
      }
    }
  }
  const exempt = new Set(ACTOR_EXEMPT.map(e => `${e.file}#${e.name}`))
  for (const f of functions) {
    if (f.fails && exempt.has(`${f.file}#${f.name}`)) {
      f.fails = false
      f.exempt = true
    }
  }
  const stale = ACTOR_EXEMPT.filter(
    e => !functions.some(f => f.exempt && f.file === e.file && f.name === e.name)
  )
  return { functions, stale }
}

/** Counts per package: `{ [pkg]: { functions, touch, fail } }`, and by reach and tier. */
export function summarise(functions) {
  const byPackage = Object.fromEntries(
    SERVER_PACKAGES.map(p => [p, { functions: 0, touch: 0, fail: 0 }])
  )
  const byReach = {}
  for (const f of functions) {
    const row = byPackage[f.group]
    row.functions += 1
    if (f.touches) row.touch += 1
    if (f.fails) row.fail += 1
    if (!f.touches) continue
    const k = `${f.reach} ${f.tier}`
    byReach[k] ??= { pass: 0, fail: 0 }
    byReach[k][f.fails ? 'fail' : 'pass'] += 1
  }
  return { byPackage, byReach }
}

/** The text report: per package, by reach and tier, then every failing function reached from the app. */
export function formatActorMeasure({ functions, stale }) {
  const { byPackage, byReach } = summarise(functions)
  const out = ['actor rule: exported functions with a body / touch tenant data / fail']
  for (const [pkg, r] of Object.entries(byPackage)) {
    out.push(
      `  ${pkg.padEnd(26)}${String(r.functions).padStart(5)}${String(r.touch).padStart(6)}${String(r.fail).padStart(6)}`
    )
  }
  out.push('by reach and tier (pass / fail):')
  for (const k of Object.keys(byReach).sort()) {
    out.push(
      `  ${k.padEnd(26)}${String(byReach[k].pass).padStart(5)}${String(byReach[k].fail).padStart(6)}`
    )
  }
  const app = functions.filter(f => f.fails && f.reach === 'app')
  out.push(`failing, reached from the app: ${app.length}`)
  for (const f of app.sort((a, b) => (a.file + a.name < b.file + b.name ? -1 : 1))) {
    out.push(
      `  ${f.group.padEnd(12)} ${f.tier.padEnd(13)} ${f.file}#${f.name}${f.readOnly ? '' : ' (writes)'}`
    )
  }
  for (const e of stale) out.push(`  stale exemption: ${e.file}#${e.name}`)
  return out
}

/** Read `uses` from plugin manifests on disk (`plugin.json` paths). */
export function readUses(files) {
  return files.map(f => {
    const m = JSON.parse(fs.readFileSync(f, 'utf8'))
    return { plugin: m.id ?? f, uses: m.uses ?? {} }
  })
}
