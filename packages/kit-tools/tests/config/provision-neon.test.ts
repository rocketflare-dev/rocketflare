/**
 * `packages/kit-tools/src/provision/neon.ts` pure helpers (config project, no network): the connection URL
 * always targets the DIRECT host with `sslmode=require`, the endpoint picker never uses a
 * pooler/proxy host, and the sanitiser strips every credential field from a Neon payload.
 */

import { describe, expect, it } from 'vitest'
import { toDirectNeonHost } from '../../src/database/migrate'
import {
  branchPassword,
  buildConnectionUrl,
  dataJurisdictionOf,
  NeonClient,
  pickDatabase,
  pickEndpoint,
  pickRole,
  placementRegionOf,
  toPooledNeonUrl,
} from '../../src/provision/neon'
import { redact, sanitizeNeon } from '../../src/provision/redact'

const DIRECT = 'ep-fake-example-000000.us-east-1.aws.neon.tech'
const POOLER = 'ep-fake-example-000000-pooler.us-east-1.aws.neon.tech'

describe('buildConnectionUrl', () => {
  it('builds postgresql://role:pw@direct-host/db?sslmode=require', () => {
    const url = buildConnectionUrl({
      role: 'app_owner',
      password: 'fake-pw',
      host: DIRECT,
      database: 'appdb',
    })
    expect(url).toBe(`postgresql://app_owner:fake-pw@${DIRECT}/appdb?sslmode=require`)
  })
  it('rewrites a -pooler host to the direct host and encodes the password', () => {
    const url = buildConnectionUrl({
      role: 'r',
      password: 'p@ss/w:rd',
      host: POOLER,
      database: 'd',
    })
    expect(url).toBe(`postgresql://r:p%40ss%2Fw%3Ard@${DIRECT}/d?sslmode=require`)
    expect(new URL(url).password).toBe('p%40ss%2Fw%3Ard')
    expect(decodeURIComponent(new URL(url).password)).toBe('p@ss/w:rd')
  })
  it('round-trips through toDirectNeonHost (a direct host is unchanged)', () => {
    expect(toDirectNeonHost(POOLER)).toBe(DIRECT)
    expect(toDirectNeonHost(DIRECT)).toBe(DIRECT)
    const url = buildConnectionUrl({ role: 'r', password: 'p', host: DIRECT, database: 'd' })
    expect(toDirectNeonHost(url)).toBe(url)
  })
})

describe('toPooledNeonUrl (the neon Worker secret)', () => {
  const direct = buildConnectionUrl({
    role: 'r',
    password: 'p@ss/w:rd',
    host: DIRECT,
    database: 'd',
  })
  it('adds -pooler to the endpoint label, keeping credentials, database and sslmode', () => {
    expect(toPooledNeonUrl(direct)).toBe(
      `postgresql://r:p%40ss%2Fw%3Ard@${POOLER}/d?sslmode=require`
    )
  })
  it('is idempotent, and inverts toDirectNeonHost', () => {
    const pooled = toPooledNeonUrl(direct)
    expect(toPooledNeonUrl(pooled)).toBe(pooled)
    expect(toDirectNeonHost(pooled)).toBe(direct)
  })
  it('leaves a non-Neon URL alone', () => {
    const local = 'postgresql://u:p@localhost:5432/db'
    expect(toPooledNeonUrl(local)).toBe(local)
  })
})

describe('pickEndpoint', () => {
  it('takes the read_write endpoint host, never a proxy/pooler host', () => {
    const ep = pickEndpoint([
      { id: 'ep-ro', host: 'ep-ro.us-east-1.aws.neon.tech', type: 'read_only', branch_id: 'br-1' },
      {
        id: 'ep-rw',
        host: DIRECT,
        type: 'read_write',
        branch_id: 'br-1',
        proxy_host: 'proxy.neon.tech',
      },
    ])
    expect(ep).toEqual({ id: 'ep-rw', host: DIRECT })
  })
  it('normalises a pooler-shaped host and ignores a pooler_host-like field if one ever appears', () => {
    const ep = pickEndpoint([
      {
        id: 'ep-rw',
        host: POOLER,
        type: 'read_write',
        branch_id: 'br-1',
        ...({ pooler_host: 'x-pooler.neon.tech' } as object),
      },
    ])
    expect(ep.host).toBe(DIRECT)
  })
  it('throws on an empty list', () => {
    expect(() => pickEndpoint([])).toThrow(/no compute endpoint/)
  })
})

