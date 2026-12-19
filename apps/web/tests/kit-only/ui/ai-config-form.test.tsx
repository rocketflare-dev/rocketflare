/**
 * The AI provider form's rules beyond `ai-settings.test.tsx`: an edit keeps the stored key unless
 * the provider or the endpoint changes, extended thinking needs a budget, switching provider resets
 * the vendor-specific fields, and Test connection sends the inline candidate or the saved row.
 */
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import AiSettings from '@/ui/pages/settings/AI'
import {
  IDS,
  makeSession,
  type RouteTable,
  renderWithProviders,
  requestBody,
  stubFetch,
} from '../../ui/helpers/renderWithProviders'

const now = '2025-06-01T00:00:00Z'
const CONFIG_ID = '77777777-7777-4777-8777-777777777777'

const PROVIDERS = [
  {
    id: 'anthropic',
    name: 'Anthropic',
    scopes: ['chat'],
    needsApiKey: true,
    needsBaseUrl: false,
    supportsThinking: true,
    supportsServiceTier: true,
    defaultModel: 'claude-haiku-5-5',
    presets: [],
    suggestedModels: { chat: ['claude-haiku-5-5', 'claude-sonnet-5-5'], embeddings: [] },
  },
  {
    id: 'anthropic_compatible',
    name: 'Anthropic-compatible',
    scopes: ['chat'],
    needsApiKey: true,
    needsBaseUrl: true,
    supportsThinking: true,
    supportsServiceTier: true,
    defaultModel: 'accounts/fireworks/models/kimi-k3',
    presets: [],
    suggestedModels: { chat: [], embeddings: [] },
  },
]
const NONE = { ready: false, source: 'none' }

const stored = {
  id: CONFIG_ID,
  tenantId: IDS.tenant,
  scope: 'chat',
  provider: 'anthropic',
  label: 'Prod',
  baseUrl: null,
  model: 'claude-haiku-4-5',
  isDefault: true,
  hasCredential: true,
  thinking: { enabled: false },
  serviceTier: null,
  createdAt: now,
  updatedAt: now,
}
const compatible = {
  ...stored,
  provider: 'anthropic_compatible',
  label: 'Fireworks',
  baseUrl: 'https://api.fireworks.ai/inference',
  model: 'accounts/fireworks/models/kimi',
}

function mount(items: object[], routes: RouteTable = {}) {
  const fetchMock = stubFetch({
    '/api/ai/config/providers': { items: PROVIDERS, defaultMaxOutputTokens: 16_384 },
    '/api/ai/config/readiness': { chat: NONE, embeddings: NONE, decisions: NONE, rerank: NONE },
    '/api/ai/config': { items },
    'POST /api/ai/config': (init: RequestInit | undefined) => ({
      ...stored,
      ...(JSON.parse(String(init?.body)) as object),
    }),
    'POST /api/ai/config/test': { ok: true, latencyMs: 9, model: 'm', provider: 'anthropic' },
    ...routes,
  })
  renderWithProviders(<AiSettings />, { session: makeSession() })
  return fetchMock
}

const form = () => document.getElementById('ai-config-form') as HTMLFormElement
const edit = async (label: string) =>
  fireEvent.click(await screen.findByRole('button', { name: `Edit ${label}` }))

