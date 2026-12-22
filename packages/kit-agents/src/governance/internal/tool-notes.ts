/**
 * What a tool tells the record about the call it is running. A tool that acts for a connection
 * (`kit-integrations`) knows, only once it has resolved whose credential to use, which integration
 * and connection the call ran as. It says so here, and the record picks it up, so the same facts
 * land in one place whichever door the call came through:
 *
 * - the `tool.called` audit row of an agent run (`auditedTools` opens a scope around the handler
 *   and merges the notes into the row when the call settles);
 * - the `tool.end` timeline event of the run (`loopEventSink` takes the notes the call left under
 *   its tool call id);
 * - the `tool.called` row of a call a person approved in chat (`recordApprovedToolCall`), whose
 *   scope has no run;
 * - nothing else in this module: otherwise a surface with no run (chat, MCP) has no wrapper, so
 *   the tool writes its own `tool.called` row (`recordToolCall`).
 *
 * `AsyncLocalStorage` carries the scope per invocation. The by-id hand-off is a few entries that
 * live from the end of a handler to the event that follows it in the same invocation, so it is
 * capped, and an entry nobody takes is evicted by the next ones. It is never a claim or a lock.
 */
import { AsyncLocalStorage } from 'node:async_hooks'

export type ToolNotes = Record<string, unknown>

export interface ToolAuditScope {
  /** The run the call belongs to; null for a chat call a person approved. */
  readonly runId: string | null
  readonly toolCallId: string | undefined
  /** Add facts about this call; later notes win. */
  note(notes: ToolNotes): void
}

const active = new AsyncLocalStorage<ToolAuditScope>()
const byCall = new Map<string, ToolNotes>()
const MAX_PENDING = 256

/** Run `fn` as the handler of an audited tool call in a run. */
export function withToolAudit<T>(scope: ToolAuditScope, fn: () => T): T {
  return active.run(scope, fn)
}

/** The audited call this code is running inside, if any. */
export function activeToolAudit(): ToolAuditScope | undefined {
  return active.getStore()
}

/** Keep `notes` for the `tool.end` event of `toolCallId`. */
export function leaveToolNotes(toolCallId: string, notes: ToolNotes): void {
  byCall.set(toolCallId, { ...byCall.get(toolCallId), ...notes })
  while (byCall.size > MAX_PENDING) {
    const oldest = byCall.keys().next().value
    if (oldest === undefined) break
    byCall.delete(oldest)
  }
}

/** The notes a call left for its `tool.end` event, removed. */
export function takeToolNotes(toolCallId: string): ToolNotes | undefined {
  const notes = byCall.get(toolCallId)
  byCall.delete(toolCallId)
  return notes
}
