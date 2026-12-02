/**
 * The ability matrix, cell by cell — no database. If `src/permissions/CLAUDE.md`'s
 * table changes, this file changes with it.
 */

import type { BuiltInRole } from '@rocketflare/shared/kit/roles'
import {
  type Actions,
  CORE_SUBJECTS,
  packedRulesSchema,
  type Role,
} from '@rocketflare/shared/permissions'
import { membershipRoleSchema } from '@rocketflare/shared/tenants'
import { describe, expect, it } from 'vitest'
import { kit } from '@/kit'
import {
  abilityFromPackedRules,
  applyFeatureFlags,
  buildAbility,
  emptyAbility,
  getEffectiveRole,
  kitRoles,
  packRules,
  unpackRules,
} from '@/permissions'
import { instanceOf } from '@/permissions/subjects'

const ROLES = membershipRoleSchema.options
const CRUD: Actions[] = ['create', 'read', 'update', 'delete']

/**
 * `create` = create + read, nothing else (member on `File`). `createOnly` = create and NOT read
 * (member on `Feedback`: they rate answers, and only admin+ read the ratings back). `review` =
 * read + update, never create or delete (member on `KnowledgeFact`: they settle their OWN review
 * items — the route's `reviewerUserId` predicate — and admin+ `manage` settles anyone's).
 * `createOwn` = create + read on every record, update + delete only on the records the person
 * added (member on `Document`; `File` likewise, delete only: `createOwnDelete`). `manageOwn` =
 * create on every record, everything else only on the person's own (member on `AgentRun`).
 */
type Level =
  | 'manage'
  | 'read'
  | 'create'
  | 'createOwn'
  | 'createOwnDelete'
  | 'manageOwn'
  | 'createOnly'
  | 'review'
  | 'none'

/** The person every ability below is built for, and somebody else. */
const ME = 'me-user'
const SOMEONE = 'someone-else'

/** A record of a conditioned subject, owned (or requested) by `who`. */
const own = (subject: string, who: string | null) =>
  subject === 'AgentRun'
    ? instanceOf('AgentRun', { agentKey: 'any', requestedByUserId: who, domain: 'core' })
    : instanceOf(subject as 'Document' | 'File', { ownerUserId: who })

/** Subject → per-role level, transcribed from the matrix. */
const MATRIX: Record<string, Record<BuiltInRole, Level>> = {
  Tenant: { owner: 'manage', admin: 'read', support: 'manage', member: 'read' },
  TenantMember: { owner: 'manage', admin: 'manage', support: 'manage', member: 'read' },
  Invitation: { owner: 'manage', admin: 'manage', support: 'manage', member: 'read' },
  ApiKey: { owner: 'manage', admin: 'manage', support: 'manage', member: 'none' },
  ActivityEvent: { owner: 'manage', admin: 'manage', support: 'manage', member: 'none' },
  Notification: { owner: 'manage', admin: 'manage', support: 'manage', member: 'manage' },
  File: { owner: 'manage', admin: 'manage', support: 'manage', member: 'createOwnDelete' },
  AiConfig: { owner: 'manage', admin: 'manage', support: 'manage', member: 'read' },
  Prompt: { owner: 'manage', admin: 'manage', support: 'manage', member: 'read' },
  Conversation: { owner: 'manage', admin: 'manage', support: 'manage', member: 'manage' },
  AgentRun: { owner: 'manage', admin: 'manage', support: 'manage', member: 'manageOwn' },
  Document: { owner: 'manage', admin: 'manage', support: 'manage', member: 'createOwn' },
  // Administering groups is admin+; a member's own groups are a route-scoped read.
  Group: { owner: 'manage', admin: 'manage', support: 'manage', member: 'read' },
  AccessRequest: { owner: 'none', admin: 'none', support: 'none', member: 'none' },
  User: { owner: 'none', admin: 'none', support: 'none', member: 'none' },
  // Administering flags is a PLATFORM act (`manage all`), never a tenant role. Using a
  // feature is not this subject at all: it is `AuthContext.features`, which no role can override.
  FeatureFlag: { owner: 'none', admin: 'none', support: 'none', member: 'none' },
  // Traces hold other people's prompts: admin+ read, members nothing, nobody writes one.
  Trace: { owner: 'read', admin: 'read', support: 'read', member: 'none' },
  // Anyone rates an answer; reading the ratings (the promotion queue) is admin+.
  Feedback: { owner: 'create', admin: 'create', support: 'create', member: 'createOnly' },
  // Knowledge facts: anyone reads and reviews their own items; admin+ settles anyone's.
  KnowledgeFact: { owner: 'manage', admin: 'manage', support: 'manage', member: 'review' },
  // MCP settings: owners and admins only — never support, which acts for the platform.
  McpSettings: { owner: 'manage', admin: 'manage', support: 'none', member: 'none' },
}

