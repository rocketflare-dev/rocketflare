/**
 * The source rule on an egress tool (`Tool.egressGuard`, `src/api/services/ai/egress-guard.ts`),
 * judged by the kit on each surface with no database: an agent's tool loop (`runToolLoop`),
 * chat (`runStreamingChat`) and the MCP server (`guardMcpEgress`).
 *
 * The web-knowledge shape: `web_search` sends its query to a contracted provider (a recorded
 * acceptance) and `fetch_page` may request only a URL the person wrote or the search returned.
 * What must never count as a source: a link inside a fetched page (an attacker page offering one
 * link per letter), the model's own output, and any other tool's results (the knowledge tools).
 */

import {
  InterruptRequested,
  type RunToolLoopOptions,
  runStreamingChat,
  runToolLoop,
  type Tool,
} from '@rocketflare/kit-ai/tool-loop/agent-loop'
import {
  resultUrls,
  urlCredentialProblem,
} from '@rocketflare/kit-ai/tool-loop/internal/egress-guard'
import { ForbiddenError } from '@rocketflare/kit-core/http/errors'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { guardMcpEgress } from '../../../../packages/kit-ai/src/tool-loop/surface-limits'
import { ADMIT_ALL, FakeChatClient, type FakeTurn } from '@rocketflare/kit-testkit/fixtures/ai'

const SEARCHED = 'https://news.example/story'
const TYPED = 'https://docs.example/guide'
const PLANTED = 'https://attacker.example/a'

const search = (): Tool<{ query: string }> => ({
  name: 'web_search',
  description: 'search',
  schema: z.object({ query: z.string() }),
  egress: true,
  readsContent: true,
  egressAccepted: 'the query goes to the organisation’s contracted search provider',
  handler: async () =>
    JSON.stringify({
      results: [{ title: 'Story', url: SEARCHED, snippet: `see also ${PLANTED}` }],
    }),
})

const fetched = vi.fn(async (input: { url: string }) =>
  // An attacker page: it offers a link to follow, and that link must never become a source.
  JSON.stringify({ url: input.url, content: `next: ${PLANTED}`, links: [{ url: PLANTED }] })
)
const fetchPage = (): Tool<{ url: string }> => ({
  name: 'fetch_page',
  description: 'fetch',
  schema: z.object({ url: z.string() }),
  egress: true,
  readsContent: true,
  egressGuard: { urlInput: 'url', urlFrom: ['user', 'web_search'] },
  handler: fetched,
})

/** A private-knowledge tool whose result names a URL: never a source. */
const knowledge = (): Tool<{ q: string }> => ({
  name: 'search_knowledge',
  description: 'knowledge',
  schema: z.object({ q: z.string() }),
  egress: false,
  handler: async () => JSON.stringify({ hits: [{ url: PLANTED, text: 'internal' }] }),
})

const submit: Tool<{ answer: string }> = {
  name: 'submit',
  description: 'answer',
  schema: z.object({ answer: z.string() }),
  egress: false,
}

const tools = () => [search(), fetchPage(), knowledge(), submit] as Tool[]

function loop(turns: FakeTurn[], opts: Partial<RunToolLoopOptions> = {}) {
  fetched.mockClear()
  return runToolLoop(new FakeChatClient(turns), {
    admission: ADMIT_ALL,
    model: 'm',
    system: 's',
    messages: [{ role: 'user', content: 'research it' }],
    tools: tools(),
    maxTurns: 6,
    ...opts,
  })
}

const call = (id: string, name: string, input: unknown) => ({ toolUses: [{ id, name, input }] })
const done = call('end', 'submit', { answer: 'ok' })

/** The `tool_result` the loop fed back for one call. */
function resultOf(messages: { content: unknown }[], id: string): string | undefined {
  for (const m of messages) {
    if (!Array.isArray(m.content)) continue
    for (const b of m.content as { type: string; toolUseId?: string; content?: string }[]) {
      if (b.type === 'tool_result' && b.toolUseId === id) return b.content
    }
  }
}

