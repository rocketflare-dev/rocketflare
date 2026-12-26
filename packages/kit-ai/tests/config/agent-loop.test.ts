/**
 * `services/ai/agent-loop.ts`, no database: cache breakpoints, `callStructuredTool` parse + one
 * retry, `runToolLoop` dispatch / terminal tool / turn cap / abort / checkpoint-and-resume,
 * `runStreamingChat` deltas and tool rounds — all driven by `FakeChatClient`.
 */

import type { TokenUsage } from '@rocketflare/kit-contracts/ai/chat'
import { ADMIT_ALL, FakeChatClient } from '@rocketflare/kit-testkit/fixtures/ai'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import type { ChatClient, ChatDelta } from '../../src/models/types'
import {
  type ChatApprovalAsk,
  cachedSystem,
  callStructuredTool,
  parseToolLoopCheckpoint,
  runStreamingChat,
  runToolLoop,
  StructuredOutputError,
  type Tool,
  type ToolLoopCheckpoint,
  toolInputSchema,
  withRollingCacheBreakpoints,
} from '../../src/tool-loop/agent-loop'
import { ToolAsks } from '../../src/tool-loop/internal/question'

describe('prompt caching helpers', () => {
  it('cachedSystem puts one breakpoint on the stable prefix and none on the volatile tail', () => {
    expect(cachedSystem('hello')).toEqual([
      { type: 'text', text: 'hello', cache_control: { type: 'ephemeral' } },
    ])
    expect(cachedSystem({ stable: 'a', volatile: 'b' })).toEqual([
      { type: 'text', text: 'a', cache_control: { type: 'ephemeral' } },
      { type: 'text', text: 'b' },
    ])
    expect(cachedSystem('x', false)).toEqual([{ type: 'text', text: 'x' }])
  })

  it('withRollingCacheBreakpoints marks the last two messages and copies', () => {
    const input = [
      { role: 'user' as const, content: 'one' },
      { role: 'assistant' as const, content: 'two' },
      { role: 'user' as const, content: 'three' },
    ]
    const out = withRollingCacheBreakpoints(input)
    expect(out[0]?.content).toBe('one')
    expect(out[1]?.content).toEqual([
      { type: 'text', text: 'two', cache_control: { type: 'ephemeral' } },
    ])
    expect(out[2]?.content).toEqual([
      { type: 'text', text: 'three', cache_control: { type: 'ephemeral' } },
    ])
    expect(input[1]?.content).toBe('two')
  })

  it('toolInputSchema renders zod as JSON Schema without $schema', () => {
    const json = toolInputSchema(z.object({ q: z.string().describe('query'), n: z.number().int() }))
    expect(json).toMatchObject({
      type: 'object',
      properties: { q: { type: 'string', description: 'query' }, n: { type: 'integer' } },
      required: ['q', 'n'],
    })
    expect(json).not.toHaveProperty('$schema')
  })
})

