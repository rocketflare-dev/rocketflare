/**
 * The actor rule (`.claude/rules/kit-maintainer.md`, "Package boundaries"): no
 * function an app or a plugin can call touches a tenant's data without an actor. Kit repository
 * only (`kitOnly`). `pnpm kit:boundaries` enforces it; `pnpm kit:ledger --actors` prints the
 * whole measure, judged and unjudged.
 *
 * - **A function** is an exported declaration with a body (`export function f`,
 *   `export const f = (…) => …` / `function (…)`) in a file of a server package
 *   (`SERVER_PACKAGES`; the plugin entries are kit-sdk's, one of them). Each of its call
 *   signatures is judged (an overloaded function fails when any overload does).
 * - **Touches tenant data**: its parameter types reach, to depth 2 (a parameter's type, the
 *   types of its properties, theirs), a **database view** (a type with `select`, `insert` and
 *   `transaction`) AND a **tenant** (a parameter or property named `tenantId` or `tenant`).
 *   Neither a view nor a function type is walked into.
 * - **Reaches the actor**: one of those types is `Actor`, `PersonActor`, `SystemActor` or
 *   `PublicActor` (`apps/web/src/permissions/actor.ts`), by TYPE IDENTITY (a union holding one
 *   counts; `null` and `undefined` are stripped first, so an optional `actor?` counts). A
 *   parameter typed by a `CARRIER_TYPES` entry, or an alias of one, reaches it: the carrier holds
 *   the actor deeper than depth 2.
 * - **Judged** (`public`): a function some PUBLIC entry exports, resolved to its declaration
 *   through re-exports — a server package's `public` entries (`PACKAGE_ENTRIES`). A kit-internal or private function is measured, never judged: no app or
 *   plugin can call it. (`@testkit/*` is not judged: it writes a test's fixtures and never runs in
 *   a deployment. The UI and CLI entries hold no database.)
 * - **Passes** when it touches no tenant data, reaches the actor, is a **constructor** (its return
 *   type reaches `Actor`), or is EXEMPT: named in `ACTOR_EXEMPT` with a kind and a reason the
 *   checker confirms — `deprecated` (its declaration carries `@deprecated`, and the reason says
 *   `deprecated: carried to the plugin majors`), `read-only` (its own body calls no `.insert(`,
 *   `.update(`, `.delete(`, `.transaction(` or `.execute(` — a shallow test, so each is still
 *   named), or
 *   `by-design` (a reason in words). An exemption whose check fails does not exempt, and is a
 *   problem; one that matches no judged failing function is stale, also a problem.
 * - **The baseline** (`scripts/kit-actor-baseline.txt`, `file#name` per line) holds the public
 *   functions that failed when the rule was made, each a TODO for the narrowing slices. It may
 *   only shrink: a judged failure not on it fails, and a line that no longer fails is reported
 *   until `pnpm kit:boundaries --update` removes it (which never adds one).
 *
 * **Tier** is the best tier of any entry exporting the declaration (`public`, `kit-internal`),
 * else `private`. **Reach** is who imports it, resolved to the declaration, tests left out: `app`
 * (a shell, domain or plugin file, or a published plugin's recorded `uses` when given), `kit` (only files of other
 * kit packages), `none`.
 */

import fs from 'node:fs'
import path from 'node:path'
import { kitFile } from '../../packages/kit-tools/src/repository/kit-files.mjs'
import { analyse, classifyFile, compileMap } from './kit-boundaries.mjs'
import { subpathOf } from './kit-packages.mjs'
import { packageEntries } from './ledger-entries.mjs'
import { createProgram, loadTypeScript } from './ledger-hash.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '../..')

/** The packages whose exports may touch a tenant's rows (the rule judges these). */
export const SERVER_PACKAGES = Object.freeze([
  'kit-core',
  'kit-ai',
  'kit-agents',
  'kit-integrations',
  'kit-mcp',
  'kit-sdk',
  'kit-platform-cloudflare',
])

