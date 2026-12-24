/**
 * The `roles` contract: what must hold for the role matrix an app composes, WHATEVER cells it
 * chose. An app runs this after it narrows a role, widens one, turns a property off or adds a
 * role; it never edits it. Every expectation is derived from the matrix it is handed (kit-core's
 * unit in `units`) and from the app's role contracts — never from the kit's default cells, which
 * are the kit's own tests' business (`tests/kit-only/default-matrix.test.ts`, and the kit packages'
 * tests, which run under them by rule: `../setup/kit-roles.ts`).
 *
 * `checkMatrix` refuses most of these at start (the isolate never serves). The suite re-derives
 * them from the compiled abilities rather than calling it, so a matrix that reached the app past
 * the check — a check turned off, a unit carrying an unchecked copy — still fails here, and a
 * compile that drifted from the check (an inverted rule, a condition widened) fails even when the
 * check passes.
 *
 * The rules, each heading its test:
 *
 * - R1 PROMISED: the matrix kit-core's unit carries passed `checkMatrix`.
 * - R2 PROMISED: the role contracts (`APP_ROLES` through `contracts.roles`) and the matrix name the
 *   same roles, each with a label; a platform role or an external one is neither assignable nor an
 *   IdP target, and nobody is assigned `owner` by an identity provider.
 * - R3 PROMISED: `owner` holds `manage` on `Tenant`, `TenantMember` and `Invitation`, on every
 *   record and every field, so an organisation can always be governed.
 * - R4 PROMISED: no tenant role reaches a platform subject (`all`, `User`, `AccessRequest`,
 *   `FeatureFlag`) — only the platform's role holds `access all`, and nothing more there.
 * - R5 PROMISED: a platform role (support) answers nothing the kit's own platform role does not:
 *   the app may take its cells away, never widen or change them.
 * - R6 PROMISED: the matrix compiles to no inverted rule on a core subject (no `cannot` whose
 *   order could decide an answer).
 * - R7 PROMISED: a condition never widens its cell — a role does nothing, to any record, that its
 *   cell (or `manage`) does not name.
 * - R8 PROMISED: a conditional rule matches nothing without a person to name — no actor, or a
 *   unit's system actor: only the role's unconditional rules answer.
 * - R9 PROMISED: a role the matrix does not hold (a stored row the app dropped) compiles to the
 *   empty ability, and says which role it was.
 * - R10 PROMISED: the global admin manages all, whatever role (or none) they hold.
 * - R11 PROMISED: the session the browser is sent answers exactly as the server's ability, for
 *   every role, on every core subject and every shaped record.
 * - R12 PROMISED: a record of another tenant is refused before any rule is read.
 * - R13 PROMISED: a field rule reads only its fields — a role whose every roster read names fields
 *   reads exactly those, and one with an unlimited read reads every field.
 * - D1 PROMISED (database): for every role, the rules as SQL select exactly the rows the instance
 *   check passes — runs, documents, files, integration installations and connections (each when
 *   the app composes the unit whose table it is: no documents without `kit:knowledge`, no
 *   connections without `kit:integrations`); with and without the platform flag.
 * - D2 PROMISED (database, through the app): no role but owner makes, unmakes, removes or invites
 *   an owner, whatever its cells say; and the last owner stays.
 * - D3 PROMISED (database, through the app): every role reads its own organisation's roster and
 *   never another's.
 * - NOT PROMISED: what any cell says (the app's policy), which roles see every row
 *   (`seesAllRows`), who counts as a member, ranks and labels beyond being present.
 *
 * The suite imports the kit's permission code, the package table slices and the test harness; it
 * reads the app only through the implementation it is handed.
 */

