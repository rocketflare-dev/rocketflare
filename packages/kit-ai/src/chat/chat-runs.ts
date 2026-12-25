/**
 * A reply being written, as a row (`chat_runs`): started, asked to stop, ended. The rules are the
 * callers': `stopChatReplyAs` checks whose conversation it is, `streamChatTurn` reads the request.
 */
import { and, eq, lt } from 'drizzle-orm'
import type { AiDatabase } from '../internal/database'
import { chatRuns } from '../schema'

/** Past this a row is one whose stream died without ending it; the thread's next reply removes it. */
const ABANDONED_AFTER_MS = 60 * 60 * 1000

interface RunRef {
  tenantId: string
  conversationId: string
  /** The assistant message the reply will be saved under. */
  id: string
}

const thisRun = (run: RunRef) =>
  and(eq(chatRuns.id, run.id), eq(chatRuns.conversationId, run.conversationId))

export async function startChatRun(db: AiDatabase, run: RunRef): Promise<void> {
  await db
    .delete(chatRuns)
    .where(
      and(
        eq(chatRuns.tenantId, run.tenantId),
        eq(chatRuns.conversationId, run.conversationId),
        lt(chatRuns.startedAt, new Date(Date.now() - ABANDONED_AFTER_MS))
      )
    )
  await db.insert(chatRuns).values(run)
}

export async function endChatRun(db: AiDatabase, run: RunRef): Promise<void> {
  await db.delete(chatRuns).where(and(eq(chatRuns.tenantId, run.tenantId), thisRun(run)))
}

/** Did the person ask for this reply to stop. A row that is gone (its thread deleted) reads as yes. */
export async function chatRunStopRequested(db: AiDatabase, run: RunRef): Promise<boolean> {
  const [row] = await db
    .select({ at: chatRuns.stopRequestedAt })
    .from(chatRuns)
    .where(and(eq(chatRuns.tenantId, run.tenantId), thisRun(run)))
  return !row || row.at !== null
}

/** Ask a reply to stop. */
export async function requestChatRunStop(db: AiDatabase, run: RunRef): Promise<void> {
  await db
    .update(chatRuns)
    .set({ stopRequestedAt: new Date() })
    .where(and(eq(chatRuns.tenantId, run.tenantId), thisRun(run)))
}

/** Wait until the reply is over, up to `waitMs`: true once its row is gone. */
export async function chatRunEnded(
  db: AiDatabase,
  run: RunRef,
  { waitMs, everyMs }: { waitMs: number; everyMs: number }
): Promise<boolean> {
  const until = Date.now() + waitMs
  for (;;) {
    const [row] = await db
      .select({ id: chatRuns.id })
      .from(chatRuns)
      .where(and(eq(chatRuns.tenantId, run.tenantId), thisRun(run)))
    if (!row) return true
    if (Date.now() + everyMs > until) return false
    await new Promise(resolve => setTimeout(resolve, everyMs))
  }
}