describe('callStructuredTool', () => {
  const schema = z.object({ summary: z.string(), keywords: z.array(z.string()).min(1) })
  const tool = { name: 'record_summary', description: 'Record it', schema }

  it('forces the tool and returns the parsed input', async () => {
    const client = new FakeChatClient([
      { toolUses: [{ name: 'record_summary', input: { summary: 'ok', keywords: ['a'] } }] },
    ])
    const out = await callStructuredTool(client, {
      model: 'm',
      system: 'sys',
      messages: [{ role: 'user', content: 'go' }],
      tool,
    })
    expect(out).toEqual({ summary: 'ok', keywords: ['a'] })
    expect(client.calls).toHaveLength(1)
    expect(client.calls[0]?.toolChoice).toEqual({ type: 'tool', name: 'record_summary' })
    expect(client.calls[0]?.tools?.[0]?.inputSchema).toMatchObject({ type: 'object' })
  })

  it('retries ONCE with the validation issues, then throws StructuredOutputError', async () => {
    const usage: number[] = []
    const client = new FakeChatClient([
      { toolUses: [{ id: 'bad1', name: 'record_summary', input: { summary: 1 } }] },
      { toolUses: [{ name: 'record_summary', input: { summary: 'fixed', keywords: ['k'] } }] },
    ])
    const out = await callStructuredTool(client, {
      model: 'm',
      system: 'sys',
      messages: [{ role: 'user', content: 'go' }],
      tool,
      onUsage: u => usage.push(u.inputTokens),
    })
    expect(out.summary).toBe('fixed')
    expect(client.calls).toHaveLength(2)
    const retry = client.calls[1]?.messages ?? []
    expect(retry).toHaveLength(3)
    expect(retry[2]?.content).toEqual([
      expect.objectContaining({ type: 'tool_result', toolUseId: 'bad1', isError: true }),
    ])
    expect(usage).toEqual([20])

    const stubborn = new FakeChatClient([{ text: 'no tool' }, { text: 'still no tool' }])
    await expect(
      callStructuredTool(stubborn, { model: 'm', system: 's', messages: [], tool })
    ).rejects.toBeInstanceOf(StructuredOutputError)
    expect(stubborn.calls).toHaveLength(2)
  })

  it('asks a cut-off answer again at double the limit, then names the limit', async () => {
    const cut = {
      stopReason: 'max_tokens' as const,
      toolUses: [{ name: 'record_summary', input: { summary: 'par' } }],
    }
    const client = new FakeChatClient([
      cut,
      { toolUses: [{ name: 'record_summary', input: { summary: 'ok', keywords: ['a'] } }] },
    ])
    const out = await callStructuredTool(client, {
      model: 'm',
      system: 's',
      messages: [{ role: 'user', content: 'go' }],
      tool,
      maxTokens: 1000,
    })
    expect(out.summary).toBe('ok')
    expect(client.calls.map(c => c.maxTokens)).toEqual([1000, 2000])
    expect(client.calls[1]?.messages).toHaveLength(1)

    const short = new FakeChatClient([cut, cut])
    await expect(
      callStructuredTool(short, { model: 'm', system: 's', messages: [], tool, maxTokens: 1000 })
    ).rejects.toThrow('cut off at maxTokens 2000')
  })
})

const ZERO_TEST_USAGE = { inputTokens: 0, outputTokens: 0 }