import { agentRuns } from '@rocketflare/kit-agents/schema'
import { documents } from '@rocketflare/kit-ai/schema'
import {
  ACTIONS,
  type Actions,
  CORE_SUBJECTS,
  type CoreSubject,
} from '@rocketflare/kit-contracts/registry/permissions'
import type { RoleContracts } from '@rocketflare/kit-contracts/registry/roles'
import {
  type ShapedSubjectType,
  SUBJECT_FIELDS,
  TENANT_MEMBER_FIELDS,
} from '@rocketflare/kit-contracts/registry/subjects'
import type { Database } from '@rocketflare/kit-core/db/client'
import {
  type Actor,
  type AppAbility,
  abilityFromPackedRules,
  buildAbility,
  CONDITIONAL_ACTIONS,
  cellRules,
  checkMatrix,
  isCheckedMatrix,
  kitRoles,
  OWNER_GOVERNANCE,
  PLATFORM_SUBJECTS,
  packRules,
  type RoleMatrix,
  roleHolds,
  roleMatrixOf,
  roleProperties,
  unknownRoleOf,
} from '@rocketflare/kit-core/permissions/internal'
import { rulesToSql } from '@rocketflare/kit-core/permissions/internal/rules-sql'
import {
  CrossTenantInstanceError,
  instanceOf,
  tenantInstance,
} from '@rocketflare/kit-core/permissions/internal/subjects'
import { files, tenantUsers } from '@rocketflare/kit-core/schema'
import { createKitCoreUnit } from '@rocketflare/kit-core/unit'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import {
  integrationConnections,
  integrationInstallations,
} from '@rocketflare/kit-integrations/schema'
import { and, eq, type SQL } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import { conformance } from './index'

/** A unit list, as `buildAbility` reads it. */
type CoreUnit = Parameters<typeof buildAbility>[1][number]

/** One request through the app under test, as a person (`headers`) or nobody. */
export interface RolesRequest {
  readonly method: string
  readonly path: string
  readonly headers?: Readonly<Record<string, string>>
  readonly json?: unknown
}

/** A person in an organisation, at a role, with the credentials that act as them there. */
export interface RolesPerson {
  readonly userId: string
  readonly role: string
  readonly headers: Readonly<Record<string, string>>
}

/** The database half: a real handle, people at any role, and the app over the units under test. */
export interface RolesDatabase {
  /** From `setupTestDatabase()`. */
  readonly db: Database
  /** A fresh organisation (its id), with nobody in it. */
  organisation(): Promise<string>
  /** A new person holding `role` in `tenantId`, with a browser session there. */
  person(tenantId: string, role: string): Promise<RolesPerson>
  /** Send one request through the app built over `units()`. */
  send(request: RolesRequest): Promise<Response>
}

/** What an app hands the suite. Read inside tests and hooks: the app loads before them. */
export interface RolesImplementation {
  /** In the suite's title. */
  readonly name: string
  /** The app's units, kit-core's carrying the matrix under test. */
  units(): readonly CoreUnit[]
  /** The app's role contracts (`contracts.roles`). */
  roles(): RoleContracts<string>
  /** The database half (D1–D3); without it only the pure rules run. */
  readonly database?: RolesDatabase
}

const ME = '00000000-0000-4000-8000-00000000000a'
const SOMEONE = '00000000-0000-4000-8000-00000000000b'
const TENANT = '00000000-0000-4000-8000-0000000000aa'

/** A person in the probe tenant, at `role`. */
const personAt = (role: string, userId = ME): Actor => ({
  kind: 'person',
  via: 'session',
  userId,
  tenantId: TENANT,
  role: role as never,
  groupIds: [],
})

/** Every value a condition of `matrix` names for `field`, plus the actor's id, another's and null. */
function valuesFor(matrix: RoleMatrix<string>, field: string): (string | null)[] {
  const named = new Set<string | null>([ME, SOMEONE, null, 'unnamed-value'])
  const visit = (v: unknown) => {
    if (typeof v === 'string' || v === null) named.add(v as string | null)
    else if (Array.isArray(v)) v.forEach(visit)
    else if (v && typeof v === 'object' && !('$actor' in v)) Object.values(v).forEach(visit)
  }
  for (const definition of Object.values(matrix.roles)) {
    for (const cell of Object.values(definition.cells)) {
      for (const rule of cellRules(cell as never)) {
        const when = rule.when as Record<string, unknown> | undefined
        if (when && field in when) visit(when[field])
      }
    }
  }
  return [...named]
}