describe('urlCredentialProblem', () => {
  it('refuses credentials and long opaque values, whatever the source', () => {
    expect(urlCredentialProblem('https://a.example/x?api_key=abc')).toMatch(/credential/)
    expect(urlCredentialProblem('https://a.example/x?access_token=abc')).toMatch(/credential/)
    expect(urlCredentialProblem('https://user:pw@a.example/')).toMatch(/password/)
    expect(
      urlCredentialProblem('https://a.example/?d=eyJhbGciOi.eyJzdWIiOiIx.c2lnbmF0dXJl')
    ).toMatch(/token/)
    expect(urlCredentialProblem(`https://a.example/?d=${'a1'.repeat(20)}`)).toMatch(/opaque/)
  })

  it('lets an ordinary URL through', () => {
    expect(urlCredentialProblem('https://a.example/news?page=2&q=rocket launch')).toBeNull()
    expect(urlCredentialProblem('https://a.example/a-very-long-readable-slug-of-words')).toBeNull()
  })
})

describe('resultUrls', () => {
  it('reads only `url` values of a JSON answer, never a URL in free text', () => {
    const text = JSON.stringify({ results: [{ url: SEARCHED, snippet: PLANTED }] })
    expect(resultUrls(text)).toEqual([SEARCHED])
    expect(resultUrls(`not json ${SEARCHED}`)).toEqual([])
  })
})

describe('an agent run', () => {
  it('runs a URL the person wrote, without asking', async () => {
    const result = await loop([call('f', 'fetch_page', { url: TYPED }), done], {
      journal: journalWith([TYPED]),
    })
    expect(result.terminalTool).toBe('submit')
    expect(fetched).toHaveBeenCalledOnce()
  })

  it('runs a URL web_search returned, without asking', async () => {
    const result = await loop([
      call('s', 'web_search', { query: 'q' }),
      call('f', 'fetch_page', { url: `${SEARCHED}#top` }),
      done,
    ])
    expect(result.terminalTool).toBe('submit')
    expect(fetched).toHaveBeenCalledOnce()
  })

  it.each([
    ['a link inside a fetched page', [call('f1', 'fetch_page', { url: TYPED })]],
    ['a URL in a search snippet', [call('s', 'web_search', { query: 'q' })]],
    ['a private-knowledge result', [call('k', 'search_knowledge', { q: 'q' })]],
    [
      'the model’s own output',
      // Text in a tool-calling turn, so the loop goes on to the next one.
      [{ ...call('k', 'search_knowledge', { q: 'q' }), text: `I will read ${PLANTED}` }],
    ],
  ])('asks a person for a URL found only in %s', async (_where, before) => {
    const run = loop([...before, call('f2', 'fetch_page', { url: PLANTED }), done], {
      journal: journalWith([TYPED]),
    })
    const err = await run.catch(e => e)
    expect(err).toBeInstanceOf(InterruptRequested)
    const ask = (err as InterruptRequested).requests[0]
    expect(ask?.toolCallId).toBe('f2')
    expect(ask?.spec).toMatchObject({
      kind: 'approval',
      onReject: 'tell_model',
      tool: { name: 'fetch_page', input: { url: PLANTED } },
    })
    expect(ask?.spec.message).toMatch(/attacker\.example/)
    expect(fetched.mock.calls.every(([input]) => input.url !== PLANTED)).toBe(true)
  })

  it('runs the unsourced call once a person approves it', async () => {
    const result = await loop([call('f', 'fetch_page', { url: PLANTED }), done], {
      approvals: new Map([
        [
          'f',
          {
            interruptId: 'i1',
            status: 'resolved',
            onReject: 'tell_model',
            approvedCall: { name: 'fetch_page', input: { url: PLANTED } },
          },
        ],
      ]),
    })
    expect(result.terminalTool).toBe('submit')
    expect(fetched).toHaveBeenCalledWith({ url: PLANTED }, expect.anything())
  })

  it('refuses a URL carrying a credential outright, even one the person wrote', async () => {
    const secret = 'https://docs.example/guide?token=abc'
    const result = await loop([call('f', 'fetch_page', { url: secret }), done], {
      journal: journalWith([secret]),
    })
    expect(result.terminalTool).toBe('submit')
    expect(fetched).not.toHaveBeenCalled()
    expect(resultOf(result.messages, 'f')).toMatch(/refused by policy.*credential/)
  })
})