describe('runToolLoop', () => {
  const search: Tool<{ q: string }> = {
    name: 'search',
    egress: false,
    description: 'search',
    schema: z.object({ q: z.string() }),
    handler: async ({ q }) => `results for ${q}`,
  }
  const record: Tool<{ answer: string }> = {
    name: 'record',
    egress: false,
    description: 'terminal',
    schema: z.object({ answer: z.string() }),
  }

  it('runs read tools, feeds results back, and returns the terminal input', async () => {
    const steps: string[][] = []
    const events: string[] = []
    const client = new FakeChatClient([
      { text: 'thinking', toolUses: [{ id: 't1', name: 'search', input: { q: 'x' } }] },
      { toolUses: [{ name: 'record', input: { answer: '42' } }] },
    ])
    const result = await runToolLoop(client, {
      admission: ADMIT_ALL,
      model: 'm',
      system: 's',
      messages: [{ role: 'user', content: 'go' }],
      tools: [search, record],
      onStep: s => {
        steps.push(s.toolNames)
      },
      onEvent: e => {
        events.push(e.kind)
      },
    })
    expect(result.terminalInput).toEqual({ answer: '42' })
    expect(result.terminalTool).toBe('record')
    expect(result.turns).toBe(2)
    expect(result.usage).toEqual({ inputTokens: 20, outputTokens: 10 })
    expect(steps).toEqual([['search'], ['record']])
    expect(events).toEqual(['text', 'tool_call', 'tool_result', 'tool_call'])
    // Second call carries the assistant turn + the tool result.
    const second = client.calls[1]?.messages ?? []
    expect(second[2]?.content).toEqual([
      { type: 'tool_result', toolUseId: 't1', content: 'results for x', isError: false },
    ])
  })

  it('unknown tools and invalid inputs come back as is_error results; the turn cap ends the loop', async () => {
    const client = new FakeChatClient(() => ({
      toolUses: [
        { name: 'nope', input: {} },
        { name: 'search', input: { q: 7 } },
      ],
    }))
    const result = await runToolLoop(client, {
      admission: ADMIT_ALL,
      model: 'm',
      system: 's',
      messages: [],
      tools: [search, record],
      maxTurns: 3,
    })
    expect(result.stopReason).toBe('max_turns')
    expect(result.turns).toBe(3)
    expect(result.terminalInput).toBeNull()
    const fed = client.calls[1]?.messages.at(-1)?.content
    expect(fed).toEqual([
      expect.objectContaining({ isError: true, content: 'Unknown tool: nope' }),
      expect.objectContaining({ isError: true, content: expect.stringContaining('Invalid input') }),
    ])
  })

  it('a turn without tool calls ends with no_tool_call; an aborted signal throws before calling', async () => {
    const client = new FakeChatClient([{ text: 'done talking' }])
    const result = await runToolLoop(client, {
      admission: ADMIT_ALL,
      model: 'm',
      system: 's',
      messages: [],
      tools: [record],
    })
    expect(result.stopReason).toBe('no_tool_call')
    const ac = new AbortController()
    ac.abort()
    const untouched = new FakeChatClient([{ text: 'x' }])
    await expect(
      runToolLoop(untouched, {
        admission: ADMIT_ALL,
        model: 'm',
        system: 's',
        messages: [],
        tools: [record],
        signal: ac.signal,
      })
    ).rejects.toThrow(/cancelled/)
    expect(untouched.calls).toHaveLength(0)
  })

  it('checkpoints every turn and resumes from one without replaying the conversation', async () => {
    const checkpoints: ToolLoopCheckpoint[] = []
    const first = new FakeChatClient([
      { toolUses: [{ id: 't1', name: 'search', input: { q: 'x' } }] },
      { error: new Error('provider fell over') },
    ])
    await expect(
      runToolLoop(first, {
        admission: ADMIT_ALL,
        model: 'm',
        system: 's',
        messages: [{ role: 'user', content: 'go' }],
        tools: [search, record],
        onCheckpoint: cp => {
          checkpoints.push(cp)
        },
      })
    ).rejects.toThrow(/fell over/)

    // Two checkpoints for the one completed turn: BEFORE its tools ran (the assistant turn with
    // its call pending — what a crash among the tools resumes from) and after (with the result).
    expect(checkpoints).toHaveLength(2)
    expect(checkpoints[0]?.messages).toHaveLength(2)
    const resume = checkpoints[1] as ToolLoopCheckpoint
    expect(resume.turns).toBe(1)
    expect(resume.usage).toEqual({ inputTokens: 10, outputTokens: 5 })
    expect(resume.messages).toHaveLength(3)

    const second = new FakeChatClient([{ toolUses: [{ name: 'record', input: { answer: '42' } }] }])
    const result = await runToolLoop(second, {
      admission: ADMIT_ALL,
      model: 'm',
      system: 's',
      // The seed is deliberately different: `resume` must win, or the model loses its context.
      messages: [{ role: 'user', content: 'this seed must be ignored' }],
      tools: [search, record],
      resume,
    })

    expect(result.terminalInput).toEqual({ answer: '42' })
    // Turn and token counters carry forward, so `maxTurns` is a budget for the RUN.
    expect(result.turns).toBe(2)
    expect(result.usage).toEqual({ inputTokens: 20, outputTokens: 10 })
    // The resumed attempt did NOT re-ask turn 1: its very first request already carries it.
    // (`FakeChatClient` records the live array, which the loop appends to, so compare the head.)
    expect(second.calls[0]?.messages.slice(0, resume.messages.length)).toEqual(resume.messages)
  })

  it('an exhausted turn budget stops a resumed loop without calling the provider', async () => {
    const client = new FakeChatClient([{ toolUses: [{ name: 'record', input: { answer: 'x' } }] }])
    const result = await runToolLoop(client, {
      admission: ADMIT_ALL,
      model: 'm',
      system: 's',
      messages: [],
      tools: [record],
      maxTurns: 2,
      resume: { messages: [{ role: 'user', content: 'go' }], turns: 2, usage: ZERO_TEST_USAGE },
    })
    expect(result.stopReason).toBe('max_turns')
    expect(client.calls).toHaveLength(0)
  })
})