describe('pickDatabase / pickRole', () => {
  it('prefers the project database over `postgres` and the owner role over protected ones', () => {
    expect(
      pickDatabase([
        { name: 'postgres', owner_name: 'neondb_owner' },
        { name: 'neondb', owner_name: 'neondb_owner' },
      ]).name
    ).toBe('neondb')
    expect(
      pickRole([{ name: 'cloud_admin', protected: true }, { name: 'neondb_owner' }], 'neondb_owner')
    ).toBe('neondb_owner')
    expect(pickRole([{ name: 'cloud_admin', protected: true }, { name: 'other' }])).toBe('other')
  })
})

describe('sanitizeNeon', () => {
  it('strips connection_uris, roles[].password and role.password, keeps everything else', () => {
    const payload = {
      project: { id: 'fake-project-000000', name: 'app' },
      connection_uris: [
        {
          connection_uri: `postgresql://r:fakepw@${DIRECT}/d`,
          connection_parameters: { password: 'fakepw' },
        },
      ],
      roles: [{ name: 'neondb_owner', password: 'fakepw', protected: false }],
      role: { name: 'neondb_owner', password: 'fakepw' },
      operations: [{ id: 'op', status: 'finished' }],
    }
    const clean = sanitizeNeon(payload) as any
    expect(clean.connection_uris).toBeUndefined()
    expect(clean.roles[0]).toEqual({ name: 'neondb_owner', protected: false })
    expect(clean.role).toEqual({ name: 'neondb_owner' })
    expect(clean.project).toEqual(payload.project)
    expect(clean.operations).toEqual(payload.operations)
    expect(JSON.stringify(clean)).not.toContain('fakepw')
    // The original is not mutated.
    expect(payload.roles[0].password).toBe('fakepw')
  })
  it('a sanitised-then-redacted debug line carries no URL even if one slipped through', () => {
    expect(redact(JSON.stringify({ x: `postgresql://r:fakepw@${DIRECT}/d` }))).toBe(
      '{"x":"<redacted>"}'
    )
  })
})

describe('NeonClient.identify (whose key this is)', () => {
  /** A fake fetch answering by path; records every path asked. */
  function fakeNeon(answers: Record<string, [number, unknown]>) {
    const asked: string[] = []
    const fetchImpl = (async (url: string) => {
      const path = url.replace('https://console.neon.tech/api/v2', '')
      asked.push(path)
      const [status, body] = answers[path] ?? [500, { message: 'unexpected' }]
      return new Response(JSON.stringify(body), { status })
    }) as unknown as typeof fetch
    return { client: new NeonClient('napi_fake', fetchImpl), asked }
  }

  it('names the user of a personal key', async () => {
    const { client, asked } = fakeNeon({ '/users/me': [200, { id: 'u1', email: 'a@example.com' }] })
    await expect(client.identify()).resolves.toBe('a@example.com')
    expect(asked).toEqual(['/users/me'])
  })

  it('verifies an organisation key with GET /projects?limit=1 when /users/me refuses it', async () => {
    const { client, asked } = fakeNeon({
      '/users/me': [404, { code: '', message: 'not allowed for organization API keys' }],
      '/projects?limit=1': [200, { projects: [] }],
    })
    await expect(client.identify()).resolves.toBe('organisation API key')
    expect(asked).toEqual(['/users/me', '/projects?limit=1'])
  })

  it('still throws when the organisation key fails the projects check', async () => {
    const { client } = fakeNeon({
      '/users/me': [404, { message: 'not allowed for organization API keys' }],
      '/projects?limit=1': [401, { message: 'authentication failed' }],
    })
    await expect(client.identify()).rejects.toThrow(/projects\?limit=1 → 401/)
  })

  it('throws every other /users/me error unchanged', async () => {
    for (const [status, message] of [
      [401, 'authentication failed'],
      [404, 'not found'],
      [500, 'not allowed for organization API keys'],
    ] as const) {
      const { client, asked } = fakeNeon({ '/users/me': [status, { message }] })
      await expect(client.identify()).rejects.toThrow(`/users/me → ${status}`)
      expect(asked).toEqual(['/users/me'])
    }
  })
})

