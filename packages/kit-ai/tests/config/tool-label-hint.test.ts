/**
 * `Tool.label` and `Tool.promptHint`, no database, over `FakeChatClient`:
 *
 *   - a hint is appended to the system prompt's stable part on the requests that offer its tool,
 *     in chat (`runStreamingChat`) and in an agent loop (`runToolLoop`), and on no other;
 *   - a set with no hint sends the system prompt unchanged (the default, pinned);
 *   - a label reaches `onToolStart` and becomes a `kit.tool.label` event straight after its
 *     `TOOL_CALL_START`; a tool without one emits no such event.
 */

import { KIT_CUSTOM_EVENTS, type KitAguiEvent } from '@rocketflare/kit-contracts/ai/agui'
import { ADMIT_ALL, FakeChatClient } from '@rocketflare/kit-testkit/fixtures/ai'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { aguiToolEvents } from '../../src/chat/internal/agui'
import {
  runStreamingChat,
  runToolLoop,
  type Tool,
  withToolHints,
} from '../../src/tool-loop/agent-loop'

const lookup: Tool<{ id: string }> = {
  name: 'lookup',
  egress: false,
  description: 'Look a customer up',
  label: 'Looking up a customer',
  promptHint: 'Use lookup whenever the person names a customer.',
  schema: z.object({ id: z.string() }),
  handler: async ({ id }) => `customer ${id}`,
}
const plain: Tool<{ q: string }> = {
  name: 'plain',
  egress: false,
  description: 'p',
  schema: z.object({ q: z.string() }),
  handler: async () => 'ok',
}
const gated: Tool<{ q: string }> = {
  ...plain,
  name: 'gated',
  requiresApproval: true,
  promptHint: 'Use gated to send things.',
}
const answer: Tool<{ answer: string }> = {
  name: 'answer',
  egress: false,
  description: 'a',
  schema: z.object({ answer: z.string() }),
}

describe('withToolHints', () => {
  it('returns the system prompt itself when no tool offered has a hint', () => {
    const system = { stable: 's', volatile: 'v' }
    expect(withToolHints(system, [plain, answer])).toBe(system)
    expect(withToolHints('s', [])).toBe('s')
  })

  it('appends each hint to the stable part, one line each, leaving the volatile tail', () => {
    const second = { ...plain, promptHint: '  Use plain for anything else.  ' }
    expect(withToolHints('s', [lookup, second])).toBe(
      's\n\nUse lookup whenever the person names a customer.\nUse plain for anything else.'
    )
    expect(withToolHints({ stable: 's', volatile: 'v' }, [lookup])).toEqual({
      stable: 's\n\nUse lookup whenever the person names a customer.',
      volatile: 'v',
    })
  })
})

describe('promptHint on the requests', () => {
  it('chat: the hint of an offered tool is sent, a withheld (gated) tool’s is not', async () => {
    const client = new FakeChatClient([{ text: 'Done.' }])
    await runStreamingChat(client, {
      model: 'm',
      system: 'sys',
      messages: [{ role: 'user', content: 'hi' }],
      tools: [lookup, gated],
      onDelta: () => {},
    })
    expect(client.calls[0]?.system).toBe('sys\n\nUse lookup whenever the person names a customer.')
  })

  it('chat: with no hinted tool the system prompt is sent unchanged', async () => {
    const client = new FakeChatClient([{ text: 'Done.' }])
    await runStreamingChat(client, {
      model: 'm',
      system: { stable: 'sys', volatile: 'v' },
      messages: [{ role: 'user', content: 'hi' }],
      tools: [plain],
      onDelta: () => {},
    })
    expect(client.calls[0]?.system).toEqual({ stable: 'sys', volatile: 'v' })
  })

  it('an agent loop sends the hints on every turn', async () => {
    const client = new FakeChatClient([
      { toolUses: [{ name: 'lookup', input: { id: '1' } }] },
      { toolUses: [{ name: 'answer', input: { answer: 'x' } }] },
    ])
    await runToolLoop(client, {
      admission: ADMIT_ALL,
      model: 'm',
      system: 'sys',
      messages: [{ role: 'user', content: 'go' }],
      tools: [lookup, answer],
    })
    expect(client.calls.map(c => c.system)).toEqual([
      'sys\n\nUse lookup whenever the person names a customer.',
      'sys\n\nUse lookup whenever the person names a customer.',
    ])
  })

  it('an agent loop with no hinted tool sends the system prompt unchanged', async () => {
    const client = new FakeChatClient([{ toolUses: [{ name: 'answer', input: { answer: 'x' } }] }])
    await runToolLoop(client, {
      admission: ADMIT_ALL,
      model: 'm',
      system: 'sys',
      messages: [{ role: 'user', content: 'go' }],
      tools: [plain, answer],
    })
    expect(client.calls[0]?.system).toBe('sys')
  })
})

describe('label', () => {
  it('reaches onToolStart for a tool that declares one, and only for it', async () => {
    const starts: unknown[] = []
    const client = new FakeChatClient([
      {
        toolUses: [
          { id: 'c1', name: 'lookup', input: { id: '9' } },
          { id: 'c2', name: 'plain', input: { q: 'x' } },
        ],
      },
      { text: 'Done.' },
    ])
    await runStreamingChat(client, {
      model: 'm',
      system: 's',
      messages: [{ role: 'user', content: 'go' }],
      tools: [lookup, plain],
      onDelta: () => {},
      onToolStart: c => {
        starts.push(c)
      },
    })
    expect(starts).toEqual([
      { toolUseId: 'c1', name: 'lookup', input: { id: '9' }, label: 'Looking up a customer' },
      { toolUseId: 'c2', name: 'plain', input: { q: 'x' } },
    ])
  })

  it('is a kit.tool.label event straight after its TOOL_CALL_START; none without one', async () => {
    const events: KitAguiEvent[] = []
    const tools = aguiToolEvents(
      async e => {
        events.push(e)
      },
      { close: async () => {}, parentMessageId: () => 'm-1' } as never
    )
    await tools.onToolStart({ toolUseId: 't-1', name: 'lookup', input: {}, label: 'Looking up' })
    await tools.onToolStart({ toolUseId: 't-2', name: 'plain', input: {} })
    expect(events.map(e => (e.type === 'CUSTOM' ? e.name : e.type))).toEqual([
      'TOOL_CALL_START',
      KIT_CUSTOM_EVENTS.toolLabel,
      'TOOL_CALL_ARGS',
      'TOOL_CALL_END',
      'TOOL_CALL_START',
      'TOOL_CALL_ARGS',
      'TOOL_CALL_END',
    ])
    const label = events[1]
    expect(label?.type === 'CUSTOM' && label.value).toEqual({
      toolCallId: 't-1',
      label: 'Looking up',
    })
  })
})
