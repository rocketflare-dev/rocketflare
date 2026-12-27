/** What `defineIntegration` refuses of environments, a settings form and a key that follows one. */
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import {
  apiKeyAuth,
  defineIntegration,
  type IntegrationDefinition,
  IntegrationDefinitionError,
  oauth2Auth,
} from '../../src/define'

const base = { id: 'thing', title: 'Thing', description: 'A thing.', ownership: 'org' } as const
const problems = (def: Partial<IntegrationDefinition>): string => {
  try {
    defineIntegration({ hosts: [], auth: [], ...base, ...def } as IntegrationDefinition)
    return ''
  } catch (error) {
    if (error instanceof IntegrationDefinitionError) return error.problems.join('\n')
    throw error
  }
}

const place = (host: string, over: object = {}) => ({
  baseUrl: `https://${host}`,
  hosts: [host],
  oauth: { authorizeUrl: `https://${host}/a`, tokenUrl: `https://${host}/t` },
  ...over,
})
const signIn = oauth2Auth({ scopes: [], pkce: true, flows: ['auth_code'] })
const environments = (options: Record<string, ReturnType<typeof place>>, over: object = {}) =>
  problems({
    auth: [signIn],
    environments: { configKey: 'THING_ENVIRONMENT', options },
    ...over,
  })

describe('environments', () => {
  it('two with their own hosts are sound', () => {
    expect(environments({ sandbox: place('s.example.com'), live: place('l.example.com') })).toBe('')
  })
  it('never share a host, with each other or with hosts', () => {
    expect(environments({ a: place('x.example.com'), b: place('x.example.com') })).toMatch(
      /also in environment "a"/
    )
    expect(environments({ a: place('x.example.com') }, { hosts: ['x.example.com'] })).toMatch(
      /also in hosts/
    )
  })
  it('each is checked as the declaration it stands for', () => {
    const elsewhere = { authorizeUrl: 'https://s.example.com/a', tokenUrl: 'https://o.example.com' }
    expect(
      environments({ a: place('s.example.com', { oauth: elsewhere }), b: place('l.example.com') })
    ).toMatch(/in "a": oauth2Auth tokenUrl host "o.example.com" is not in hosts/)
    expect(environments({ a: place('s.example.com', { oauth: undefined }) })).toMatch(
      /in "a": oauth2Auth needs authorizeUrl/
    )
    expect(
      environments({ a: place('s.example.com', { baseUrl: 'http://s.example.com' }) })
    ).toMatch(/baseUrl is not an https address/)
  })
})

describe('a key that follows a setting', () => {
  const key = (values: Record<string, { hosts: string[] }>) =>
    apiKeyAuth({
      fields: [{ name: 'k', label: 'Key', secret: true }],
      place: 'bearer',
      follows: { setting: 'provider', values },
    })
  const field = (...values: string[]) => ({
    kind: 'choice' as const,
    name: 'provider',
    label: 'Provider',
    options: values.map(value => ({ value, label: value })),
  })
  const settings = z.object({ provider: z.enum(['a', 'b']).optional() })
  const both = { a: { hosts: ['a.example.com'] }, b: { hosts: ['b.example.com'] } }

  it('names hosts for every option and no other', () => {
    expect(problems({ auth: [key(both)], settings, settingsForm: [field('a', 'b')] })).toBe('')
    expect(
      problems({ auth: [key({ a: both.a })], settings, settingsForm: [field('a', 'b')] })
    ).toMatch(/option "b" names no hosts/)
    expect(problems({ auth: [key(both)], settings, settingsForm: [field('a')] })).toMatch(
      /has no option "b"/
    )
    expect(problems({ auth: [key(both)], settings })).toMatch(/not a choice on settingsForm/)
    expect(
      problems({
        auth: [key({ ...both, b: { hosts: [] } })],
        settings,
        settingsForm: [field('a', 'b')],
      })
    ).toMatch(/in "b": hosts is empty/)
  })
  it('is the only way to connect', () => {
    expect(
      problems({ auth: [key(both), signIn], settings, settingsForm: [field('a', 'b')] })
    ).toMatch(/declare no other auth/)
  })
})

describe('a settings form', () => {
  const auth = [
    apiKeyAuth({ fields: [{ name: 'k', label: 'Key', secret: true }], place: 'bearer' }),
  ]
  const form = (settings: z.ZodType | undefined, value = 'a') =>
    problems({
      auth,
      hosts: ['x.example.com'],
      ...(settings && { settings }),
      settingsForm: [
        { kind: 'choice', name: 'size', label: 'Size', options: [{ value, label: value }] },
      ],
    })
  it('shows only what the schema takes', () => {
    const schema = z.object({ size: z.enum(['a']) })
    expect(form(schema)).toBe('')
    expect(form(undefined)).toMatch(/settingsForm needs settings/)
    expect(form(z.object({ other: z.string() }))).toMatch(/"size" is not in the settings schema/)
    expect(form(schema, 'z')).toMatch(/option "z" is refused/)
  })
})