/** Where `Actor` and its kinds are declared: package and subpath (`./kit-files.mjs`). */
export const ACTOR_FILE = 'kit-core/permissions/internal/actor'
export const ACTOR_TYPES = Object.freeze(['Actor', 'PersonActor', 'SystemActor', 'PublicActor'])

/** The baseline of judged functions that fail: may only shrink. */
export const ACTOR_BASELINE_FILE = 'scripts/kit-actor-baseline.txt'

/**
 * Types that HOLD the actor deeper than the walk's depth: a parameter of one counts as reaching
 * it. Matched by name and declaring file, on the type's own symbol or its alias's.
 */
export const CARRIER_TYPES = Object.freeze([
  Object.freeze({
    name: 'Context',
    file: 'node_modules/hono/',
    reason:
      "a Hono request context: its `var.auth` is the request's `AuthContext`, whose `actor` is the request's person (depth 3)",
  }),
])

/** The reason a `deprecated` exemption states: the form is kept for published plugins until 1.1. */
export const DEPRECATED_REASON = 'deprecated: carried to the plugin majors'

/** The exemption kinds, each with what the checker confirms. */
export const EXEMPTION_KINDS = Object.freeze(['deprecated', 'read-only', 'by-design'])

/**
 * Named exemptions: a judged function that touches a tenant's rows with no actor, matched by file
 * (a kit file by package and subpath, `./kit-files.mjs`) and name. Each has a `kind` the checker confirms and a `reason` in words.
 */
