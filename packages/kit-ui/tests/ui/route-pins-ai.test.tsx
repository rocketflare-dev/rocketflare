/**
 * Request pin for the ai area's UI callers (`/api/ai`, documents aside): a write's failure toasts.
 * The settings pages' tests check what each hook requests.
 */

import { describe, expect } from 'vitest'
import { useUpsertAiConfig } from '../../src/hooks/useAiConfig'
import { envelope, type PinCase, pinRequests } from './helpers/route-pins'

const mutate =
  (vars?: unknown) =>
  (m: unknown): void =>
    (m as { mutate: (v: unknown) => void }).mutate(vars)

describe('ai: what each hook requests', () => {
  pinRequests([
    {
      name: 'useUpsertAiConfig: a failure toasts',
      hook: () => useUpsertAiConfig(),
      run: mutate({ scope: 'chat', label: 'Main' }),
      sends: { method: 'POST', url: '/api/ai/config', body: { scope: 'chat', label: 'Main' } },
      answer: () => envelope(403, 'forbidden', 'Admins only'),
      after: (_m, { toasts }) => expect(toasts).toEqual(['error: Admins only']),
    },
  ] as PinCase<unknown>[])
})
