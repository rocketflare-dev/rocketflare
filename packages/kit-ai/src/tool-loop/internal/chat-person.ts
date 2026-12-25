/**
 * A chat turn's tools and the person who asked, for the kit's chat and a unit's own (`streamChat`
 * in kit-sdk). A turn outlives the request that authenticated them, so two things the request had
 * for nothing are done here: a call that acts asks who they are NOW, as every MCP call does, and
 * what a tool's service defers keeps the turn's database open without keeping the reply open.
 */
import { forgetForRequest } from '@rocketflare/kit-core/db/internal/request-memo'
import { ForbiddenError } from '@rocketflare/kit-core/http/errors'
import { reauthenticate } from '@rocketflare/kit-core/http/middleware/auth'
import type { AppContext, AuthContext } from '@rocketflare/kit-core/http/types'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import { trackDeferred } from '@rocketflare/kit-core/platform/internal/deferred'
import type { Defer, WaitUntil } from '@rocketflare/kit-core/platform/types'
import type { AiInferenceDatabase } from '../../models/internal/database'
import type { Tool } from '../agent-loop'
import { acts, approvedAlways } from './governance'

/**
 * `was`, resolved again from the request's credential on the turn's own `db`: their role, groups,
 * flags and units today. `null` once they are signed out, blocked, removed from this organisation or
 * switched to another, or it is suspended.
 */
async function personNow(
  c: AppContext,
  db: AiInferenceDatabase,
  was: AuthContext
): Promise<AuthContext | null> {
  // The turn remembers what it read of the organisation when it began; this asks again.
  forgetForRequest(db, `${was.tenantId}:`)
  const now = await reauthenticate(c, db)
  return now?.tenantId === was.tenantId ? now : null
}

/**
 * `tools` for one turn, built by `build` for `auth`. Before each call of one that acts (writes, or
 * may send data out) the person is resolved again and the list built again for them, and the call
 * runs that list's tool: gone from it, or now asking for approval, it does not run. Reading tools
 * run as the turn began. So is a card for one (`Tool.approvalCard`): the person it is shown to is
 * who they are when it is made.
 */
export async function toolsForTurn(
  c: AppContext,
  db: AiInferenceDatabase,
  auth: AuthContext,
  build: (auth: AuthContext) => Promise<Tool[]>
): Promise<{ tool: Tool; built: Tool }[]> {
  return (await build(auth)).map(built => {
    const guarded = built.handler && acts(built)
    if (!guarded && !built.approvalCard) return { tool: built, built }
    const current = async (): Promise<Tool> => {
      const person = await personNow(c, db, auth)
      const now = person && (await build(person)).find(t => t.name === built.name)
      if (!now?.handler || (approvedAlways(now) && !approvedAlways(built))) {
        throw noLongerYours(built.name)
      }
      return now
    }
    const tool: Tool = { ...built }
    if (guarded) {
      tool.handler = async (input, call) => {
        const { handler } = await current()
        return (handler as NonNullable<Tool['handler']>)(input, call)
      }
    }
    if (built.approvalCard) tool.approvalCard = async input => cardOf(await current(), input)
    return { tool, built }
  })
}

/**
 * `tools`, each card worked out by the same tool of `reading()`: the list built again on a context
 * that may only read. That is what lets a card and a handler share one function of the tool's.
 */
export function withReadOnlyCards(tools: Tool[], reading: () => Promise<Tool[]>): Tool[] {
  return tools.map(tool =>
    tool.approvalCard
      ? {
          ...tool,
          approvalCard: async input =>
            cardOf(
              (await reading()).find(t => t.name === tool.name),
              input
            ),
        }
      : tool
  )
}

/**
 * `tools`, the person resolved again once a card is made: making one takes time, and what follows it
 * runs the call. The handler is then the one of the list built for who they are now.
 */
export function recheckedAfterCards(
  c: AppContext,
  db: AiInferenceDatabase,
  auth: AuthContext,
  tools: Tool[],
  build: (auth: AuthContext) => Promise<Tool[]>
): Tool[] {
  return tools.map(tool => {
    const { approvalCard, handler } = tool
    if (!approvalCard || !handler) return tool
    let run = handler
    return {
      ...tool,
      approvalCard: async input => {
        const card = await approvalCard(input)
        const person = await personNow(c, db, auth)
        const now = person && (await build(person)).find(t => t.name === tool.name)
        if (!now?.handler) throw noLongerYours(tool.name)
        run = now.handler
        return card
      },
      handler: (input, call) => run(input, call),
    }
  })
}

const noLongerYours = (tool: string) =>
  new ForbiddenError(
    `You may no longer use ${tool} here: your access, or the organisation you are in, changed since you asked, so it did not run.`
  )

function cardOf(tool: Tool | undefined, input: unknown) {
  if (!tool?.approvalCard) {
    throw new ForbiddenError(
      'What this would do can no longer be worked out here, so it did not run.'
    )
  }
  return tool.approvalCard(input)
}

/** The longest a turn's database waits for deferred work: a Worker's own limit after a response is 30 s. */
const EFFECTS_MAX_MS = 25_000

/**
 * Where a turn's tools put work for after the answer. It starts at once, on the turn's database,
 * so `close` ends that database only when the work has settled (or after {@link EFFECTS_MAX_MS}):
 * past the end of the reply where there is a runtime to wait, before it where there is none.
 */
export function turnEffects(
  c: AppContext,
  logger: Pick<Logger, 'warn'>
): { defer: Defer; close: (end: () => Promise<void>) => Promise<void> } {
  let runtime: WaitUntil | null = null
  try {
    runtime = c.executionCtx
  } catch {
    // Node tooling and some tests have none.
  }
  const deferred = trackDeferred(runtime)
  return {
    defer: fn =>
      deferred.waitUntil(
        (async () => fn())().catch(err => logger.warn({ err }, 'Deferred side effect failed'))
      ),
    close: end => deferred.closeWhenSettled(end, EFFECTS_MAX_MS),
  }
}
