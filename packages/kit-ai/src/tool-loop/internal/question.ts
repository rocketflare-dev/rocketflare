/**
 * A question a tool's service puts to the person in the middle of a call (MCP form elicitation): the
 * service did nothing yet, and does it once the same call is sent again with their answer. The
 * handler throws {@link ToolAsks}; chat stores the question on the call's approval row, the person
 * picks a choice, and the call runs again with `ToolCallInfo.answered`.
 *
 * `resume` is the service's own and only the handler's to read: stored with the ask, never sent to
 * the person, the model or a log.
 */
import type { ApprovalQuestion } from '@rocketflare/kit-contracts/ai/internal/approval-card'

export interface ToolQuestion {
  /** What the person reads, and what they may pick. */
  readonly shown: ApprovalQuestion
  /** What the handler needs to send the call again: JSON, opaque to everything between. */
  readonly resume: unknown
}

export class ToolAsks extends Error {
  constructor(readonly question: ToolQuestion) {
    super('The service asks the person before it does this')
    this.name = 'ToolAsks'
  }
}

/** What the model and the record read of a call that stopped at a question. */
export const ASKED_RESULT = 'Waiting for the person to answer a question from the service.'
