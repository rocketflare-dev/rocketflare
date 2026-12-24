/**
 * Who may build an actor. A system actor carries a unit's authority with no person behind it, so
 * only the dispatchers that run a unit's work build one — the job consumer, the cron and inbound
 * email dispatchers, the event delivery, the agent-run Workflow and a plugin Workflow's steps — and
 * nothing else, kit, domain or plugin, may forge one. A person is built only where an ability is
 * built from a real credential, and the public actor only on the public-route path and a plugin's
 * sign-in. The entry lists keep
 * `permissions/system-actor` kit-internal (no shell, domain or plugin may import it); this scan
 * pins the narrower rule inside the kit, over parsed code, so a comment or a string never counts.
 */
import fs from 'node:fs'
import path from 'node:path'
import { sourceFiles, WEB_ROOT } from '@rocketflare/kit-testkit/fixtures/source-files'
import { fileOf } from '@rocketflare/kit-tools/repository/kit-files'
import { parseSync } from 'oxc-parser'
import { describe, expect, it } from 'vitest'

const REPO_ROOT = path.resolve(WEB_ROOT, '../..')

/**
 * Who may name each constructor: a kit file by its key (`<package>/<subpath>`,
 * `packages/kit-tools/src/repository/kit-files.mjs`), wherever its package is.
 */
const ALLOWED_KEYS: Record<string, readonly string[]> = {
  systemActor: [
    'kit-core/permissions/internal/system-actor',
    'kit-core/jobs/internal/consumer',
    'kit-core/jobs/internal/scheduled',
    'kit-core/email/internal/inbound',
    'kit-core/events/event-deliver',
    // An external person's invitation mail: the kit's own job, whoever caused it.
    'kit-core/identity/sign-in/internal/site-access',
    // An after-commit unit hook's platform, re-stamped for its unit (`afterCommitFor`).
    'kit-core/units/unit-hooks',
    'kit-agents/runs/run-actor',
    // A plugin's Workflow steps, run as the Workflow's unit when no actor is handed in.
    'kit-sdk/workflow',
  ],
  personActor: [
    'kit-core/permissions/internal/actor',
    'kit-core/permissions/internal/index',
    'kit-core/http/middleware/auth',
    'kit-core/permissions/internal/member-ability',
    // A visitor of a public site, only as who invites or leaves (`identityFor`): no ability.
    'kit-core/http/middleware/internal/public-site-visitor',
  ],
  PUBLIC_ACTOR: [
    'kit-core/permissions/internal/actor',
    'kit-core/permissions/internal/index',
    'kit-sdk/public',
    // A plugin's sign-in: the identity seam's provisioning context, before anybody is proved.
    'kit-sdk/identity',
    // The egress check's stub tool context: it only calls the units' tool builders, over no
    // database, and never runs a tool.
    'kit-ai/tool-loop/internal/egress',
  ],
}

/** Files allowed an object literal `{ kind: 'person' | 'system' | 'public', … }` of an actor. */
const LITERAL_ALLOWED_KEYS: Record<string, readonly string[]> = {
  person: ['kit-core/permissions/internal/actor', 'kit-core/permissions/roles'],
  // `job-actor` writes a job's STAMP of the same shape; the consumer turns it back into an
  // actor only through `systemActor`.
  system: ['kit-core/permissions/internal/system-actor', 'kit-core/jobs/internal/job-actor'],
  public: ['kit-core/permissions/internal/actor'],
}

/** Each list's keys as repo-relative files. */
const filesOf = (lists: Record<string, readonly string[]>) =>
  Object.fromEntries(Object.entries(lists).map(([k, keys]) => [k, keys.map(key => fileOf(key))]))
const ALLOWED: Record<string, readonly string[]> = filesOf(ALLOWED_KEYS)
const LITERAL_ALLOWED: Record<string, readonly string[]> = filesOf(LITERAL_ALLOWED_KEYS)

/**
 * The test and eval kits, by name: they build actors the way a test does (a fixture's system
 * actor, a conformance suite's person), which is what the rule keeps out of shipped code.
 */
const HARNESS = /^packages\/kit-(testkit|evals)\//

/**
 * Every source file the scan reads, repo-relative: the app's `src/` and every workspace
 * package's `src/` (`sourceFiles`) but the harness's (`HARNESS`), so the kit's own files are
 * scanned wherever they sit.
 */
function scannedFiles(): string[] {
  return sourceFiles()
    .filter(f => !f.endsWith('.d.ts'))
    .map(f => path.relative(REPO_ROOT, path.join(WEB_ROOT, f)).split(path.sep).join('/'))
    .filter(f => !HARNESS.test(f))
}

interface Finding {
  file: string
  what: string
}

type Node = { type?: string; [key: string]: unknown }