describe('parseToolLoopCheckpoint', () => {
  it('round-trips a real checkpoint, block content included', () => {
    const checkpoint: ToolLoopCheckpoint = {
      turns: 2,
      usage: { inputTokens: 1, outputTokens: 2 },
      messages: [
        { role: 'user', content: 'go' },
        {
          role: 'assistant',
          content: [
            // A resumed loop sends the reasoning back, so a checkpoint must keep it verbatim.
            {
              type: 'reasoning',
              provider: 'anthropic',
              data: { type: 'thinking', thinking: '', signature: 'sig' },
            },
            { type: 'tool_use', id: 't1', name: 'search', input: { q: 'x' } },
          ],
        },
        {
          role: 'user',
          content: [{ type: 'tool_result', toolUseId: 't1', content: 'hits', isError: false }],
        },
      ],
    }
    expect(parseToolLoopCheckpoint(JSON.parse(JSON.stringify(checkpoint)))).toEqual(checkpoint)
  })

  it('returns null for anything it cannot trust, so a bad row replays instead of failing', () => {
    // The whole point: an older build's shape or a corrupted value costs ONE replayed attempt.
    expect(parseToolLoopCheckpoint(null)).toBeNull()
    expect(parseToolLoopCheckpoint({ nonsense: true })).toBeNull()
    expect(
      parseToolLoopCheckpoint({
        turns: -1,
        usage: { inputTokens: 0, outputTokens: 0 },
        messages: [],
      })
    ).toBeNull()
    expect(
      parseToolLoopCheckpoint({
        turns: 1,
        usage: { inputTokens: 0, outputTokens: 0 },
        messages: [{ role: 'system', content: 'nope' }],
      })
    ).toBeNull()
  })
})

