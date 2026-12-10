/**
 * Neon API v2 over plain `fetch` (no vendor CLI). Facts verified against
 * https://api-docs.neon.tech/reference/ on 2026-09-02:
 *   - base URL `https://console.neon.tech/api/v2`, `Authorization: Bearer <napi_…>`
 *     (https://api-docs.neon.tech/reference/getprojectoperation)
 *   - `GET /users/me` → `{ id, email, name, … }` (…/reference/getcurrentuserinfo); an organisation
 *     API key gets 404 "not allowed for organization API keys" (seen in the field, not in the docs)
 *   - `GET /projects?search=&limit=` → `{ projects: [{ id, name, region_id, pg_version }] }`
 *     (…/reference/listprojects); `POST /projects { project: { name, region_id, pg_version } }` →
 *     `{ project, connection_uris, roles, branch, endpoints, operations }`, pg_version 14–18
 *     accepted (…/reference/createproject)
 *   - `GET /projects/{id}/branches` → `{ branches: [{ id, name, parent_id, default, current_state }] }`
 *     (…/reference/listprojectbranches); `POST /projects/{id}/branches { branch: { name, parent_id },
 *     endpoints: [{ type: 'read_write' }] }` → `{ branch, endpoints, operations, roles, connection_uris }`
 *     (…/reference/createprojectbranch)
 *   - `GET /projects/{id}/branches/{b}/endpoints` → `{ endpoints: [{ id, host, type, branch_id,
 *     current_state }] }` — there is NO `pooler_host` field; `proxy_host` is deprecated
 *     (…/reference/listprojectbranchendpoints)
 *   - `GET …/branches/{b}/databases` → `{ databases: [{ name, owner_name }] }` (…/reference/listprojectbranchdatabases)
 *   - `GET …/branches/{b}/roles` → `{ roles: [{ name, protected }] }` (…/reference/listprojectbranchroles)
 *   - `GET …/roles/{r}/reveal_password` → `{ password }`, 412 when password storage is off
 *     (…/reference/getprojectbranchrolepassword)
 *   - `POST …/roles/{r}/reset_password` → `{ role: { password }, operations }` (…/reference/resetprojectbranchrolepassword)
 *   - `GET /projects/{id}/operations/{op}` → `{ operation: { status } }`, status ∈ scheduling |
 *     running | finished | failed | error | cancelling | cancelled | skipped (…/reference/getprojectoperation)
 *   - a write while another operation runs → 423 "project already has running conflicting
 *     operations" (seen in the field, not in the docs): `request` retries it
 *
 * Every response that can carry a credential is passed through `sanitizeNeon` before any debug
 * output; passwords are returned to the caller in memory only.
 */
import { toDirectNeonHost } from '../database/internal/sql'
import { ProvisionError, sleep } from './config'
import { safeJson } from './redact'

export const NEON_API = 'https://console.neon.tech/api/v2'
export const NEON_PG_VERSION = 17 // the local image is pgvector/pgvector:pg17
/** The waits before each retry of a write Neon answered 423 (about a minute in all). */
export const NEON_LOCKED_DELAYS_MS = [2_000, 4_000, 8_000, 15_000, 30_000]

export interface NeonEndpoint {
  id: string
  host: string
  type: 'read_write' | 'read_only'
  branch_id: string
  current_state?: string
  /** Deprecated upstream; never used for a connection string. */
  proxy_host?: string
}
export interface NeonBranch {
  id: string
  name: string
  parent_id?: string
  default?: boolean
  primary?: boolean
  current_state?: string
}
export interface NeonOperation {
  id: string
  status: string
  action?: string
  error?: string
}

type Fetch = typeof fetch

/** Neon's refusal of `GET /users/me` for an organisation API key: a 404 naming organisation keys. */
function isOrganisationKeyRefusal(err: unknown) {
  return (
    err instanceof ProvisionError &&
    /^Neon GET \/users\/me → 404:/.test(err.message) &&
    /not allowed for organi[sz]ation api keys/i.test(err.message)
  )
}

/**
 * Neon's refusal of `GET /users/me/organizations` for an organisation API key: a 403. Such a key
 * needs no `org_id`: Neon infers the key's own organisation.
 */
function isOrganisationListRefusal(err: unknown) {
  return (
    err instanceof ProvisionError && /^Neon GET \/users\/me\/organizations → 403:/.test(err.message)
  )
}