const build = (role: Role | null, features: string[] = [], isGlobalAdmin = false) =>
  buildAbility(
    {
      role,
      isGlobalAdmin,
      features,
      actor: { kind: 'person', via: 'session', userId: ME, tenantId: 't', role, groupIds: [] },
    },
    kit.units
  )

describe('ability matrix', () => {
  it('covers every core subject except `all`', () => {
    expect(Object.keys(MATRIX).sort()).toEqual(CORE_SUBJECTS.filter(s => s !== 'all').sort())
  })

  for (const role of ROLES) {
    describe(role, () => {
      const ability = build(role)
      for (const [subject, levels] of Object.entries(MATRIX)) {
        const level = levels[role]
        it(`${level} ${subject}`, () => {
          const s = subject as (typeof CORE_SUBJECTS)[number]
          if (level === 'manage') {
            expect(ability.can('manage', s)).toBe(true)
            for (const a of CRUD) expect(ability.can(a, s)).toBe(true)
          } else if (level === 'read') {
            expect(ability.can('read', s)).toBe(true)
            expect(ability.can('manage', s)).toBe(false)
            for (const a of ['create', 'update', 'delete'] as Actions[]) {
              expect(ability.can(a, s)).toBe(false)
            }
          } else if (level === 'create') {
            expect(ability.can('create', s)).toBe(true)
            expect(ability.can('read', s)).toBe(true)
            expect(ability.can('manage', s)).toBe(false)
            for (const a of ['update', 'delete'] as Actions[]) expect(ability.can(a, s)).toBe(false)
          } else if (level === 'createOwn' || level === 'createOwnDelete') {
            const mine = level === 'createOwn' ? ['update', 'delete'] : ['delete']
            expect(ability.can('create', s)).toBe(true)
            expect(ability.can('read', s)).toBe(true)
            expect(ability.can('manage', s)).toBe(false)
            for (const a of ['update', 'delete'] as Actions[]) {
              expect(ability.can(a, own(s, ME))).toBe(mine.includes(a))
              expect(ability.can(a, own(s, SOMEONE))).toBe(false)
              expect(ability.can(a, own(s, null))).toBe(false)
            }
          } else if (level === 'manageOwn') {
            expect(ability.can('create', own(s, SOMEONE))).toBe(true)
            for (const a of ['manage', 'read', 'update', 'delete'] as Actions[]) {
              expect(ability.can(a, own(s, ME))).toBe(true)
              expect(ability.can(a, own(s, SOMEONE))).toBe(false)
              expect(ability.can(a, own(s, null))).toBe(false)
            }
          } else if (level === 'review') {
            expect(ability.can('read', s)).toBe(true)
            expect(ability.can('update', s)).toBe(true)
            for (const a of ['manage', 'create', 'delete'] as Actions[]) {
              expect(ability.can(a, s)).toBe(false)
            }
          } else if (level === 'createOnly') {
            expect(ability.can('create', s)).toBe(true)
            for (const a of ['manage', 'read', 'update', 'delete'] as Actions[]) {
              expect(ability.can(a, s)).toBe(false)
            }
          } else {
            for (const a of ['manage', ...CRUD] as Actions[]) expect(ability.can(a, s)).toBe(false)
          }
        })
      }
      it('never has `manage all`', () => {
        expect(ability.can('manage', 'all')).toBe(false)
      })
    })
  }

  it('globalAdmin manages all, including platform subjects and every feature', () => {
    const ability = build(null, [], true)
    expect(ability.can('manage', 'all')).toBe(true)
    for (const s of CORE_SUBJECTS) expect(ability.can('manage', s)).toBe(true)
    expect(ability.can('delete', 'Tenant')).toBe(true)
    expect(ability.can('access', 'Feature:anything')).toBe(true)
    // The flag wins over whatever membership role is present.
    expect(build('member', [], true).can('manage', 'AccessRequest')).toBe(true)
  })

  it('no role → no permissions', () => {
    const ability = build(null)
    expect(ability.rules).toEqual([])
    for (const s of CORE_SUBJECTS) expect(ability.can('read', s)).toBe(false)
    expect(emptyAbility().can('read', 'Tenant')).toBe(false)
  })
})

