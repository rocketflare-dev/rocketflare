/**
 * The card a gated tool call shows in chat (`<unit id>.approve-tool-call`): what the assistant
 * wants to do, what it will send (every field the call runs with, each value capped, a secret never
 * shown), and Approve / Cancel. A tool that writes its own card (`Tool.approvalCard`) has that shown
 * instead: its question, its rows and its word for Approve.
 * Everything it shows is the server's (`useChatApproval`), never the card's value, which only
 * names the ask. Once answered, expired, or once the person has written again (`current: false`),
 * it is read-only and says the outcome in plain words, with the result's own short summary when the
 * tool gave one ("Approved: published q4-report"). After an answer it asks the chat to go on
 * (`continueAfterApproval`), so the assistant says what happened without the person writing again.
 * A call to an AI tool connection's tool (`<its short name>_<tool>`) shows that service's logo
 * beside the ask, from the connections the person may use; it asks for them only where the
 * `integrations` feature is on and the name could be one, and a name that matches none leaves the
 * card as it is.
 */
import { type ChatApproval, chatApprovalCardValueSchema } from '@rocketflare/kit-contracts/ai/chat'
import {
  type IntegrationMcpServer,
  MCP_SERVER_SLUG_PATTERN,
} from '@rocketflare/kit-contracts/integrations'
import { useEffect, useState } from 'react'
import { ApiError } from '../../api/api-client'
import {
  APPROVED_RESULT_WAIT_MS,
  awaitsResult,
  useAnswerChatApproval,
  useChatApproval,
} from '../../hooks/useChatApproval'
import { useIntegrationMcpServers } from '../../hooks/useMcpServers'
import { useFeature } from '../../hooks/usePermissions'
import { IntegrationMark } from '../integrations/IntegrationCards'
import type { ChatCardProps } from '../plugins/plugin-slots'
import { SENTENCE, ToolApprovalCard } from './ToolApprovalCard'

/** The words for an answered (or lapsed) ask. Pure. */
export function approvalOutcome(
  approval: Pick<ChatApproval, 'status' | 'failed'> & Partial<Pick<ChatApproval, 'outcome'>>,
  current: boolean | undefined,
  /** Approved so long ago that its result is not coming. */
  lost = false
): string | null {
  const said = approval.outcome?.trim()
  switch (approval.status) {
    case 'resolved':
      if (approval.failed === null) {
        return lost
          ? 'Approved, but its result is not known. Check whether it was done before you ask again.'
          : 'Approved. Running…'
      }
      if (approval.failed) {
        return said ? `Approved, but it did not work: ${said}` : 'Approved, but it did not work.'
      }
      return said ? `Approved: ${said}` : 'Approved: done.'
    case 'cancelled':
      return 'Declined.'
    case 'expired':
      return 'Expired.'
    default:
      return current === false ? 'Expired.' : null
  }
}

/** Could `toolName` be an AI tool connection's tool: a short name, `_`, then the tool? Pure. */
export function couldBeConnectionTool(toolName: string | undefined): boolean {
  const cut = toolName?.indexOf('_') ?? -1
  return cut > 0 && MCP_SERVER_SLUG_PATTERN.test((toolName as string).slice(0, cut))
}

/** The AI tool connection whose tool `toolName` is, among `servers`; undefined when none. Pure. */
export function connectionForTool(
  toolName: string,
  servers: readonly IntegrationMcpServer[]
): IntegrationMcpServer | undefined {
  return servers.find(s => toolName.startsWith(`${s.slug}_`))
}

/** Turns true once an approved call has had {@link APPROVED_RESULT_WAIT_MS} and no result came. */
function useResultLost(approval: ChatApproval | undefined): boolean {
  const since = approval && awaitsResult(approval) ? approval.answeredAt?.valueOf() : undefined
  const [lost, setLost] = useState(false)
  useEffect(() => {
    setLost(false)
    if (since === undefined) return
    const left = new Date(since).getTime() + APPROVED_RESULT_WAIT_MS - Date.now()
    const timer = setTimeout(() => setLost(true), Math.max(0, left))
    return () => clearTimeout(timer)
  }, [since])
  return lost
}

export default function ApproveToolCallCard(props: ChatCardProps) {
  const parsed = chatApprovalCardValueSchema.safeParse(props.value)
  if (!parsed.success || !props.conversationId) return null
  return (
    <ApprovalCard
      conversationId={props.conversationId}
      approvalId={parsed.data.approvalId}
      current={props.current}
      onAnswered={props.continueAfterApproval}
      beforeApproval={props.beforeApproval}
      onApproval={props.onApproval}
    />
  )
}