export const ACTOR_EXEMPT = Object.freeze([
  Object.freeze({
    file: 'kit-integrations/credentials',
    name: 'credentialNames',
    kind: 'by-design',
    reason:
      'the vault: values are sealed bound to their row and read only by the connect flows, the client and the test kit’s `connectAs`; the act is recorded by the caller’s own span, audit row or activity event',
  }),
  Object.freeze({
    file: 'kit-integrations/credentials',
    name: 'deleteCredentials',
    kind: 'by-design',
    reason:
      'the vault: values are sealed bound to their row and read only by the connect flows, the client and the test kit’s `connectAs`; the act is recorded by the caller’s own span, audit row or activity event',
  }),
  Object.freeze({
    file: 'kit-integrations/credentials',
    name: 'putCredential',
    kind: 'by-design',
    reason:
      'the vault: values are sealed bound to their row and read only by the connect flows, the client and the test kit’s `connectAs`; the act is recorded by the caller’s own span, audit row or activity event',
  }),
  Object.freeze({
    file: 'kit-integrations/credentials',
    name: 'readCredentials',
    kind: 'by-design',
    reason:
      'the vault: values are sealed bound to their row and read only by the connect flows, the client and the test kit’s `connectAs`; the act is recorded by the caller’s own span, audit row or activity event',
  }),
  Object.freeze({
    file: 'kit-integrations/health',
    name: 'recentTotals',
    kind: 'by-design',
    reason:
      'a per-day call counter holds counts and no person’s data; who a call ran as is on its own span, and every state it causes is an activity event naming the actor',
  }),
  Object.freeze({
    file: 'kit-integrations/health',
    name: 'recordCall',
    kind: 'by-design',
    reason:
      'a per-day call counter holds counts and no person’s data; who a call ran as is on its own span, and every state it causes is an activity event naming the actor',
  }),
  Object.freeze({
    file: 'kit-integrations/notices',
    name: 'sendExpiryNotices',
    kind: 'by-design',
    reason:
      'the reminders are messages TO the people who can act (as `notify`), written by the hourly system task; the memory it keeps is which stage was sent',
  }),
  Object.freeze({
    file: 'kit-core/files/internal/storage',
    name: 'storeUploadedFile',
    kind: 'by-design',
    reason:
      'writes the `files` index row only, which has no actor column: `ownerUserId` is whose file it is; who stored it is on the caller’s own activity row (the upload route’s `file.uploaded`, a unit’s own)',
  }),
  Object.freeze({
    file: 'kit-core/files/internal/storage',
    name: 'recordStoredFile',
    kind: 'by-design',
    reason:
      'as `storeUploadedFile`: the `files` index row, the act recorded by the caller’s own row',
  }),
  Object.freeze({
    file: 'kit-core/notifications/notifications',
    name: 'notify',
    kind: 'by-design',
    reason:
      'a notification is a message TO `userId`, with no actor columns; the act that caused it is recorded by the caller’s own activity or audit row',
  }),
  Object.freeze({
    file: 'kit-core/notifications/notifications',
    name: 'notifyMany',
    kind: 'by-design',
    reason: 'as `notify`: messages to people, the act recorded by the caller’s own row',
  }),
  Object.freeze({
    file: 'kit-core/notifications/notifications',
    name: 'rewordNotificationsByData',
    kind: 'by-design',
    reason:
      'as `notify`: it rewrites the words of messages to people, which have no actor columns; the act that half-settled them is recorded by the caller’s own row',
  }),
  Object.freeze({
    file: 'kit-ai/knowledge/documents/documents',
    name: 'listSourceDocuments',
    kind: 'read-only',
    reason:
      'a read under the caller’s `AccessScope` (tenant, user, groups, units), which is the reader: nothing is written, so there is no act to attribute',
  }),
  Object.freeze({
    file: 'kit-ai/knowledge/documents/documents',
    name: 'readDocumentText',
    kind: 'read-only',
    reason: 'as `listSourceDocuments`: windows read under the caller’s `AccessScope`',
  }),
  Object.freeze({
    file: 'kit-sdk/knowledge',
    name: 'listKnowledgeDocuments',
    kind: 'read-only',
    reason:
      'the plugin entry of `listSourceDocuments`, read under `ctx.scope`; released in 1.4.0 taking `{ db, scope }`, so a required actor would break its callers for a read that records nothing',
  }),
  Object.freeze({
    file: 'kit-sdk/knowledge',
    name: 'readKnowledgeDocumentText',
    kind: 'read-only',
    reason: 'as `listKnowledgeDocuments`: the plugin entry of `readDocumentText`',
  }),
  Object.freeze({
    file: 'kit-ai/spend/usage',
    name: 'recordUsage',
    kind: 'by-design',
    reason:
      'a meter: `userId` is who is billed and whose daily cap it counts against, `domain` the unit; who acted is on the activity or audit row of the same work',
  }),
  Object.freeze({
    file: 'kit-core/org/internal/domain-switch',
    name: 'requireUnitOn',
    kind: 'read-only',
    reason:
      'a guard whose answer is the same for every caller by design: a unit switched off runs no code whoever calls',
  }),
  Object.freeze({
    file: 'kit-ai/knowledge/documents/ingest',
    name: 'ingestText',
    kind: 'by-design',
    reason:
      'the step under the doors that admit a caller (the documents route’s `create Document`, the SDK’s `ingestDocument(ctx, …)`, an agent’s tool); the jobs it queues are stamped by the producer it is handed',
  }),
  Object.freeze({
    file: 'kit-sdk/ai',
    name: 'chatModelAvailable',
    kind: 'read-only',
    reason:
      'its answer is the organisation’s configuration (is a chat model set up?): the same for every caller',
  }),
])