export class NeonClient {
  constructor(
    private readonly apiKey: string,
    private readonly fetchImpl: Fetch = fetch,
    private readonly debug = false,
    /** `NEON_ORG_ID`: the organisation to work in when the key sees more than one. */
    private readonly preferredOrgId?: string,
    /** How a write waits out Neon's 423 (tests inject both). */
    private readonly locked: { sleep?: (ms: number) => Promise<void>; delaysMs?: number[] } = {}
  ) {}

  /**
   * One Neon API call. A write (anything but GET) that Neon answers 423, "project already has
   * running conflicting operations", is tried again after each of `NEON_LOCKED_DELAYS_MS`: an
   * operation Neon did not hand `waitForOperations` (seen right after a branch is created) is
   * still running. Every other error throws at once.
   */
  async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const delays = method === 'GET' ? [] : (this.locked.delaysMs ?? NEON_LOCKED_DELAYS_MS)
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.requestOnce<T>(method, path, body)
      } catch (err) {
        const delay = delays[attempt]
        const isLocked = err instanceof ProvisionError && / → 423:/.test(err.message)
        if (!isLocked || delay === undefined) throw err
        if (this.debug) console.error(`[neon] ${method} ${path} → 423, retrying in ${delay} ms`)
        await (this.locked.sleep ?? sleep)(delay)
      }
    }
  }

  private async requestOnce<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await this.fetchImpl(`${NEON_API}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    })
    const text = await res.text()
    let json: any = {}
    try {
      json = text ? JSON.parse(text) : {}
    } catch {
      json = { raw: text }
    }
    if (!res.ok) {
      throw new ProvisionError(
        `Neon ${method} ${path} → ${res.status}: ${safeJson(json).slice(0, 400)}`
      )
    }
    if (this.debug) console.error(`[neon] ${method} ${path}\n${safeJson(json).slice(0, 2000)}`)
    return json as T
  }

  me() {
    return this.request<{ id: string; email: string; name?: string }>('GET', '/users/me')
  }

  /**
   * Who the key belongs to, for the provisioning log: the user's email, or `organisation API key`.
   * Neon answers `GET /users/me` with 404 "not allowed for organization API keys" for an
   * organisation key, so that answer alone is verified with `GET /projects?limit=1` instead.
   * Every other error throws.
   */
  async identify(): Promise<string> {
    try {
      return (await this.me()).email
    } catch (err) {
      if (!isOrganisationKeyRefusal(err)) throw err
      await this.request<{ projects: unknown[] }>('GET', '/projects?limit=1')
      return 'organisation API key'
    }
  }

  private organisation?: Promise<string | undefined>

  /**
   * The organisation the project calls are scoped to, resolved once: `NEON_ORG_ID` when set, else
   * the one organisation `GET /users/me/organizations` lists (an org key's own; a personal key's
   * only one), else none (a personal account outside any organisation, or an organisation key
   * Neon refuses that list with a 403: Neon infers its organisation). A personal key whose
   * account is in an organisation gets 400 "org_id is required" from `GET`/`POST /projects`
   * without it; several organisations and no `NEON_ORG_ID` is an error, never a guess.
   */
  orgId(): Promise<string | undefined> {
    this.organisation ??= this.resolveOrgId()
    return this.organisation
  }

  private async resolveOrgId(): Promise<string | undefined> {
    if (this.preferredOrgId) return this.preferredOrgId
    const listed = await this.request<{
      organizations?: Array<{ id: string; name?: string }>
    }>('GET', '/users/me/organizations').catch(err => {
      if (isOrganisationListRefusal(err)) return null
      throw err
    })
    if (!listed) return undefined
    const { organizations = [] } = listed
    if (organizations.length <= 1) return organizations[0]?.id
    const named = organizations.map(o => `${o.name ?? '?'} (${o.id})`).join(', ')
    throw new ProvisionError(
      `the Neon key belongs to ${organizations.length} organisations: ${named} — set NEON_ORG_ID in apps/web/.provision.env to the one this app's project belongs to`
    )
  }

  async findProject(name: string) {
    const org = await this.orgId()
    const query = `search=${encodeURIComponent(name)}&limit=400${org ? `&org_id=${encodeURIComponent(org)}` : ''}`
    const { projects } = await this.request<{ projects: any[] }>('GET', `/projects?${query}`)
    return projects.find(p => p.name === name) as
      | { id: string; name: string; region_id: string; pg_version: number }
      | undefined
  }

  async createProject(name: string, regionId: string) {
    const org = await this.orgId()
    const res = await this.request<{ project: any; branch: any; operations: NeonOperation[] }>(
      'POST',
      '/projects',
      {
        project: {
          name,
          region_id: regionId,
          pg_version: NEON_PG_VERSION,
          ...(org ? { org_id: org } : {}),
        },
      }
    )
    await this.waitForOperations(res.project.id, res.operations)
    return res.project as { id: string; name: string; region_id: string }
  }

  async listBranches(projectId: string) {
    const { branches } = await this.request<{ branches: NeonBranch[] }>(
      'GET',
      `/projects/${projectId}/branches`
    )
    return branches
  }

  async createBranch(projectId: string, name: string, parentId: string) {
    const res = await this.request<{ branch: NeonBranch; operations: NeonOperation[] }>(
      'POST',
      `/projects/${projectId}/branches`,
      { branch: { name, parent_id: parentId }, endpoints: [{ type: 'read_write' }] }
    )
    await this.waitForOperations(projectId, res.operations)
    return res.branch
  }

  async listEndpoints(projectId: string, branchId: string) {
    const { endpoints } = await this.request<{ endpoints: NeonEndpoint[] }>(
      'GET',
      `/projects/${projectId}/branches/${branchId}/endpoints`
    )
    return endpoints
  }

  async listDatabases(projectId: string, branchId: string) {
    const { databases } = await this.request<{ databases: { name: string; owner_name: string }[] }>(
      'GET',
      `/projects/${projectId}/branches/${branchId}/databases`
    )
    return databases
  }

  async listRoles(projectId: string, branchId: string) {
    const { roles } = await this.request<{ roles: { name: string; protected?: boolean }[] }>(
      'GET',
      `/projects/${projectId}/branches/${branchId}/roles`
    )
    return roles
  }

  /** `undefined` when Neon does not store passwords (412) — the caller falls back to a reset. */
  async revealPassword(projectId: string, branchId: string, role: string) {
    try {
      const { password } = await this.request<{ password: string }>(
        'GET',
        `/projects/${projectId}/branches/${branchId}/roles/${encodeURIComponent(role)}/reveal_password`
      )
      return password
    } catch (err) {
      if (err instanceof ProvisionError && /→ 412/.test(err.message)) return undefined
      throw err
    }
  }

  async resetPassword(projectId: string, branchId: string, role: string) {
    const res = await this.request<{ role: { password: string }; operations: NeonOperation[] }>(
      'POST',
      `/projects/${projectId}/branches/${branchId}/roles/${encodeURIComponent(role)}/reset_password`
    )
    await this.waitForOperations(projectId, res.operations)
    return res.role.password
  }

  async waitForOperations(
    projectId: string,
    ops: NeonOperation[] | undefined,
    timeoutMs = 180_000
  ) {
    const deadline = Date.now() + timeoutMs
    for (const op of ops ?? []) {
      let status = op.status
      while (!['finished', 'skipped'].includes(status)) {
        if (['failed', 'error', 'cancelled'].includes(status))
          throw new ProvisionError(`Neon operation ${op.action ?? op.id} ${status}`)
        if (Date.now() > deadline) throw new ProvisionError(`Neon operation ${op.id} timed out`)
        await sleep(2000)
        const { operation } = await this.request<{ operation: NeonOperation }>(
          'GET',
          `/projects/${projectId}/operations/${op.id}`
        )
        status = operation.status
      }
    }
  }
}