describe('the AI provider form', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('an unchanged edit keeps the stored key and sends no apiKey', async () => {
    const fetchMock = mount([stored])
    await edit('Prod')
    expect(screen.getByLabelText(/API key/)).toHaveAttribute('placeholder', '••••••••')
    expect(screen.getByText('(leave blank to keep)')).toBeInTheDocument()
    expect(screen.getByLabelText('Label')).toHaveAttribute('readonly')
    fireEvent.submit(form())
    await waitFor(() =>
      expect(requestBody(fetchMock, 'POST /api/ai/config')).toEqual({
        scope: 'chat',
        label: 'Prod',
        provider: 'anthropic',
        model: 'claude-haiku-4-5',
        isDefault: true,
        thinking: { enabled: false },
        serviceTier: '',
      })
    )
  })

  it('switching provider on an edit resets the vendor fields and asks for a new key', async () => {
    const fetchMock = mount([stored])
    await edit('Prod')
    fireEvent.change(screen.getByLabelText(/API key/), { target: { value: 'typed' } })
    fireEvent.change(screen.getByLabelText('Provider'), {
      target: { value: 'anthropic_compatible' },
    })
    expect(screen.getByLabelText('Model')).toHaveValue('accounts/fireworks/models/kimi-k3')
    expect(screen.getByLabelText('Base URL')).toHaveValue('')
    fireEvent.change(screen.getByLabelText(/API key/), { target: { value: '' } })
    fireEvent.change(screen.getByLabelText('Base URL'), {
      target: { value: 'https://api.example.test' },
    })
    fireEvent.submit(form())
    expect(
      await screen.findByText(
        'The stored key belongs to anthropic; enter one for Anthropic-compatible'
      )
    ).toBeInTheDocument()
    expect(requestBody(fetchMock, 'POST /api/ai/config')).toBeUndefined()
  })

  it('a changed endpoint on an edit asks for the key again', async () => {
    const fetchMock = mount([compatible])
    await edit('Fireworks')
    fireEvent.change(screen.getByLabelText('Base URL'), {
      target: { value: 'https://api.elsewhere.test' },
    })
    fireEvent.submit(form())
    expect(
      await screen.findByText(
        'The stored key was entered for another base URL; enter it again for this one'
      )
    ).toBeInTheDocument()
    expect(requestBody(fetchMock, 'POST /api/ai/config')).toBeUndefined()
  })

  it('extended thinking without a budget is refused; with one it is sent', async () => {
    const fetchMock = mount([stored])
    await edit('Prod')
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Extended thinking' }))
    fireEvent.submit(form())
    expect(
      await screen.findByText('Enter a token budget for extended thinking')
    ).toBeInTheDocument()
    expect(requestBody(fetchMock, 'POST /api/ai/config')).toBeUndefined()
    fireEvent.change(screen.getByLabelText('Thinking budget in tokens'), {
      target: { value: '2048' },
    })
    fireEvent.submit(form())
    await waitFor(() =>
      expect(requestBody(fetchMock, 'POST /api/ai/config')).toMatchObject({
        thinking: { enabled: true, budgetTokens: 2048 },
      })
    )
  })

  it('thinking on a model that takes no budget saves without one', async () => {
    const fetchMock = mount([{ ...stored, model: 'claude-sonnet-5-5' }])
    await edit('Prod')
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Thinking' }))
    fireEvent.submit(form())
    await waitFor(() =>
      expect(requestBody(fetchMock, 'POST /api/ai/config')).toMatchObject({
        thinking: { enabled: true },
      })
    )
  })

  it('Test connection sends the saved row while the key is kept, the typed candidate once one is typed', async () => {
    const fetchMock = mount([stored])
    await edit('Prod')
    const button = screen.getByRole('button', { name: 'Test connection' })
    fireEvent.click(button)
    await waitFor(() =>
      expect(requestBody(fetchMock, 'POST /api/ai/config/test')).toEqual({ configId: CONFIG_ID })
    )
    expect(await screen.findByText('Connected')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText(/API key/), { target: { value: 'sk-new' } })
    fireEvent.click(button)
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/api/ai/config/test'))
      ).toHaveLength(2)
    )
    const last = fetchMock.mock.calls
      .filter(([url]) => String(url).endsWith('/api/ai/config/test'))
      .at(-1)
    expect(JSON.parse(String(last?.[1]?.body))).toEqual({
      scope: 'chat',
      provider: 'anthropic',
      model: 'claude-haiku-4-5',
      apiKey: 'sk-new',
    })
  })

  it('a new provider with no key and no model cannot be tested', async () => {
    mount([])
    fireEvent.click(await screen.findByRole('button', { name: 'Add chat provider' }))
    expect(screen.getByRole('button', { name: 'Test connection' })).toBeDisabled()
  })
})