const DEPTH = 2
const TENANT_NAMES = new Set(['tenantId', 'tenant'])
const VIEW_MEMBERS = ['select', 'insert', 'transaction']
const WRITE_CALL = /\.(insert|update|delete|transaction|execute)\(/

/**
 * Judge the exported functions of `sourceFiles` (each `{ sf, file, group }`) by type, over one
 * program's checker. Pure over its inputs, so a fixture program exercises exactly what the repo
 * run does. `tierOf(origin)` / `reachOf(origin, group)` answer per `file#name`.
 */
export function judgeFunctions({
  ts,
  checker,
  sourceFiles,
  actorSymbols,
  isCarrierDeclaration = () => false,
  tierOf = () => 'public',
  reachOf = () => 'none',
  exemptions = ACTOR_EXEMPT,
}) {
  const TF = ts.TypeFlags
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
      s => s && (s.declarations ?? []).some(d => isCarrierDeclaration(s.name, d))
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
  const deprecatedTag = node => ts.getJSDocTags(node).some(tag => tag.tagName.text === 'deprecated')

  const functions = []
  for (const { sf, file, group } of sourceFiles) {
    for (const stmt of sf.statements) {
      const exported = ts.getCombinedModifierFlags(stmt) & ts.ModifierFlags.Export
      if (!exported) continue
      const decls = []
      if (ts.isFunctionDeclaration(stmt) && stmt.body && stmt.name) {
        decls.push([stmt.name, stmt, stmt])
      }
      if (ts.isVariableStatement(stmt)) {
        for (const d of stmt.declarationList.declarations) {
          if (
            ts.isIdentifier(d.name) &&
            d.initializer &&
            (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer))
          ) {
            decls.push([d.name, d, stmt])
          }
        }
      }
      for (const [id, decl, docNode] of decls) {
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
        const tier = tierOf(origin)
        functions.push({
          file,
          name,
          line: sf.getLineAndCharacterOfPosition(decl.getStart()).line + 1,
          group,
          tier,
          reach: reachOf(origin, group),
          touches,
          judged: touches && tier === 'public',
          fails: fails && !constructs,
          constructor: fails && constructs,
          carrier,
          deprecated: deprecatedTag(docNode),
          readOnly: !WRITE_CALL.test(decl.getText()),
        })
      }
    }
  }

  // -- the exemptions, each checked before it exempts anything
  const problems = []
  const valid = []
  for (const e of exemptions) {
    const where = `${e.file}#${e.name}`
    if (typeof e.reason !== 'string' || e.reason.trim() === '') {
      problems.push(`exemption ${where} has no reason`)
      continue
    }
    if (!EXEMPTION_KINDS.includes(e.kind)) {
      problems.push(`exemption ${where} has no kind (one of ${EXEMPTION_KINDS.join(', ')})`)
      continue
    }
    const f = functions.find(x => x.file === e.file && x.name === e.name)
    if (e.kind === 'deprecated') {
      if (!e.reason.startsWith(DEPRECATED_REASON)) {
        problems.push(
          `exemption ${where} is kind deprecated; its reason starts "${DEPRECATED_REASON}"`
        )
        continue
      }
      if (f && !f.deprecated) {
        problems.push(
          `exemption ${where} says deprecated, and its declaration carries no @deprecated tag: move its callers to the replacement and remove the exemption, or restore the tag`
        )
        continue
      }
    }
    if (e.kind === 'read-only' && f && !f.readOnly) {
      problems.push(
        `exemption ${where} says read-only, and its body writes (.insert/.update/.delete/.transaction/.execute)`
      )
      continue
    }
    valid.push(e)
  }
  const exempt = new Set(valid.map(e => `${e.file}#${e.name}`))
  for (const f of functions) {
    if (f.judged && f.fails && exempt.has(`${f.file}#${f.name}`)) {
      f.fails = false
      f.exempt = true
    }
  }
  const stale = valid.filter(
    e => !functions.some(f => f.exempt && f.file === e.file && f.name === e.name)
  )
  return { functions, stale, problems }
}

/**
 * The measure over the web program. `uses` is the published plugins' recorded `uses`
 * (`[{ plugin, uses: { entry: [names] } }]`) that count as reached from the app.
 */
/** A test file: under a `tests/` folder, or named `*.test.*`. */
const TEST_FILE = /(^|[\\/])tests[\\/]|\.test\.[cm]?[jt]sx?$/

