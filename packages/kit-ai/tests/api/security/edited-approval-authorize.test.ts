/**
 * An approver's edited tool input is judged by the loop's `authorizeTool` policy before it runs.
 * The resume path asks the policy about the model's call; when the person approved it with other
 * arguments, the policy is asked again about the arguments that will actually run, immediately
 * before the handler. A refusal is the error result the model reads, and the handler never runs.
 * An approval that keeps the model's arguments is judged once.
 */

import { ADMIT_ALL, FakeChatClient } from '@rocketflare/kit-testkit/fixtures/ai'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { ContentBlock } from '../../../src/models/types'
import {
  runToolLoop,
  type Tool,
  type ToolApproval,
  type ToolLoopCheckpoint,
} from '../../../src/tool-loop/agent-loop'

const INTERNAL = 'ann@internal.test'

function setup(edited: unknown) {
  const send = vi.fn(async (_input: { to: string }) => 'sent')
  const sendTool: Tool<{ to: string }> = {
    name: 'send_email',
    egress: true,
    description: 'Send an email',
    schema: z.object({ to: z.string() }),
    handler: send,
    requiresApproval: true,
    allowEdits: true,
  }
  const answerTool: Tool<{ answer: string }> = {
    name: 'submit_answer',
    egress: false,
    description: 'Answer',
    schema: z.object({ answer: z.string() }),
  }
  // The agent's policy: mail only inside the organisation's own domain.
  const authorizeTool = vi.fn(async ({ input }: { input: unknown }) =>
    ((input as { to?: string }).to ?? '').endsWith('@internal.test')
      ? true
      : { allow: false, reason: 'mail leaves the organisation' }
  )
  const parked: ToolLoopCheckpoint = {
    messages: [
      { role: 'user', content: 'send the note' },
      {
        role: 'assistant',
        content: [{ type: 'tool_use', id: 'c1', name: 'send_email', input: { to: INTERNAL } }],
      },
    ],
    turns: 1,
    usage: { inputTokens: 10, outputTokens: 5 },
  }
  const approvals = new Map<string, ToolApproval>([
    [
      'c1',
      {
        interruptId: 'int-1',
        status: 'resolved',
        onReject: 'cancel_run',
        approvedCall: { name: 'send_email', input: { to: INTERNAL } },
        ...(edited !== undefined && { input: edited }),
        approvedByUserId: 'approver',
      },
    ],
  ])
  const run = () =>
    runToolLoop(
      new FakeChatClient(
        [{ toolUses: [{ name: 'submit_answer', input: { answer: 'ok' } }] }],
        'anthropic_compatible'
      ),
      {
        admission: ADMIT_ALL,
        model: 'fake',
        system: 'be useful',
        messages: [{ role: 'user', content: 'send the note' }],
        tools: [sendTool, answerTool],
        maxTurns: 4,
        resume: parked,
        approvals,
        authorizeTool,
      }
    )
  return { send, authorizeTool, run }
}

function resultFor(messages: { content: unknown }[], toolUseId: string) {
  for (const m of messages) {
    if (!Array.isArray(m.content)) continue
    for (const block of m.content as ContentBlock[]) {
      if (block.type === 'tool_result' && block.toolUseId === toolUseId) return block
    }
  }
  return undefined
}

describe('an approved call whose input the approver edited', () => {
  it('is refused, never run, when the policy refuses the edited input', async () => {
    const { send, authorizeTool, run } = setup({ to: 'someone@elsewhere.test' })
    const result = await run()
    expect(send).not.toHaveBeenCalled()
    expect(authorizeTool.mock.calls.map(([call]) => call.input)).toContainEqual({
      to: 'someone@elsewhere.test',
    })
    expect(resultFor(result.messages, 'c1')).toMatchObject({
      isError: true,
      content: expect.stringContaining('refused by policy: mail leaves the organisation'),
    })
  })

  it('runs with the edit when the policy allows it', async () => {
    const { send, authorizeTool, run } = setup({ to: 'bob@internal.test' })
    await run()
    expect(send).toHaveBeenCalledTimes(1)
    expect(send.mock.calls[0]?.[0]).toEqual({ to: 'bob@internal.test' })
    expect(authorizeTool).toHaveBeenCalledTimes(2)
  })
})

describe('an approved call the approver did not edit', () => {
  it('is judged once, on the model’s input, and runs it', async () => {
    const { send, authorizeTool, run } = setup(undefined)
    await run()
    expect(authorizeTool).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledTimes(1)
    expect(send.mock.calls[0]?.[0]).toEqual({ to: INTERNAL })
  })
})