describe('NeonClient project calls name the organisation', () => {
  // The documented contract (neon.com/docs/reference/api/projects/list-projects, create-project):
  // a personal key must name `org_id` on GET and POST /projects, an org key may (it is inferred);
  // `GET /users/me/organizations` lists a personal key's organisations and an org key's one
  // (…/users/get-current-user-organizations). This fake refuses a project call without `org_id`
  // the way Neon does for a personal key whose account belongs to an organisation.
  function fakeNeon(
    organizations: Array<{ id: string; name: string }>,
    /** How `GET /users/me/organizations` answers when it does not list them. */
    refuse?: { status: number; message: string }
  ) {
    const calls: Array<{ method: string; path: string; body?: any }> = []
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      const u = new URL(url)
      const path = u.pathname.replace('/api/v2', '')
      const method = init?.method ?? 'GET'
      const body = init?.body ? JSON.parse(String(init.body)) : undefined
      calls.push({ method, path: `${path}${u.search}`, body })
      const json = (status: number, payload: unknown) =>
        new Response(JSON.stringify(payload), { status })
      if (path === '/users/me/organizations')
        return refuse
          ? json(refuse.status, { message: refuse.message })
          : json(200, { organizations })
      if (path === '/projects' && method === 'GET') {
        if (organizations.length && !u.searchParams.get('org_id')) {
          return json(400, { code: '', message: 'org_id is required' })
        }
        return json(200, { projects: [{ id: 'p1', name: 'app', region_id: 'aws-eu-west-2' }] })
      }
      if (path === '/projects' && method === 'POST') {
        if (organizations.length && !body?.project?.org_id) {
          return json(400, { code: '', message: 'org_id is required' })
        }
        return json(201, { project: { id: 'p2', name: 'new' }, operations: [] })
      }
      return json(500, { message: 'unexpected' })
    }) as unknown as typeof fetch
    return { fetchImpl, calls }
  }

  it("finds and creates a project in the key's one organisation", async () => {
    const { fetchImpl, calls } = fakeNeon([{ id: 'org-one-123', name: 'One' }])
    const client = new NeonClient('napi_fake', fetchImpl)
    await expect(client.findProject('app')).resolves.toMatchObject({ id: 'p1' })
    await expect(client.createProject('new', 'aws-eu-west-2')).resolves.toMatchObject({
      id: 'p2',
    })
    expect(calls.find(c => c.method === 'POST')?.body).toMatchObject({
      project: { name: 'new', org_id: 'org-one-123' },
    })
    // Resolved once for the client's life.
    expect(calls.filter(c => c.path === '/users/me/organizations')).toHaveLength(1)
  })

  it('names no organisation for an account that has none', async () => {
    const { fetchImpl, calls } = fakeNeon([])
    const client = new NeonClient('napi_fake', fetchImpl)
    await expect(client.findProject('app')).resolves.toMatchObject({ id: 'p1' })
    expect(calls.find(c => c.path.startsWith('/projects'))?.path).not.toContain('org_id')
  })

  it('refuses to guess between several organisations, and takes NEON_ORG_ID', async () => {
    const orgs = [
      { id: 'org-a-1', name: 'A' },
      { id: 'org-b-2', name: 'B' },
    ]
    const guessing = new NeonClient('napi_fake', fakeNeon(orgs).fetchImpl)
    await expect(guessing.findProject('app')).rejects.toThrow(/NEON_ORG_ID/)

    const { fetchImpl, calls } = fakeNeon(orgs)
    const chosen = new NeonClient('napi_fake', fetchImpl, false, 'org-b-2')
    await expect(chosen.findProject('app')).resolves.toMatchObject({ id: 'p1' })
    expect(calls.map(c => c.path)).toEqual(['/projects?search=app&limit=400&org_id=org-b-2'])
  })

  it('names no organisation for an organisation key refused its organisations (403)', async () => {
    // Neon may refuse an organisation key `GET /users/me/organizations`; such a key needs no
    // `org_id`, since Neon infers the key's own organisation from it.
    const { fetchImpl, calls } = fakeNeon([], { status: 403, message: 'forbidden' })
    const client = new NeonClient('napi_fake', fetchImpl)
    await expect(client.findProject('app')).resolves.toMatchObject({ id: 'p1' })
    await expect(client.createProject('new', 'aws-eu-west-2')).resolves.toMatchObject({
      id: 'p2',
    })
    expect(calls.find(c => c.path.startsWith('/projects?'))?.path).not.toContain('org_id')
    expect(calls.find(c => c.method === 'POST')?.body?.project).not.toHaveProperty('org_id')
    expect(calls.filter(c => c.path === '/users/me/organizations')).toHaveLength(1)
  })

  it('throws every other /users/me/organizations error, and asks for no project', async () => {
    for (const refuse of [
      { status: 401, message: 'unauthorized' },
      { status: 500, message: 'boom' },
    ]) {
      const { fetchImpl, calls } = fakeNeon([], refuse)
      const client = new NeonClient('napi_fake', fetchImpl)
      await expect(client.findProject('app')).rejects.toThrow(
        new RegExp(`/users/me/organizations → ${refuse.status}`)
      )
      expect(calls.map(c => c.path)).toEqual(['/users/me/organizations'])
    }
  })
})