/**
 * A branch role's password for the `neon` phase. A fresh branch or `--rotate` resets it; otherwise
 * it is read back, and reset when Neon does not store passwords (412). `reset` is true whenever
 * the password changed, so the caller pushes the new one to the Worker or Hyperdrive: a reset
 * after a 412 kills the deployed password exactly as a rotation does.
 */
export async function branchPassword(
  neon: Pick<NeonClient, 'revealPassword' | 'resetPassword'>,
  input: {
    projectId: string
    branchId: string
    role: string
    fresh: boolean
    rotate: boolean
    /** Told before a reset that Neon's 412 forced. */
    onUnstored?: () => void
  }
): Promise<{ password: string; reset: boolean; reason: 'set' | 'rotated' | 'unstored' | 'read' }> {
  const { projectId, branchId, role, fresh, rotate } = input
  if (fresh || rotate) {
    const password = await neon.resetPassword(projectId, branchId, role)
    return { password, reset: true, reason: fresh ? 'set' : 'rotated' }
  }
  const stored = await neon.revealPassword(projectId, branchId, role)
  if (stored) return { password: stored, reset: false, reason: 'read' }
  input.onUnstored?.()
  const password = await neon.resetPassword(projectId, branchId, role)
  return { password, reset: true, reason: 'unstored' }
}