/** Every combination of the declared fields' values: the records a check is probed with. */
function recordsOf(matrix: RoleMatrix<string>, subject: ShapedSubjectType) {
  let out: Record<string, string | null>[] = [{}]
  for (const field of SUBJECT_FIELDS[subject] as readonly string[]) {
    out = out.flatMap(r => valuesFor(matrix, field).map(v => ({ ...r, [field]: v })))
  }
  return out
}

const SHAPED = Object.keys(SUBJECT_FIELDS) as ShapedSubjectType[]

/** Does a condition name the asking person (`actorRef`) anywhere? */
function namesPerson(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(namesPerson)
  if (value && typeof value === 'object') {
    return '$actor' in value || Object.values(value).some(namesPerson)
  }
  return false
}

/** `matrix` with every rule whose condition names the asking person taken out, checked. */
function withoutPersonRules(matrix: RoleMatrix<string>): RoleMatrix<string> {
  const roles = Object.fromEntries(
    Object.entries(matrix.roles).map(([key, definition]) => [
      key,
      {
        ...definition,
        cells: Object.fromEntries(
          Object.entries(definition.cells).map(([subject, cell]) => [
            subject,
            cellRules(cell as never).filter(r => !namesPerson(r.when)),
          ])
        ),
      },
    ])
  )
  return checkMatrix({ ...matrix, roles } as RoleMatrix<string>)
}

/** The actions a role's cell names on `subject` (directly, through `manage`, or on `all`). */
function namedActions(matrix: RoleMatrix<string>, role: string, subject: CoreSubject): Actions[] {
  const definition = matrix.roles[role]
  if (!definition) return []
  const rules = [subject, 'all' as const].flatMap(s => cellRules(definition.cells[s] as never))
  const named = new Set(rules.flatMap(r => r.actions as readonly Actions[]))
  return named.has('manage') ? [...ACTIONS] : [...named]
}