describe('runStreamingChat', () => {
  it('tells the model how each tool that acts runs now, and nothing of one that reads', async () => {
    const tool = (name: string, over: Partial<Tool>): Tool => ({
      name,
      description: 'd',
      schema: z.object({}),
      egress: false,
      handler: async () => 'x',
      ...over,
    })
    const client = new FakeChatClient([{ text: 'ok' }])
    await runStreamingChat(client, {
      model: 'm',
      system: 's',
      messages: [{ role: 'user', content: 'hi' }],
      tools: [
        tool('reads', {}),
        tool('allowed', { sideEffects: true }),
        tool('asks', { sideEffects: true, requiresApproval: true }),
      ],
      onDelta: () => {},
      askApproval: async () => 'waiting',
    })
    const told = Object.fromEntries(
      (client.calls[0]?.tools ?? []).map(t => [
        t.name,
        t.description.match(/Permission now[^:]*: (needs approval|allowed)/)?.[1] ?? null,
      ])
    )
    expect(told).toEqual({ reads: null, allowed: 'allowed', asks: 'needs approval' })
  })

  it('puts to the person what a call’s service asks first, and only where somebody can be asked', async () => {
    const question = {
      shown: { title: 'Go on?', text: '', choices: [{ value: 'y', label: 'Yes' }] },
      resume: 'R',
    }
    const seen: unknown[] = []
    const tool: Tool = {
      name: 'send',
      description: 'd',
      schema: z.object({ to: z.string().default('ann') }),
      egress: false,
      async handler(_input, call) {
        seen.push(call?.canAsk)
        throw new ToolAsks(question)
      },
    }
    const chat = async (askApproval?: (ask: ChatApprovalAsk) => Promise<string>) =>
      runStreamingChat(
        new FakeChatClient([{ toolUses: [{ id: 'c1', name: 'send', input: {} }] }, { text: 'ok' }]),
        {
          model: 'm',
          system: 's',
          messages: [{ role: 'user', content: 'hi' }],
          tools: [tool],
          onDelta: () => {},
          ...(askApproval && { askApproval }),
        }
      )
    const asks: ChatApprovalAsk[] = []
    const asked = await chat(async ask => {
      asks.push(ask)
      return 'waiting'
    })
    expect(asks).toMatchObject([{ toolUseId: 'c1', input: { to: 'ann' }, question }])
    expect(asked.toolCalls).toMatchObject([{ result: 'waiting', isError: false }])
    expect((await chat()).toolCalls).toMatchObject([{ isError: true }])
    expect(seen).toEqual([true, undefined])
  })

  it('streams deltas and returns the final text + usage with zero tools', async () => {
    const deltas: string[] = []
    const client = new FakeChatClient([
      { text: 'Hello there, friend.', usage: { inputTokens: 3, outputTokens: 4 } },
    ])
    const result = await runStreamingChat(client, {
      model: 'm',
      system: 's',
      messages: [{ role: 'user', content: 'hi' }],
      onDelta: t => {
        deltas.push(t)
      },
    })
    expect(deltas.length).toBeGreaterThan(1)
    expect(deltas.join('')).toBe('Hello there, friend.')
    expect(result).toEqual({
      text: 'Hello there, friend.',
      toolCalls: [],
      usage: { inputTokens: 3, outputTokens: 4 },
      stopReason: 'end_turn',
    })
    expect(client.calls[0]?.tools).toBeUndefined()
  })

  it('tells what a reply used that broke half way, and nothing for one the provider refused', async () => {
    const usage = async (deltas: ChatDelta[]) => {
      const told: TokenUsage[] = []
      const client: ChatClient = {
        provider: 'anthropic',
        complete: async () => Promise.reject(new Error('unused')),
        async *stream() {
          yield* deltas
          throw new Error('broke')
        },
      }
      const run = runStreamingChat(client, {
        model: 'm',
        system: 's',
        messages: [{ role: 'user', content: 'hi' }],
        onDelta: () => {},
        onUsage: total => told.push(total),
      })
      await expect(run).rejects.toThrow('broke')
      return told
    }
    const text = { type: 'text' as const, text: 'x'.repeat(40) }
    const early = { type: 'usage' as const, usage: { inputTokens: 90, outputTokens: 1 } }
    expect(await usage([early, text])).toEqual([{ inputTokens: 90, outputTokens: 10 }])
    // A provider that says nothing until the end: the input is estimated too.
    expect(await usage([text])).toEqual([{ inputTokens: expect.any(Number), outputTokens: 10 }])
    expect(await usage([])).toEqual([])
  })

  it('runs a read tool between turns and keeps the lead-in text', async () => {
    const lookup: Tool<{ id: string }> = {
      name: 'lookup',
      egress: false,
      description: 'l',
      schema: z.object({ id: z.string() }),
      handler: async ({ id }) => `record ${id}`,
    }
    const seen: string[] = []
    const client = new FakeChatClient([
      { text: 'Let me check.', toolUses: [{ id: 'c1', name: 'lookup', input: { id: '9' } }] },
      { text: 'Record 9 is fine.' },
    ])
    const result = await runStreamingChat(client, {
      model: 'm',
      system: 's',
      messages: [{ role: 'user', content: 'check 9' }],
      tools: [lookup],
      onDelta: t => {
        seen.push(t)
      },
      onToolStart: c => {
        seen.push(`<start ${c.name}>`)
      },
      onToolEnd: c => {
        seen.push(`<end ${c.result}>`)
      },
    })
    expect(seen.join('')).toBe('Let me check.\n\n<start lookup><end record 9>Record 9 is fine.')
    expect(result.text).toBe('Let me check.\n\nRecord 9 is fine.')
    expect(result.toolCalls).toEqual([
      { id: 'c1', name: 'lookup', input: { id: '9' }, result: 'record 9', isError: false },
    ])
    expect(result.usage).toEqual({ inputTokens: 20, outputTokens: 10 })
  })

  it('ends a stopped reply at the next words, though the client goes on', async () => {
    const stop = new AbortController()
    const seen: string[] = []
    const client = new FakeChatClient([{ text: 'One two three four.' }])
    client.stream = async function* () {
      for (const text of ['One ', 'two ', 'three ']) yield { type: 'text' as const, text }
      throw new Error('read past the stop')
    }
    const result = await runStreamingChat(client, {
      model: 'm',
      system: 's',
      messages: [{ role: 'user', content: 'hi' }],
      stop: { signal: stop.signal, requested: async () => stop.signal.aborted },
      onDelta: t => {
        seen.push(t)
        if (seen.length === 2) stop.abort()
      },
    })
    expect(seen).toEqual(['One ', 'two '])
    expect(result).toMatchObject({ text: 'One two', stopReason: 'stopped' })
  })
})
