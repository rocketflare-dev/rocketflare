/**
 * The kit's DEFAULT role matrix (`kitRoles`), cell by cell — no database. If
 * `src/permissions/CLAUDE.md`'s table changes, this file changes with it.
 *
 * Kit-only: it pins the kit's own cells, which an app may change (`src/kit.ts`). What must hold
 * under ANY matrix is the roles conformance suite (`@testkit/conformance/roles`), which an app runs
 * over its own. Compiled over kit-core's unit alone, so the answers are the matrix's and no
 * installed plugin's grants (kit.yml runs this with plugins installed).
 */

import type { BuiltInRole } from '@rocketflare/kit-contracts/registry/roles'
import { buildAbility, kitRoles } from '@rocketflare/kit-core/permissions/internal'
import { instanceOf } from '@rocketflare/kit-core/permissions/internal/subjects'
import { createKitCoreUnit } from '@rocketflare/kit-core/unit'
import { type Actions, CORE_SUBJECTS, type Role } from '@rocketflare/shared/permissions'
import { describe, expect, it } from 'vitest'

const ROLES = Object.keys(kitRoles.roles) as BuiltInRole[]
const CRUD: Actions[] = ['create', 'read', 'update', 'delete']
const UNITS = [createKitCoreUnit(kitRoles)]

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
  | 'manageOwnConnection'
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
    : subject === 'IntegrationConnection'
      ? instanceOf('IntegrationConnection', {
          integrationId: 'any',
          ownerType: who === null ? 'org' : 'user',
          ownerUserId: who,
        })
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
  // The people an external role is held by: seen by who runs the organisation, by nobody else.
  ExternalMember: { owner: 'read', admin: 'read', support: 'none', member: 'none' },
  // Integrations: owners and admins manage; support and members read the status, never a secret;
  // a member manages only the connections that are their own (`ownerType: 'user'`, themselves).
  Integration: { owner: 'manage', admin: 'manage', support: 'read', member: 'read' },
  IntegrationConnection: {
    owner: 'manage',
    admin: 'manage',
    support: 'read',
    member: 'manageOwnConnection',
  },
}

const actor = (role: Role | null) =>
  ({ kind: 'person', via: 'session', userId: ME, tenantId: 't', role, groupIds: [] }) as const
const build = (role: Role | null, features: string[] = []) =>
  buildAbility({ role, isGlobalAdmin: false, features, actor: actor(role) }, UNITS)

describe("the kit's default matrix", () => {
  it('covers every core subject except `all`, and the kit’s four roles', () => {
    expect(Object.keys(MATRIX).sort()).toEqual(CORE_SUBJECTS.filter(s => s !== 'all').sort())
    expect(ROLES.sort()).toEqual(['admin', 'member', 'owner', 'support'])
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
          } else if (level === 'manageOwnConnection') {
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

  it('support accesses every feature; the other roles only the injected ones', () => {
    const support = build('support')
    expect(support.can('access', 'Feature:analytics')).toBe(true)
    expect(support.can('access', 'Feature:ai')).toBe(true)
    for (const role of ['owner', 'admin', 'member'] as Role[]) {
      expect(build(role, ['analytics']).can('access', 'Feature:analytics')).toBe(true)
      expect(build(role, ['analytics']).can('access', 'Feature:ai')).toBe(false)
    }
  })

  it('emits no inverted or field rule, and conditions only on the member’s own records', () => {
    for (const role of [...ROLES, null]) {
      for (const isGlobalAdmin of [false, true]) {
        const rules = buildAbility(
          { role, isGlobalAdmin, features: ['x'], actor: { ...actor(role), userId: 'me' } },
          UNITS
        ).rules
        expect(rules.filter(r => r.inverted || r.fields)).toEqual([])
        const conditional = rules.filter(r => r.conditions !== undefined)
        if (role !== 'member' || isGlobalAdmin) {
          expect(conditional).toEqual([])
          continue
        }
        expect(conditional).toEqual([
          { action: 'delete', subject: 'File', conditions: { ownerUserId: 'me' } },
          { action: 'manage', subject: 'AgentRun', conditions: { requestedByUserId: 'me' } },
          {
            action: ['update', 'delete'],
            subject: 'Document',
            conditions: { ownerUserId: 'me' },
          },
          {
            action: 'manage',
            subject: 'IntegrationConnection',
            conditions: { ownerType: 'user', ownerUserId: 'me' },
          },
        ])
      }
    }
  })

  it("with no actor, the member's conditional rules match nothing (fail closed)", () => {
    const rules = buildAbility({ role: 'member', isGlobalAdmin: false, features: [] }, UNITS).rules
    expect(rules.filter(r => r.conditions !== undefined).map(r => r.conditions)).toEqual([
      { ownerUserId: { $in: [] } },
      { requestedByUserId: { $in: [] } },
      { ownerUserId: { $in: [] } },
      { ownerType: 'user', ownerUserId: { $in: [] } },
    ])
  })
})