function walk(node: unknown, visit: (n: Node) => void): void {
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) {
    for (const child of node) walk(child, visit)
    return
  }
  const n = node as Node
  if (typeof n.type === 'string') visit(n)
  for (const key of Object.keys(n)) {
    if (key === 'parent') continue
    walk(n[key], visit)
  }
}

/** Every name a file references or imports, and every actor-shaped object literal it builds. */
function scan(file: string, source: string): { names: Set<string>; literals: Set<string> } {
  const result = parseSync(file, source, { sourceType: 'module' })
  if (result.errors.length > 0) throw new Error(`${file}: ${result.errors[0]?.message}`)
  const names = new Set<string>()
  const literals = new Set<string>()
  walk(result.program, n => {
    if (n.type === 'Identifier' || n.type === 'IdentifierReference') {
      names.add(String(n.name))
    }
    if (n.type === 'ImportDeclaration') {
      const from = String((n.source as Node).value)
      if (/permissions\/(internal\/)?system-actor$/.test(from)) names.add('systemActor')
    }
    if (n.type === 'ObjectExpression') {
      for (const p of (n.properties as Node[]) ?? []) {
        const key = p.key as Node | undefined
        const value = p.value as Node | undefined
        if (
          p.type === 'Property' &&
          key &&
          (key.name === 'kind' || key.value === 'kind') &&
          value?.type === 'Literal' &&
          typeof value.value === 'string' &&
          value.value in LITERAL_ALLOWED
        ) {
          const others = ((n.properties as Node[]) ?? []).map(
            q => (q.key as Node | undefined)?.name
          )
          // An actor-shaped literal: a person names a userId and via, a system actor a unit, the
          // public nothing else. Other `kind` unions (a job's stamp, a route's kind) are not.
          const actorShaped =
            (value.value === 'person' && others.includes('via') && others.includes('groupIds')) ||
            (value.value === 'system' && others.includes('unit') && !others.includes('type')) ||
            (value.value === 'public' && others.length === 1)
          if (actorShaped) literals.add(value.value as string)
        }
      }
    }
  })
  return { names, literals }
}

/** What every scanned file names: `{ file, names, literals }`. */
function scanAll() {
  return scannedFiles().map(file => ({
    file,
    ...scan(file, fs.readFileSync(path.join(REPO_ROOT, file), 'utf8')),
  }))
}

function findings(scanned = scanAll()): Finding[] {
  const out: Finding[] = []
  for (const { file, names, literals } of scanned) {
    for (const [name, allowed] of Object.entries(ALLOWED)) {
      if (names.has(name) && !allowed.includes(file)) out.push({ file, what: name })
    }
    for (const kind of literals) {
      if (!LITERAL_ALLOWED[kind]?.includes(file)) out.push({ file, what: `{ kind: '${kind}' }` })
    }
  }
  return out
}

describe('who builds an actor', () => {
  const scanned = scanAll()

  it('only the dispatchers build a system actor, only ability sites a person, only the public path the public', () => {
    expect(findings(scanned)).toEqual([])
  })

  it('scans the kit packages as well as the app, and every listed file still names its constructor', () => {
    // A scan that reads only the app's `src/` passes with the kit's constructors out of sight.
    const files = scanned.map(s => s.file)
    expect(files.length).toBeGreaterThan(900)
    for (const id of ['kit-core', 'kit-agents', 'kit-sdk']) {
      expect(files.filter(f => f.startsWith(`packages/${id}/src/`)).length, id).toBeGreaterThan(20)
    }
    const byFile = new Map(scanned.map(s => [s.file, s]))
    const stale: string[] = []
    for (const [name, allowed] of Object.entries(ALLOWED)) {
      for (const f of allowed) if (!byFile.get(f)?.names.has(name)) stale.push(`${f}: ${name}`)
    }
    for (const [kind, allowed] of Object.entries(LITERAL_ALLOWED)) {
      for (const f of allowed) {
        if (!byFile.get(f)?.literals.has(kind)) stale.push(`${f}: { kind: '${kind}' }`)
      }
    }
    expect(stale).toEqual([])
  })

  it('the scan sees a construction outside the list, and not one in a comment', () => {
    const forged = scan(
      'forged.ts',
      "import { systemActor } from '../permissions/system-actor'\nexport const a = systemActor('kit:core')"
    )
    expect(forged.names.has('systemActor')).toBe(true)
    const literal = scan('literal.ts', "export const a = { kind: 'system', unit: 'kit:core' }")
    expect([...literal.literals]).toEqual(['system'])
    const commented = scan('commented.ts', "// systemActor('kit:core')\nexport const a = 1")
    expect(commented.names.has('systemActor')).toBe(false)
  })
})
