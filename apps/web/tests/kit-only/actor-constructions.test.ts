/**
 * Who may build an actor. A system actor carries a unit's authority with no person behind it, so
 * only the dispatchers that run a unit's work build one — the job consumer, the cron and inbound
 * email dispatchers, the event delivery and the agent-run Workflow — and nothing else, kit, domain
 * or plugin, may forge one. A person is built only where an ability is built from a real
 * credential, and the public actor only on the public-route path. The entry lists keep
 * `permissions/system-actor` kit-internal (no shell, domain or plugin may import it); this scan
 * pins the narrower rule inside the kit, over parsed code, so a comment or a string never counts.
 */
import fs from 'node:fs'
import path from 'node:path'
import { parseSync } from 'oxc-parser'
import { describe, expect, it } from 'vitest'

const SRC = path.resolve(import.meta.dirname, '../../src')

/** Who may name each constructor, as paths under `apps/web/src`. */
const ALLOWED: Record<string, readonly string[]> = {
  systemActor: [
    'permissions/system-actor.ts',
    'api/queues/jobs.ts',
    'api/scheduled.ts',
    'api/email.ts',
    'api/queues/handlers/event-deliver.ts',
    'api/services/agents/run-actor.ts',
  ],
  personActor: [
    'permissions/actor.ts',
    'permissions/index.ts',
    'api/middleware/auth.ts',
    'api/services/member-ability.ts',
  ],
  PUBLIC_ACTOR: ['permissions/actor.ts', 'permissions/index.ts', 'plugins/api/public.ts'],
}

/** Files allowed an object literal `{ kind: 'person' | 'system' | 'public', … }` of an actor. */
const LITERAL_ALLOWED: Record<string, readonly string[]> = {
  person: ['permissions/actor.ts', 'permissions/roles.ts'],
  // `job-actor.ts` writes a job's STAMP of the same shape; the consumer turns it back into an
  // actor only through `systemActor`.
  system: ['permissions/system-actor.ts', 'api/services/job-actor.ts'],
  public: ['permissions/actor.ts'],
}

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return sourceFiles(full)
    return /\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith('.d.ts') ? [full] : []
  })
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
      if (from.endsWith('permissions/system-actor')) names.add('systemActor')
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

function findings(): Finding[] {
  const out: Finding[] = []
  for (const full of sourceFiles(SRC)) {
    const file = path.relative(SRC, full).split(path.sep).join('/')
    const { names, literals } = scan(full, fs.readFileSync(full, 'utf8'))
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
  it('only the dispatchers build a system actor, only ability sites a person, only the public path the public', () => {
    expect(findings()).toEqual([])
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
