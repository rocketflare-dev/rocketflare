/**
 * `pnpm plugin check` over the shape a plugin takes before it is split into an engine and copied
 * examples (`shapeProblems` in `packages/kit-tools/src/plugins/plugin-shape.mjs`), on fixture sources. Every finding
 * is a WARNING — a released plugin cannot satisfy a rule retroactively — so this pins what each
 * rule sees and what it leaves alone. Kit tooling, so kit-only.
 */

import { pluginManifestProblems } from '@rocketflare/kit-tools/plugins/internal/plugin-lib'
import { describe, expect, it } from 'vitest'
import {
  SHAPE_RULES,
  shapeExceptionProblems,
  shapeExceptionsOf,
  shapeProblems,
} from '../../../../packages/kit-tools/src/plugins/plugin-shape.mjs'

const P = 'apps/web/src/plugins/gamma'
const rulesOf = (problems: { rule: string }[]) => problems.map(p => p.rule)

const thinRoute = `
import { createRouter } from '@/plugins/api'
import { listNotes } from '../services/notes'
export const router = createRouter()
router.get('/notes', async c => c.json(await listNotes(c.get('ctx'))))
`

const fatRoute = `
import { createRouter } from '@/plugins/api'
import { eq } from 'drizzle-orm'
import { gammaNotes } from '../db/schema'
export const router = createRouter()
router.get('/notes', async c => {
  const ctx = c.get('ctx')
  ctx.guard('read', 'GammaNote')
  if (ctx.isAdmin) return c.json([])
  const rows = await ctx.db.select().from(gammaNotes).where(eq(gammaNotes.tenantId, ctx.tenantId))
  return c.json(rows)
})
`

