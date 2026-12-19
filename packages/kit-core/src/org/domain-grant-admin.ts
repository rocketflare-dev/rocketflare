/**
 * Domain grants and domain settings as a person administers them — everything
 * `routes/domain-grants.ts` answers. Administering grants is administering groups: every entry
 * point asserts `manage Group` from the `auth.ability` it is handed, first, before any query. That
 * subject is in the core matrix, which runs on the TENANT role, so a tenant admin+ may grant and a
 * group granted `admin` of a unit may not — a domain grant raises only that unit's own subjects
 * (CONCEPTS §1 "Domain grants"). A grant tops out at `admin` (the contract's role enum), so no
 * admin can grant more than they hold.
 *
 * **The change and its audit row commit together** (the `audit` writer is called with the
 * transaction); the activity feed row may lag behind (`defer`). After the commit, `access.changed`
 * tells the open tabs of the people affected to refetch their session — the group's members for a
 * grant, everyone in the organisation for a mode or a switch — and a switch that moved runs the
 * unit's toggled hooks in `defer`.
 */

import type { AuditEventData } from '@rocketflare/kit-contracts/ai/audit'
import type {
  DomainGrant,
  DomainGrantListResponse,
  DomainGrantRole,
  DomainSettings,
  UpdateDomainSettingsRequest,
} from '@rocketflare/kit-contracts/org/domain-grants'
import type { RegisteredBindings } from '@rocketflare/kit-contracts/registry/registry'
import { recordActivityAs } from '../activity/activity'
import { asAppDatabase, type Database, type KitDatabase } from '../db/client'
import type { Defer } from '../http/route-helpers'
import type { AuthContext } from '../http/types'
import type { Logger } from '../observability/logger'
import type { Actor } from '../permissions/internal/actor'
import { assertCan } from '../permissions/internal/assert-can'
import type { Platform } from '../platform/types'
import { nudge, nudgeUsers, type Realtime, realtimeEvent } from '../realtime/internal/realtime'
import type { CoreUnit } from '../units/units'
import {
  assertGrantableUnit,
  grantableUnits,
  listDomainGrants,
  removeDomainGrant,
  setDomainGrant,
} from './internal/domain-grants'
import {
  forgetUnitSwitches,
  isUnitOff,
  runUnitToggledHooks,
  setDomainSettings,
  unitSettingsView,
} from './internal/domain-settings'
import { membersOfGroups } from './internal/groups'

/** One governance row in the audit record, written inside the change's own transaction. */
export interface GovernanceAuditEvent {
  tenantId: string
  type: 'domain_settings.changed' | 'domain_grant.set' | 'domain_grant.removed'
  actorUserId: string
  /** Who made the change (`auth.actor`): the record's actor columns. */
  actor: Actor | null | undefined
  domain: string
  data: AuditEventData
}

/**
 * Writes a {@link GovernanceAuditEvent} with the transaction it is handed (the agents package's
 * `recordAudit`, which owns the audit record). Called before the transaction commits, so the
 * change and its record stand or fall together.
 */
export type GovernanceAuditWriter = (tx: Database, event: GovernanceAuditEvent) => Promise<void>

/** Who acts, in which tenant. `tenantId` is the auth context's, never the request's. */
export interface DomainGrantAdminScope {
  db: KitDatabase
  tenantId: string
  /**
   * The app's units (`unitsOf(c)`): what a grant, a mode or a switch may name — the governed ones
   * only, never a kit unit.
   */
  units: readonly CoreUnit[]
  /**
   * Only its `ability` (asserted) and, for the audit and activity rows, `user.id` and the `actor`
   * they are written as.
   */
  auth: Pick<AuthContext, 'ability' | 'actor'> & { user: { id: string } }
}

/** A grant write: the audit writer, the activity row's `defer`, the nudges' `realtime`. */
export interface DomainGrantWriteDeps extends DomainGrantAdminScope {
  audit: GovernanceAuditWriter
  defer: Defer
  realtime: Realtime
}

/** A settings write also tells the unit when its switch moved: its hooks take the bindings. */
export interface DomainSettingsWriteDeps extends DomainGrantWriteDeps {
  /** Where a public-site unit's kill switch is written when the unit is switched. */
  platform: Pick<Platform, 'publicSiteSwitches'>
  env: RegisteredBindings
  logger?: Pick<Logger, 'warn'>
}

/** What everyone in `groupId` may do inside one unit just moved: their tabs refetch the session. */
async function nudgeGrantChanged(
  db: KitDatabase,
  realtime: Realtime,
  tenantId: string,
  groupId: string
): Promise<void> {
  const userIds = await membersOfGroups(db, tenantId, [groupId])
  nudgeUsers(realtime, userIds, realtimeEvent('access.changed', tenantId))
}

/** Every grantable unit (with `dependsOn`), every grant, and each unit's mode and switch. */
export async function listDomainGrantsAs(
  scope: DomainGrantAdminScope
): Promise<DomainGrantListResponse> {
  const { db, tenantId, auth, units } = scope
  assertCan(auth.ability, 'manage', 'Group')
  return {
    units: grantableUnits(units),
    items: await listDomainGrants(db, tenantId),
    settings: await unitSettingsView(db, tenantId, units),
  }
}

