/**
 * A record as the role matrix's conditions see it: `subject(type, fields)` over exactly the fields
 * its subject declares (`SUBJECT_FIELDS`), shaped by the shared `subjectFields` so the server and
 * the browser ask CASL the same question about the same record. Browser-safe: CASL and the shared
 * contracts only. The server's checks go through {@link tenantInstance}, which also refuses a record
 * of another tenant.
 */
import { subject } from '@casl/ability'
import { permittedFieldsOf } from '@casl/ability/extra'
import type { ShapedSubject } from '@rocketflare/kit-contracts/registry/permissions'
import {
  type ShapedSubjectType,
  type SubjectShapes,
  subjectFields,
  TENANT_MEMBER_ALWAYS,
  TENANT_MEMBER_FIELDS,
  type TenantMemberField,
} from '@rocketflare/kit-contracts/registry/subjects'

/** `row` as an instance of `type`, carrying its declared fields and nothing else. */
export function instanceOf<S extends ShapedSubjectType>(
  type: S,
  row: SubjectShapes[S]
): ShapedSubject {
  return subject(type, subjectFields(type, row)) as unknown as ShapedSubject
}

/** A record of one tenant asked about by an actor of another: a bug upstream, never an answer. */
export class CrossTenantInstanceError extends Error {
  constructor(type: string) {
    super(`A ${type} of another tenant was passed to a permission check`)
    this.name = 'CrossTenantInstanceError'
  }
}

/**
 * {@link instanceOf} for a row read from the database: the row must belong to the tenant the
 * ability was built for. A condition never names the tenant (isolation is the query's predicate),
 * so this is the check that keeps an instance check from ever answering across tenants even when a
 * lookup forgot its tenant filter.
 */
export function tenantInstance<S extends ShapedSubjectType>(
  type: S,
  row: SubjectShapes[S] & { tenantId: string | null },
  tenantId: string | null
): ShapedSubject {
  if (!tenantId || row.tenantId !== tenantId) throw new CrossTenantInstanceError(type)
  return instanceOf(type, row)
}

/**
 * The roster fields `ability` lets its holder read: the union of every `read TenantMember` rule's
 * fields (a rule with none reads them all), always with `TENANT_MEMBER_ALWAYS`. Empty when no rule
 * reads the roster. The member list projects each row through it (`services/members.ts`), so a
 * withheld field never leaves the server.
 */
export function rosterFieldsOf(
  ability: Parameters<typeof permittedFieldsOf>[0]
): readonly TenantMemberField[] {
  const fields = permittedFieldsOf(ability, 'read', 'TenantMember', {
    fieldsFrom: rule => rule.fields ?? [...TENANT_MEMBER_FIELDS],
  })
  if (fields.length === 0) return []
  return TENANT_MEMBER_FIELDS.filter(
    f => fields.includes(f) || (TENANT_MEMBER_ALWAYS as readonly string[]).includes(f)
  )
}