export function measureActorRule({
  repoRoot = REPO_ROOT,
  cache = new Map(),
  uses = [],
  exemptions: named = ACTOR_EXEMPT,
} = {}) {
  // A kit key names its file wherever the package is; any other entry is a repo path already.
  const exemptions = named.map(e =>
    /^kit-[a-z-]+(?:\/|$)/.test(e.file) ? { ...e, file: kitFile(e.file, { repoRoot }) } : e
  )
  const ts = loadTypeScript()
  const SF = ts.SymbolFlags
  const placed = analyse(repoRoot).files
  const placement = new Map(placed.map(f => [f.file, f]))
  const rel = abs => path.relative(repoRoot, abs).split(path.sep).join('/')

  const entries = packageEntries(repoRoot)
  const program = createProgram(ts, {
    configPath: path.join(repoRoot, 'apps/web/tsconfig.json'),
    repoRoot,
    cache,
    // Tests are not reach: whether a function is judged depends only on the entry exporting it,
    // and a test calling it is not an app or a plugin calling it. Leaving them out is ~1.5 s.
    skipRoot: f => TEST_FILE.test(f),
  })
  const checker = program.getTypeChecker()
  const options = program.getCompilerOptions()
  const resolveAlias = s => (s && s.flags & SF.Alias ? checker.getAliasedSymbol(s) : s)
  const originOf = decl => {
    const name = decl.name && ts.isIdentifier(decl.name) ? decl.name.text : null
    return name ? `${rel(decl.getSourceFile().fileName)}#${name}` : null
  }

  // -- tiers: every package entry's exports, and the judged plugin entries', resolved
  const tiers = new Map()
  const rank = { public: 2, 'kit-internal': 1 }
  const markTier = (file, tier) => {
    const sf = program.getSourceFile(path.join(repoRoot, file))
    const mod = sf && checker.getSymbolAtLocation(sf)
    if (!mod) return
    for (const s of checker.getExportsOfModule(mod)) {
      for (const d of resolveAlias(s).declarations ?? []) {
        const o = originOf(d)
        if (o && (rank[tier] ?? 0) > (rank[tiers.get(o)] ?? 0)) tiers.set(o, tier)
      }
    }
  }
  for (const [pkg, list] of entries) {
    if (!SERVER_PACKAGES.includes(pkg)) continue
    for (const e of list) markTier(e.file, e.tier)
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

  // -- the actor types
  const actorSymbols = new Set()
  {
    const sf = program.getSourceFile(path.join(repoRoot, kitFile(ACTOR_FILE, { repoRoot })))
    const mod = sf && checker.getSymbolAtLocation(sf)
    if (!mod) throw new Error(`${ACTOR_FILE}: not in the program`)
    for (const s of checker.getExportsOfModule(mod)) {
      if (ACTOR_TYPES.includes(s.name)) actorSymbols.add(resolveAlias(s))
    }
    if (actorSymbols.size !== ACTOR_TYPES.length) throw new Error('the actor types moved')
  }

  // -- the files whose functions are measured: server packages, and the judged entries' own
  const sourceFiles = []
  for (const sf of program.getSourceFiles()) {
    const file = rel(sf.fileName)
    const p = placement.get(file)
    if (p?.kind === 'package' && SERVER_PACKAGES.includes(p.group)) {
      sourceFiles.push({ sf, file, group: p.group })
    }
  }

  return judgeFunctions({
    ts,
    checker,
    sourceFiles,
    actorSymbols,
    exemptions,
    isCarrierDeclaration: (name, d) =>
      CARRIER_TYPES.some(c => c.name === name && rel(d.getSourceFile().fileName).includes(c.file)),
    tierOf: origin => tiers.get(origin) ?? 'private',
    reachOf: (origin, group) => {
      const reachers = reach.get(origin) ?? new Set()
      const kitReach = [...reachers].filter(r => r !== 'app' && r !== `kit:${group}`)
      return reachers.has('app') ? 'app' : kitReach.length > 0 ? 'kit' : 'none'
    },
  })
}

// ---------------------------------------------------------------- the check

/** The baseline's lines (`file#name`), comments and blanks dropped. */
export function readActorBaseline(repoRoot = REPO_ROOT) {
  const file = path.join(repoRoot, ACTOR_BASELINE_FILE)
  if (!fs.existsSync(file)) return []
  return fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .map(l => l.trim())
    .filter(l => l && !l.startsWith('#'))
}

/** The baseline file for `lines`, sorted, with its header. */
export function formatActorBaseline(lines) {
  return `${[
    '# The actor rule: public functions that touch a tenant’s data with no actor (scripts/lib/kit-actor-rule.mjs).',
    '# May only shrink: give one an actor, or unexport it, then `pnpm kit:boundaries --update`. Never add a line.',
    ...[...new Set(lines)].sort(),
  ].join('\n')}\n`
}

/**
 * The rule against its baseline: `failures` (judged, failing, not on the baseline), `fixed`
 * (baseline lines that no longer fail), `stale` exemptions and exemption `problems`.
 */
export function checkActorRule(measure, baseline) {
  const failing = measure.functions.filter(f => f.judged && f.fails).map(f => `${f.file}#${f.name}`)
  const known = new Set(baseline.map(actorLineKey))
  const now = new Set(failing)
  const nowKeys = new Set(failing.map(actorLineKey))
  return {
    failing: [...now].sort(),
    failures: [...now].filter(k => !known.has(actorLineKey(k))).sort(),
    fixed: baseline.filter(k => !nowKeys.has(actorLineKey(k))).sort(),
    stale: measure.stale,
    problems: measure.problems,
  }
}

/**
 * The baseline `--update` writes: today's lines MINUS what no longer fails. Never adds one; a line
 * whose package file moved is written at the file's new path.
 */
export function updatedActorBaseline(check, baseline) {
  const known = new Set(baseline.map(actorLineKey))
  return check.failing.filter(k => known.has(actorLineKey(k)))
}

let classifier = null
/**
 * A baseline line as the function it names: `<package>/<subpath>#<name>` for a package file, so a
 * line written before the package moved still names the same function after; any other line as is.
 */
export function actorLineKey(line) {
  const at = line.lastIndexOf('#')
  if (at === -1) return line
  const file = line.slice(0, at)
  // The map by path alone (no tree): an old path and a moved path both place the file, so a
  // line written before the move keys the same as one written after.
  classifier ??= compileMap()
  const placed = classifyFile(file, { map: classifier, domains: [] })
  const sub = placed.kind === 'package' ? subpathOf(placed.group, file) : null
  return sub ? `${placed.group}/${sub.replace(/^\.\/?/, '')}${line.slice(at)}` : line
}

/** Counts per package: `{ [pkg]: { functions, touch, fail } }`, and by reach and tier. */
export function summarise(functions) {
  const byPackage = Object.fromEntries(
    [...SERVER_PACKAGES].map(p => [p, { functions: 0, touch: 0, fail: 0 }])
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

/** The text report: per package, by reach and tier, the judged failures, then the app-reached. */
export function formatActorMeasure({ functions, stale, problems = [] }) {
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
  const judged = functions.filter(f => f.judged)
  out.push(
    `judged (public): ${judged.length} touch tenant data, ${judged.filter(f => f.fails).length} fail, ${judged.filter(f => f.exempt).length} exempt, ${judged.filter(f => f.constructor).length} constructors`
  )
  const app = functions.filter(f => f.fails && f.reach === 'app')
  out.push(`failing, reached from the app: ${app.length}`)
  for (const f of app.sort((a, b) => (a.file + a.name < b.file + b.name ? -1 : 1))) {
    out.push(
      `  ${f.group.padEnd(12)} ${f.tier.padEnd(13)} ${f.file}#${f.name}${f.readOnly ? '' : ' (writes)'}`
    )
  }
  for (const e of stale) out.push(`  stale exemption: ${e.file}#${e.name}`)
  for (const p of problems) out.push(`  ${p}`)
  return out
}

/** Read `uses` from plugin manifests on disk (`plugin.json` paths). */
export function readUses(files) {
  return files.map(f => {
    const m = JSON.parse(fs.readFileSync(f, 'utf8'))
    return { plugin: m.id ?? f, uses: m.uses ?? {} }
  })
}
