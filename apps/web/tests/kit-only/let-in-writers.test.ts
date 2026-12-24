/**
 * Every function in the kit's source that writes a staff membership or the platform role also says
 * that the person was let in (`kit-core/src/identity/external-only.ts`): the deletion of an outside
 * person's account goes by that alone, so a writer that forgets makes a member of staff deletable.
 * Over parsed code; a function is a top-level declaration.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { sourceFiles, WEB_ROOT } from '@rocketflare/kit-testkit/fixtures/source-files'
import { parseSync } from 'oxc-parser'
import { expect, it } from 'vitest'

/** `<package>/<file> <function>` that need not, and why. */
const ALLOWED: Readonly<Record<string, string>> = {
  'kit-core/src/identity/admission.ts createUser': 'a new account, let in unless it says otherwise',
  'kit-core/src/identity/sign-in/site-redemption.ts join': 'an external role, which is not staff',
  'kit-tools/src/seed/seed.ts main': 'hands the platform role to upsertUser, which says so',
}

const WRITES = new Set(['insert', 'update'])
type Node = { type: string; start: number; end: number; [key: string]: unknown }

function walk(node: unknown, visit: (node: Node) => void): void {
  if (Array.isArray(node)) for (const item of node) walk(item, visit)
  else if (node && typeof node === 'object') {
    if (typeof (node as Node).type === 'string') visit(node as Node)
    for (const value of Object.values(node))
      if (value && typeof value === 'object') walk(value, visit)
  }
}

/** What one top-level declaration writes, and whether it says the person was let in. */
function judge(declaration: Node): { writes: boolean; lets: boolean } {
  const found = { writes: false, lets: false }
  walk(declaration, node => {
    if (node.type === 'CallExpression') {
      const callee = node.callee as Node & { name?: string; property?: { name?: string } }
      const [first] = node.arguments as { type: string; name?: string }[]
      if (callee.name === 'markLetIn') found.lets = true
      if (WRITES.has(callee.property?.name ?? '') && first?.name === 'tenantUsers') {
        found.writes = true
      }
      if (['set', 'values'].includes(callee.property?.name ?? '')) {
        walk(first, inner => {
          if (named(inner, 'isGlobalAdmin')) found.writes = true
        })
      }
    }
    // A patch built before it is written, as an object or a field at a time.
    if (named(node, 'externalOnly') && (node.value as Node & { value?: unknown }).value === false) {
      found.lets = true
    }
    if (named(node, 'isGlobalAdmin') && named(node, 'isGlobalAdmin') === 'granted')
      found.writes = true
    if (node.type === 'AssignmentExpression') {
      const left = node.left as Node & { property?: { name?: string } }
      if (left.property?.name === 'isGlobalAdmin') found.writes = true
      if (left.property?.name === 'externalOnly') found.lets = true
    }
  })
  return found
}

function named(node: Node, name: string): false | 'named' | 'granted' {
  if (node.type !== 'Property' || (node.key as { name?: string }).name !== name) return false
  return (node.value as { value?: unknown }).value === true ? 'granted' : 'named'
}

const nameOf = (statement: Node): string => {
  const inner = (statement.declaration ?? statement) as Node & {
    id?: { name?: string }
    declarations?: { id?: { name?: string } }[]
  }
  return inner.id?.name ?? inner.declarations?.[0]?.id?.name ?? statement.type
}

function forgetful(file: string, code: string): string[] {
  const { program } = parseSync(file, code)
  return (program.body as unknown as Node[])
    .filter(statement => {
      const { writes, lets } = judge(statement)
      return writes && !lets
    })
    .map(statement => `${file} ${nameOf(statement)}`)
}

it('every writer of staff status says the person was let in, but the listed ones', () => {
  const found = sourceFiles()
    .filter(file => !/kit-(testkit|ui)\/|\/ui\//.test(file))
    .flatMap(file =>
      forgetful(file.replace(/^.*?packages\//, ''), readFileSync(path.join(WEB_ROOT, file), 'utf8'))
    )
    .sort()
  expect(found, 'call markLetIn beside the write, or say why not in ALLOWED').toEqual(
    Object.keys(ALLOWED).sort()
  )
})

it.each([
  'await db.insert(tenantUsers).values({ tenantId, userId, role })',
  'await tx.update(tenantUsers).set({ role })',
  'await db.update(users).set({ isGlobalAdmin: input.isGlobalAdmin })',
  'const patch = { isGlobalAdmin: true }; await db.update(users).set(patch)',
  'patch.isGlobalAdmin = true; await db.update(users).set(patch)',
])('finds one that forgets: %s', write => {
  const wrap = (body: string) => `export async function f(db, tx, patch, input) { ${body} }`
  expect(forgetful('x.ts', wrap(write))).toEqual(['x.ts f'])
  expect(forgetful('x.ts', wrap(`${write}; await markLetIn(db, userId)`))).toEqual([])
  expect(forgetful('x.ts', wrap(`${write}; /* markLetIn(db, userId) */`))).toHaveLength(1)
})