/**
 * `PATCH /:domain { access?, enabled? }`: 404 `unknown_domain` for a unit that is not installed.
 * The change and its `domain_settings.changed` audit row in one transaction; then, when the switch
 * moved, the unit's toggled hooks (`defer`); the activity row; a tenant-wide `access.changed`.
 * Answers the unit's settings as they now stand.
 */
export async function updateDomainSettingsAs(
  deps: DomainSettingsWriteDeps,
  domain: string,
  change: UpdateDomainSettingsRequest
): Promise<DomainSettings | undefined> {
  const { db, tenantId, auth, audit, defer, realtime, platform, env, logger, units } = deps
  assertCan(auth.ability, 'manage', 'Group')
  assertGrantableUnit(units, domain)
  // The change and its audit row commit together; the activity feed row may lag behind.
  const switched = await db
    .transaction(async tx => {
      const wasOff = await isUnitOff(tx, tenantId, domain)
      await setDomainSettings(tx, tenantId, domain, change, auth.user.id)
      await audit(asAppDatabase(tx), {
        tenantId,
        type: 'domain_settings.changed',
        actorUserId: auth.user.id,
        actor: auth.actor,
        domain,
        data: { ...change },
      })
      return change.enabled !== undefined && change.enabled === wasOff
    })
    // Committed or not, the request reads the organisation's switches afresh from here on.
    .finally(() => forgetUnitSwitches(db, tenantId))
  // The switch moved: the unit drops what it serves outside the doors (its caches).
  if (switched) {
    defer(() =>
      runUnitToggledHooks(
        db,
        { tenantId, unitId: domain, enabled: change.enabled === true },
        units,
        platform,
        env,
        logger
      )
    )
  }
  defer(() =>
    recordActivityAs(
      db,
      {
        tenantId,
        userId: auth.user.id,
        type: 'domain_settings.changed',
        subjectType: 'Tenant',
        subjectId: tenantId,
        metadata: { domain, ...change },
      },
      auth.actor
    )
  )
  // Who may open the unit moved for everyone here: every open tab refetches its session.
  nudge(realtime, realtimeEvent('access.changed', tenantId))
  return (await unitSettingsView(db, tenantId, units)).find(s => s.domain === domain)
}

/**
 * `PUT /:domain/:groupId { role }`: create or change one grant — 404 `unknown_domain`, 400
 * `unknown_group` for a group of another organisation. The grant and its `domain_grant.set` audit
 * row in one transaction; then the activity row and `access.changed` to the group's members.
 */
export async function setDomainGrantAs(
  deps: DomainGrantWriteDeps,
  input: { domain: string; groupId: string; role: DomainGrantRole }
): Promise<DomainGrant> {
  const { db, tenantId, auth, audit, defer, realtime, units } = deps
  assertCan(auth.ability, 'manage', 'Group')
  const { domain, groupId, role } = input
  const row = await db.transaction(async tx => {
    const grant = await setDomainGrant(tx, tenantId, units, {
      domain,
      groupId,
      role,
      grantedByUserId: auth.user.id,
    })
    await audit(asAppDatabase(tx), {
      tenantId,
      type: 'domain_grant.set',
      actorUserId: auth.user.id,
      actor: auth.actor,
      domain,
      data: { groupId, role },
    })
    return grant
  })
  defer(() =>
    recordActivityAs(
      db,
      {
        tenantId,
        userId: auth.user.id,
        type: 'domain_grant.set',
        subjectType: 'Group',
        subjectId: groupId,
        metadata: { domain, role },
      },
      auth.actor
    )
  )
  await nudgeGrantChanged(db, realtime, tenantId, groupId)
  return row
}

/**
 * `DELETE /:domain/:groupId`: 404 `domain_grant_not_found` when there is none (in this tenant).
 * The removal and its `domain_grant.removed` audit row in one transaction; then the activity row
 * and `access.changed` to the group's members.
 */
export async function removeDomainGrantAs(
  deps: DomainGrantWriteDeps,
  input: { domain: string; groupId: string }
): Promise<void> {
  const { db, tenantId, auth, audit, defer, realtime } = deps
  assertCan(auth.ability, 'manage', 'Group')
  const { domain, groupId } = input
  await db.transaction(async tx => {
    await removeDomainGrant(tx, tenantId, domain, groupId)
    await audit(asAppDatabase(tx), {
      tenantId,
      type: 'domain_grant.removed',
      actorUserId: auth.user.id,
      actor: auth.actor,
      domain,
      data: { groupId },
    })
  })
  defer(() =>
    recordActivityAs(
      db,
      {
        tenantId,
        userId: auth.user.id,
        type: 'domain_grant.removed',
        subjectType: 'Group',
        subjectId: groupId,
        metadata: { domain },
      },
      auth.actor
    )
  )
  await nudgeGrantChanged(db, realtime, tenantId, groupId)
}