describe('dataJurisdictionOf', () => {
  it('puts an EU or UK database’s storage in the eu jurisdiction', () => {
    expect(dataJurisdictionOf('aws-eu-central-1')).toBe('eu')
    expect(dataJurisdictionOf('aws-eu-west-2')).toBe('eu')
    expect(dataJurisdictionOf('azure-gwc')).toBe('eu')
  })

  it('names none for any other region, or what is not a region id', () => {
    for (const id of [
      'aws-us-east-1',
      'aws-us-west-2',
      'aws-ap-southeast-1',
      'aws-sa-east-1',
      'azure-eastus2',
      'azure-westus3',
      'eu-west-2',
      'aws-eu',
      '',
    ]) {
      expect(dataJurisdictionOf(id), id).toBeUndefined()
    }
  })
})

describe('placementRegionOf', () => {
  it('writes a Neon AWS region as Cloudflare’s aws:region', () => {
    expect(placementRegionOf('aws-eu-west-2')).toBe('aws:eu-west-2')
    expect(placementRegionOf('aws-us-east-1')).toBe('aws:us-east-1')
    expect(placementRegionOf('aws-ap-southeast-1')).toBe('aws:ap-southeast-1')
  })

  it('answers nothing for another provider, whose Neon id may not be the cloud’s region name', () => {
    expect(placementRegionOf('azure-gwc')).toBeUndefined()
    expect(placementRegionOf('azure-eastus2')).toBeUndefined()
    expect(placementRegionOf('gcp-europe-west2')).toBeUndefined()
  })

  it('answers nothing for what is not a region id', () => {
    expect(placementRegionOf('eu-west-2')).toBeUndefined()
    expect(placementRegionOf('aws-')).toBeUndefined()
    expect(placementRegionOf('aws-eu')).toBeUndefined()
    expect(placementRegionOf('')).toBeUndefined()
  })
})

