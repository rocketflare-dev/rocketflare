/**
 * A brand-new organisation's `onTenantCreated` hooks are handed THAT organisation's features —
 * what the deployment ships, resolved for the new tenant — on every path that creates one: sign-up,
 * self-serve "create organisation", an admin approving an access request into a new
 * organisation, and IdP-managed tenancy. Never an empty list because no tenant existed yet, and
 * never the features of another organisation the creator happens to have selected.
 */

import { decideAccessRequest } from '@rocketflare/kit-core/admin/internal/admin'
import { tenantFeatures } from '@rocketflare/kit-core/features/internal/features'
import { onNoTenant } from '@rocketflare/kit-core/identity/admission'
import { reconcileIdpClaims } from '@rocketflare/kit-core/identity/idp/internal/idp-tenancy'
import { createLogger } from '@rocketflare/kit-core/observability/logger'
import { createTenantAs } from '@rocketflare/kit-core/org/tenant-admin'
import type { CoreUnit } from '@rocketflare/kit-core/units/units'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { contracts } from '@rocketflare/shared/contracts'
import { eq } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import { loadConfig } from '@/config'
import { accessRequests, tenants } from '@/db/schema'
import { kit } from '@/kit'
import {
  createTestGlobalAdmin,
  createTestTenantWithUser,
  createTestUser,
  uniqueId,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { RecordingJobsQueue } from '@rocketflare/kit-testkit/fixtures/platform'

vi.stubEnv('TENANCY_MODE', 'multi')

const db = setupTestDatabase()
const logger = createLogger({ level: 'silent' })
// `mcp` ships dark unless the deployment names it, and is on by default once it does.
const cfg = () =>
  loadConfig(
    createTestEnv({ FEATURES_ENABLED: 'mcp', SIGNUP_MODE: 'open', TENANCY_MODE: 'multi' } as never)
  )

/** The kit's units plus one that records what each created hook was handed. */
function recordingUnits() {
  const seen = new Map<string, readonly string[]>()
  const recorder: CoreUnit = {
    id: 'creation-recorder',
    kind: 'plugin',
    hooks: {
      onTenantCreated: async (_db, tenant, _userId, features) => {
        seen.set(tenant.id, [...features])
      },
    },
  }
  return { units: [...kit.units, recorder] as readonly CoreUnit[], seen }
}

async function expectNewTenantFeatures(seen: Map<string, readonly string[]>, tenantId: string) {
  const expected = await tenantFeatures(db, cfg(), testHost, tenantId)
  expect(expected).toContain('mcp')
  expect(seen.get(tenantId)).toEqual(expected)
}

describe("a new organisation's created hooks see its own features", () => {
  it('on sign-up (an open sign-up founds a workspace)', async () => {
    const { units, seen } = recordingUnits()
    const user = await createTestUser(db)
    const tenantId = await onNoTenant(db, cfg(), user, logger, { units, contracts })
    expect(tenantId).toBeTruthy()
    await expectNewTenantFeatures(seen, tenantId as string)
  })

  it("on self-serve creation, never the creator's other organisation's features", async () => {
    const { units, seen } = recordingUnits()
    const { user, tenant: other } = await createTestTenantWithUser(db, 'owner')
    // The creator is signed in to another organisation whose features differ from a new one's.
    const otherFeatures = ['knowledge-facts']
    const created = await createTenantAs(
      {
        db,
        cfg: cfg(),
        auth: {
          session: { id: crypto.randomUUID() } as never,
          isGlobalAdmin: false,
          tenantId: other.id,
          accessRequestStatus: null,
          features: otherFeatures,
          user: { id: user.id },
        } as never,
        locks: null,
        units,
        contracts,
      },
      { name: `Org ${uniqueId()}` }
    )
    const tenantId = created.id
    expect(seen.get(tenantId)).not.toContain('knowledge-facts')
    await expectNewTenantFeatures(seen, tenantId)
  })

  it('when an admin approves an access request into a new organisation', async () => {
    const { units, seen } = recordingUnits()
    const admin = await createTestGlobalAdmin(db)
    const [request] = await db
      .insert(accessRequests)
      .values({ email: `req_${uniqueId().toLowerCase()}@example.test` })
      .returning()
    const slug = `new-${uniqueId().toLowerCase()}`
    await decideAccessRequest(db, cfg(), logger, new RecordingJobsQueue(), {
      id: request?.id as string,
      decision: { decision: 'approve', approve: { mode: 'new_org', name: 'Approved', slug } },
      admin,
      units,
      contracts,
    } as never)
    const tenant = await db.query.tenants.findFirst({ where: eq(tenants.slug, slug) })
    await expectNewTenantFeatures(seen, tenant?.id as string)
  })

  it('under IdP-managed tenancy, for an issuer org seen for the first time', async () => {
    const { units, seen } = recordingUnits()
    const user = await createTestUser(db)
    const orgId = `org_${uniqueId()}`
    await reconcileIdpClaims(
      db,
      user,
      {
        orgs: [{ id: orgId, name: 'Issuer Org', role: 'admin', appRole: 'admin' }],
        admit: true,
        globalAdmin: false,
        issuedAt: new Date(),
      },
      logger,
      { units, contracts },
      cfg()
    )
    const tenant = await db.query.tenants.findFirst({ where: eq(tenants.externalOrgId, orgId) })
    await expectNewTenantFeatures(seen, tenant?.id as string)
  })
})