export const describeRoles = conformance(
  'roles',
  (impl: RolesImplementation) => `roles: ${impl.name}`,
  impl => {
    // Read once the app has loaded (inside the hooks and tests below).
    let units: readonly CoreUnit[]
    let matrix: RoleMatrix<string>
    let roles: RoleContracts<string>
    /** The matrix alone: kit-core's unit, no unit grants (they are the units' own subjects). */
    let coreOnly: readonly CoreUnit[]
    beforeAll(() => {
      units = impl.units()
      matrix = roleMatrixOf(units)
      roles = impl.roles()
      coreOnly = units.filter(u => u.roles)
    })
    const keys = () => Object.keys(matrix.roles)
    const ability = (role: string | null, actor: Actor | null, isGlobalAdmin = false) =>
      buildAbility({ role: role as never, isGlobalAdmin, features: [], actor }, coreOnly)

    it('R1 the matrix the app composed passed the start-up check', () => {
      expect(isCheckedMatrix(matrix)).toBe(true)
    })

    it('R2 the role contracts and the matrix name the same roles, labelled; no platform or external role is assignable', () => {
      expect([...roles.keys].sort()).toEqual(keys().sort())
      for (const key of roles.keys) {
        expect(roles.definitions[key]?.label?.trim(), key).toBeTruthy()
        if (roleProperties(matrix, key).platform || roles.definitions[key]?.external) {
          expect(roles.assignableRoleSchema.safeParse(key).success, key).toBe(false)
          expect(roles.idpRoleSchema.safeParse(key).success, key).toBe(false)
        }
      }
      expect(roles.idpRoleSchema.safeParse('owner').success).toBe(false)
    })

    it('R3 owner manages the organisation, its people and its invitations, on every record and field', () => {
      expect(keys()).toContain('owner')
      const owner = ability('owner', personAt('owner'))
      for (const subject of OWNER_GOVERNANCE) {
        expect(roleHolds(matrix, 'owner', 'manage', subject), subject).toBe(true)
        for (const action of ACTIONS) expect(owner.can(action, subject), subject).toBe(true)
        const whole = owner
          .rulesFor('manage', subject)
          .some(r => !r.inverted && !r.conditions && !r.fields)
        expect(whole, `owner manages every ${subject} record and field`).toBe(true)
      }
    })

    it('R4 no tenant role reaches a platform subject; the platform role only accesses features', () => {
      for (const role of keys()) {
        const a = ability(role, personAt(role))
        const platform = roleProperties(matrix, role).platform
        for (const subject of PLATFORM_SUBJECTS) {
          for (const action of ACTIONS) {
            // `access all` is the platform role's feature access: it reaches nothing else.
            const allowed = platform && action === 'access'
            if (!allowed) expect(a.can(action, subject), `${role} ${action} ${subject}`).toBe(false)
          }
        }
      }
    })

    it("R5 a platform role answers nothing the kit's platform role does not", () => {
      const kitUnits = [createKitCoreUnit(kitRoles)]
      for (const role of keys().filter(r => roleProperties(matrix, r).platform)) {
        // A platform role is the kit's own: the app may only remove its cells.
        expect(Object.keys(kitRoles.roles), role).toContain(role)
        const app = ability(role, personAt(role))
        const kit = buildAbility(
          { role: role as never, isGlobalAdmin: false, features: [], actor: personAt(role) },
          kitUnits
        )
        for (const subject of CORE_SUBJECTS) {
          for (const action of ACTIONS) {
            if (app.can(action, subject)) {
              expect(kit.can(action, subject), `${role} ${action} ${subject}`).toBe(true)
            }
          }
        }
        for (const subject of SHAPED) {
          for (const record of recordsOf(matrix, subject)) {
            const instance = instanceOf(subject, record as never)
            for (const action of ACTIONS) {
              if (app.can(action, instance)) {
                expect(kit.can(action, instance), `${role} ${action} ${subject}`).toBe(true)
              }
            }
          }
        }
      }
    })

    it('R6 no role compiles to an inverted rule on a core subject', () => {
      for (const role of keys()) {
        const a = buildAbility(
          { role: role as never, isGlobalAdmin: false, features: [], actor: personAt(role) },
          units
        )
        const core = new Set<string>(CORE_SUBJECTS)
        const inverted = a.rules.filter(
          r =>
            r.inverted &&
            (Array.isArray(r.subject) ? r.subject : [r.subject]).some(s => core.has(String(s)))
        )
        expect(inverted, role).toEqual([])
      }
    })

    it('R7 a condition never widens its cell: nothing is done to any record its cell does not name', () => {
      for (const role of keys()) {
        const a = ability(role, personAt(role))
        for (const subject of SHAPED) {
          const named = namedActions(matrix, role, subject)
          const records = recordsOf(matrix, subject)
          for (const action of ACTIONS.filter(x => !named.includes(x))) {
            expect(a.can(action, subject), `${role} ${action} ${subject}`).toBe(false)
            for (const record of records) {
              const instance = instanceOf(subject, record as never)
              expect(
                a.can(action, instance),
                `${role} ${action} ${subject} ${JSON.stringify(record)}`
              ).toBe(false)
            }
          }
        }
      }
    })

    it('R8 with no person to name, a rule naming the person matches nothing', () => {
      // The same cells with every rule that names the asking person dropped, compiled for a person:
      // what the role must answer, record by record, when nobody (or a unit) is asking.
      const stripped = createKitCoreUnit(withoutPersonRules(matrix))
      const system = { kind: 'system', unit: 'probe' } as unknown as Actor
      for (const role of keys()) {
        const expected = buildAbility(
          { role: role as never, isGlobalAdmin: false, features: [], actor: personAt(role) },
          [stripped]
        )
        for (const actor of [null, system]) {
          const a = ability(role, actor)
          for (const subject of SHAPED) {
            for (const action of CONDITIONAL_ACTIONS[subject] as readonly Actions[]) {
              for (const record of recordsOf(matrix, subject)) {
                const instance = instanceOf(subject, record as never)
                expect(
                  a.can(action, instance),
                  `${role} ${actor ? 'system' : 'no actor'} ${action} ${subject} ${JSON.stringify(record)}`
                ).toBe(expected.can(action, instance))
              }
            }
          }
        }
      }
    })

    it('R9 a role the matrix does not hold gets nothing, and is named', () => {
      const ghost = `ghost-${crypto.randomUUID().slice(0, 8)}`
      const a = buildAbility(
        { role: ghost as never, isGlobalAdmin: false, features: ['probe'], actor: personAt(ghost) },
        units
      )
      expect(a.rules).toEqual([])
      expect(unknownRoleOf(a)).toBe(ghost)
    })

    it('R10 the global admin manages all, whatever role they hold', () => {
      for (const role of [null, ...keys()]) {
        const a = buildAbility(
          { role: role as never, isGlobalAdmin: true, features: [], actor: null },
          units
        )
        expect(a.can('manage', 'all'), String(role)).toBe(true)
      }
    })

    it("R11 the session's packed rules answer as the server's ability, for every role", () => {
      for (const role of keys()) {
        const server = ability(role, personAt(role))
        const browser = abilityFromPackedRules(JSON.parse(JSON.stringify(packRules(server))))
        for (const subject of CORE_SUBJECTS) {
          for (const action of ACTIONS) {
            expect(browser.can(action, subject), `${role} ${action} ${subject}`).toBe(
              server.can(action, subject)
            )
          }
        }
        for (const subject of SHAPED) {
          for (const record of recordsOf(matrix, subject)) {
            for (const action of CONDITIONAL_ACTIONS[subject] as readonly Actions[]) {
              const instance = instanceOf(subject, record as never)
              expect(browser.can(action, instance), `${role} ${action} ${subject}`).toBe(
                server.can(action, instance)
              )
            }
          }
        }
      }
    })

    it('R12 a record of another tenant is refused before any rule is read', () => {
      for (const subject of SHAPED) {
        const row = { tenantId: 'other-tenant', ...recordsOf(matrix, subject)[0] }
        expect(() => tenantInstance(subject, row as never, TENANT)).toThrow(
          CrossTenantInstanceError
        )
        expect(() => tenantInstance(subject, row as never, null)).toThrow(CrossTenantInstanceError)
      }
    })

    it('R13 a field rule reads only its fields', () => {
      for (const role of keys()) {
        const a = ability(role, personAt(role))
        const rules = [
          ...cellRules(matrix.roles[role]?.cells.TenantMember as never),
          ...cellRules(matrix.roles[role]?.cells.all as never),
        ].filter(r => r.actions.includes('read') || r.actions.includes('manage'))
        if (rules.length === 0) continue
        const unlimited = rules.some(r => !r.fields)
        const allowed = new Set(rules.flatMap(r => (r.fields ?? []) as readonly string[]))
        for (const field of TENANT_MEMBER_FIELDS) {
          expect(a.can('read', 'TenantMember', field), `${role} reads ${field}`).toBe(
            unlimited || allowed.has(field)
          )
        }
      }
    })

    const database = impl.database
    if (!database) return

    describe('over the database', () => {
      const db = database.db
      let tenantId: string
      let me: RolesPerson
      const rows: Record<
        ShapedSubjectType,
        { id: string; fields: Record<string, string | null> }[]
      > = { AgentRun: [], Document: [], File: [], Integration: [], IntegrationConnection: [] }
      /** Each shaped subject's table, and the unit whose table it is: probed when composed. */
      const TABLES = {
        AgentRun: {
          unit: KIT_UNIT_IDS.agents,
          table: agentRuns,
          columns: {
            agentKey: agentRuns.agentKey,
            requestedByUserId: agentRuns.requestedByUserId,
            domain: agentRuns.domain,
          },
        },
        Document: {
          unit: KIT_UNIT_IDS.knowledge,
          table: documents,
          columns: { ownerUserId: documents.ownerUserId },
        },
        File: {
          unit: KIT_UNIT_IDS.core,
          table: files,
          columns: { ownerUserId: files.ownerUserId },
        },
        Integration: {
          unit: KIT_UNIT_IDS.integrations,
          table: integrationInstallations,
          columns: { integrationId: integrationInstallations.integrationId },
        },
        IntegrationConnection: {
          unit: KIT_UNIT_IDS.integrations,
          table: integrationConnections,
          columns: {
            integrationId: integrationConnections.integrationId,
            ownerType: integrationConnections.ownerType,
            ownerUserId: integrationConnections.ownerUserId,
          },
        },
      } as const
      /** The shaped subjects whose table the app composes (no documents without knowledge). */
      let probed: ShapedSubjectType[] = []

      beforeAll(async () => {
        const composed = new Set(units.map(u => u.id))
        probed = SHAPED.filter(subject => composed.has(TABLES[subject].unit))
        tenantId = await database.organisation()
        me = await database.person(tenantId, 'owner')
        const other = await database.person(tenantId, 'owner')
        const people = [me.userId, other.userId, null]
        const agentKeys = valuesFor(matrix, 'agentKey').filter((v): v is string => !!v)
        const domains = valuesFor(matrix, 'domain').filter((v): v is string => !!v)
        for (const requestedByUserId of people) {
          for (const agentKey of agentKeys.slice(0, 4)) {
            for (const domain of domains.slice(0, 3)) {
              const [row] = await db
                .insert(agentRuns)
                .values({
                  tenantId,
                  agentKey: agentKey as never,
                  status: 'succeeded',
                  input: {},
                  requestedByUserId,
                  domain,
                })
                .returning()
              rows.AgentRun.push({
                id: row?.id ?? '',
                fields: { agentKey, requestedByUserId, domain },
              })
            }
          }
        }
        for (const ownerUserId of probed.includes('Document') ? people : []) {
          const [doc] = await db
            .insert(documents)
            .values({ tenantId, title: 'd', content: 'x', status: 'indexed', ownerUserId })
            .returning()
          rows.Document.push({ id: doc?.id ?? '', fields: { ownerUserId } })
        }
        if (probed.includes('Integration')) {
          // Every integration id a condition names, and one it does not (a role scoped to one).
          const integrationIds = [
            ...new Set([
              'probe-unnamed',
              ...valuesFor(matrix, 'integrationId').filter(
                (v): v is string => !!v && /^[a-z][a-z0-9_-]{0,47}$/.test(v)
              ),
            ]),
          ].slice(0, 4)
          for (const integrationId of integrationIds) {
            const [installation] = await db
              .insert(integrationInstallations)
              .values({
                tenantId,
                integrationId,
                policy: { allowUserConnections: true, extraScopes: [] },
              })
              .returning()
            rows.Integration.push({ id: installation?.id ?? '', fields: { integrationId } })
            const owners = [
              { ownerType: 'org', ownerUserId: null },
              { ownerType: 'user', ownerUserId: me.userId },
              { ownerType: 'user', ownerUserId: other.userId },
            ] as const
            for (const owner of owners) {
              const [connection] = await db
                .insert(integrationConnections)
                .values({
                  tenantId,
                  installationId: installation?.id ?? '',
                  integrationId,
                  ...owner,
                  label: 'probe',
                })
                .returning()
              rows.IntegrationConnection.push({
                id: connection?.id ?? '',
                fields: { integrationId, ...owner },
              })
            }
          }
        }
        for (const ownerUserId of [me.userId, other.userId]) {
          const [file] = await db
            .insert(files)
            .values({
              tenantId,
              ownerUserId,
              scope: 'uploads',
              key: `tenants/${tenantId}/uploads/${crypto.randomUUID()}-f.txt`,
              filename: 'f.txt',
              contentType: 'text/plain',
              sizeBytes: 1,
            })
            .returning()
          rows.File.push({ id: file?.id ?? '', fields: { ownerUserId } })
        }
      })

      async function sqlIds(where: SQL | undefined, subject: ShapedSubjectType) {
        const { table } = TABLES[subject]
        const found = await db
          .select({ id: table.id })
          .from(table)
          .where(and(eq(table.tenantId, tenantId), where))
        return found.map(r => r.id).sort()
      }

      it('D1 for every role, the rules as SQL select exactly the rows the instance check passes', async () => {
        // Every comparison is built first and its SQL read together: one after another, the
        // round trips were nearly all of the case's time.
        const comparisons: { label: string; bySql: Promise<string[]>; byInstance: string[] }[] = []
        for (const role of keys()) {
          for (const isGlobalAdmin of [false, true]) {
            const actor: Actor = { ...personAt(role, me.userId), tenantId } as Actor
            const a: AppAbility = buildAbility(
              { role: role as never, isGlobalAdmin, features: [], actor },
              units
            )
            for (const subject of probed) {
              for (const action of CONDITIONAL_ACTIONS[subject] as readonly Actions[]) {
                const where = rulesToSql(a, action, subject, TABLES[subject].columns as never)
                comparisons.push({
                  label: `${role}${isGlobalAdmin ? '+ga' : ''} ${action} ${subject}`,
                  bySql: sqlIds(where, subject),
                  byInstance: rows[subject]
                    .filter(r => a.can(action, instanceOf(subject, r.fields as never)))
                    .map(r => r.id)
                    .sort(),
                })
              }
            }
          }
        }
        const bySql = await Promise.all(comparisons.map(c => c.bySql))
        comparisons.forEach((c, i) => {
          expect(bySql[i], c.label).toEqual(c.byInstance)
        })
      })

      /** An organisation with its owner, a member and one person at `role`. */
      const organisationWith = async (role: string) => {
        const id = await database.organisation()
        const owner = await database.person(id, 'owner')
        const someone = await database.person(id, roles.joinRole)
        const at = await database.person(id, role)
        return { id, owner, someone, at }
      }
      /** Refused as a client error (never a 2xx, never a crash). */
      const refused = (res: Response, what: string) => {
        expect(res.status, what).toBeGreaterThanOrEqual(400)
        expect(res.status, what).toBeLessThan(500)
      }
      const send = (who: RolesPerson, method: string, path: string, json?: unknown) =>
        database.send({ method, path, headers: who.headers, ...(json ? { json } : {}) })
      const roleOf = async (tenant: string, userId: string) => {
        const [row] = await db
          .select({ role: tenantUsers.role })
          .from(tenantUsers)
          .where(and(eq(tenantUsers.tenantId, tenant), eq(tenantUsers.userId, userId)))
        return row?.role ?? null
      }

      it('D2 no role but owner makes, unmakes, removes or invites an owner; the last owner stays', async () => {
        for (const role of keys().filter(r => r !== 'owner')) {
          const o = await organisationWith(role)
          const promote = await send(o.at, 'PATCH', `/api/members/${o.someone.userId}`, {
            role: 'owner',
          })
          refused(promote, `${role} promotes to owner`)
          expect(await roleOf(o.id, o.someone.userId)).toBe(roles.joinRole)
          const demote = await send(o.at, 'PATCH', `/api/members/${o.owner.userId}`, {
            role: roles.joinRole,
          })
          refused(demote, `${role} demotes the owner`)
          const remove = await send(o.at, 'DELETE', `/api/members/${o.owner.userId}`)
          refused(remove, `${role} removes the owner`)
          expect(await roleOf(o.id, o.owner.userId)).toBe('owner')
          const invite = await send(o.at, 'POST', '/api/invitations', {
            email: `owner-${crypto.randomUUID()}@example.com`,
            role: 'owner',
          })
          refused(invite, `${role} invites an owner`)
        }
        const sole = await organisationWith(roles.joinRole)
        const stepDown = await send(sole.owner, 'PATCH', `/api/members/${sole.owner.userId}`, {
          role: roles.joinRole,
        })
        expect(stepDown.status).toBe(409)
        expect(await roleOf(sole.id, sole.owner.userId)).toBe('owner')
      })

      it("D3 every role reads its own organisation's roster at most, never another's", async () => {
        const elsewhere = await database.organisation()
        const stranger = await database.person(elsewhere, 'owner')
        for (const role of keys()) {
          const o = await organisationWith(role)
          const res = await send(o.at, 'GET', '/api/members')
          const text = await res.text()
          expect(text, role).not.toContain(stranger.userId)
          expect(text, role).not.toContain(elsewhere)
        }
      })
    })
  }
)