describe('NeonClient waits out a 423 on a write', () => {
  const LOCKED = {
    code: '',
    message:
      'project already has running conflicting operations, scheduling of new ones is prohibited',
  }
  const RESET = '/projects/p1/branches/b1/roles/app_owner/reset_password'
  /** Answers each call from `statuses` in turn (the last repeats); records method and waits. */
  function lockedNeon(statuses: number[]) {
    const asked: string[] = []
    const waits: number[] = []
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      asked.push(`${init?.method ?? 'GET'} ${url.replace('https://console.neon.tech/api/v2', '')}`)
      const status = statuses[Math.min(asked.length - 1, statuses.length - 1)]
      const body =
        status === 423
          ? LOCKED
          : { role: { password: 'fake-new' }, operations: [], password: 'fake-stored' }
      return new Response(JSON.stringify(body), { status })
    }) as unknown as typeof fetch
    const client = new NeonClient('napi_fake', fetchImpl, false, undefined, {
      delaysMs: [10, 20, 30],
      sleep: async ms => {
        waits.push(ms)
      },
    })
    return { client, asked, waits }
  }

  it('retries a reset Neon refuses with 423, then succeeds', async () => {
    const { client, asked, waits } = lockedNeon([423, 423, 200])
    await expect(client.resetPassword('p1', 'b1', 'app_owner')).resolves.toBe('fake-new')
    expect(asked).toEqual([`POST ${RESET}`, `POST ${RESET}`, `POST ${RESET}`])
    expect(waits).toEqual([10, 20])
  })

  it('gives up after the last wait with the 423 itself', async () => {
    const { client, asked, waits } = lockedNeon([423])
    await expect(client.resetPassword('p1', 'b1', 'app_owner')).rejects.toThrow(
      /reset_password → 423:[\s\S]*conflicting operations/
    )
    expect(asked).toHaveLength(4)
    expect(waits).toEqual([10, 20, 30])
  })

  it('never retries a read, or a write refused for another reason', async () => {
    const read = lockedNeon([423])
    await expect(read.client.revealPassword('p1', 'b1', 'app_owner')).rejects.toThrow(/→ 423/)
    expect(read.asked).toHaveLength(1)
    const refused = lockedNeon([409, 200])
    await expect(refused.client.resetPassword('p1', 'b1', 'app_owner')).rejects.toThrow(/→ 409/)
    expect(refused.asked).toHaveLength(1)
    expect(refused.waits).toEqual([])
  })
})

describe('branchPassword (which resets reach the Worker or Hyperdrive)', () => {
  const ROLE_PATH = '/projects/p1/branches/b1/roles/app_owner'
  /** A real client over a fake Neon: reveal answers `reveal`, reset answers a new password. */
  function neonAnswering(reveal: [number, unknown]) {
    const asked: string[] = []
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      const path = url.replace('https://console.neon.tech/api/v2', '')
      asked.push(`${init?.method ?? 'GET'} ${path}`)
      if (path === `${ROLE_PATH}/reveal_password`)
        return new Response(JSON.stringify(reveal[1]), { status: reveal[0] })
      if (path === `${ROLE_PATH}/reset_password`)
        return new Response(JSON.stringify({ role: { password: 'fake-new' }, operations: [] }), {
          status: 200,
        })
      return new Response('{}', { status: 500 })
    }) as unknown as typeof fetch
    return { client: new NeonClient('napi_fake', fetchImpl), asked }
  }
  const input = { projectId: 'p1', branchId: 'b1', role: 'app_owner', fresh: false, rotate: false }

  it('resets after a 412 and reports it as a reset, so the new password is synced', async () => {
    const { client, asked } = neonAnswering([412, { message: 'password storage is off' }])
    let warned = 0
    const got = await branchPassword(client, { ...input, onUnstored: () => warned++ })
    expect(got).toEqual({ password: 'fake-new', reset: true, reason: 'unstored' })
    expect(warned).toBe(1)
    expect(asked).toEqual([`GET ${ROLE_PATH}/reveal_password`, `POST ${ROLE_PATH}/reset_password`])
  })

  it('reads a stored password back and resets nothing', async () => {
    const { client, asked } = neonAnswering([200, { password: 'fake-stored' }])
    await expect(branchPassword(client, input)).resolves.toEqual({
      password: 'fake-stored',
      reset: false,
      reason: 'read',
    })
    expect(asked).toEqual([`GET ${ROLE_PATH}/reveal_password`])
  })

  it('resets a fresh branch or on --rotate without reading first', async () => {
    for (const [flags, reason] of [
      [{ fresh: true, rotate: false }, 'set'],
      [{ fresh: true, rotate: true }, 'set'],
      [{ fresh: false, rotate: true }, 'rotated'],
    ] as const) {
      const { client, asked } = neonAnswering([500, {}])
      await expect(branchPassword(client, { ...input, ...flags })).resolves.toEqual({
        password: 'fake-new',
        reset: true,
        reason,
      })
      expect(asked).toEqual([`POST ${ROLE_PATH}/reset_password`])
    }
  })
})
