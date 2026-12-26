/** Which MCP questions the app can put to a person, read from the protocol's own shapes. */
import { describe, expect, it } from 'vitest'
import { answerParams, readable, readQuestion } from '../../src/client/mcp-elicitation'

const ask = (params: Record<string, unknown>, over: Record<string, unknown> = {}) =>
  readQuestion(
    {
      resultType: 'input_required',
      requestState: 'S',
      inputRequests: { k: { method: 'elicitation/create', params } },
      ...over,
    },
    'Acme'
  )
const field = (schema: Record<string, unknown>) => ({
  mode: 'form',
  message: 'Do it?',
  requestedSchema: { type: 'object', properties: { f: schema } },
})

describe('a server’s question', () => {
  it('takes a titled choice, and the value that means no as the way to decline', () => {
    const question = ask(
      field({
        type: 'string',
        oneOf: [
          { const: 'yes', title: 'Go on' },
          { const: 'no', title: 'Leave it' },
        ],
      })
    )
    expect(question?.shown).toEqual({
      title: 'Acme asks you to confirm',
      text: 'Do it?',
      choices: [{ value: 'yes', label: 'Go on' }],
      declineLabel: 'Leave it',
    })
    expect(answerParams(question?.resume, 'yes')).toEqual({
      requestState: 'S',
      inputResponses: { k: { action: 'accept', content: { f: 'yes' } } },
    })
  })

  it.each([
    [
      '**Chat**  \nYou, [ann@example.com](https://contacts.example.com/ann@example.com)\u200b\\*\n\n\\*Calendar not visible',
      'Chat\nYou, ann@example.com*\n\n*Calendar not visible',
    ],
    ['[Chat](https://calendar.example.com/event?eid=abc) moved', 'Chat moved'],
    [`see https://a.example.com/${'x'.repeat(50)} now`, 'see a.example.com/… now'],
    ['see https://a.example.com/x', 'see https://a.example.com/x'],
    ['## Plan\n- *one*\n- `two`', 'Plan\n• one\n• two'],
    [
      'use create_event, 2 * 3 * 4, \\*\\*not bold\\*\\*',
      'use create_event, 2 * 3 * 4, **not bold**',
    ],
    ['a\u202eb', 'a\ufffdb'],
  ])('reads %j as plain text', (markdown, text) => expect(readable(markdown)).toBe(text))

  it('takes a form with no field as yes or no', () => {
    const question = ask({ message: 'Do it?' }, { requestState: undefined })
    expect(question?.shown.choices).toEqual([{ value: 'accept', label: 'Allow' }])
    expect(answerParams(question?.resume, 'accept')).toEqual({
      inputResponses: { k: { action: 'accept', content: {} } },
    })
  })

  it('does not take a value that only starts like a no for one', () => {
    const question = ask(field({ type: 'string', enum: ['notify', 'cancel'] }))
    expect(question?.shown.choices).toEqual([{ value: 'notify', label: 'notify' }])
    expect(question?.shown.declineLabel).toBe('cancel')
  })

  it.each([
    ['free text', ask(field({ type: 'string' }))],
    ['a web page to open', ask({ mode: 'url', message: 'Go', url: 'https://x.example.com' })],
    ['no choice but no', ask(field({ type: 'string', enum: ['DENY_ONCE'] }))],
    ['a message too long to show whole', ask({ message: 'x'.repeat(4_001) })],
    ['two questions', ask({ message: 'a' }, { inputRequests: { a: {}, b: {} } })],
    ['no question', ask({}, { inputRequests: undefined })],
  ])('refuses %s', (_what, question) => expect(question).toBeNull())
})