describe('plugin check — the shape before the split', () => {
  it('names its rules in report order', () => {
    expect(SHAPE_RULES).toEqual([
      'fat-route',
      'fat-page',
      'platform',
      'role-name',
      'actorless',
      'deprecated-member',
    ])
  })

  it('finds nothing in a thin route that calls a service', () => {
    expect(shapeProblems('gamma', [{ file: `${P}/api/routes.ts`, text: thinRoute }])).toEqual([])
  })

  it('warns on a route that queries, guards and decides by role itself', () => {
    const [problem, ...rest] = shapeProblems('gamma', [
      { file: `${P}/api/routes.ts`, text: fatRoute },
    ])
    expect(rest).toEqual([])
    expect(problem).toMatchObject({
      severity: 'warn',
      rule: 'fat-route',
      pluginId: 'gamma',
      file: `${P}/api/routes.ts`,
      line: 6,
    })
    expect(problem?.problem).toMatch(/query .*guard .*access/)
    expect(problem?.problem).toMatch(/1 of 1 handlers/)
    expect(problem?.fix).toMatch(/service/)
  })

  // A handler is found whatever its path is written as; the verdict is per handler.
  const BASE = '`$' + '{BASE}'
  it.each([
    ['a string', `'/gamma/notes'`, `'/gamma/notes/:id'`],
    ['a template literal', `${BASE}/notes\``, `${BASE}/notes/:id\``],
    ['a constant', 'NOTES', 'NOTE'],
    ['an on(method, path) call', `'/gamma/notes'`, `'/gamma/notes/:id'`, true],
  ])('counts handlers whose path is %s', (_form, list, one, on = false) => {
    const reg = (method: string, p: string) =>
      on ? `router.on('${method.toUpperCase()}', ${p},` : `router.${method}(${p},`
    const text = `
import { createRouter } from '@/plugins/api'
import { listNotes, getNote } from '../services/notes'
const BASE = '/gamma'
const NOTES = '/gamma/notes'
const NOTE = \`\${NOTES}/:id\`
export const router = createRouter()
${reg('get', list)} async c => c.json(await listNotes(c.get('ctx'))))
${reg('get', one)} async c => {
  c.get('ctx').guard('read', 'GammaNote')
  return c.json(await getNote(c.get('ctx'), c.req.param('id')))
})
`
    const [problem, ...rest] = shapeProblems('gamma', [{ file: `${P}/api/routes.ts`, text }])
    expect(rest).toEqual([])
    expect(problem).toMatchObject({ rule: 'fat-route', line: 9 })
    expect(problem?.problem).toMatch(/; 1 of 2 handlers$/)
  })

  it('warns on a long handler and on helpers the route file keeps', () => {
    const body = Array.from({ length: 41 }, (_, i) => `  const v${i} = ${i}`).join('\n')
    const helper = Array.from({ length: 26 }, (_, i) => `  const h${i} = ${i}`).join('\n')
    const text = `
import { createRouter } from '@/plugins/api'
export const router = createRouter()
function shape(x) {
${helper}
  return x
}
router.get('/long', async c => {
${body}
  return c.json(shape(1))
})
`
    const [problem] = shapeProblems('gamma', [{ file: `${P}/api/routes.ts`, text }])
    expect(problem?.problem).toMatch(/logic \(\d+ lines of helpers \(shape\)\)/)
    expect(problem?.problem).toMatch(/long \(GET \/long is \d+ lines\)/)
  })

  it('judges a lazily loaded page by the thin-pages rule, with the plugin UI entry as transport', () => {
    const ui = `
import { lazy } from 'react'
const NotesPage = lazy(() => import('./pages/NotesPage'))
const Panel = lazy(() => import('./components/Panel'))
export const ui = { routes: [{ path: 'notes', element: NotesPage }, { path: 'x', element: Panel }] }
`
    const page = `
import { api } from '@/plugins/api/ui'
import { useEffect, useState } from 'react'
export default function NotesPage() {
  const [notes, setNotes] = useState([])
  useEffect(() => { api.get('/api/gamma/notes').then(setNotes) }, [])
  return <ul>{notes.length}</ul>
}
`
    const panel = `
import { api } from '@/plugins/api/ui'
export default function Panel() { api.get('/api/gamma/x'); return null }
`
    const problems = shapeProblems('gamma', [
      { file: `${P}/ui/index.ts`, text: ui },
      { file: `${P}/ui/pages/NotesPage.tsx`, text: page },
      { file: `${P}/ui/components/Panel.tsx`, text: panel },
    ])
    expect(rulesOf(problems)).toEqual(['fat-page'])
    expect(problems[0]?.file).toBe(`${P}/ui/pages/NotesPage.tsx`)
    expect(problems[0]?.problem).toMatch(/api \(/)
  })

  it('takes the file that loads a page lazily as its route table, the UI mount included', () => {
    const index = `import { routes } from './routes'\nexport const ui = { routes }\n`
    const mount = `
import { lazy } from 'react'
const NotesPage = lazy(() => import('./pages/NotesPage'))
export const routes = [{ path: 'notes', Component: NotesPage }]
`
    const page = `export default function NotesPage() { return null }\n`
    expect(
      shapeProblems('gamma', [
        { file: `${P}/ui/index.ts`, text: index },
        { file: `${P}/ui/routes.ts`, text: mount },
        { file: `${P}/ui/pages/NotesPage.tsx`, text: page },
      ])
    ).toEqual([])
  })

  it("warns on a kit binding read off env, never on the plugin's own", () => {
    const text = `
export async function convert(env, bytes) {
  const out = await env.AI.toMarkdown([bytes])
  await env.GAMMA_BUCKET.put('k', bytes)
  return out
}
`
    const problems = shapeProblems('gamma', [{ file: `${P}/services/convert.ts`, text }], {
      kitBindings: new Set(['AI', 'FILES']),
      ownBindings: new Set(['GAMMA_BUCKET']),
    })
    expect(rulesOf(problems)).toEqual(['platform'])
    expect(problems[0]?.problem).toBe('uses the platform directly: reads AI off env')
    expect(problems[0]?.line).toBe(3)
  })

  it('warns on cloudflare: imports and the cache API', () => {
    const text = `
import { DurableObject } from 'cloudflare:workers'
export const hit = () => caches.default.match('x')
`
    const [problem] = shapeProblems('gamma', [{ file: `${P}/services/edge.ts`, text }])
    expect(problem?.problem).toBe(
      'uses the platform directly: imports cloudflare:workers, caches.default'
    )
  })

  it('warns on roles compared or listed by name, and leaves prose and flags alone', () => {
    const text = `
// an owner may do this; role === 'owner' in prose is not code
import { eq } from 'drizzle-orm'
export const owners = (t) => eq(t.role, 'owner')
export const mayEdit = (m) => m.role === 'admin' || m.isAdmin
export const roles = ['admin', 'member']
export const one = ['admin']
`
    const [problem, ...rest] = shapeProblems('gamma', [{ file: `${P}/services/members.ts`, text }])
    expect(rest).toEqual([])
    expect(problem).toMatchObject({ rule: 'role-name', line: 4 })
    expect(problem?.problem).toMatch(/2 comparison\(s\).*1 list\(s\)/)
  })

  it('warns on a call that has an actor-taking form, by the local name it was imported under', () => {
    const text = `
import { recordActivity as log } from '@/plugins/api'
export async function save(ctx) {
  await log(ctx.db, { action: 'gamma.saved' })
  await log(ctx.db, { action: 'gamma.saved.again' })
}
`
    const [problem] = shapeProblems('gamma', [{ file: `${P}/services/save.ts`, text }], {
      actorForms: [
        { entry: '@/plugins/api', symbol: 'recordActivity', replacement: 'recordActivityAs' },
      ],
    })
    expect(problem).toMatchObject({ rule: 'actorless', line: 4 })
    expect(problem?.problem).toBe('calls recordActivity (2×), which records no actor')
    expect(problem?.fix).toMatch(/recordActivityAs/)
  })

  it('warns on deprecated members no ledger row names', () => {
    const hook = `
import { api } from '@/plugins/api/ui'
export const useCreate = () =>
  useMutation({
    mutationFn: x => api.post('/api/gamma/notes', x, { showSuccessToast: true, successMessage: 'Saved' }),
  })
`
    const server = `
export const server = { id: 'gamma', uploadPaths: ['/api/gamma/files'], uploadLimits: {} }
`
    const cli = `
export async function push(client, form) { return client.postForm('/api/gamma/files', form) }
`
    const problems = shapeProblems('gamma', [
      { file: `${P}/ui/hooks/useCreate.ts`, text: hook },
      { file: `${P}/index.ts`, text: server },
      { file: 'apps/cli/src/plugins/gamma/index.ts', text: cli },
    ])
    expect(problems.map(p => p.problem)).toEqual([
      'uses showSuccessToast (1×), which is deprecated',
      'uses successMessage (1×), which is deprecated',
      'uses uploadPaths (1×), which is deprecated',
      'uses uploadLimits (1×), which is deprecated',
      'uses postForm (1×), which is deprecated',
    ])
    expect(new Set(rulesOf(problems))).toEqual(new Set(['deprecated-member']))
  })

  it('counts the toast options only where they are options of the kit client', () => {
    const optionsOf = (text: string) =>
      shapeProblems('gamma', [{ file: `${P}/ui/hooks/useSend.ts`, text }]).map(p => p.problem)
    // The plugin's own contract and form text: the same names, not the kit's options.
    const own = `
import { z } from 'zod'
import { api } from '@/plugins/api/ui'
export const formSchema = z.object({ successMessage: z.string(), showSuccessToast: z.boolean() })
export const defaults = { successMessage: 'Thanks, we got it' }
export const send = (body: unknown) => api.post('/api/gamma/forms', { successMessage: 'Sent' })
export const other = (x: { post: Function }) => x.post('/u', {}, { successMessage: 'no' })
`
    expect(optionsOf(own)).toEqual([])
    // The deprecated option, however the call is written.
    const renamed = `
import { api as client } from '@/plugins/api/ui'
export const a = () => client.delete('/api/gamma/x', undefined, { successMessage: 'Gone' })
`
    const constant = `
import { api, type ApiRequestOptions } from '@/plugins/api/ui'
const opts = { showSuccessToast: true }
const typed: ApiRequestOptions = { successMessage: 'Saved' }
export const b = () => api.patch('/api/gamma/x', {}, opts)
`
    expect(optionsOf(renamed)).toEqual(['uses successMessage (1×), which is deprecated'])
    expect(optionsOf(constant)).toEqual([
      'uses showSuccessToast (1×), which is deprecated',
      'uses successMessage (1×), which is deprecated',
    ])
  })

  it('never judges a test file', () => {
    const text = `${fatRoute}\nexport const roles = ['admin', 'member']\n`
    expect(
      shapeProblems('gamma', [
        { file: `${P}/tests/api/routes.test.ts`, text },
        { file: `${P}/api/routes.spec.ts`, text },
      ])
    ).toEqual([])
  })
})

describe('plugin check — role-name counts the words only where they are roles', () => {
  const roleNames = (text: string) =>
    shapeProblems('gamma', [{ file: `${P}/services/members.ts`, text }]).filter(
      p => p.rule === 'role-name'
    )
  // Each names a role in a way an app's added role never matches: every one must still warn.
  const roleUsesTable: Record<string, string> = {
    'a role property compared': "export const f = (m) => m.role === 'admin'\n",
    'the literal first': "export const f = (m) => 'owner' !== m.tenantRole\n",
    'a drizzle eq on a role column':
      "import { eq } from 'drizzle-orm'\nexport const f = (t) => eq(t.role, 'owner')\n",
    'a role list in inArray':
      "import { inArray } from 'drizzle-orm'\nexport const f = (t) => inArray(t.role, ['admin', 'member'])\n",
    'a list including a role': "export const f = (ctx) => ['owner', 'admin'].includes(ctx.role)\n",
    'a role list includes a literal':
      "export const f = (allowedRoles) => allowedRoles.includes('admin')\n",
    'a list bound to a role name': "export const ADMIN_ROLES = ['owner', 'admin']\n",
    'a role key in a schema':
      "import { z } from 'zod'\nexport const s = z.object({ role: z.enum(['admin', 'member']) })\n",
    'an SQL role column':
      "import { sql } from 'drizzle-orm'\nexport const q = (t) => sql`$" + "{t.role} = 'admin'`\n",
  }
  // The same words as the plugin's own values: none is a role.
  const notRoles: Record<string, string> = {
    'an audience label in a contract':
      "import { z } from 'zod'\nexport const fm = z.object({ audience: z.enum(['member', 'admin']) })\n",
    'stored measure names': "export const measures = ['member', 'admin', 'owner']\n",
    'a kind compared': "export const f = (doc) => doc.audience === 'member'\n",
    'a value passed to a non-role call': "export const f = (track) => track('admin', 1)\n",
  }

  it.each(Object.entries(roleUsesTable))('warns on %s', (_, text) => {
    expect(roleNames(text)).toHaveLength(1)
  })

  it.each(Object.entries(notRoles))('leaves alone %s', (_, text) => {
    expect(roleNames(text)).toEqual([])
  })

  it('records an exception as a file and a one-line reason, and fails a malformed one', () => {
    const ok = {
      shapeExceptions: [
        { rule: 'role-name', file: `${P}/contracts.ts`, reason: 'audience labels, not roles' },
      ],
    }
    expect(shapeExceptionProblems(ok)).toEqual([])
    expect(shapeExceptionsOf(ok)).toEqual(ok.shapeExceptions)
    expect(shapeExceptionProblems({})).toEqual([])
    for (const bad of [
      { shapeExceptions: {} },
      { shapeExceptions: [{ rule: 'fat-route', file: 'x', reason: 'y' }] },
      { shapeExceptions: [{ rule: 'role-name', file: 'x' }] },
      { shapeExceptions: [{ rule: 'role-name', file: 'x', reason: 'two\nlines' }] },
    ]) {
      expect(shapeExceptionProblems(bad).map(p => p.field)).toEqual(['shapeExceptions'])
      expect(shapeExceptionsOf(bad)).toEqual([])
    }
    // The same problems reach the list `plugin add` and `plugin check` fail on.
    expect(
      pluginManifestProblems({ id: 'gamma', shapeExceptions: 'all' }).map(
        (p: { field: string }) => p.field
      )
    ).toContain('shapeExceptions')
  })
})
