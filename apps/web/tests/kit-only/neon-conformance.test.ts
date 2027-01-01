/**
 * `pnpm kit:neon` (`scripts/neon-conformance.ts`): the branch it makes is the one `pnpm test`
 * accepts, and it is deleted whatever happened. Neon's API is a stub here; the run against the real
 * one is a maintainer's, by hand.
 */
import { checkTestDatabaseEnv } from '@rocketflare/kit-testkit/internal/db-safety'
import { expect, it } from 'vitest'
import { NeonClient } from '../../../../packages/kit-tools/src/provision/neon'
import { onThrowawayBranch } from '../../../../scripts/neon-conformance'

const ENDPOINT = 'ep-cool-name-123456'

/** A Neon account with one project; `fail` names the path its creation stops on. */
function account({ fail }: { fail?: RegExp } = {}) {
  const branches = [{ id: 'br-main', name: 'production', default: true }]
  const api = async (input: string | URL | Request, init?: RequestInit) => {
    const { pathname } = new URL(String(input))
    const path = pathname.replace('/api/v2', '')
    const method = init?.method ?? 'GET'
    if (fail?.test(path)) return Response.json({ message: 'boom' }, { status: 500 })
    if (path === '/users/me/organizations') return Response.json({ organizations: [] })
    if (path === '/projects') return Response.json({ projects: [{ id: 'p1', name: 'scratch' }] })
    if (path === '/projects/p1/branches' && method === 'POST') {
      const { branch } = JSON.parse(String(init?.body))
      branches.push({ id: 'br-new', name: branch.name, default: false })
      return Response.json({ branch: branches.at(-1), operations: [] })
    }
    if (path === '/projects/p1/branches') return Response.json({ branches })
    if (method === 'DELETE') {
      const at = branches.findIndex(b => path === `/projects/p1/branches/${b.id}`)
      branches.splice(at, 1)
      return Response.json({})
    }
    if (path.endsWith('/endpoints')) {
      const host = `${ENDPOINT}.eu-central-1.aws.neon.tech`
      return Response.json({ endpoints: [{ id: ENDPOINT, host, type: 'read_write' }] })
    }
    if (path.endsWith('/databases'))
      return Response.json({ databases: [{ name: 'neondb', owner_name: 'owner' }] })
    if (path.endsWith('/roles')) return Response.json({ roles: [{ name: 'owner' }] })
    if (path === '/projects/p1/branches/br-new/roles/owner/reset_password')
      return Response.json({ role: { password: 'pw' }, operations: [] })
    return Response.json({ message: `unexpected ${method} ${path}` }, { status: 404 })
  }
  return { neon: new NeonClient('key', api as typeof fetch), branches }
}

it('hands the tests a branch they accept, and deletes that branch only', async () => {
  const { neon, branches } = account()
  const env = await onThrowawayBranch(neon, 'scratch', async given => {
    expect(branches.map(b => b.name)).toEqual(['production', given.TEST_DATABASE_BRANCH])
    return given
  })
  expect(() =>
    checkTestDatabaseEnv({
      ...env,
      NODE_ENV: 'test',
      DATABASE_DRIVER: 'neon',
      TEST_DATABASE_EPHEMERAL: '1',
    })
  ).not.toThrow()
  expect(branches.map(b => b.name)).toEqual(['production'])
})

it('deletes the branch when the run, or the steps before it, fail', async () => {
  const run = account()
  await expect(
    onThrowawayBranch(run.neon, 'scratch', () => Promise.reject(new Error('tests died')))
  ).rejects.toThrow('tests died')
  expect(run.branches).toHaveLength(1)

  const early = account({ fail: /\/endpoints$/ })
  await expect(onThrowawayBranch(early.neon, 'scratch', async () => null)).rejects.toThrow(/500/)
  expect(early.branches).toHaveLength(1)
})
