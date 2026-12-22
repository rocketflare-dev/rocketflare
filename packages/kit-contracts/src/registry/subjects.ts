/**
 * The fields a role-matrix condition may name, per subject, and the shape of an instance asked
 * about. A condition is a fact about ONE record ("a member may delete a document they added"): the
 * check passes the record — `can('delete', subject('Document', documentSubject(row)))` — never just
 * the subject's name, because CASL answers a name-only check "yes" whenever SOME rule could match.
 *
 * Only the fields below may appear in a condition (the matrix check refuses any other, `tenantId`
 * included: tenant isolation is the query's, never a rule's). The server and the browser shape an
 * instance with the same function, so both evaluate a condition over the same fields.
 */

/** Each conditioned subject's declared fields, as the instance a check passes carries them. */
export interface SubjectShapes {
  AgentRun: {
    /** The agent the run is of (or, for a start, would be of). */
    agentKey: string
    /** Who requested it; null for a run nobody requested (a system start). */
    requestedByUserId: string | null
    /** The unit that owns the agent. */
    domain: string
  }
  Document: {
    /** Who added it; null for a document no person added. */
    ownerUserId: string | null
  }
  File: {
    /** Who uploaded it. */
    ownerUserId: string | null
  }
  Integration: {
    /** The integration's id (`xero`, `m365`). */
    integrationId: string
  }
  IntegrationConnection: {
    integrationId: string
    /** `org` (the organisation's account) or `user` (one person's). */
    ownerType: 'org' | 'user'
    /** The person who owns it; null for an organisation connection. */
    ownerUserId: string | null
  }
}

/** The subjects a condition may be written on. */
export type ShapedSubjectType = keyof SubjectShapes

/** The declared fields of each conditioned subject — what a condition may name. */
export const SUBJECT_FIELDS: {
  readonly [S in ShapedSubjectType]: readonly (keyof SubjectShapes[S])[]
} = {
  AgentRun: ['agentKey', 'requestedByUserId', 'domain'],
  Document: ['ownerUserId'],
  File: ['ownerUserId'],
  Integration: ['integrationId'],
  IntegrationConnection: ['integrationId', 'ownerType', 'ownerUserId'],
}

/**
 * The instance's declared fields, read from a row (or a response) that carries them; nothing else
 * of the row reaches the check, so a condition cannot depend on a field the matrix check never saw.
 */
export function subjectFields<S extends ShapedSubjectType>(
  type: S,
  row: SubjectShapes[S]
): SubjectShapes[S] {
  const out: Record<string, unknown> = {}
  for (const field of SUBJECT_FIELDS[type] as readonly string[]) {
    out[field] = (row as Record<string, unknown>)[field] ?? null
  }
  return out as SubjectShapes[S]
}

/**
 * The roster's fields (`GET /api/members`, `read TenantMember`) a field rule may name. A field
 * rule limits which of them a role reads; the service returns the rest absent, never null.
 */
export const TENANT_MEMBER_FIELDS = [
  'userId',
  'email',
  'name',
  'avatarUrl',
  'role',
  'source',
  'joinedAt',
  'lastLoginAt',
  'invitedByUserId',
  'groups',
] as const
export type TenantMemberField = (typeof TENANT_MEMBER_FIELDS)[number]

/** What every reader of the roster sees whatever a field rule says: who, called what, in which role. */
export const TENANT_MEMBER_ALWAYS = [
  'userId',
  'name',
  'role',
] as const satisfies readonly TenantMemberField[]