function ApprovalCard({
  conversationId,
  approvalId,
  current,
  onAnswered,
  beforeApproval,
  onApproval,
}: {
  conversationId: string
  approvalId: string
  current: boolean | undefined
  onAnswered: ((approvalId: string) => void) | undefined
} & Pick<ChatCardProps, 'beforeApproval' | 'onApproval'>) {
  const [refused, setRefused] = useState<string | null>(null)
  const [preparing, setPreparing] = useState(false)
  const approval = useChatApproval(conversationId, approvalId)
  const answer = useAnswerChatApproval(conversationId, approvalId)
  const data = approval.data
  const lost = useResultLost(data)
  const integrations = useFeature('integrations')
  const servers = useIntegrationMcpServers(integrations && couldBeConnectionTool(data?.toolName))
  const service = data ? connectionForTool(data.toolName, servers.data?.items ?? []) : undefined
  if (!data) {
    return approval.isPending ? (
      <div className="surface-panel p-3" aria-busy="true" data-testid="approve-tool-call-card">
        <div className="skeleton h-4 w-2/3" />
      </div>
    ) : null
  }
  const outcome = approvalOutcome(data, current, lost)
  const { card = null, cardDigest } = data
  const title = card?.title ?? data.message
  // Approved (and run) or declined: the assistant goes on from it by itself.
  const reply = async (status: 'resolved' | 'cancelled') => {
    setRefused(null)
    if (status === 'resolved' && beforeApproval) {
      setPreparing(true)
      try {
        await beforeApproval()
      } catch (error) {
        setRefused(error instanceof Error ? error.message : 'This could not be approved now.')
        return
      } finally {
        setPreparing(false)
      }
    }
    onApproval?.(null)
    answer.mutate(
      // The digest says this card was shown: without it the server runs nothing.
      { status, ...(status === 'resolved' && card && cardDigest ? { cardDigest } : {}) },
      {
        onSuccess: answered => {
          onApproval?.(answered)
          onAnswered?.(approvalId)
        },
        onError: () => onApproval?.(undefined),
      }
    )
  }
  const busy = preparing || answer.isPending
  // Not once it was answered elsewhere: the outcome is what happened.
  const unanswered = data.status === 'pending' || data.status === 'expired'
  const failure =
    unanswered && answer.error instanceof ApiError && answer.error.code !== 'approval_not_pending'
      ? answer.error.message
      : refused
  return (
    <div
      className="surface-panel space-y-2 p-3"
      role="group"
      aria-label={title}
      data-testid="approve-tool-call-card"
    >
      {service ? (
        <div className="flex items-center gap-2">
          <IntegrationMark title={service.title} iconUrl={service.logo} small />
          <p className={`min-w-0 text-sm font-semibold [overflow-wrap:anywhere] ${SENTENCE}`}>
            {title}
          </p>
        </div>
      ) : (
        <p className={`text-sm font-semibold [overflow-wrap:anywhere] ${SENTENCE}`}>{title}</p>
      )}
      {card && <ToolApprovalCard card={card} />}
      {!card && data.fields.length > 0 && (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
          {data.fields.map(field => (
            <div key={field.label} className="contents">
              <dt className="text-muted">{field.label}</dt>
              <dd className="min-w-0 break-words">{field.value || '(empty)'}</dd>
            </div>
          ))}
        </dl>
      )}
      {failure ? (
        <p className="text-sm text-error [overflow-wrap:anywhere]" role="alert">
          {failure}
        </p>
      ) : (
        outcome && (
          <p className="text-sm text-muted" role="status">
            {outcome}
          </p>
        )
      )}
      {!outcome && (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={`btn btn-sm h-auto min-h-8 max-w-full whitespace-normal py-1 [overflow-wrap:anywhere] pointer-coarse:min-h-11 ${card?.undo === false ? 'btn-error' : 'btn-primary'}`}
            disabled={busy}
            onClick={() => void reply('resolved')}
          >
            {card?.confirmLabel ?? 'Approve'}
          </button>
          <button
            type="button"
            className="btn btn-sm btn-ghost pointer-coarse:min-h-11"
            disabled={busy}
            onClick={() => void reply('cancelled')}
          >
            Cancel
          </button>
        </div>
      )}
    </div>
  )
}
