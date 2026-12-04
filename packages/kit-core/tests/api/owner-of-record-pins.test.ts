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
import { resolveMcpMember } from '@rocketflare/kit-mcp/internal/caller'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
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
import { beforeAll, describe, expect, it } from 'vitest'
import { files } from '@/db/schema'
import { deleteFile } from '../../src/files/files'
import type { StorageService } from '../../src/files/internal/storage'
import type { AuthContext } from '../../src/http/types'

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
  // The accounts are independent of each other, so they are made together.
  await Promise.all(
    ACCOUNTS.map(async account => {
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
    })
  )
  return { tenantId: tenant.id, otherTenantId: other.id, users, headers, names: new Map() }
}

interface DocOptions {
  ownerUserId: string | null
  tenantId?: string
  visibility?: 'tenant' | 'groups'
  status?: 'indexed' | 'failed'
}

async function doc(name: string, opts: DocOptions) {
  const { only } = await docs({ only: [name, opts] })
  return only
}

/** Several documents in one insert, each named (its title) and returned under its key. */
async function docs<K extends string>(
  wanted: Record<K, [string, DocOptions]>
): Promise<Record<K, { id: string }>> {
  const list = Object.entries(wanted) as [K, [string, DocOptions]][]
  const inserted = await db
    .insert(documents)
    .values(
      list.map(([, [name, opts]]) => ({
        tenantId: opts.tenantId ?? org.tenantId,
        title: name,
        content: `Text of ${name}.`,
        status: opts.status ?? ('indexed' as const),
        ownerUserId: opts.ownerUserId,
        visibility: opts.visibility ?? ('tenant' as const),
      }))
    )
    .returning({ id: documents.id, title: documents.title })
  const byName = new Map(inserted.map(row => [row.title, row]))
  const out = {} as Record<K, { id: string }>
  for (const [key, [name]] of list) {
    const row = byName.get(name)
    if (!row) throw new Error(`no document ${name}`)
    org.names.set(row.id, name)
    out[key] = row
  }
  return out
}

async function file(name: string, ownerUserId: string, tenantId = org.tenantId) {
  const { only } = await storedFiles({ only: [name, ownerUserId, tenantId] })
  return only
}

/** Several stored files in one insert, each returned under its key. */
async function storedFiles<K extends string>(
  wanted: Record<K, [name: string, ownerUserId: string, tenantId?: string]>
): Promise<Record<K, { id: string }>> {
  const list = (Object.entries(wanted) as [K, [string, string, string?]][]).map(
    ([k, [name, ownerUserId, tenantId = org.tenantId]]) => ({
      k,
      name,
      ownerUserId,
      tenantId,
      key: `tenants/${tenantId}/uploads/${crypto.randomUUID()}-${name}.txt`,
    })
  )
  await Promise.all(list.map(f => storage.put(f.key, 'bytes', { contentType: 'text/plain' })))
  const inserted = await db
    .insert(files)
    .values(
      list.map(f => ({
        tenantId: f.tenantId,
        ownerUserId: f.ownerUserId,
        scope: 'uploads' as const,
        filename: `${f.name}.txt`,
        contentType: 'text/plain',
        key: f.key,
        sizeBytes: 5,
      }))
    )
    .returning({ id: files.id, key: files.key })
  const byKey = new Map(inserted.map(row => [row.key, row]))
  const out = {} as Record<K, { id: string }>
  for (const f of list) {
    const row = byKey.get(f.key)
    if (!row) throw new Error(`no file ${f.name}`)
    out[f.k] = row
  }
  return out
}

const nameOf = (id: string) => org.names.get(id) ?? 'unnamed'

beforeAll(async () => {
  storage = testStorage(env) as StorageService
  org = await buildOrg()
  await docs({
    owner: ['owner-doc', { ownerUserId: org.users.owner }],
    member: ['member-doc', { ownerUserId: org.users.member }],
    system: ['system-doc', { ownerUserId: null }],
    // Restricted to groups, shared with none: its owner and the admin bypass only.
    private: ['member-private-doc', { ownerUserId: org.users.member, visibility: 'groups' }],
    otherTenant: [
      'member-other-tenant-doc',
      { ownerUserId: org.users.member, tenantId: org.otherTenantId },
    ],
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

/** What each case asks, on rows of its own: every key's status, in the keys' order. */
async function statuses(
  targets: Record<string, { id: string }>,
  ask: (id: string) => Promise<Response>
): Promise<Record<string, number>> {
  // Each request acts on its own row, so they are sent together: one after another, a case's
  // twenty requests were nearly all of its time.
  const entries = Object.entries(targets)
  const codes = await Promise.all(entries.map(async ([, row]) => (await ask(row.id)).status))
  return Object.fromEntries(entries.map(([k], i) => [k, codes[i]]))
}

async function observe(account: Account, principal: Principal) {
  const headers = org.headers[principal][account]
  if (!headers) return 'no credential'
  const tag = `fresh-${account}-${principal}`
  const me = org.users[account]
  const out: Record<string, unknown> = { list: await listNames(headers) }
  // Every target of the case in one insert: five documents per action, and three files.
  const kinds = (suffix: string, status?: 'failed') =>
    ({
      own: [`${tag}-${suffix}-own`, { ownerUserId: me, status }],
      members: [`${tag}-${suffix}-member`, { ownerUserId: org.users.member, status }],
      system: [`${tag}-${suffix}-system`, { ownerUserId: null, status }],
      membersPrivate: [
        `${tag}-${suffix}-private`,
        { ownerUserId: org.users.member, visibility: 'groups', status },
      ],
      ownOtherTenant: [
        `${tag}-${suffix}-other`,
        { ownerUserId: me, tenantId: org.otherTenantId, status },
      ],
    }) satisfies Record<string, [string, DocOptions]>
  const [del, vis, retry] = await Promise.all([
    docs(kinds('del')),
    docs(kinds('vis')),
    docs(kinds('retry', 'failed')),
  ])
  const fileTargets = await storedFiles({
    own: [`${tag}-own`, me],
    members: [`${tag}-member`, org.users.member],
    ownOtherTenant: [`${tag}-other`, me, org.otherTenantId],
  })
  const [deleteDocument, setVisibility, retryDocument, deleteFile] = await Promise.all([
    statuses(del, id => request(`/api/ai/documents/${id}`, { method: 'DELETE', headers }, { env })),
    statuses(vis, id =>
      request(
        `/api/ai/documents/${id}/visibility`,
        { method: 'PUT', headers },
        { env, json: { visibility: 'tenant', groupIds: [] } }
      )
    ),
    statuses(retry, id =>
      request(`/api/ai/documents/${id}/retry`, { method: 'POST', headers }, { env })
    ),
    statuses(fileTargets, id =>
      request(`/api/files/${id}`, { method: 'DELETE', headers }, { env })
    ),
  ])
  out.deleteDocument = deleteDocument
  out.setVisibility = setVisibility
  out.retryDocument = retryDocument
  out.deleteFile = deleteFile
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
