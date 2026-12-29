/**
 * An integration's tool for a person with no account to run it: one that asks them to connect. The
 * same for an integration's ordinary tools, a declared MCP integration's and an AI tool connection's.
 *
 * Nobody is asked to approve what cannot run, no card is worked out and nothing is sent. A call answers
 * `not_connected` (chat shows Connect); one made after they connected, in the same answer, is refused,
 * because nobody was asked about it, and the next list built holds the real tool with its real
 * approval. Work nobody asked for (an event, a schedule) has nobody to ask, and keeps the real tool.
 *
 * What the tool does is still the real one's to say: the autonomy limits, the data-leak check, the
 * app's `/mcp`, the inventory and the audit record read `realTool`.
 */
import type { Tool } from '@rocketflare/kit-ai/tool-loop/agent-loop'
import { standingFor } from '@rocketflare/kit-ai/tool-loop/internal/surfaces'

/**
 * What whoever asks has to call with: an account, none, or one whose credential the vendor refused just
 * now, as its tools were listed.
 */
export type Account = 'usable' | 'none' | 'refused'

/** `real` as offered to a person whose account is not usable. `handler` never calls the vendor. */
export function connectFirst(real: Tool, handler: NonNullable<Tool['handler']>): Tool {
  const {
    requiresApproval: _always,
    requiresApprovalWhen: _when,
    asksInRuns: _runs,
    approvalMessage: _message,
    approvalCard: _card,
    onReject: _reject,
    ownChoice: _own,
    egressGuard: _guard,
    egressAccepted: _accepted,
    ...rest
  } = real
  return standingFor(
    { ...rest, requiresApproval: false, sideEffects: false, egress: false, handler },
    real
  )
}

/** What such a call answers when a connection is there after all. */
export function notRun(account: Exclude<Account, 'usable'>, title: string): string {
  return account === 'refused'
    ? signInRefused(title)
    : JSON.stringify({
        error: 'integration_tool_unavailable',
        hint: `${title} was connected after this answer began, so nothing was done. It can be used from the next message or run.`,
      })
}

export const signInRefused = (title: string): string =>
  JSON.stringify({
    error: 'not_connected',
    reason: 'credential_refused',
    hint: `${title} no longer accepts this sign-in. Reconnect it to carry on.`,
  })
