/**
 * The person a tool may call a unit's own services as (`ctx.asPerson()` in kit-sdk): their auth
 * context and the invocation's effects, exactly what a route would hold for them.
 *
 * Only chat and the MCP server attach one, because only they have the person there: each resolved
 * them for this very call. An agent run never has one, whoever asked for it: a run reads more
 * narrowly than its requester does on a page, and outlives the moment they asked.
 *
 * It rides on the tool context under a symbol, so it is no part of what a unit's builder is typed to
 * read, and is asked for only through {@link toolPersonOf}, which checks it again.
 */
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import { ForbiddenError } from '@rocketflare/kit-core/http/errors'
import { refuseConfinedRole } from '@rocketflare/kit-core/http/middleware/auth'
import type { AuthContext } from '@rocketflare/kit-core/http/types'
import type { Tracer } from '@rocketflare/kit-core/observability/internal/tracer'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import type { Defer, Platform } from '@rocketflare/kit-core/platform/types'
import type { AgentToolContext } from './context'

export interface ToolPerson {
  /** Resolved for this call, by the middleware or the token: roles, groups, flags and units now. */
  auth: AuthContext
  /** The invocation's whole platform, its jobs stamped with the person. */
  platform: Platform
  logger: Pick<Logger, 'debug' | 'info' | 'warn' | 'error'>
  tracer: Tracer
  /** Settled before the tool context's database handle closes. */
  defer: Defer
  /** The unit acting, where the tool context does not say (a unit's own chat). */
  unitId?: string
  /** The connection may only read: no write and no effect goes through the person's context. */
  readOnly: boolean
  /**
   * While a card is made (`Tool.approvalCard`): the live handle, for the kit's own bookkeeping alone
   * (a vendor token it refreshes). No tool is ever handed it.
   */
  records?: unknown
}

/** 403 `read_only_connection`: a change asked for over a connection that may only read. */
export class ReadOnlyConnectionError extends ForbiddenError {
  constructor() {
    super(
      'This connection may only read. Reconnect with permission to make changes, or ask an admin to allow tools that change things.',
      ERROR_CODES.readOnlyConnection
    )
  }
}

const PERSON = Symbol('rocketflare.tool.person')

/** `ctx` with the person its tools may act as. */
export function withToolPerson(ctx: AgentToolContext, person: ToolPerson): AgentToolContext {
  return Object.assign(ctx, { [PERSON]: person })
}

/** The handle the kit keeps its own records with while a card is made; undefined at any other time. */
export function cardRecordsOf(ctx: AgentToolContext): unknown {
  return (ctx as { [PERSON]?: ToolPerson })[PERSON]?.records
}

/**
 * The person behind this tool context, or 403 `tool_needs_person`: never a system actor, and never
 * somebody else than the context's own requester in its own organisation. A role confined to its own
 * paths (every external one) is 403 `role_confined`, as on every other staff path.
 */
export function toolPersonOf(ctx: AgentToolContext): ToolPerson & { tenantId: string } {
  const person = (ctx as { [PERSON]?: ToolPerson })[PERSON]
  if (!person) {
    throw new ForbiddenError(
      'This tool acts as the person who asks, in chat or through their AI client. An agent run cannot use it.',
      ERROR_CODES.toolNeedsPerson
    )
  }
  const { auth } = person
  const { tenantId } = ctx.scope
  // A unit's own chat names its reader as the actor alone (`streamChat` in kit-sdk).
  const asker = ctx.requester?.userId ?? (ctx.actor.kind === 'person' ? ctx.actor.userId : null)
  if (auth.tenantId !== tenantId || auth.user.id !== asker) {
    throw new Error('asPerson: the person is not the one this tool context was built for')
  }
  refuseConfinedRole(ctx.units, auth.tenantUser?.role ?? null, auth.isGlobalAdmin)
  return { ...person, tenantId }
}
