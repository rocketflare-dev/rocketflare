/**
 * Tenant, membership and invitation contracts. A role is what an invitation or a role change may
 * ASSIGN (`tenantRoleSchema`: never `support`) or what a membership row may HOLD
 * (`membershipRoleSchema`: `support` too, minted only from /admin).
 *
 * **The role set is the app's**: the kit's four and the roles it adds (`./kit/roles.ts`,
 * `contracts.roles`). The two static schemas here are the kit's four alone; every contract that
 * embeds a role is built over the app's set by a `…For(roles)` function below, which a route
 * contract calls with the contracts slice it is handed (`KitContractsSlice<'roles'>`). The static
 * schemas (`memberSchema`, `invitationSchema`…) are those functions over the kit's four.
 */
import { z } from 'zod'
import { groupRefSchema } from './groups'
import type { RegisteredRole } from './kit/registry'
import { heldRoleSchema } from './kit/roles'
import { paginationMetaSchema } from './pagination'

/** The kit's three assignable roles. An app's own: `contracts.roles.assignableRoleSchema`. */
export const tenantRoleSchema = z.enum(['owner', 'admin', 'member'])
/** A role an invitation or a role change may give: the app's, `support` never. */
export type TenantRole = Exclude<RegisteredRole, 'support'>

/** The kit's four held roles. An app's own: `contracts.roles.roleSchema`. */
export const membershipRoleSchema = z.enum(['owner', 'admin', 'member', 'support'])
/** A role a membership row holds: the kit's four and the roles the app adds (`RegisteredRole`). */
export type MembershipRole = RegisteredRole

/**
 * Where a membership came from: `manual` (invite, approval, sign-up, the app's own UI) or `idp`
 * (managed by the OIDC issuer under `OIDC_MANAGED_TENANCY`: reconciled from its claims on sign-in
 * and changed by its identity events). An `idp` row is read-only in the app — edits and removals
 * answer 409 `idp_managed`.
 */
export const membershipSourceSchema = z.enum(['manual', 'idp'])
export type MembershipSource = z.infer<typeof membershipSourceSchema>

/**
 * What the kit's four are called on screen.
 *
 * @deprecated Use `contracts.roles.definitions[role].label` (`roleLabelIn`): an app's labels and
 * added roles live in its role declaration (`APP_ROLES`).
 */
export const ROLE_LABELS: Record<'owner' | 'admin' | 'member' | 'support', string> = {
  owner: 'Owner',
  admin: 'Admin',
  member: 'Member',
  support: 'Support',
}

/**
 * The kit's label for one of its four roles; the stored key for any other.
 *
 * @deprecated Use `roleLabelIn(contracts.roles, role)`: it knows the app's labels and added roles.
 */
export function roleLabel(role: string): string {
  return Object.hasOwn(ROLE_LABELS, role) ? ROLE_LABELS[role as keyof typeof ROLE_LABELS] : role
}

/**
 * Roles excluded from "how many people use this org" counts (a visiting global admin).
 *
 * @deprecated Use the role's `countsAsMember` (`contracts.roles.definitions`).
 */
export const NON_MEMBER_ROLES = ['support'] as const satisfies readonly MembershipRole[]

export const tenantStatusSchema = z.enum(['active', 'suspended'])
export type TenantStatus = z.infer<typeof tenantStatusSchema>

// ---- Slugs --------------------------------------------------------------------------------

export const SLUG_MIN = 2
export const SLUG_MAX = 63
/** Lower-case letters, digits and single hyphens; no leading/trailing hyphen. */
export const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/

/** Route prefixes and words a tenant slug must never shadow. */
export const RESERVED_SLUGS = [
  'admin',
  'api',
  'auth',
  'app',
  'www',
  'new',
  'settings',
  'invite',
  'health',
  'ready',
  'ws',
] as const

export const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(SLUG_MIN)
  .max(SLUG_MAX)
  .regex(SLUG_RE, 'Use lower-case letters, digits and hyphens')
  .refine(s => !(RESERVED_SLUGS as readonly string[]).includes(s), 'This slug is reserved')

/** `"Acme, Inc."` → `"acme-inc"`; empty result → `fallback`. Same function on both ends. */
export function slugify(input: string, fallback = 'org'): string {
  const slug = input
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, SLUG_MAX)
    .replace(/-+$/g, '')
  return slug.length >= SLUG_MIN ? slug : fallback
}

// ---- Tenant ---------------------------------------------------------------------------------

export const tenantSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  slug: z.string(),
  status: tenantStatusSchema,
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
})
export type Tenant = z.infer<typeof tenantSchema>

const SINGLE_LINE = /^[^\p{Cc}\u2028\u2029]*$/u

export const tenantNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(SINGLE_LINE, 'Must be a single line with no control characters')

export const createTenantRequestSchema = z.object({
  name: tenantNameSchema,
  /** Derived from `name` via `slugify` when omitted. */
  slug: slugSchema.optional(),
})
export type CreateTenantRequest = z.infer<typeof createTenantRequestSchema>

export const updateTenantRequestSchema = z
  .object({ name: tenantNameSchema, slug: slugSchema })
  .partial()
  .refine(v => v.name !== undefined || v.slug !== undefined, {
    message: 'Provide at least one of name or slug',
  })
export type UpdateTenantRequest = z.infer<typeof updateTenantRequestSchema>

/** `DELETE /api/tenant` — the caller retypes the slug; owner only. */
export const deleteTenantRequestSchema = z.object({
  confirm: z.string().trim().min(1),
})
export type DeleteTenantRequest = z.infer<typeof deleteTenantRequestSchema>

// ---- Members ------------------------------------------------------------------------------