// ---- pure helpers (unit-tested) -------------------------------------------------------------

/**
 * A Neon AWS region id (`aws-eu-west-2`) as the `aws:<region>` a Worker's `[placement] region`
 * takes. Nothing for another provider: Neon abbreviates some Azure regions (`azure-gwc`), so its
 * id is not the cloud's own region name there.
 */
export function placementRegionOf(neonRegionId: string): string | undefined {
  const match = /^aws-([a-z]+(?:-[a-z]+)+-\d+)$/.exec(neonRegionId)
  return match ? `aws:${match[1]}` : undefined
}

/**
 * The Cloudflare jurisdiction a Neon region's data belongs in (`DATA_JURISDICTION`): `eu` for an
 * AWS region in Europe (`aws-eu-*`, London included) and Neon's one European Azure region
 * (`azure-gwc`, Germany West Central), else nothing. Cloudflare's `eu` names no UK jurisdiction
 * of its own, so a London database's files rest in the EU (docs/DEPLOY.md § Data residency).
 */
export function dataJurisdictionOf(neonRegionId: string): 'eu' | undefined {
  return /^aws-eu-[a-z]+-\d+$/.test(neonRegionId) || neonRegionId === 'azure-gwc' ? 'eu' : undefined
}

/**
 * The read-write endpoint of a branch. Neon endpoints expose `host` only; the `-pooler` variant
 * is a naming convention on the same host, so the result is additionally normalised through
 * `toDirectNeonHost` — Hyperdrive and DDL must both use the direct host (docs/DEPLOY.md).
 */
export function pickEndpoint(endpoints: NeonEndpoint[]): { id: string; host: string } {
  const rw = endpoints.find(e => e.type === 'read_write') ?? endpoints[0]
  if (!rw) throw new ProvisionError('branch has no compute endpoint')
  return { id: rw.id, host: toDirectNeonHost(rw.host) }
}

/** `postgresql://<role>:<pw>@<direct host>/<db>?sslmode=require` — the shape migrate.ts and Hyperdrive accept. */
export function buildConnectionUrl(input: {
  role: string
  password: string
  host: string
  database: string
}): string {
  const host = toDirectNeonHost(input.host)
  return `postgresql://${encodeURIComponent(input.role)}:${encodeURIComponent(input.password)}@${host}/${encodeURIComponent(input.database)}?sslmode=require`
}

/**
 * The POOLED form of a Neon connection string: `ep-xyz.<region>.aws.neon.tech` →
 * `ep-xyz-pooler.<region>.aws.neon.tech` (Neon's naming convention for the transaction-mode
 * PgBouncer in front of the same compute). What a `DATABASE_DRIVER = "neon"` Worker holds as its
 * `DATABASE_URL` secret — many short-lived Worker connections share the pooler's; DDL and
 * Hyperdrive keep the direct host. Idempotent; a non-Neon URL is returned unchanged.
 */
export function toPooledNeonUrl(connectionString: string): string {
  const url = new URL(connectionString)
  if (!url.hostname.endsWith('.neon.tech')) return connectionString
  const [endpoint, ...rest] = url.hostname.split('.')
  if (endpoint.endsWith('-pooler')) return connectionString
  url.hostname = [`${endpoint}-pooler`, ...rest].join('.')
  return url.toString()
}

/** Prefer the branch's own database over `postgres`; the default project has exactly one. */
export function pickDatabase(databases: { name: string; owner_name: string }[]) {
  const db = databases.find(d => d.name !== 'postgres') ?? databases[0]
  if (!db) throw new ProvisionError('branch has no database')
  return db
}

/** The owner role: the database owner when it is listed, else the first unprotected role. */
export function pickRole(roles: { name: string; protected?: boolean }[], ownerName?: string) {
  const owner = ownerName && roles.find(r => r.name === ownerName)
  const role = owner || roles.find(r => !r.protected) || roles[0]
  if (!role) throw new ProvisionError('branch has no role')
  return role.name
}