describe('feature flags (access)', () => {
  it('owner/admin/member only access the injected features', () => {
    for (const role of ['owner', 'admin', 'member'] as Role[]) {
      const ability = build(role, ['analytics'])
      expect(ability.can('access', 'Feature:analytics')).toBe(true)
      expect(ability.can('access', 'Feature:ai')).toBe(false)
      expect(build(role).can('access', 'Feature:analytics')).toBe(false)
    }
  })

  it('support accesses every feature', () => {
    const ability = build('support')
    expect(ability.can('access', 'Feature:analytics')).toBe(true)
    expect(ability.can('access', 'Feature:ai')).toBe(true)
  })

  it('features never grant anything but `access`', () => {
    const ability = build('member', ['Tenant', 'all'])
    expect(ability.can('manage', 'Tenant')).toBe(false)
    expect(ability.can('manage', 'all')).toBe(false)
    expect(ability.can('access', 'Feature:Tenant')).toBe(true)
  })

  it('applyFeatureFlags is exported for custom builders', () => {
    const calls: unknown[][] = []
    applyFeatureFlags(((...args: unknown[]) => calls.push(args)) as never, ['a', 'b'])
    expect(calls).toEqual([
      ['access', 'Feature:a'],
      ['access', 'Feature:b'],
    ])
  })
})

describe('getEffectiveRole', () => {
  it('prefers the global-admin flag, then the membership role', () => {
    expect(getEffectiveRole({ isGlobalAdmin: true, tenantUser: { role: 'member' } })).toBe(
      'globalAdmin'
    )
    expect(getEffectiveRole({ isGlobalAdmin: false, tenantUser: { role: 'admin' } })).toBe('admin')
    expect(getEffectiveRole({ role: 'support' })).toBe('support')
    expect(getEffectiveRole({ isGlobalAdmin: false, tenantUser: null })).toBeNull()
  })

  it('the kit matrix has exactly one entry per membership role, and none for the global admin', () => {
    expect(Object.keys(kitRoles.roles).sort()).toEqual([...ROLES].sort())
  })
})

describe('pack / unpack round-trip', () => {
  for (const role of ROLES) {
    it(`${role} survives the wire`, () => {
      const original = build(role, ['analytics'])
      const packed = packRules(original)
      // What /auth/session sends is what the UI validates.
      const parsed = packedRulesSchema.parse(JSON.parse(JSON.stringify(packed)))
      const restored = abilityFromPackedRules(parsed)
      for (const s of CORE_SUBJECTS) {
        for (const a of ['manage', 'read', 'create', 'update', 'delete'] as Actions[]) {
          expect(restored.can(a, s), `${role} ${a} ${s}`).toBe(original.can(a, s))
        }
      }
      expect(restored.can('access', 'Feature:analytics')).toBe(true)
      expect(restored.can('access', 'Feature:other')).toBe(original.can('access', 'Feature:other'))
      // unpackRules normalises (arrays for action/subject, `inverted: false`); compare the shape.
      const arr = (v: unknown) => (Array.isArray(v) ? v : [v])
      const shape = (rules: { action: unknown; subject?: unknown }[]) =>
        rules.map(r => ({ action: arr(r.action), subject: arr(r.subject) }))
      expect(shape(unpackRules(parsed))).toEqual(shape(original.rules))
    })
  }

  it('globalAdmin `manage all` survives packing', () => {
    const restored = abilityFromPackedRules(packRules(build(null, [], true)))
    expect(restored.can('manage', 'all')).toBe(true)
    expect(restored.can('delete', 'User')).toBe(true)
  })
})
