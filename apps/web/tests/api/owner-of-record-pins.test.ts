/**
 * Who may delete, retry and re-share a knowledge document, and delete a file — pinned for every
 * role and principal BEFORE the owner-of-record rule moved from service code
 * (`row.ownerUserId !== auth.user.id && !can('delete', 'Document')`) into the role matrix (a CASL
 * condition on `Document` and `File`). Recorded on that code (`PINS_OUT=<file>` writes what a run
 * observes); it must pass unchanged where the matrix holds the rule.
 *
 * The same accounts as `run-access-pins.test.ts`. Principals: the cookie session, an API key (the
 * CLI's), a READ-only API key, and an MCP token's auth context through the services (no MCP tool
 * writes a document). Lists compare every row, by name.
 */

import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import {
  deleteDocument,
  listDocuments,
  setDocumentVisibility,
} from '@rocketflare/kit-ai/knowledge/documents/documents'
import { documents } from '@rocketflare/kit-ai/schema'
import { deleteFile } from '@rocketflare/kit-core/files/files'
import type { StorageService } from '@rocketflare/kit-core/files/internal/storage'
import type { AuthContext } from '@rocketflare/kit-core/http/types'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { beforeAll, describe, expect, it } from 'vitest'
import { files } from '@/db/schema'
import { resolveMcpMember } from '../../../../packages/kit-mcp/src/caller'
import {
  bearerHeader,
  createTestApiKey,
  createTestSession,
  createTestTenant,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { enableMcp, mcpTestEnv } from '@rocketflare/kit-testkit/fixtures/mcp'
import { testStorage } from '@rocketflare/kit-testkit/fixtures/platform'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { withKitDefaultRoles } from '@rocketflare/kit-testkit/fixtures/roles'

// The kit's default cells: what this file expects is the kit's matrix, whatever the app's is.
withKitDefaultRoles()

const db = setupTestDatabase()
const env = createTestEnv()
let storage: StorageService

const ACCOUNTS = ['owner', 'admin', 'member', 'member2', 'support', 'gaMember', 'gaNone'] as const
type Account = (typeof ACCOUNTS)[number]
type Principal = 'cookie' | 'key' | 'readKey'

interface Org {
  tenantId: string
  otherTenantId: string
  users: Record<Account, string>
  headers: Record<Principal, Partial<Record<Account, Record<string, string>>>>
  names: Map<string, string>
}
let org: Org

async function buildOrg(): Promise<Org> {
  const tenant = await createTestTenant(db)
  const other = await createTestTenant(db)
  const users = {} as Record<Account, string>
  const headers: Org['headers'] = { cookie: {}, key: {}, readKey: {} }
  const roleOf: Record<Account, 'owner' | 'admin' | 'member' | 'support' | null> = {
    owner: 'owner',
    admin: 'admin',
    member: 'member',
    member2: 'member',
    support: 'support',
    gaMember: 'member',
    gaNone: null,
  }
  for (const account of ACCOUNTS) {
    const ga = account === 'support' || account === 'gaMember' || account === 'gaNone'
    const user = await createTestUser(db, { isGlobalAdmin: ga })
    users[account] = user.id
    const role = roleOf[account]
    if (role) {
      await linkUserToTenant(db, user.id, tenant.id, role)
      // Every account is also a member of the other organisation, holding records there.
      await linkUserToTenant(db, user.id, other.id, 'member')
      headers.key[account] = bearerHeader((await createTestApiKey(db, tenant.id, user.id)).key)
      headers.readKey[account] = bearerHeader(
        (await createTestApiKey(db, tenant.id, user.id, { scopes: ['read'] })).key
      )
    }
    headers.cookie[account] = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
  }
  return { tenantId: tenant.id, otherTenantId: other.id, users, headers, names: new Map() }
}

async function doc(
  name: string,
  opts: {
    ownerUserId: string | null
    tenantId?: string
    visibility?: 'tenant' | 'groups'
    status?: 'indexed' | 'failed'
  }
) {
  const [row] = await db
    .insert(documents)
    .values({
      tenantId: opts.tenantId ?? org.tenantId,
      title: name,
      content: `Text of ${name}.`,
      status: opts.status ?? 'indexed',
      ownerUserId: opts.ownerUserId,
      visibility: opts.visibility ?? 'tenant',
    })
    .returning()
  if (!row) throw new Error('no document')
  org.names.set(row.id, name)
  return row
}

async function file(name: string, ownerUserId: string, tenantId = org.tenantId) {
  const key = `tenants/${tenantId}/uploads/${crypto.randomUUID()}-${name}.txt`
  await storage.put(key, 'bytes', { contentType: 'text/plain' })
  const [row] = await db
    .insert(files)
    .values({
      tenantId,
      ownerUserId,
      scope: 'uploads',
      filename: `${name}.txt`,
      contentType: 'text/plain',
      key,
      sizeBytes: 5,
    })
    .returning()
  if (!row) throw new Error('no file')
  return row
}

const nameOf = (id: string) => org.names.get(id) ?? 'unnamed'

beforeAll(async () => {
  storage = testStorage(env) as StorageService
  org = await buildOrg()
  await doc('owner-doc', { ownerUserId: org.users.owner })
  await doc('member-doc', { ownerUserId: org.users.member })
  await doc('system-doc', { ownerUserId: null })
  // Restricted to groups, shared with none: its owner and the admin bypass only.
  await doc('member-private-doc', { ownerUserId: org.users.member, visibility: 'groups' })
  await doc('member-other-tenant-doc', {
    ownerUserId: org.users.member,
    tenantId: org.otherTenantId,
  })
})

const EXPECTED: Record<string, unknown> = JSON.parse(
  readFileSync(path.join(import.meta.dirname, 'fixtures/owner-of-record-pins.json'), 'utf8')
)

async function listNames(headers: Record<string, string>) {
  const res = await request('/api/ai/documents?pageSize=100', { headers }, { env })
  if (res.status !== 200) return res.status
  return (await json<{ items: { id: string }[] }>(res)).items
    .map(d => nameOf(d.id))
    .filter(n => !n.startsWith('fresh-'))
    .sort()
}

async function observe(account: Account, principal: Principal) {
  const headers = org.headers[principal][account]
  if (!headers) return 'no credential'
  const tag = `fresh-${account}-${principal}`
  const me = org.users[account]
  const out: Record<string, unknown> = { list: await listNames(headers) }
  const targets = async (suffix: string, status?: 'failed') => ({
    own: await doc(`${tag}-${suffix}-own`, { ownerUserId: me, status }),
    members: await doc(`${tag}-${suffix}-member`, { ownerUserId: org.users.member, status }),
    system: await doc(`${tag}-${suffix}-system`, { ownerUserId: null, status }),
    membersPrivate: await doc(`${tag}-${suffix}-private`, {
      ownerUserId: org.users.member,
      visibility: 'groups',
      status,
    }),
    ownOtherTenant: await doc(`${tag}-${suffix}-other`, {
      ownerUserId: me,
      tenantId: org.otherTenantId,
      status,
    }),
  })
  const del: Record<string, number> = {}
  for (const [k, row] of Object.entries(await targets('del'))) {
    del[k] = (
      await request(`/api/ai/documents/${row.id}`, { method: 'DELETE', headers }, { env })
    ).status
  }
  out.deleteDocument = del
  const vis: Record<string, number> = {}
  for (const [k, row] of Object.entries(await targets('vis'))) {
    vis[k] = (
      await request(
        `/api/ai/documents/${row.id}/visibility`,
        { method: 'PUT', headers },
        { env, json: { visibility: 'tenant', groupIds: [] } }
      )
    ).status
  }
  out.setVisibility = vis
  const retry: Record<string, number> = {}
  for (const [k, row] of Object.entries(await targets('retry', 'failed'))) {
    retry[k] = (
      await request(`/api/ai/documents/${row.id}/retry`, { method: 'POST', headers }, { env })
    ).status
  }
  out.retryDocument = retry
  const fileDel: Record<string, number> = {}
  const fileTargets = {
    own: await file(`${tag}-own`, me),
    members: await file(`${tag}-member`, org.users.member),
    ownOtherTenant: await file(`${tag}-other`, me, org.otherTenantId),
  }
  for (const [k, row] of Object.entries(fileTargets)) {
    fileDel[k] = (
      await request(`/api/files/${row.id}`, { method: 'DELETE', headers }, { env })
    ).status
  }
  out.deleteFile = fileDel
  return out
}

/** The MCP token's auth context, through the document and file services. */
async function observeMcp(account: Account) {
  const cfg = testHost.config(mcpTestEnv())
  let auth: AuthContext
  try {
    const member = await resolveMcpMember(db, cfg, {
      units: testHost.units,
      contracts: testHost.contracts,
      userId: org.users[account],
      tenantId: org.tenantId,
      sessionId: 'mcp:pins',
    })
    if (!member) return 'no member'
    auth = member.auth
  } catch (err) {
    return `refused ${(err as { statusCode?: number }).statusCode}`
  }
  const tag = `fresh-${account}-mcp`
  const me = org.users[account]
  const scope = { db, tenantId: org.tenantId, auth, units: testHost.units }
  const outcome = (p: Promise<unknown>) =>
    p.then(
      () => 'ok',
      (err: { statusCode?: number }) => String(err.statusCode)
    )
  const listed = await listDocuments(scope, { page: 1, pageSize: 100 } as never)
  const deps = { ...scope, defer: () => {}, logger: { warn: () => {} } as never, storage }
  return {
    list: listed.items
      .map(d => nameOf(d.id))
      .filter(n => !n.startsWith('fresh-'))
      .sort(),
    deleteDocument: {
      own: await outcome(deleteDocument(deps, (await doc(`${tag}-own`, { ownerUserId: me })).id)),
      members: await outcome(
        deleteDocument(deps, (await doc(`${tag}-m`, { ownerUserId: org.users.member })).id)
      ),
    },
    setVisibility: {
      members: await outcome(
        setDocumentVisibility(
          { ...scope, defer: () => {}, realtime: { broadcast: async () => {} } as never },
          (await doc(`${tag}-v`, { ownerUserId: org.users.member })).id,
          { visibility: 'tenant', groupIds: [] }
        )
      ),
    },
    deleteFile: {
      own: await outcome(
        deleteFile({ ...scope, storage, defer: () => {} }, (await file(`${tag}-f`, me)).id)
      ),
      members: await outcome(
        deleteFile(
          { ...scope, storage, defer: () => {} },
          (await file(`${tag}-mf`, org.users.member)).id
        )
      ),
    },
  }
}

// One test per account and principal, in this order: the cases share the organisation, and each
// stays far inside the test limit where one test over all of them did not.
describe('document and file owner-of-record rules, every role and principal (pinned before the matrix holds them)', () => {
  const got: Record<string, unknown> = {}
  const pin = (name: string, observed: unknown) => {
    got[name] = observed
    expect(observed, name).toEqual(EXPECTED[name])
  }

  it('turns MCP on for the organisation', async () => {
    await enableMcp(db, org.tenantId, org.users.owner)
  })
  for (const account of ACCOUNTS) {
    it(`${account} over an MCP token answers exactly as recorded`, async () => {
      pin(`${account}|mcp`, await observeMcp(account))
    })
  }
  for (const account of ACCOUNTS) {
    for (const principal of ['cookie', 'key', 'readKey'] as const) {
      it(`${account} by ${principal} answers exactly as recorded`, async () => {
        pin(`${account}|${principal}`, await observe(account, principal))
      })
    }
  }
  it('covers every recorded case, in the recorded order', () => {
    if (process.env.PINS_OUT) writeFileSync(process.env.PINS_OUT, JSON.stringify(got, null, 2))
    expect(Object.keys(got)).toEqual(Object.keys(EXPECTED))
  })
})