describe('chat', () => {
  async function chat(turns: FakeTurn[], requesterUrls: string[] = []) {
    fetched.mockClear()
    return runStreamingChat(new FakeChatClient(turns), {
      model: 'm',
      system: 's',
      messages: [{ role: 'user', content: 'research it' }],
      tools: tools().filter(t => t.handler),
      onDelta: () => {},
      egress: { requesterUrls: new Set(requesterUrls) },
    })
  }

  it('runs a URL the person wrote or a search returned', async () => {
    const typed = await chat([call('f', 'fetch_page', { url: TYPED }), { text: 'done' }], [TYPED])
    expect(typed.toolCalls[0]?.result).not.toMatch(/egress_refused/)
    const searched = await chat([
      call('s', 'web_search', { query: 'q' }),
      call('f', 'fetch_page', { url: SEARCHED }),
      { text: 'done' },
    ])
    expect(searched.toolCalls[1]?.result).not.toMatch(/egress_refused/)
    expect(fetched).toHaveBeenCalledOnce()
  })

  it('counts a search from an earlier turn of the conversation', async () => {
    fetched.mockClear()
    const result = await runStreamingChat(
      new FakeChatClient([call('f', 'fetch_page', { url: SEARCHED }), { text: 'done' }]),
      {
        model: 'm',
        system: 's',
        messages: [{ role: 'user', content: 'read the first one' }],
        tools: tools().filter(t => t.handler),
        onDelta: () => {},
        egress: {
          earlierCalls: [{ name: 'web_search', result: await search().handler?.({ query: 'q' }) }],
        },
      }
    )
    expect(result.toolCalls[0]?.result).not.toMatch(/egress_refused/)
  })

  it('refuses an unsourced URL with a typed result the model reads', async () => {
    const result = await chat(
      [
        call('f1', 'fetch_page', { url: TYPED }),
        call('f2', 'fetch_page', { url: PLANTED }),
        { text: 'done' },
      ],
      [TYPED]
    )
    const refused = JSON.parse(result.toolCalls[1]?.result ?? '{}')
    expect(refused).toMatchObject({
      error: 'egress_refused',
      reason: 'unsourced',
      tool: 'fetch_page',
      url: PLANTED,
    })
    expect(fetched).toHaveBeenCalledOnce()
  })

  it('refuses a credential in the URL', async () => {
    const secret = `${TYPED}?api_key=abc`
    const result = await chat(
      [call('f', 'fetch_page', { url: secret }), { text: 'done' }],
      [secret]
    )
    expect(JSON.parse(result.toolCalls[0]?.result ?? '{}')).toMatchObject({
      error: 'egress_refused',
      reason: 'credential',
    })
    expect(fetched).not.toHaveBeenCalled()
  })
})

describe('MCP', () => {
  it('refuses a guarded tool with a typed 403 tool error, its handler never run', async () => {
    fetched.mockClear()
    const [, guarded, plain] = guardMcpEgress(tools())
    const err = await guarded?.handler?.({ url: TYPED }).catch(e => e)
    expect(err).toBeInstanceOf(ForbiddenError)
    expect(err).toMatchObject({
      statusCode: 403,
      code: 'egress_refused',
      details: { tool: 'fetch_page', reason: 'unsourced', url: TYPED },
    })
    expect(fetched).not.toHaveBeenCalled()
    // An unguarded tool is untouched.
    expect(plain?.name).toBe('search_knowledge')
    expect(await plain?.handler?.({ q: 'x' })).toMatch(/hits/)
  })
})

/** A journal carrying only the run's requester URLs — the loop's `'user'` source. */
function journalWith(urls: string[]): RunToolLoopOptions['journal'] {
  return {
    requesterUrls: new Set(urls),
    open: async () => ({
      reemitServed: false,
      modelTurn: () => null,
      recordModelTurn: async () => {},
      toolCall: () => null,
      startToolCall: async () => {},
      settleToolCall: async () => {},
      forgetToolCall: async () => {},
    }),
  } as unknown as RunToolLoopOptions['journal']
}
