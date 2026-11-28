/**
 * Domain grants: "group X holds role R in unit D" (docs/CONCEPTS.md §1, §20).
 *
 * A grant RAISES a person's role inside one unit (an app domain or a plugin): a member of the
 * tenant who is in a group granted `admin` of `example-hr` runs `example-hr`'s own grants as an
 * admin, and stays a member everywhere else. It never lowers a role, and it never reaches core
 * subjects (Documents, members, settings): those keep the tenant role.
 *
 * With no grant rows nothing changes. The rules the server applies:
 *
 * - the effective role in a unit is the higher of the tenant role and the best grant held through
 *   any of the person's groups (`member` < `admin`; `owner` and `support` are never changed);
 * - only the unit's OWN subjects (its `grants`) follow it; `ctx.isAdmin` stays the tenant role, and
 *   `ctx.unitRole` / `ctx.isUnitAdmin` carry the effective one.
 */
import { z } from 'zod'

/**
 * The unit a row belongs to when no plugin or domain owns it: the kit's own agents and the app's
 * chat. A reserved id, so no grant can name it and it always answers on the tenant role.
 */
export const CORE_UNIT_ID = 'core'

/** What a grant may give. Owner stays a tenant-level fact; `member` is the floor. */
export const DOMAIN_GRANT_ROLES = ['member', 'admin'] as const
export const domainGrantRoleSchema = z.enum(DOMAIN_GRANT_ROLES)
export type DomainGrantRole = z.infer<typeof domainGrantRoleSchema>

/** A unit id: the same shape `isPluginId` accepts. Unknown ids are the route's 404, not this. */
export const domainIdSchema = z
  .string()
  .regex(/^[a-z][a-z0-9-]*$/, 'A unit id is lower-case letters, digits and hyphens')
  .max(64)

export const domainGrantSchema = z.object({
  domain: z.string(),
  groupId: z.string().uuid(),
  groupName: z.string(),
  /** The group's type ("Department"), so a list reads "Department · HR" without a second call. */
  groupTypeName: z.string(),
  role: domainGrantRoleSchema,
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
})
export type DomainGrant = z.infer<typeof domainGrantSchema>

/** One installed unit a grant may name. `dependsOn` is a domain's declared data flow. */
export const domainUnitSchema = z.object({
  id: z.string(),
  kind: z.enum(['domain', 'plugin']),
  /**
   * The domains this one reads from or writes through. Granting this unit also exposes what it
   * chooses to show of these: calls through their public entries are not gated by grants.
   */
  dependsOn: z.array(z.string()),
})
export type DomainUnit = z.infer<typeof domainUnitSchema>

/** `GET /api/domain-grants` — every unit a grant may name, and every grant in the organisation. */
export const domainGrantListResponseSchema = z.object({
  units: z.array(domainUnitSchema),
  items: z.array(domainGrantSchema),
})
export type DomainGrantListResponse = z.infer<typeof domainGrantListResponseSchema>

/** `PUT /api/domain-grants/:domain/:groupId` — create or change one grant. */
export const setDomainGrantRequestSchema = z.object({ role: domainGrantRoleSchema })
export type SetDomainGrantRequest = z.infer<typeof setDomainGrantRequestSchema>

export const domainGrantParamsSchema = z.object({
  domain: domainIdSchema,
  groupId: z.string().uuid(),
})
