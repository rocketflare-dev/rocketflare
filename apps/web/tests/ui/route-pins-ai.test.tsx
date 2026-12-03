/**
 * Request pins for the ai area's UI callers (`/api/ai`, documents aside): `useAiConfig.ts`,
 * `useAgentModels.ts`, `usePrompts.ts` and `useAiUsage.ts`. Each case pins the request (method,
 * path and query, body, headers); none of these hooks branches on a status, so a write's failure
 * toasts and a read's does not.
 */

import {
  useAgentModels,
  useDeleteAgentModel,
  useUpsertAgentModel,
} from '@rocketflare/kit-ui/hooks/useAgentModels'
import {
  useAiConfigs,
  useAiProviders,
  useAiReadiness,
  useChatReadiness,
  useDeleteAiConfig,
  useTestAiConfig,
  useUpsertAiConfig,
} from '@rocketflare/kit-ui/hooks/useAiConfig'
import { useAiUsageSummary } from '@rocketflare/kit-ui/hooks/useAiUsage'
import { useClearPrompt, usePrompts, useUpdatePrompt } from '@rocketflare/kit-ui/hooks/usePrompts'
import { afterEach, describe, expect, vi } from 'vitest'
import { envelope, type PinCase, pinRequests } from './helpers/route-pins'

const mutate =
  (vars?: unknown) =>
  (m: unknown): void =>
    (m as { mutate: (v: unknown) => void }).mutate(vars)

const CONFIG = '33333333-3333-4333-8333-333333333333'
const KEY = 'example/agent.prompt'

describe('ai: what each hook requests', () => {
  afterEach(() => vi.useRealTimers())
  pinRequests([
    {
      name: 'useAiConfigs',
      hook: () => useAiConfigs(),
      sends: { method: 'GET', url: '/api/ai/config' },
    },
    {
      name: 'useAiProviders',
      hook: () => useAiProviders(),
      sends: { method: 'GET', url: '/api/ai/config/providers' },
    },
    {
      name: 'useAiReadiness',
      hook: () => useAiReadiness(),
      sends: { method: 'GET', url: '/api/ai/config/readiness' },
    },
    {
      name: 'useChatReadiness',
      hook: () => useChatReadiness(),
      sends: { method: 'GET', url: '/api/ai/config/readiness/chat' },
    },
    {
      name: 'useUpsertAiConfig',
      hook: () => useUpsertAiConfig(),
      run: mutate({ scope: 'chat', label: 'Main', provider: 'anthropic', model: 'm' }),
      sends: {
        method: 'POST',
        url: '/api/ai/config',
        body: { scope: 'chat', label: 'Main', provider: 'anthropic', model: 'm' },
      },
    },
    {
      name: 'useUpsertAiConfig: a failure toasts',
      hook: () => useUpsertAiConfig(),
      run: mutate({ scope: 'chat', label: 'Main' }),
      sends: { method: 'POST', url: '/api/ai/config', body: { scope: 'chat', label: 'Main' } },
      answer: () => envelope(403, 'forbidden', 'Admins only'),
      after: (_m, { toasts }) => expect(toasts).toEqual(['error: Admins only']),
    },
    {
      name: 'useDeleteAiConfig',
      hook: () => useDeleteAiConfig(),
      run: mutate(CONFIG),
      sends: { method: 'DELETE', url: `/api/ai/config/${CONFIG}` },
    },
    {
      name: 'useTestAiConfig',
      hook: () => useTestAiConfig(),
      run: mutate({ configId: CONFIG }),
      sends: { method: 'POST', url: '/api/ai/config/test', body: { configId: CONFIG } },
    },
    {
      name: 'useAgentModels',
      hook: () => useAgentModels(),
      sends: { method: 'GET', url: '/api/ai/agent-models' },
    },
    {
      name: 'useUpsertAgentModel',
      hook: () => useUpsertAgentModel(),
      run: mutate({ promptKey: KEY, model: 'm' }),
      sends: {
        method: 'PUT',
        url: `/api/ai/agent-models/${encodeURIComponent(KEY)}`,
        body: { model: 'm' },
      },
    },
    {
      name: 'useDeleteAgentModel',
      hook: () => useDeleteAgentModel(),
      run: mutate(KEY),
      sends: { method: 'DELETE', url: `/api/ai/agent-models/${encodeURIComponent(KEY)}` },
    },
    {
      name: 'usePrompts',
      hook: () => usePrompts(),
      sends: { method: 'GET', url: '/api/ai/prompts' },
    },
    {
      name: 'useUpdatePrompt',
      hook: () => useUpdatePrompt(),
      run: mutate({ key: KEY, text: 'Hi {{name}}' }),
      sends: {
        method: 'PUT',
        url: `/api/ai/prompts/${encodeURIComponent(KEY)}`,
        body: { text: 'Hi {{name}}' },
      },
    },
    {
      name: 'useClearPrompt',
      hook: () => useClearPrompt(),
      run: mutate(KEY),
      sends: { method: 'DELETE', url: `/api/ai/prompts/${encodeURIComponent(KEY)}` },
    },
    {
      name: 'useAiUsageSummary: the window ends now',
      hook: () => {
        vi.setSystemTime(new Date('2026-03-31T12:00:00.000Z'))
        return useAiUsageSummary(30)
      },
      sends: {
        method: 'GET',
        url: '/api/ai/usage/summary?from=2026-03-01T12%3A00%3A00.000Z&to=2026-03-31T12%3A00%3A00.000Z',
      },
    },
  ] as PinCase<unknown>[])
})