/**
 * One row of the roster. `userId`, `name` and `role` are always present; every other field is the
 * role's to read (the role matrix's field rule on `TenantMember`, `TENANT_MEMBER_FIELDS` in
 * `./kit/subjects`) and is ABSENT, never null, where the reader's role does not read it. The kit's
 * default matrix lets every role read every field.
 */
export const memberSchema = z.object({
  userId: z.string().uuid(),
  email: z.string().email().optional(),
  name: z.string(),
  avatarUrl: z.string().nullable().optional(),
  role: heldRoleSchema,
  /**
   * `idp` rows are managed by the OIDC issuer and read-only here (`OIDC_MANAGED_TENANCY`). Absent
   * from a server from before the column (the CLI reads it as `manual`) or withheld from the reader.
   */
  source: membershipSourceSchema.optional(),
  joinedAt: z.coerce.date().optional(),
  /** NULL = invited but never signed in. */
  lastLoginAt: z.coerce.date().nullable().optional(),
  invitedByUserId: z.string().uuid().nullable().optional(),
  /** The member's groups, resolved in the SAME query as the list (never one call per group). */
  groups: z.array(groupRefSchema).optional(),
})
export type Member = z.infer<typeof memberSchema>

/**
 * An invitation's body over `role` (the app's: `contracts.roles.assignableRoleSchema`); `member`
 * when absent.
 */
export const inviteMemberRequestSchemaFor = <T extends z.ZodType<string>>(role: T) =>
  z.object({
    email: z.string().trim().toLowerCase().email(),
    role: role.default('member' as never),
  })
/** An invitation over the kit's three assignable roles. */
export const inviteMemberRequestSchema = inviteMemberRequestSchemaFor(tenantRoleSchema)
export type InviteMemberRequest = z.infer<
  ReturnType<typeof inviteMemberRequestSchemaFor<z.ZodType<TenantRole>>>
>

export const BULK_INVITE_MAX = 100

/** Many invitations at one role, over `role` (the app's assignable roles). */
export const bulkInviteRequestSchemaFor = <T extends z.ZodType<string>>(role: T) =>
  z.object({
    emails: z.array(z.string().trim().toLowerCase().email()).min(1).max(BULK_INVITE_MAX),
    role: role.default('member' as never),
  })
export const bulkInviteRequestSchema = bulkInviteRequestSchemaFor(tenantRoleSchema)
export type BulkInviteRequest = z.infer<
  ReturnType<typeof bulkInviteRequestSchemaFor<z.ZodType<TenantRole>>>
>

/** A member's new role, over `role` (the app's assignable roles). */
export const updateMemberRoleRequestSchemaFor = <T extends z.ZodType<string>>(role: T) =>
  z.object({ role })
export const updateMemberRoleRequestSchema = updateMemberRoleRequestSchemaFor(tenantRoleSchema)
export type UpdateMemberRoleRequest = z.infer<
  ReturnType<typeof updateMemberRoleRequestSchemaFor<z.ZodType<TenantRole>>>
>

// ---- Invitations --------------------------------------------------------------------------

/** Derived server-side from the lifecycle timestamps (`acceptedAt`, `revokedAt`, `expiresAt`). */
export const invitationStatusSchema = z.enum(['pending', 'accepted', 'revoked', 'expired'])
export type InvitationStatus = z.infer<typeof invitationStatusSchema>

export const invitationSchema = z.object({
  id: z.string().uuid(),
  tenantId: z.string().uuid(),
  email: z.string().email(),
  role: heldRoleSchema as z.ZodType<TenantRole>,
  status: invitationStatusSchema,
  invitedByUserId: z.string().uuid(),
  invitedByName: z.string().nullable(),
  expiresAt: z.coerce.date(),
  acceptedAt: z.coerce.date().nullable(),
  revokedAt: z.coerce.date().nullable(),
  createdAt: z.coerce.date(),
  /** Resolved tenant name — present on the cross-tenant `GET /api/invitations/pending` list. */
  tenantName: z.string().optional(),
})
export type Invitation = z.infer<typeof invitationSchema>

/**
 * One of MY pending invitations, across organisations (`GET /api/invitations/pending`): the
 * invitation, plus what the banner needs to say "join Acme" and link to `/invite/<token>` — the
 * token and the organisation's name, optional so a server that omits them still lists the row.
 */
export const pendingInvitationSchema = invitationSchema.extend({
  token: z.string().optional(),
  tenant: z.object({ name: z.string(), slug: z.string() }).optional(),
  tenantName: z.string().optional(),
})
export type PendingInvitation = z.infer<typeof pendingInvitationSchema>

export const pendingInvitationsResponseSchema = z.object({
  items: z.array(pendingInvitationSchema),
  pagination: paginationMetaSchema.optional(),
})

/** One row of `POST /api/invitations/bulk`'s answer. */
export const bulkInviteResultSchema = z.object({
  email: z.string().email(),
  status: z.enum(['invited', 'skipped', 'failed']),
  reason: z.string().optional(),
  invitationId: z.string().uuid().optional(),
})
export type BulkInviteResult = z.infer<typeof bulkInviteResultSchema>

export const bulkInviteResponseSchema = z.object({ results: z.array(bulkInviteResultSchema) })
export type BulkInviteResponse = z.infer<typeof bulkInviteResponseSchema>

/** What the PUBLIC accept page may see for a token — no ids, no other members. */
export const invitationDetailsSchema = z.object({
  email: z.string().email(),
  role: heldRoleSchema as z.ZodType<TenantRole>,
  status: invitationStatusSchema,
  tenant: z.object({ name: z.string(), slug: z.string() }),
  invitedByName: z.string().nullable(),
  expiresAt: z.coerce.date(),
})
export type InvitationDetails = z.infer<typeof invitationDetailsSchema>
