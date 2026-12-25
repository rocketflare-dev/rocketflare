/**
 * An app with external people, for the tests of registering, inviting, signing in and leaving
 * (`identity/sign-in/site-*.ts`): the kit's units with a matrix that adds two external
 * roles, one plugin that offers `fixturePartner` and serves two public hosts, and one that offers
 * `fixtureVendor`. The services are called as a route would call them, on a handle scoped to
 * ANOTHER organisation, so with row-level security enforced a statement that forgot the owner's
 * handle finds nothing.
 */
import { loadConfig } from '@kit-app/config'
import { magicLinkTokens, tenantUsers, users } from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import { buildRoleContracts } from '@rocketflare/kit-contracts/registry/roles'
import {
  createTestEnv,
  stubs,
  type TestEnv,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestTenant,
  createTestUser,
  linkUserToTenant,
  uniqueId,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { testApp } from '@rocketflare/kit-testkit/fixtures/test-app'
import { and, desc, eq } from 'drizzle-orm'
import {
  type DatabaseHandle,
  type KitDatabase,
  openDatabase,
  tenantDatabase,
} from '../../src/db/client'
import { type PublicSiteBinding, publicSiteHosts } from '../../src/http/internal/public-site-hosts'
import {
  inviteToSite,
  requestSiteRegistration,
  requestSiteSignIn,
  type SiteCaller,
} from '../../src/identity/sign-in/internal/site-access'
import { redeemSiteLink } from '../../src/identity/sign-in/site-redemption'
import { processJobsBatch } from '../../src/jobs/internal/consumer'
import { checkMatrix, kitRoles, withAppRoles } from '../../src/permissions/internal'
import { createKitCoreUnit } from '../../src/unit'
import { type CoreUnit, type ExternalMemberAdmitted, KIT_UNIT_IDS } from '../../src/units/units'

export const PARTNER = 'fixturePartner' as never
export const VENDOR = 'fixtureVendor' as never
export const PORTAL = 'portal-fixture'
export const VENDORS = 'vendors-fixture'
const HOSTS_VAR = 'FIXTURE_HOSTS'

export const MODES = [
  { TENANCY_MODE: 'multi', TENANT_SCOPE_MODE: 'enforce' },
  { TENANCY_MODE: 'single', TENANT_SCOPE_MODE: 'off' },
] as const
export type Mode = (typeof MODES)[number]

const external = { rank: 50, like: 'member', external: true } as const
const EXTERNAL_ROLES = {
  fixturePartner: { label: 'Partner', ...external },
  fixtureVendor: { label: 'Vendor', ...external },
}

/** The kit's units with those roles; `{}` is an app that dropped them. */
export const kitUnits = (roles: object = EXTERNAL_ROLES) => {
  const contracts = buildRoleContracts({ ...roles } as typeof EXTERNAL_ROLES)
  return kit.units.map(u =>
    u.id === KIT_UNIT_IDS.core
      ? createKitCoreUnit(checkMatrix(withAppRoles(kitRoles, contracts)))
      : u
  ) as readonly CoreUnit[]
}

export type OnAdmitted = (tx: KitDatabase, event: ExternalMemberAdmitted) => Promise<void>

export const offering = (id: string, role: string, extra: object = {}) =>
  ({
    id,
    kind: 'plugin',
    shared: {
      id,
      label: id,
      roles: { [role]: { label: role, ...external }, fixtureStaff: { label: 'S', like: 'member' } },
    },
    ...extra,
  }) as unknown as CoreUnit

export interface World {
  tenantId: string
  tenantName: string
  binding: PublicSiteBinding
  /** Another of the same organisation's hosts. */
  sibling: PublicSiteBinding
  other: { tenantId: string; binding: PublicSiteBinding }
  env: TestEnv
  units: readonly CoreUnit[]
  sent: { to: string; subject: string; text: string; html: string }[]
  logs: string[]
  admitted: ExternalMemberAdmitted[]
  /** The member events the portal's subscriptions received, once `consumeQueued` ran. */
  heard: { name: string; payload: unknown }[]
  /** What the services are handed; a case overrides a part. */
  deps: Parameters<typeof requestSiteRegistration>[0]
  onAdmitted: { run?: OnAdmitted }
  /** Each registration link's token → the nonce its browser was handed. */
  nonces: Map<string, string>
}

/** One deployment of two organisations, each with its host. */
export async function createWorld(
  db: KitDatabase,
  scoped: KitDatabase,
  mode: Mode,
  vars: Record<string, string> = {}
): Promise<World> {
  const [mine, theirs] = [await createTestTenant(db), await createTestTenant(db)]
  const at = (host: string, tenantId: string): PublicSiteBinding => ({
    host,
    tenant: { by: 'id', tenantId },
  })
  const name = uniqueId().toLowerCase()
  const env = createTestEnv({
    ...mode,
    APP_ENV: 'production',
    APP_URL: 'https://app.x.test',
    EMAIL_SENDER: 'cloudflare',
    ...vars,
  } as never)
  const world = {
    tenantId: mine.id,
    tenantName: mine.name,
    binding: at(`portal-${name}.x.test`, mine.id),
    sibling: at(`docs-${name}.x.test`, mine.id),
    other: { tenantId: theirs.id, binding: at(`other-${name}.x.test`, theirs.id) },
    env,
    sent: [],
    logs: [],
    admitted: [],
    heard: [],
    onAdmitted: {},
    nonces: new Map(),
  } as unknown as World
  const hosts = [world.binding, world.sibling, world.other.binding]
  world.units = [
    ...kitUnits(),
    offering(PORTAL, 'fixturePartner', {
      eventHandlers: ['kit.member.joined', 'kit.member.left'].map(event => ({
        event,
        name: event,
        handle: async ({ name, payload }: World['heard'][number]) =>
          void world.heard.push({ name, payload }),
      })),
      publicSites: { hostsVar: HOSTS_VAR, hosts: () => hosts.map(b => b.host) },
      hooks: {
        onExternalMemberAdmitted: async (tx: KitDatabase, event: ExternalMemberAdmitted) => {
          world.admitted.push(event)
          await world.onAdmitted.run?.(tx, event)
        },
      },
    }),
    offering(VENDORS, 'fixtureVendor'),
  ]
  const log = (level: string) => (what: unknown, message?: string) =>
    void world.logs.push(`${level} ${JSON.stringify(what)} ${message ?? ''}`)
  const logger = {
    info: log('info'),
    warn: log('warn'),
    error: log('error'),
    debug: () => {},
    child: () => logger,
  } as object as World['deps']['logger']
  const mailer = {
    send: async (mail: World['sent'][number]) => {
      world.sent.push(mail)
      return { id: `m${world.sent.length}` }
    },
  }
  // One organisation is the oldest in the database, which the test files share, and its hosts take no
  // id. Read under `multi`, the var binds them all the same; every service then sees the real mode.
  const config = {
    ...loadConfig(env),
    TENANCY_MODE: 'multi',
    [HOSTS_VAR]: hosts.map(b => `${b.host}=${(b.tenant as { tenantId: string }).tenantId}`).join(),
  } as ReturnType<typeof loadConfig>
  publicSiteHosts(config, HOSTS_VAR)
  config.TENANCY_MODE = mode.TENANCY_MODE
  world.deps = {
    // Scoped to somebody else's organisation, as a request on any host may be.
    db: mode.TENANT_SCOPE_MODE === 'enforce' ? tenantDatabase(scoped, theirs.id) : scoped,
    config,
    logger,
    sso: async () => ({ required: false }) as never,
    units: world.units,
    platform: { ...testPlatform(env), mailer },
    defer: () => {},
    ip: '203.0.113.1',
  } as unknown as World['deps']
  return world
}

/** The handle a request has in this mode: the app role under `enforce`. */
export const openScoped = (mode: Mode) =>
  openDatabase({ ...process.env, ...mode } as never, testApp().schema) as DatabaseHandle

/** A visitor's request from an address of its own, with its deferred half; answers the link's token. */
async function answered(
  w: World,
  ask: (deps: World['deps']) => Promise<unknown>,
  deps: Partial<World['deps']>
): Promise<string | undefined> {
  const work: Promise<unknown>[] = []
  const before = w.sent.length
  const handed = await ask({
    ...w.deps,
    ip: uniqueId(),
    ...deps,
    defer: fn => void work.push(fn()),
  })
  await Promise.all(work)
  const mail = w.sent[before]
  if (!mail) return undefined
  const token = tokenIn(mail.text)
  const nonce = (handed as { profileNonce?: string } | undefined)?.profileNonce
  if (nonce) w.nonces.set(token, nonce)
  return token
}

export const tokenIn = (text: string) => /token=([\w-]+)/.exec(text)?.[1] as string

export const register = (
  w: World,
  email: string,
  input: Partial<Parameters<typeof requestSiteRegistration>[1]> = {},
  deps: Partial<World['deps']> = {}
) =>
  answered(
    w,
    d =>
      requestSiteRegistration(d, {
        binding: w.binding,
        pluginId: PORTAL,
        role: PARTNER,
        email,
        ...input,
      }),
    deps
  )

export const signIn = (w: World, email: string, deps: Partial<World['deps']> = {}) =>
  answered(w, d => requestSiteSignIn(d, { binding: w.binding, email }), deps)

export const redeem = (
  w: World,
  token: string | undefined,
  deps: Partial<Parameters<typeof redeemSiteLink>[0]> = {},
  binding: PublicSiteBinding | undefined = w.binding,
  /** The registering browser's own, unless a case says otherwise. */
  profileNonce: string | undefined = w.nonces.get(token ?? '')
) => redeemSiteLink({ ...w.deps, ...deps }, { token: token ?? '', binding, profileNonce })

/** A member of the organisation, as the plugin's route hands them over. */
export async function member(db: KitDatabase, tenantId: string, role: string) {
  const user = await createTestUser(db)
  await linkUserToTenant(db, user.id, tenantId, role as never)
  const caller = { user, tenantId, role, actor: undefined } as SiteCaller
  return { user, caller }
}

/** Invite somebody on the world's own host, and give back the link's token. */
export async function invite(
  w: World,
  caller: SiteCaller,
  email: string,
  input: Partial<Parameters<typeof inviteToSite>[1]> = {},
  deps: Partial<World['deps']> = {}
) {
  const mailed = () => stubs(w.env).queue.messages.length
  const before = mailed()
  const invitation = await inviteToSite(
    { ...w.deps, ...deps },
    { caller, pluginId: PORTAL, role: PARTNER, host: w.binding.host, email, ...input }
  )
  return { ...invitation, queued: mailed() - before }
}

/** Run what the services queued, as the consumer does, and answer what each subscriber heard. */
export async function consumeQueued(w: World, db: KitDatabase) {
  const queue = stubs(w.env).queue
  const messages = queue.messages.splice(0).map(m => ({
    id: crypto.randomUUID(),
    timestamp: new Date(),
    body: m.body,
    attempts: 1,
    ack: () => {},
    retry: () => w.logs.push('error retried'),
  }))
  await processJobsBatch(
    { queue: 'rocketflare-jobs', messages, ackAll: () => {}, retryAll: () => {} } as never,
    {
      env: w.env,
      config: w.deps.config,
      logger: w.deps.logger as never,
      platform: w.deps.platform as never,
      units: w.units,
      contracts: kit.contracts,
      createDb: () => ({ db, close: async () => {} }),
    } as never
  )
}

export const newEmail = () => `person_${uniqueId().toLowerCase()}@example.test`
export const userBy = async (db: KitDatabase, email: string) =>
  (await db.select().from(users).where(eq(users.email, email)))[0]
export const roleOf = async (db: KitDatabase, tenantId: string, userId: string) =>
  (
    await db
      .select({ role: tenantUsers.role })
      .from(tenantUsers)
      .where(and(eq(tenantUsers.tenantId, tenantId), eq(tenantUsers.userId, userId)))
  )[0]?.role as string | undefined
export const linksTo = (db: KitDatabase, email: string) =>
  db
    .select()
    .from(magicLinkTokens)
    .where(eq(magicLinkTokens.email, email))
    .orderBy(desc(magicLinkTokens.createdAt))
