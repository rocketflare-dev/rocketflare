/**
 * Who may use what an integration offers beyond its screens: the tools a model is given
 * (`requesterMayUse`, asked by `client/tools.ts` and `client/mcp-tools.ts` when the tools are built
 * and again before each call), and who may give an existing connection a new credential
 * (`mayRenewOwner`, asked by every reconnect after the ability on the row). Both read the role
 * matrix or the row, never a role name.
 */
import type { Actions, Subjects } from '@rocketflare/kit-contracts/registry/permissions'
import { tenantInstance } from '@rocketflare/kit-core/permissions/internal/subjects'
import type { ConnectionRow } from './connections'

/** What `requesterMayUse` reads of a tool context. */
export interface ToolAccessContext {
  readonly scope: { readonly tenantId: string; readonly userId: string | null }
  readonly requester?: unknown
  readonly can?: (action: Actions, subject: Subjects) => boolean
}

/**
 * May the tools built for `ctx` use `integrationId` (`'mcp'` for the remote MCP servers)? With a
 * requester, only while their ability may `read` the integration (`Integration` with its
 * `integrationId`), so an app's matrix narrows tools as it narrows the screens. Work nobody asked
 * for (no requester, no person in the scope) acts as the organisation. A scope that
 * names a person who is no longer a requester (removed, blocked) uses nothing.
 */
export function requesterMayUse(ctx: ToolAccessContext, integrationId: string): boolean {
  if (!ctx.requester) return ctx.scope.userId == null
  const tenantId = ctx.scope.tenantId
  const integration = tenantInstance('Integration', { tenantId, integrationId }, tenantId)
  // The tool context types `can` by subject name; the ability itself takes an instance.
  return ctx.can?.('read', integration as never) === true
}

/**
 * Whether `userId` may give a new credential to `row`: anyone the ability lets change an
 * organisation connection, only its owner for a person's own. A reconnect asks this after
 * `loadConnectionFor(…, 'update')`, so a role that may manage every connection still cannot put
 * its credential behind a member's account.
 */
export function mayRenewOwner(
  row: Pick<ConnectionRow, 'ownerType' | 'ownerUserId'>,
  userId: string
): boolean {
  return row.ownerType !== 'user' || row.ownerUserId === userId
}
