/**
 * Settings → AI tool connections (remote MCP servers) and My connections: each connection is one
 * item in the Integrations group with the integration card's design (one status, Test connection
 * answering inline, Connect or Reconnect for its sign-in, Turn off, Remove) under a header of the
 * service's logo, its name and its host; an admin adds one with a short form, gives each tool one
 * choice (Always allow, Needs approval or Off; a group at once, a write let run without asking only
 * once confirmed), and sets the organisation's rule (Off; On, every tool asks first; On). A member
 * links their own account. Who sees what follows the role matrix on the reserved `mcp` integration,
 * never a role name. The tests are robust to an installed plugin adding its own tabs: they look an
 * item up by name inside the Integrations group, and one renders the page with such a tab.
 */

import { packRules } from '@casl/ability/extra'
import type { AnyUiPlugin } from '@rocketflare/kit-sdk/plugin-types'
import { roleThatCan, roleThatCannot, roleWhere } from '@rocketflare/kit-testkit/fixtures/roles'
import { instanceOf } from '@rocketflare/kit-ui/components/permissions/AbilityContext'
import { SHARE_ACCOUNT_LABEL, shareAccountWarning } from '@rocketflare/kit-ui/display/integrations'
import {
  ASKS_ANYWAY_WORDS,
  addressProblemWords,
  allowWritesWords,
  BACK_TO_ORGANISATION_LABEL,
  backToOrganisationWords,
  EFFECT_LABELS,
  LOCKED_BY_ORGANISATION_WORDS,
  MCP_ADD_LABEL,
  MCP_APPROVAL_CHOICES,
  MCP_AUTH_CHOICES,
  MCP_KIND_LABEL,
  MCP_OWNERSHIP_CHOICES,
  MCP_POLICY_CHOICES,
  MCP_POLICY_NOTE,
  MCP_TITLE,
  MCP_TOOL_GROUPS,
  MCP_TOOLS_CACHE_CHOICES,
  MCP_TOOLS_CACHE_LABEL,
  MIXED_LABEL,
  nameHelp,
  nameProblemWords,
  notAllowedSentence,
  offeredSentence,
  ownChoiceWords,
  policyOffHint,
  policyOverrideNote,
  TOOL_PROBLEM_WORDS,
} from '@rocketflare/kit-ui/display/mcp'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MY_CONNECTIONS_PATH } from '@/ui/pages/integrations-guards'
import MyConnections from '@/ui/pages/MyConnections'
import SettingsLayout from '@/ui/pages/settings/SettingsLayout'
import {
  IDS,
  makeSession,
  makeTenant,
  renderWithProviders,
  requestBody,
  rulesFor,
  stubFetch,
} from '../../ui/helpers/renderWithProviders'

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const NOW = '2026-12-22T08:00:00Z'
/** A logo as the app keeps it: a `data:` URL, never the vendor's address. */
const LOGO = 'data:image/png;base64,iVBORw0KGgo='

const server = (n: number, over: Record<string, unknown> = {}) => ({
  id: ID(n),
  slug: 'tracker',
  title: 'Acme tracker',
  // The service's own address: its host is shown in the header, so it is no word of ours.
  url: 'https://tools.acme.example/mcp',
  auth: { kind: 'oauth2' },
  ownership: 'org',
  logo: null,
  toolsFetchedAt: NOW,
  toolCount: 3,
  exposedToolCount: 1,
  createdAt: NOW,
  updatedAt: NOW,
  createdByUserId: null,
  updatedByUserId: null,
  ...over,
})

const connection = (n: number, serverId: string, over: Record<string, unknown> = {}) => ({
  id: ID(n),
  integrationId: 'mcp',
  installationId: ID(900),
  ownerType: 'org',
  ownerUserId: null,
  label: 'Acme tracker',
  externalAccountId: null,
  mcpServerId: serverId,
  state: 'healthy',
  scopes: [],
  lastProblem: null,
  healthCheckedAt: NOW,
  lastUsedAt: null,
  credentialExpiresAt: null,
  createdAt: NOW,
  createdByUserId: null,
  ...over,
})

const wikiInstallation = (baseUrl: string | null) => ({
  id: ID(900),
  integrationId: 'wiki',
  enabled: true,
  appMode: 'operator',
  hasOwnAppSecret: false,
  ownAppClientId: null,
  ownAppSecretExpiresAt: null,
  externalTenantId: null,
  baseUrl,
  policy: { allowUserConnections: true, extraScopes: [] },
  settings: {},
  createdAt: NOW,
  updatedAt: NOW,
  updatedByUserId: null,
})

const tool = (name: string, over: Record<string, unknown> = {}) => ({
  name,
  title: null,
  description: `Does ${name} for you.`,
  inputSchema: { type: 'object' },
  readOnlyHint: true,
  approval: 'allow',
  sideEffects: null,
  effectiveSideEffects: 'read',
  agentName: `tracker_${name}`,
  problem: null,
  ...over,
})

/** The mutable world one test runs against: what the stubbed routes answer, and what they were sent. */
function world(
  init: {
    servers?: ReturnType<typeof server>[]
    connections?: ReturnType<typeof connection>[]
    policy?: 'off' | 'trusted_only' | 'any'
    tools?: ReturnType<typeof tool>[]
    overview?: unknown[]
  } = {}
) {
  const state = {
    servers: init.servers ?? [server(1)],
    connections: init.connections ?? [connection(11, ID(1))],
    policy: init.policy ?? 'any',
    toolsCacheMinutes: 60,
    tools: init.tools ?? [
      tool('search', { title: 'Search issues' }),
      tool('list_projects', { title: 'List projects', approval: 'off' }),
      tool('create_issue', {
        readOnlyHint: false,
        approval: 'ask',
        effectiveSideEffects: 'write',
        description: 'Opens a new issue.',
      }),
      tool('close_issue', {
        readOnlyHint: false,
        approval: 'ask',
        effectiveSideEffects: 'write',
        description: 'Closes an issue.',
      }),
      tool('broken', { problem: 'name_clash', agentName: null, description: 'Looks twice.' }),
    ],
    overview: init.overview ?? [],
  }
  const body = (init: RequestInit | undefined) => JSON.parse(String(init?.body ?? '{}'))
  const toolsAnswer = () => ({
    server: state.servers[0],
    fetchedAt: NOW,
    tools: state.tools,
    missing: [],
  })
  const routes: Record<string, unknown> = {
    '/api/integrations': () => ({ items: state.overview }),
    '/api/integrations/mcp/servers': () => ({ items: state.servers }),
    '/api/integrations/mcp/policy': () => ({
      mcpServers: state.policy,
      toolsCacheMinutes: state.toolsCacheMinutes,
      updatedAt: null,
      updatedByUserId: null,
    }),
    '/api/integrations/connections': () => ({
      items: state.connections,
      pagination: { page: 1, pageSize: 200, total: state.connections.length, totalPages: 1 },
    }),
    'PUT /api/integrations/mcp/policy': (init: RequestInit | undefined) => {
      state.policy = body(init).mcpServers ?? state.policy
      state.toolsCacheMinutes = body(init).toolsCacheMinutes ?? state.toolsCacheMinutes
      const { policy: mcpServers, toolsCacheMinutes } = state
      return { mcpServers, toolsCacheMinutes, updatedAt: NOW, updatedByUserId: null }
    },
    'POST /api/integrations/mcp/servers': (init: RequestInit | undefined) => {
      const added = server(2, {
        ...body(init),
        toolsFetchedAt: null,
        toolCount: 0,
        exposedToolCount: 0,
      })
      state.servers = [...state.servers, added]
      return added
    },
  }
  for (const s of [ID(1), ID(2)]) {
    routes[`/api/integrations/mcp/servers/${s}/tools`] = toolsAnswer
    routes[`PUT /api/integrations/mcp/servers/${s}/tools`] = (init: RequestInit | undefined) => {
      for (const change of body(init).tools) {
        state.tools = state.tools.map(t =>
          t.name === change.name
            ? {
                ...t,
                approval: change.approval ?? t.approval,
                sideEffects: change.sideEffects === undefined ? t.sideEffects : change.sideEffects,
                effectiveSideEffects:
                  (change.sideEffects === undefined ? t.sideEffects : change.sideEffects) ??
                  (t.readOnlyHint ? 'read' : 'write'),
              }
            : t
        )
      }
      return toolsAnswer()
    }
    routes[`POST /api/integrations/mcp/servers/${s}/tools/refresh`] = () => toolsAnswer()
    routes[`PATCH /api/integrations/mcp/servers/${s}`] = (init: RequestInit | undefined) => {
      const change = body(init)
      state.servers = state.servers.map(x => (x.id === s ? { ...x, ...change } : x))
      return state.servers.find(x => x.id === s)
    }
    routes[`DELETE /api/integrations/mcp/servers/${s}`] = () => {
      state.servers = state.servers.filter(x => x.id !== s)
      return undefined
    }
  }
  return { state, routes }
}

function stub(w: ReturnType<typeof world>, extra: Record<string, unknown> = {}) {
  return stubFetch({ ...w.routes, ...extra })
}

function admin() {
  return roleThatCan('update', 'Integration')
}

function sessionFor(role: NonNullable<ReturnType<typeof admin>>, userId: string = IDS.user) {
  return makeSession({
    tenant: makeTenant({ role }),
    features: ['integrations'],
    permissions: rulesFor(role, false, ['integrations'], userId),
  })
}

/** The page of one connection: the sidebar item's tab, opened by its short name. */
async function renderServerTab(
  role: NonNullable<ReturnType<typeof admin>>,
  slug = 'tracker',
  title = 'Acme tracker'
) {
  const view = renderWithProviders(<SettingsLayout />, {
    route: `/settings?tab=ai-tool-${slug}`,
    session: sessionFor(role),
  })
  await screen.findByRole('heading', { name: title })
  return view
}

const card = (name = 'Acme tracker') => screen.getByRole('listitem', { name })
const inGroup = () => screen.getByRole('tablist', { name: 'Integrations' })

/** The page's plain words: everything but each card's "Technical details" section. */
function mainViewText(root: HTMLElement): string {
  const clone = root.cloneNode(true) as HTMLElement
  for (const h of clone.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
    if (h.textContent === 'Technical details') h.closest('[role="region"]')?.remove()
  }
  // What the form's fields hold (a typed address) is the person's own text, not the screen's.
  for (const input of clone.querySelectorAll('input, select, textarea')) input.remove()
  return clone.textContent ?? ''
}

const JARGON =
  /\b(mcp|server|oauth|token|scope|endpoint|slug|tenant|payload|webhook|json|schema|api)\b/i

describe('Settings → AI tool connections', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('R2: each connection is its own item in the Integrations group, with a dot when it needs attention, after what manages them', async ({
    skip,
  }) => {
    const role = admin()
    if (!role) return skip('no role of this app manages integrations')
    const w = world({
      servers: [server(1), server(2, { slug: 'notes', title: 'Team notes' })],
      connections: [connection(11, ID(1)), connection(12, ID(2), { state: 'needs_reconnect' })],
    })
    stub(w)
    renderWithProviders(<SettingsLayout />, { session: sessionFor(role) })
    await screen.findByRole('tab', { name: /^Acme tracker/ })
    const group = inGroup()
    const names = within(group)
      .getAllByRole('tab')
      .map(t => t.textContent)
    expect(names[0]).toMatch(/AI tool connections$/)
    expect(within(group).getByRole('tab', { name: 'Acme tracker' })).toBeInTheDocument()
    expect(
      within(group).getByRole('tab', { name: /Team notes.*needs attention/ })
    ).toBeInTheDocument()
    fireEvent.click(within(group).getByRole('tab', { name: /Team notes/ }))
    const notes = await screen.findByRole('listitem', { name: 'Team notes' })
    expect(within(notes).getByText('Reconnect needed')).toBeInTheDocument()
    expect(screen.queryByRole('listitem', { name: 'Acme tracker' })).toBeNull()
  })

  it('R2: one that takes either kind of account is shared from its details, after a warning; another has no switch', async ({
    skip,
  }) => {
    const role = admin()
    if (!role) return skip('no role of this app manages integrations')
    const w = world({ servers: [server(1, { ownership: 'both' })] })
    const fetchMock = stub(w)
    const view = await renderServerTab(role)
    fireEvent.click(await screen.findByRole('tab', { name: 'Details' }))
    fireEvent.click(await screen.findByRole('checkbox', { name: SHARE_ACCOUNT_LABEL }))
    const words = shareAccountWarning('Acme tracker')
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(words.message)).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: words.confirm }))
    await waitFor(() =>
      expect(screen.getByRole('checkbox', { name: SHARE_ACCOUNT_LABEL })).toBeChecked()
    )
    expect(requestBody(fetchMock, `PATCH /api/integrations/mcp/servers/${ID(1)}`)).toEqual({
      shareOrganisationAccount: true,
    })
    view.unmount()
    stub(world())
    await renderServerTab(role)
    fireEvent.click(await screen.findByRole('tab', { name: 'Details' }))
    expect(screen.queryByRole('checkbox', { name: SHARE_ACCOUNT_LABEL })).toBeNull()
  })

  it('R2: adding one asks for the address, a short name and how it signs in, says each mistake plainly, then opens it', async ({
    skip,
  }) => {
    const role = admin()
    if (!role) return skip('no role of this app manages integrations')
    const w = world({ servers: [], connections: [] })
    const fetchMock = stub(w)
    renderWithProviders(<SettingsLayout />, {
      route: '/settings?tab=ai-tools',
      session: sessionFor(role),
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Add an AI tool connection' }))
    const heading = await screen.findByRole('heading', { name: 'Add an AI tool connection' })
    expect(heading).toHaveFocus()
    expect(screen.getByLabelText('Short name')).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: /No sign-in/ })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: /A key/ })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: /Sign in with the service/ })).toBeChecked()
    expect(screen.getByText(/This is how agents will name its tools/)).toBeInTheDocument()
    // Most services are used with each person's own account, so that is where the choice starts.
    expect(screen.getByLabelText('Whose account it uses')).toHaveValue('user')

    fireEvent.change(screen.getByLabelText('Address'), {
      target: { value: 'http://mcp.acme.example' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    expect(await screen.findByText('Use an address that starts with https://')).toBeInTheDocument()
    expect(screen.getByText('Enter a short name.')).toBeInTheDocument()
    expect(requestBody(fetchMock, 'POST /api/integrations/mcp/servers')).toBeUndefined()

    fireEvent.change(screen.getByLabelText('Address'), {
      target: { value: 'https://10.0.0.1/mcp' },
    })
    expect(
      await screen.findByText('Use an address on the internet, not one inside a private network.')
    ).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('Address'), {
      target: { value: 'https://mcp.acme.example/mcp' },
    })
    fireEvent.change(screen.getByLabelText('Short name'), { target: { value: 'Acme Tracker' } })
    expect(screen.getByText(/like acme-tracker_search/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('radio', { name: /A key/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    await waitFor(() =>
      expect(requestBody(fetchMock, 'POST /api/integrations/mcp/servers')).toEqual({
        slug: 'acme-tracker',
        title: 'Acme Tracker',
        url: 'https://mcp.acme.example/mcp',
        auth: { kind: 'api_key', place: 'bearer' },
        ownership: 'user',
      })
    )
    // The new connection is a sidebar item and its page opens.
    expect(await screen.findByRole('listitem', { name: 'Acme Tracker' })).toBeInTheDocument()
  })

  it('R2: a refused name is said beside the field, in plain words', async ({ skip }) => {
    const role = admin()
    if (!role) return skip('no role of this app manages integrations')
    const w = world()
    stub(w, {
      'POST /api/integrations/mcp/servers': new Response(
        JSON.stringify({
          error: 'The organisation has a server with that slug',
          statusCode: 409,
          code: 'mcp_slug_taken',
        }),
        { status: 409, headers: { 'Content-Type': 'application/json' } }
      ),
    })
    renderWithProviders(<SettingsLayout />, {
      route: '/settings?tab=ai-tools',
      session: sessionFor(role),
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Add an AI tool connection' }))
    await screen.findByRole('heading', { name: 'Add an AI tool connection' })
    fireEvent.change(screen.getByLabelText('Address'), {
      target: { value: 'https://mcp.acme.example/mcp' },
    })
    fireEvent.change(screen.getByLabelText('Short name'), { target: { value: 'tracker' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    expect(
      await screen.findByText('You already have a connection with that name. Choose another.')
    ).toBeInTheDocument()
  })

  it('R2: a working connection shows one status, answers Test connection inline, and Turn off asks first', async ({
    skip,
  }) => {
    const role = admin()
    if (!role) return skip('no role of this app manages integrations')
    const w = world()
    const fetchMock = stub(w, {
      [`POST /api/integrations/connections/${ID(11)}/test`]: {
        state: 'healthy',
        checkedAt: new Date().toISOString(),
        problem: null,
        durationMs: 120,
      },
      [`POST /api/integrations/connections/${ID(11)}/disconnect`]: connection(11, ID(1), {
        state: 'disconnected',
      }),
    })
    await renderServerTab(role)
    const c = card()
    expect(within(c).getByText('Connected')).toBeInTheDocument()
    expect(within(c).getByText('Agents may use 1 of its 3 tools.')).toBeInTheDocument()
    fireEvent.click(within(c).getAllByRole('button', { name: 'Test connection' })[0] as HTMLElement)
    expect(await within(c).findByText(/^Working\. Acme tracker answered just now/)).toBeVisible()
    fireEvent.click(within(c).getByRole('button', { name: 'Turn off' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/Turn off Acme tracker\?/)).toBeInTheDocument()
    expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith('/disconnect'))).toBe(false)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Turn off' }))
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith(`${ID(11)}/disconnect`))).toBe(
        true
      )
    )
  })

  it('R2: Connect follows the sign-in each connection uses: the service’s own page, a key sent once, or no sign-in at all', async ({
    skip,
  }) => {
    const role = admin()
    if (!role) return skip('no role of this app manages integrations')
    const assign = vi.fn()
    vi.stubGlobal('location', { ...window.location, assign })
    // The service's own sign-in page.
    let w = world({ connections: [] })
    let fetchMock = stub(w, {
      [`POST /api/integrations/mcp/servers/${ID(1)}/connections`]: {
        kind: 'redirect',
        url: 'https://login.acme.example/go',
      },
    })
    let view = await renderServerTab(role)
    fireEvent.click(within(card()).getAllByRole('button', { name: 'Connect' })[0] as HTMLElement)
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://login.acme.example/go'))
    expect(
      requestBody(fetchMock, `POST /api/integrations/mcp/servers/${ID(1)}/connections`)
    ).toMatchObject({
      owner: 'org',
      returnTo: '/settings?tab=ai-tool-tracker',
    })
    view.unmount()
    vi.unstubAllGlobals()

    // A key: sent once from its form, never shown again.
    w = world({
      servers: [server(1, { auth: { kind: 'api_key', place: 'bearer' } })],
      connections: [],
    })
    fetchMock = stub(w, {
      [`POST /api/integrations/mcp/servers/${ID(1)}/connections`]: {
        kind: 'connected',
        connection: connection(11, ID(1)),
      },
    })
    view = await renderServerTab(role)
    fireEvent.click(within(card()).getAllByRole('button', { name: 'Connect' })[0] as HTMLElement)
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText('Key'), { target: { value: 'sk-secret-123' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Connect' }))
    await waitFor(() =>
      expect(
        requestBody(fetchMock, `POST /api/integrations/mcp/servers/${ID(1)}/connections`)
      ).toMatchObject({ owner: 'org', apiKey: 'sk-secret-123' })
    )
    await waitFor(() => expect(document.body.textContent).not.toContain('sk-secret-123'))
    view.unmount()

    // No sign-in: it connects at once, with no key and no redirect.
    w = world({ servers: [server(1, { auth: { kind: 'none' } })], connections: [] })
    fetchMock = stub(w, {
      [`POST /api/integrations/mcp/servers/${ID(1)}/connections`]: {
        kind: 'connected',
        connection: connection(11, ID(1)),
      },
    })
    await renderServerTab(role)
    fireEvent.click(within(card()).getAllByRole('button', { name: 'Connect' })[0] as HTMLElement)
    await waitFor(() =>
      expect(
        requestBody(fetchMock, `POST /api/integrations/mcp/servers/${ID(1)}/connections`)
      ).toMatchObject({ owner: 'org' })
    )
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('R2: on a server where each person connects their own account, the admin connects theirs on its page', async ({
    skip,
  }) => {
    const role = admin()
    if (!role) return skip('no role of this app manages integrations')
    const assign = vi.fn()
    vi.stubGlobal('location', { ...window.location, assign })
    const w = world({ servers: [server(1, { ownership: 'user' })], connections: [] })
    const fetchMock = stub(w, {
      [`POST /api/integrations/mcp/servers/${ID(1)}/connections`]: {
        kind: 'redirect',
        url: 'https://login.acme.example/go',
      },
    })
    await renderServerTab(role)
    expect(within(card()).getByText(/Each person connects their own account/)).toBeInTheDocument()
    fireEvent.click(within(card()).getByRole('button', { name: 'Connect your own account' }))
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://login.acme.example/go'))
    expect(
      requestBody(fetchMock, `POST /api/integrations/mcp/servers/${ID(1)}/connections`)
    ).toMatchObject({ owner: 'user' })
    vi.unstubAllGlobals()
  })

  it('R2: Reconnect names the broken connection, and Remove asks first', async ({ skip }) => {
    const role = admin()
    if (!role) return skip('no role of this app manages integrations')
    const assign = vi.fn()
    vi.stubGlobal('location', { ...window.location, assign })
    const w = world({ connections: [connection(11, ID(1), { state: 'needs_reconnect' })] })
    const fetchMock = stub(w, {
      [`POST /api/integrations/mcp/servers/${ID(1)}/connections`]: {
        kind: 'redirect',
        url: 'https://login.acme.example/again',
      },
    })
    await renderServerTab(role)
    const c = card()
    expect(within(c).getByText('Reconnect needed')).toBeInTheDocument()
    fireEvent.click(within(c).getAllByRole('button', { name: 'Reconnect' })[0] as HTMLElement)
    await waitFor(() => expect(assign).toHaveBeenCalled())
    expect(
      requestBody(fetchMock, `POST /api/integrations/mcp/servers/${ID(1)}/connections`)
    ).toMatchObject({
      connectionId: ID(11),
    })
    fireEvent.click(within(c).getByRole('button', { name: 'Remove' }))
    const dialog = await screen.findByRole('dialog')
    expect(fetchMock.mock.calls.some(([, i]) => i?.method === 'DELETE')).toBe(false)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }))
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([, i]) => i?.method === 'DELETE')).toBe(true)
    )
  })

  it('R2: Edit opens with the current name, address and sign-in, and a new name saves at once', async ({
    skip,
  }) => {
    const role = admin()
    if (!role) return skip('no role of this app manages integrations')
    const w = world()
    const fetchMock = stub(w)
    await renderServerTab(role)
    fireEvent.click(within(card()).getByRole('button', { name: 'Edit' }))
    const heading = await screen.findByRole('heading', { name: 'Edit Acme tracker' })
    expect(heading).toHaveFocus()
    expect(screen.getByLabelText('Name')).toHaveValue('Acme tracker')
    expect(screen.getByLabelText('Address')).toHaveValue('https://tools.acme.example/mcp')
    expect(screen.getByRole('radio', { name: /Sign in with the service/ })).toBeChecked()
    expect(mainViewText(document.body)).not.toMatch(JARGON)

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Enter a name.')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Acme issues' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(requestBody(fetchMock, `PATCH /api/integrations/mcp/servers/${ID(1)}`)).toEqual({
        title: 'Acme issues',
      })
    )
    // No question first: a name changes nothing anyone is signed in to.
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(await screen.findByRole('listitem', { name: 'Acme issues' })).toBeInTheDocument()
  })

  it('R2: a new address asks first, saying everyone is signed out, and Cancel sends nothing', async ({
    skip,
  }) => {
    const role = admin()
    if (!role) return skip('no role of this app manages integrations')
    const w = world()
    const fetchMock = stub(w)
    await renderServerTab(role)
    fireEvent.click(within(card()).getByRole('button', { name: 'Edit' }))
    await screen.findByRole('heading', { name: 'Edit Acme tracker' })
    fireEvent.change(screen.getByLabelText('Address'), {
      target: { value: 'https://tools.acme.dev/mcp/' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    let dialog = await screen.findByRole('dialog')
    expect(
      within(dialog).getByText(
        'Changing the address signs everyone out of Acme tracker. They connect again, and you choose its tools again.'
      )
    ).toBeInTheDocument()
    // A click beside the question closes it too, and does not ask again.
    fireEvent.click(dialog.querySelector('.modal-backdrop button') as HTMLElement)
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(requestBody(fetchMock, `PATCH /api/integrations/mcp/servers/${ID(1)}`)).toBeUndefined()

    fireEvent.click(screen.getByRole('radio', { name: /No sign-in/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Change it' }))
    await waitFor(() =>
      expect(requestBody(fetchMock, `PATCH /api/integrations/mcp/servers/${ID(1)}`)).toEqual({
        url: 'https://tools.acme.dev/mcp',
        auth: { kind: 'none' },
      })
    )
    expect(await screen.findByRole('listitem', { name: 'Acme tracker' })).toBeInTheDocument()
  })

  it('R2: an address nothing answers is said beside the field, in the server’s words', async ({
    skip,
  }) => {
    const role = admin()
    if (!role) return skip('no role of this app manages integrations')
    const w = world()
    stub(w, {
      [`PATCH /api/integrations/mcp/servers/${ID(1)}`]: new Response(
        JSON.stringify({
          error: 'Nothing answered at tools.acme.dev. Check the address.',
          statusCode: 422,
          code: 'mcp_server_unreachable',
        }),
        { status: 422, headers: { 'Content-Type': 'application/json' } }
      ),
    })
    await renderServerTab(role)
    fireEvent.click(within(card()).getByRole('button', { name: 'Edit' }))
    await screen.findByRole('heading', { name: 'Edit Acme tracker' })
    fireEvent.change(screen.getByLabelText('Address'), {
      target: { value: 'https://tools.acme.dev/mcp' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Change it' })
    )
    expect(
      await screen.findByText('Nothing answered at tools.acme.dev. Check the address.')
    ).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Edit Acme tracker' })).toBeInTheDocument()
  })

  it('R2: the header shows the service’s logo as the app keeps it, its name and its host, and a letter when it has no logo', async ({
    skip,
  }) => {
    const role = admin()
    if (!role) return skip('no role of this app manages integrations')
    let w = world({ servers: [server(1, { logo: LOGO })] })
    stub(w)
    let view = await renderServerTab(role)
    const head = within(card())
    expect(head.getByText('AI tool connection · tools.acme.example')).toBeInTheDocument()
    // The logo is the data the app keeps: the browser loads nothing from the service.
    const img = card().querySelector('img') as HTMLImageElement
    expect(img.getAttribute('src')).toBe(LOGO)
    view.unmount()
    w = world({ servers: [server(1, { logo: null })] })
    stub(w)
    view = await renderServerTab(role)
    expect(card().querySelector('img')).toBeNull()
    expect(within(card()).getByText('A')).toBeInTheDocument()
  })

  it('R2: the sidebar item and the list on AI tool connections show each connection’s logo', async ({
    skip,
  }) => {
    const role = admin()
    if (!role) return skip('no role of this app manages integrations')
    stub(world({ servers: [server(1, { logo: LOGO })] }))
    renderWithProviders(<SettingsLayout />, {
      route: '/settings?tab=ai-tools',
      session: sessionFor(role),
    })
    const item = await within(
      await screen.findByRole('tablist', { name: 'Integrations' })
    ).findByRole('tab', { name: 'Acme tracker' })
    expect(item.querySelector('img')?.getAttribute('src')).toBe(LOGO)
    const row = (await screen.findByRole('button', { name: 'Open Acme tracker' })).closest(
      'li'
    ) as HTMLElement
    expect(row.querySelector('img')?.getAttribute('src')).toBe(LOGO)
    expect(within(row).getByText('1 of 3 tools on')).toBeInTheDocument()
  })

  it('R2: each tool has one choice, Always allow, Needs approval or Off, and choosing one sends that tool alone', async ({
    skip,
  }) => {
    const role = admin()
    if (!role) return skip('no role of this app manages integrations')
    const w = world()
    const fetchMock = stub(w)
    await renderServerTab(role)
    const c = card()
    const search = await within(c).findByRole('button', { name: 'Search issues: Always allow' })
    expect(
      within(c).getByRole('button', { name: 'create_issue: Needs approval' })
    ).toBeInTheDocument()
    expect(within(c).getByRole('button', { name: 'List projects: Off' })).toBeInTheDocument()
    // A row is dense: its description on one line, all of it on hover.
    expect(within(c).getByTitle('Opens a new issue.')).toBeInTheDocument()
    fireEvent.click(search)
    const menu = within(c).getByRole('menu', { name: 'Search issues' })
    expect(
      within(menu)
        .getAllByRole('menuitemradio')
        .map(i => i.querySelector('.font-medium')?.textContent)
    ).toEqual(['Always allow', 'Needs approval', 'Off'])
    expect(within(menu).getByRole('menuitemradio', { name: /Always allow/ })).toHaveAttribute(
      'aria-checked',
      'true'
    )
    fireEvent.click(within(menu).getByRole('menuitemradio', { name: /Needs approval/ }))
    await waitFor(() =>
      expect(requestBody(fetchMock, `PUT /api/integrations/mcp/servers/${ID(1)}/tools`)).toEqual({
        tools: [{ name: 'search', approval: 'ask' }],
      })
    )
    expect(
      await within(c).findByRole('button', { name: 'Search issues: Needs approval' })
    ).toBeInTheDocument()
    // A tool that cannot be used: greyed, last, with a plain reason, and no choice.
    expect(within(c).getByText(/Another tool has almost the same name/)).toBeInTheDocument()
    expect(within(c).queryByRole('button', { name: /^broken:/ })).toBeNull()
  })

  it('R2: letting a tool that changes things run without asking is confirmed first, and Cancel sends nothing', async ({
    skip,
  }) => {
    const role = admin()
    if (!role) return skip('no role of this app manages integrations')
    const w = world()
    const fetchMock = stub(w)
    await renderServerTab(role)
    const c = card()
    const puts = () => fetchMock.mock.calls.filter(([, i]) => i?.method === 'PUT')
    fireEvent.click(await within(c).findByRole('button', { name: 'create_issue: Needs approval' }))
    fireEvent.click(within(c).getByRole('menuitemradio', { name: /Always allow/ }))
    let dialog = await screen.findByRole('dialog')
    expect(
      within(dialog).getByText(
        'create_issue can change things. The AI could then change data in Acme tracker without asking anyone.'
      )
    ).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(puts()).toHaveLength(0)
    // The group's choice too: every write going to Always allow, confirmed once.
    fireEvent.click(
      within(c).getByRole('button', { name: 'Every tool that changes things: Needs approval' })
    )
    fireEvent.click(within(c).getByRole('menuitemradio', { name: /Always allow/ }))
    dialog = await screen.findByRole('dialog')
    expect(
      within(dialog).getByText(/Always allow 2 tools that change things\?/)
    ).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(puts()).toHaveLength(0)
    // Confirmed: one request for the whole group.
    fireEvent.click(
      within(c).getByRole('button', { name: 'Every tool that changes things: Needs approval' })
    )
    fireEvent.click(within(c).getByRole('menuitemradio', { name: /Always allow/ }))
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Always allow' })
    )
    await waitFor(() => expect(puts()).toHaveLength(1))
    expect(JSON.parse(String(puts()[0]?.[1]?.body))).toEqual({
      tools: [
        { name: 'close_issue', approval: 'allow' },
        { name: 'create_issue', approval: 'allow' },
      ],
    })
    // A read let run without asking needs no confirmation.
    fireEvent.click(within(c).getByRole('button', { name: 'List projects: Off' }))
    fireEvent.click(within(c).getByRole('menuitemradio', { name: /Always allow/ }))
    await waitFor(() => expect(puts()).toHaveLength(2))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it("R2 a group's choice sets every tool in it at once, and shows Mixed when they differ", async ({
    skip,
  }) => {
    const role = admin()
    if (!role) return skip('no role of this app manages integrations')
    const w = world()
    const fetchMock = stub(w)
    await renderServerTab(role)
    const c = card()
    // Search is Always allow and List projects Off: the read-only group reads Mixed.
    const reads = await within(c).findByRole('button', { name: 'Every read-only tool: Mixed' })
    expect(
      within(c).getByRole('button', { name: 'Every tool that changes things: Needs approval' })
    ).toBeInTheDocument()
    fireEvent.click(reads)
    fireEvent.click(within(c).getByRole('menuitemradio', { name: /Needs approval/ }))
    await waitFor(() =>
      expect(requestBody(fetchMock, `PUT /api/integrations/mcp/servers/${ID(1)}/tools`)).toEqual({
        tools: [
          { name: 'list_projects', approval: 'ask' },
          { name: 'search', approval: 'ask' },
        ],
      })
    )
    expect(fetchMock.mock.calls.filter(([, i]) => i?.method === 'PUT')).toHaveLength(1)
    // Every tool in it follows, and the group reads the one choice they share.
    expect(
      await within(c).findByRole('button', { name: 'Every read-only tool: Needs approval' })
    ).toBeInTheDocument()
    expect(
      within(c).getByRole('button', { name: 'Search issues: Needs approval' })
    ).toBeInTheDocument()
    expect(
      within(c).getByRole('button', { name: 'List projects: Needs approval' })
    ).toBeInTheDocument()
    // Never a tool that cannot be used.
    expect(w.state.tools.find(t => t.name === 'broken')?.approval).toBe('allow')
  })

  it('R2: the groups, read-only tools then tools that change things, each A to Z, always shown under their headings, and the opened row keeps the correction', async ({
    skip,
  }) => {
    const role = admin()
    if (!role) return skip('no role of this app manages integrations')
    const w = world()
    const fetchMock = stub(w)
    await renderServerTab(role)
    const c = card()
    await within(c).findByRole('button', { name: 'Search issues: Always allow' })
    const lists = within(c).getAllByRole('list', {
      name: /Read-only tools|Tools that change things|Cannot be used/,
    })
    expect(lists.map(l => l.getAttribute('aria-label'))).toEqual([
      'Read-only tools',
      'Tools that change things',
      'Cannot be used',
    ])
    for (const list of lists) {
      const names = [...list.querySelectorAll(':scope > li')].map(
        li => li.querySelector('p, [aria-expanded] > span')?.textContent ?? ''
      )
      expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)))
    }
    // Each group is a heading, never a button that folds it away.
    expect(within(c).getByRole('heading', { name: /^Read-only tools/ })).toBeInTheDocument()
    expect(within(c).queryByRole('button', { name: /^Read-only tools/ })).toBeNull()
    // The opened row: the whole description, and the admin's word over the service's.
    fireEvent.click(within(c).getByRole('button', { name: 'More about Search issues' }))
    expect(within(c).getByText(/Acme tracker says it only reads/)).toBeInTheDocument()
    fireEvent.click(within(c).getByRole('button', { name: 'Treat as changing things' }))
    await waitFor(() =>
      expect(requestBody(fetchMock, `PUT /api/integrations/mcp/servers/${ID(1)}/tools`)).toEqual({
        tools: [{ name: 'search', sideEffects: 'write' }],
      })
    )
    // Check for new tools.
    fireEvent.click(within(c).getByRole('button', { name: 'Check for new tools' }))
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([u, i]) => String(u).endsWith('/tools/refresh') && i?.method === 'POST'
        )
      ).toBe(true)
    )
  })

  it("R2: a long group shows its first eight tools, Show more shows the rest and Show less folds it back; the group's choice still sets every tool", async ({
    skip,
  }) => {
    const role = admin()
    if (!role) return skip('no role of this app manages integrations')
    const names = Array.from({ length: 11 }, (_, i) => `read${String(i + 1).padStart(2, '0')}`)
    const w = world({ tools: names.map(n => tool(n, { approval: 'ask' })) })
    const fetchMock = stub(w)
    await renderServerTab(role)
    const c = card()
    const rows = () =>
      within(within(c).getByRole('list', { name: 'Read-only tools' })).getAllByRole('listitem')
    await within(c).findByRole('heading', { name: /^Read-only tools/ })
    expect(rows()).toHaveLength(8)
    fireEvent.click(within(c).getByRole('button', { name: 'Show 3 more read-only tools' }))
    expect(rows()).toHaveLength(11)
    expect(within(c).queryByRole('button', { name: /^Show \d* ?more read-only tools/ })).toBeNull()
    fireEvent.click(within(c).getByRole('button', { name: 'Show less read-only tools' }))
    expect(rows()).toHaveLength(8)
    // The group's choice covers the tools not shown too, in one request.
    fireEvent.click(within(c).getByRole('button', { name: 'Every read-only tool: Needs approval' }))
    fireEvent.click(within(c).getByRole('menuitemradio', { name: /^Off/ }))
    await waitFor(() =>
      expect(requestBody(fetchMock, `PUT /api/integrations/mcp/servers/${ID(1)}/tools`)).toEqual({
        tools: names.map(name => ({ name, approval: 'off' })),
      })
    )
  })

  it('R7: while every tool asks first, the picker says Always allow is overridden', async ({
    skip,
  }) => {
    const role = admin()
    if (!role) return skip('no role of this app manages integrations')
    stub(world({ policy: 'trusted_only' }))
    await renderServerTab(role)
    const c = card()
    await within(c).findByRole('button', { name: 'Search issues: Always allow' })
    expect(
      within(c).getByText(
        'Every tool asks first: the organisation’s setting overrides Always allow.'
      )
    ).toBeInTheDocument()
    // One quiet icon beside each tool set to Always allow, its words on hover and focus.
    expect(within(c).getAllByRole('img', { name: ASKS_ANYWAY_WORDS }).length).toBeGreaterThan(0)
    expect(within(c).queryByText('Asks first')).toBeNull()
  })

  it('R2: a click anywhere on a row opens it, its choice does not, and the keyboard opens it with Enter or Space', async ({
    skip,
  }) => {
    const role = admin()
    if (!role) return skip('no role of this app manages integrations')
    stub(world())
    await renderServerTab(role)
    const c = card()
    const choice = await within(c).findByRole('button', { name: 'Search issues: Always allow' })
    const toggle = within(c).getByRole('button', { name: 'More about Search issues' })
    const panelOf = () => document.getElementById(toggle.getAttribute('aria-controls') ?? '')
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    // The row's name is the toggle, not only the chevron.
    fireEvent.click(within(toggle).getByText('Search issues'))
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(panelOf()).not.toBeNull()
    fireEvent.click(within(toggle).getByText('Search issues'))
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    // The choice sits beside the toggle, never inside it: opening the menu leaves the row closed.
    expect(toggle.contains(choice)).toBe(false)
    fireEvent.click(choice)
    expect(within(c).getByRole('menu', { name: 'Search issues' })).toBeInTheDocument()
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    fireEvent.keyDown(document, { key: 'Escape' })
    // A real button: Enter and Space open and close it.
    const user = userEvent.setup()
    toggle.focus()
    await user.keyboard('{Enter}')
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await user.keyboard(' ')
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
  })

  it('R7: the organisation’s setting is shown in plain words, is off until chosen, and a choice is saved', async ({
    skip,
  }) => {
    const role = admin()
    if (!role) return skip('no role of this app manages integrations')
    const w = world({ policy: 'off', servers: [], connections: [] })
    const fetchMock = stub(w)
    renderWithProviders(<SettingsLayout />, {
      route: '/settings?tab=ai-tools',
      session: sessionFor(role),
    })
    const off = await screen.findByRole('radio', { name: /^Off ?Agents use none of them/ })
    await waitFor(() => expect(off).toBeChecked())
    const asks = screen.getByRole('radio', { name: /^On, every tool asks first ?Agents ask/ })
    expect(
      screen.getByRole('radio', { name: /^On ?Each tool works as you set it/ })
    ).toBeInTheDocument()
    expect(screen.getAllByRole('radio', { name: /^O/ })).toHaveLength(3)
    expect(screen.getByText(/even one set to Always allow/)).toBeInTheDocument()
    expect(screen.getByText(/Nothing is available until you choose here/)).toBeInTheDocument()
    // Off: nothing can be added, and the hint names the two choices that allow it.
    expect(screen.getByRole('button', { name: 'Add an AI tool connection' })).toBeDisabled()
    expect(
      screen.getByText('Choose “On, every tool asks first” or “On” above to add one.')
    ).toBeInTheDocument()
    fireEvent.click(asks)
    await waitFor(() =>
      expect(requestBody(fetchMock, 'PUT /api/integrations/mcp/policy')).toEqual({
        mcpServers: 'trusted_only',
      })
    )
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Add an AI tool connection' })).toBeEnabled()
    )
  })

  it('R2: how long the lists of tools are kept is one labelled choice, an hour until changed, saved alone', async ({
    skip,
  }) => {
    const role = admin()
    if (!role) return skip('no role of this app manages integrations')
    const fetchMock = stub(world())
    renderWithProviders(<SettingsLayout />, {
      route: '/settings?tab=ai-tools',
      session: sessionFor(role),
    })
    const keep = await screen.findByRole('combobox', { name: MCP_TOOLS_CACHE_LABEL })
    expect(keep).toHaveValue('60')
    expect(
      within(keep)
        .getAllByRole('option')
        .map(o => o.textContent)
    ).toEqual(MCP_TOOLS_CACHE_CHOICES.map(c => c.label))
    await userEvent.selectOptions(keep, '360')
    await waitFor(() =>
      expect(requestBody(fetchMock, 'PUT /api/integrations/mcp/policy')).toEqual({
        toolsCacheMinutes: 360,
      })
    )
    await waitFor(() => expect(keep).toHaveValue('360'))
  })

  it('R7: while the setting does not allow a connection, its page says so and offers no tools', async ({
    skip,
  }) => {
    const role = admin()
    if (!role) return skip('no role of this app manages integrations')
    const w = world({ policy: 'off' })
    stub(w)
    await renderServerTab(role)
    const c = card()
    const strip = await within(c).findByRole('group', { name: 'On or off' })
    expect(strip).toHaveTextContent(/^Off/)
    expect(strip).toHaveTextContent(/AI tool connections are turned off/)
    expect(within(c).queryByRole('heading', { name: /^Tools/ })).toBeNull()
    expect(within(c).queryByRole('button', { name: 'Test connection' })).toBeNull()
  })

  it('R2: a declared integration that asks for an address shows a field with its own label, and without it says Enter the address first', async ({
    skip,
  }) => {
    const role = roleThatCan('manage', 'Integration')
    if (!role) return skip('no role of this app manages integrations')
    const descriptor = {
      id: 'wiki',
      unit: 'kit:integrations',
      title: 'Wiki',
      description: 'Keeps your pages up to date.',
      iconUrl: null,
      auth: ['api_key'],
      oauthFlows: [],
      ownership: 'org',
      many: false,
      credentialFields: [{ name: 'apiKey', label: 'API key', secret: true }],
      permissions: [],
      available: true,
      baseUrl: { label: 'Your Wiki site', help: 'The address you sign in at.' },
    }
    const w = world({
      overview: [
        {
          integration: descriptor,
          installation: null,
          organisationConnections: [],
          myConnections: [],
        },
      ],
    })
    const fetchMock = stub(w, {
      'PUT /api/integrations/wiki/installation': wikiInstallation('https://wiki.acme.example'),
    })
    renderWithProviders(<SettingsLayout />, {
      route: '/settings?tab=integration-wiki',
      session: sessionFor(role),
    })
    const wiki = await screen.findByRole('listitem', { name: 'Wiki' })
    expect(within(wiki).getByText('Enter the address first')).toBeInTheDocument()
    expect(within(wiki).queryByRole('button', { name: 'Connect' })).toBeNull()
    const field = within(wiki).getByLabelText('Your Wiki site')
    fireEvent.change(field, { target: { value: 'wiki.acme.example' } })
    fireEvent.click(within(wiki).getByRole('button', { name: 'Save address' }))
    expect(
      await within(wiki).findByText('Enter the full address, starting with https://')
    ).toBeInTheDocument()
    fireEvent.change(field, { target: { value: 'http://wiki.acme.example' } })
    fireEvent.click(within(wiki).getByRole('button', { name: 'Save address' }))
    expect(
      await within(wiki).findByText('Use an address that starts with https://')
    ).toBeInTheDocument()
    fireEvent.change(field, { target: { value: 'https://wiki.acme.example' } })
    fireEvent.click(within(wiki).getByRole('button', { name: 'Save address' }))
    await waitFor(() =>
      expect(requestBody(fetchMock, 'PUT /api/integrations/wiki/installation')).toEqual({
        baseUrl: 'https://wiki.acme.example',
      })
    )
  })

  it('R2: with the address entered, the integration offers Connect as any other', async ({
    skip,
  }) => {
    const role = roleThatCan('manage', 'Integration')
    if (!role) return skip('no role of this app manages integrations')
    const w = world({
      overview: [
        {
          integration: {
            id: 'wiki',
            unit: 'kit:integrations',
            title: 'Wiki',
            description: 'Keeps your pages up to date.',
            iconUrl: null,
            auth: ['oauth2'],
            oauthFlows: ['auth_code'],
            ownership: 'org',
            many: false,
            credentialFields: [],
            permissions: [],
            available: true,
            baseUrl: { label: 'Your Wiki site' },
          },
          installation: wikiInstallation('https://wiki.acme.example'),
          organisationConnections: [],
          myConnections: [],
        },
      ],
    })
    stub(w)
    renderWithProviders(<SettingsLayout />, {
      route: '/settings?tab=integration-wiki',
      session: sessionFor(role),
    })
    const wiki = await screen.findByRole('listitem', { name: 'Wiki' })
    expect(within(wiki).getByLabelText('Your Wiki site')).toHaveValue('https://wiki.acme.example')
    expect(within(wiki).getAllByRole('button', { name: 'Connect' }).length).toBeGreaterThan(0)
    expect(within(wiki).queryByText('Enter the address first')).toBeNull()
  })

  it('R5: the items follow the matrix: a role given the ability sees them, a role denied it sees none', async ({
    skip,
  }) => {
    const yes = admin()
    const no = roleThatCannot('update', 'Integration')
    if (!yes || !no) return skip("the app's roles do not split on updating Integration")
    const w = world()
    stub(w)
    const view = renderWithProviders(<SettingsLayout />, { session: sessionFor(yes) })
    expect(await screen.findByRole('tab', { name: 'AI tool connections' })).toBeInTheDocument()
    expect(await screen.findByRole('tab', { name: 'Acme tracker' })).toBeInTheDocument()
    view.unmount()
    renderWithProviders(<SettingsLayout />, { session: sessionFor(no) })
    await screen.findByRole('tab', { name: /general/i })
    expect(screen.queryByRole('tab', { name: 'AI tool connections' })).toBeNull()
    expect(screen.queryByRole('tab', { name: 'Acme tracker' })).toBeNull()
  })

  it('R5: an app role is given or denied each power by its own ability: update shows the items, create the Add button, delete Remove', async () => {
    const w = world()
    stub(w)
    const rules = (...actions: string[]) =>
      packRules([
        { action: 'read', subject: 'TenantMember' },
        ...actions.map(action => ({ action, subject: 'Integration' })),
        { action: 'manage', subject: 'IntegrationConnection' },
      ] as never) as never
    const as = (actions: string[]) =>
      makeSession({
        tenant: makeTenant({ role: 'owner' }),
        features: ['integrations'],
        permissions: rules(...actions),
      })
    // Reads and updates, nothing more: the page and its choices, but no Add and no Remove.
    let view = renderWithProviders(<SettingsLayout />, {
      route: '/settings?tab=ai-tools',
      session: as(['read', 'update']),
    })
    expect(await screen.findByRole('tab', { name: 'Acme tracker' })).toBeInTheDocument()
    await screen.findByRole('radio', { name: /^Off/ })
    expect(screen.queryByRole('button', { name: 'Add an AI tool connection' })).toBeNull()
    view.unmount()
    // Creates too: Add appears.
    view = renderWithProviders(<SettingsLayout />, {
      route: '/settings?tab=ai-tools',
      session: as(['read', 'update', 'create']),
    })
    expect(
      await screen.findByRole('button', { name: 'Add an AI tool connection' })
    ).toBeInTheDocument()
    view.unmount()
    // Reads only: nothing to manage.
    view = renderWithProviders(<SettingsLayout />, { session: as(['read']) })
    await screen.findByRole('tab', { name: /general/i })
    expect(screen.queryByRole('tab', { name: 'AI tool connections' })).toBeNull()
    view.unmount()
    // Deletes: the card offers Remove.
    renderWithProviders(<SettingsLayout />, {
      route: '/settings?tab=ai-tool-tracker',
      session: as(['read', 'update', 'delete']),
    })
    await screen.findByRole('heading', { name: 'Acme tracker' })
    expect(within(card()).getByRole('button', { name: 'Remove' })).toBeInTheDocument()
  })

  it('R6 the overview, a connection with its tools opened, and every word the screens use say none of the technical words outside Technical details', async ({
    skip,
  }) => {
    // The words themselves, as an app would reword them: every sentence and label in `display/mcp`.
    const words = [
      MCP_TITLE,
      MCP_ADD_LABEL,
      MCP_KIND_LABEL,
      MCP_POLICY_NOTE,
      MIXED_LABEL,
      ASKS_ANYWAY_WORDS,
      LOCKED_BY_ORGANISATION_WORDS,
      ...(['allow', 'ask'] as const).flatMap(f => [ownChoiceWords(f), backToOrganisationWords(f)]),
      policyOffHint(),
      notAllowedSentence(),
      nameHelp('Acme'),
      nameHelp(''),
      ...[MCP_POLICY_CHOICES, MCP_APPROVAL_CHOICES, MCP_AUTH_CHOICES].flatMap(list =>
        list.flatMap(c => [c.label, 'help' in c ? c.help : ''])
      ),
      ...MCP_OWNERSHIP_CHOICES.map(c => c.label),
      ...Object.values(MCP_TOOL_GROUPS),
      ...Object.values(EFFECT_LABELS),
      ...Object.values(TOOL_PROBLEM_WORDS),
      ...(['off', 'trusted_only', 'any'] as const).map(p => policyOverrideNote(p) ?? ''),
      ...Object.values(allowWritesWords('Acme tracker', 'Send a note')),
      ...Object.values(allowWritesWords('Acme tracker', null, 3)),
      ...[
        [0, 0, false],
        [0, 0, true],
        [0, 4, true],
        [2, 4, true],
      ].map(([on, total, fetched]) => offeredSentence(on as number, total as number, !!fetched)),
      ...['', 'http://a.example', 'https://a.example:8443', 'https://10.0.0.1', 'x'].map(
        a => addressProblemWords(a) ?? ''
      ),
      ...['', '123', 'mcp', 'Acme'].map(n => nameProblemWords(n) ?? ''),
    ]
    for (const said of words) expect(said).not.toMatch(JARGON)

    const role = admin()
    if (!role) return skip('no role of this app manages integrations')
    const w = world({
      connections: [
        connection(11, ID(1), {
          state: 'needs_reconnect',
          lastProblem: {
            code: 'credential_refused',
            message: 'invalid_token from the mcp endpoint',
            at: NOW,
          },
        }),
      ],
    })
    stub(w)
    const view = renderWithProviders(<SettingsLayout />, {
      route: '/settings?tab=ai-tools',
      session: sessionFor(role),
    })
    await screen.findByRole('button', { name: 'Add an AI tool connection' })
    const panel = () => view.container.querySelector('[role="tabpanel"]') as HTMLElement
    expect(mainViewText(panel())).toMatch(/On, every tool asks first/)
    expect(mainViewText(panel())).not.toMatch(JARGON)
    fireEvent.click(screen.getByRole('button', { name: 'Add an AI tool connection' }))
    await screen.findByRole('heading', { name: 'Add an AI tool connection' })
    expect(mainViewText(panel())).not.toMatch(JARGON)
    view.unmount()

    const page = await renderServerTab(role)
    const c = card()
    await within(c).findByRole('button', { name: 'Search issues: Always allow' })
    // Every row opened, and a group's menu open: all the picker can say at once.
    for (const more of within(c).getAllByRole('button', { name: /^More about / })) {
      fireEvent.click(more)
    }
    fireEvent.click(within(c).getByRole('button', { name: 'Every read-only tool: Mixed' }))
    const main = mainViewText(page.container.querySelector('[role="tabpanel"]') as HTMLElement)
    expect(main).toMatch(/Reconnect needed/)
    expect(main).toMatch(/Agents use it without asking anyone/)
    expect(main).toMatch(/Acme tracker says it only reads/)
    expect(main).not.toMatch(JARGON)
    // The technical part is a tab away.
    fireEvent.click(within(c).getByRole('tab', { name: 'Details' }))
    const details = within(c).getByRole('region', { name: 'Technical details' })
    expect(details.textContent).toContain('https://tools.acme.example/mcp')
    expect(details.textContent).toContain('tracker_')
    expect(details.textContent).toContain('invalid_token from the mcp endpoint')
  })

  it('R2: with an installed plugin adding settings tabs, the AI tool connection items and the tool picker still render', async ({
    skip,
  }) => {
    const role = admin()
    if (!role) return skip('no role of this app manages integrations')
    stub(world())
    const plugins = [
      {
        kind: 'plugin',
        shared: { id: 'mail', label: 'Mail' },
        routes: [],
        settingsTabs: () => [
          { id: 'mailbox', label: 'Mailbox', content: <p>Mailbox settings</p> },
          { id: 'aardvark', label: 'aardvark', content: null },
          { id: 'mail-models', label: 'Mail models', content: null, group: 'AI' },
        ],
      },
    ] as unknown as readonly AnyUiPlugin[]
    renderWithProviders(<SettingsLayout plugins={plugins} />, {
      route: '/settings?tab=ai-tool-tracker',
      session: sessionFor(role),
    })
    await screen.findByRole('heading', { name: 'Acme tracker' })
    const group = inGroup()
    // What manages connections is first; the rest is by name, whichever kind each one is.
    const names = within(group)
      .getAllByRole('tab')
      .map(t => t.getAttribute('aria-label') ?? t.textContent ?? '')
    expect(names[0]).toMatch(/AI tool connections$/)
    const at = (label: string) => names.findIndex(n => n.endsWith(label))
    expect(at('aardvark')).toBeGreaterThan(0)
    expect(at('Acme tracker')).toBeGreaterThan(at('aardvark'))
    expect(at('Mailbox')).toBeGreaterThan(at('Acme tracker'))
    const ai = screen.getByRole('tablist', { name: 'AI' })
    expect(within(ai).getByRole('tab', { name: 'Mail models' })).toBeInTheDocument()
    expect(
      await within(card()).findByRole('button', { name: 'Search issues: Always allow' })
    ).toBeInTheDocument()
  })
})

describe('My connections: AI tool connections', () => {
  afterEach(() => vi.unstubAllGlobals())

  function memberSession() {
    const role = roleThatCan('manage', 'IntegrationConnection')
    const no = roleThatCannot('update', 'Integration')
    if (!role || !no) return null
    return sessionFor(no)
  }

  it('R2: a member sees the connections they may use and links their own account', async ({
    skip,
  }) => {
    const session = memberSession()
    if (!session) return skip('no role of this app splits on managing connections')
    const assign = vi.fn()
    vi.stubGlobal('location', { ...window.location, assign })
    const w = world({
      servers: [
        server(1, { ownership: 'user' }),
        server(2, { slug: 'wiki', title: 'Shared wiki', ownership: 'org' }),
      ],
      connections: [],
    })
    const fetchMock = stub(w, {
      [`POST /api/integrations/mcp/servers/${ID(1)}/connections`]: {
        kind: 'redirect',
        url: 'https://login.acme.example/me',
      },
    })
    renderWithProviders(<MyConnections />, { route: MY_CONNECTIONS_PATH, session })
    const mine = await screen.findByRole('listitem', { name: 'Acme tracker' })
    // One the administrator connects for everyone is not a thing to link.
    expect(screen.queryByRole('listitem', { name: 'Shared wiki' })).toBeNull()
    // No tool picker, no trust, no Remove for a member.
    expect(within(mine).queryByRole('button', { name: 'Remove' })).toBeNull()
    expect(within(mine).queryByText('What agents can use')).toBeNull()
    expect(screen.queryByText('Nothing to connect yet')).toBeNull()
    fireEvent.click(within(mine).getAllByRole('button', { name: 'Connect' })[0] as HTMLElement)
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://login.acme.example/me'))
    expect(
      requestBody(fetchMock, `POST /api/integrations/mcp/servers/${ID(1)}/connections`)
    ).toMatchObject({
      owner: 'user',
      returnTo: `${MY_CONNECTIONS_PATH}?tab=ai-tool-tracker`,
    })
  })

  it('R2: a member’s own connection shows its status and tests inline', async ({ skip }) => {
    const session = memberSession()
    if (!session) return skip('no role of this app splits on managing connections')
    const w = world({
      servers: [server(1, { ownership: 'both' })],
      connections: [
        connection(21, ID(1), { ownerType: 'user', ownerUserId: IDS.user, label: 'Mine' }),
      ],
    })
    stub(w, {
      [`POST /api/integrations/connections/${ID(21)}/test`]: {
        state: 'healthy',
        checkedAt: new Date().toISOString(),
        problem: null,
      },
    })
    renderWithProviders(<MyConnections />, { route: MY_CONNECTIONS_PATH, session })
    const mine = await screen.findByRole('listitem', { name: 'Acme tracker' })
    expect(within(mine).getByText('Connected')).toBeInTheDocument()
    fireEvent.click(
      within(mine).getAllByRole('button', { name: 'Test connection' })[0] as HTMLElement
    )
    expect(
      await within(mine).findByText(/^Working\. Acme tracker answered just now\.$/)
    ).toBeVisible()
  })

  it('R2: each AI tool connection is a nav item with its logo and a dot until the person links their own account, and opens only its card', async ({
    skip,
  }) => {
    const session = memberSession()
    if (!session) return skip('no role of this app splits on managing connections')
    const w = world({
      servers: [
        server(1, { ownership: 'user', logo: LOGO }),
        server(2, { slug: 'notes-hub', title: 'Notes hub', ownership: 'both' }),
      ],
      connections: [
        connection(21, ID(2), { ownerType: 'user', ownerUserId: IDS.user, label: 'Mine' }),
      ],
    })
    stub(w)
    renderWithProviders(<MyConnections />, { route: MY_CONNECTIONS_PATH, session })
    const nav = await screen.findByRole('navigation', { name: 'My connections sections' })
    const tracker = within(nav).getByRole('tab', { name: /Acme tracker/ })
    expect(within(tracker).getByText(', needs connecting')).toBeInTheDocument()
    expect(within(nav).getByRole('tab', { name: /Notes hub/ })).not.toHaveTextContent(
      'needs connecting'
    )
    // The landing is the one still to connect, and only its card shows.
    expect(await screen.findByRole('listitem', { name: 'Acme tracker' })).toBeInTheDocument()
    expect(screen.queryByRole('listitem', { name: 'Notes hub' })).toBeNull()
    fireEvent.click(within(nav).getByRole('tab', { name: /Notes hub/ }))
    expect(await screen.findByRole('listitem', { name: 'Notes hub' })).toBeInTheDocument()
    expect(screen.queryByRole('listitem', { name: 'Acme tracker' })).toBeNull()
  })

  it('R6: the member’s view uses none of the technical words', async ({ skip }) => {
    const session = memberSession()
    if (!session) return skip('no role of this app splits on managing connections')
    const w = world({ servers: [server(1, { ownership: 'user' })], connections: [] })
    stub(w)
    const { container } = renderWithProviders(<MyConnections />, {
      route: MY_CONNECTIONS_PATH,
      session,
    })
    await screen.findByRole('listitem', { name: 'Acme tracker' })
    expect(mainViewText(container)).not.toMatch(JARGON)
  })
})

describe('My connections: choosing for a connection’s tools', () => {
  afterEach(() => vi.unstubAllGlobals())

  const OWN = ID(21)
  const URL_OWN = `/api/integrations/mcp/connections/${OWN}/tools`

  /** A person's own tool: the organisation's choice (`approval`), theirs (`mine`) and what applies. */
  const mineTool = (name: string, over: Record<string, unknown> = {}) => ({
    ...tool(name, { title: name }),
    mine: null as 'allow' | 'ask' | 'off' | null,
    effective: 'allow',
    ...over,
  })

  function own(init: { policy?: 'trusted_only' | 'any' } = {}) {
    const w = world({
      servers: [server(1, { ownership: 'both', logo: LOGO })],
      connections: [
        connection(21, ID(1), { ownerType: 'user', ownerUserId: IDS.user, label: 'Mine' }),
      ],
      policy: init.policy ?? 'any',
    })
    const state = {
      tools: [
        mineTool('search', { title: 'Search issues' }),
        mineTool('list_projects', { title: 'List projects', approval: 'ask', effective: 'ask' }),
        mineTool('create_issue', {
          title: 'Create issue',
          readOnlyHint: false,
          approval: 'ask',
          effective: 'ask',
          effectiveSideEffects: 'write',
          description: 'Opens a new issue.',
        }),
        mineTool('purge', {
          title: 'Purge everything',
          readOnlyHint: false,
          approval: 'off',
          effective: 'off',
          effectiveSideEffects: 'write',
          description: 'Deletes it all.',
        }),
      ],
    }
    const answer = () => ({
      connectionId: OWN,
      policy: w.state.policy,
      server: w.state.servers[0],
      fetchedAt: NOW,
      tools: state.tools,
    })
    const routes = {
      ...w.routes,
      [URL_OWN]: answer,
      [`PUT ${URL_OWN}`]: (init: RequestInit | undefined) => {
        for (const change of JSON.parse(String(init?.body)).tools) {
          state.tools = state.tools.map(t =>
            t.name === change.name
              ? {
                  ...t,
                  mine: change.approval,
                  effective: change.approval ?? t.approval,
                }
              : t
          )
        }
        return answer()
      },
      [`DELETE ${URL_OWN}`]: () => {
        state.tools = state.tools.map(t => ({ ...t, mine: null, effective: t.approval }))
        return answer()
      },
    }
    return { w, state, routes }
  }

  /** Every body sent to the person's own tools, in order. */
  const sent = (fetchMock: ReturnType<typeof stubFetch>) =>
    fetchMock.mock.calls
      .filter(([u, i]) => String(u).endsWith(URL_OWN) && i?.method === 'PUT')
      .map(([, i]) => JSON.parse(String(i?.body)))

  /** A person who may manage their own AI tool connection, and not the organisation's. */
  function person() {
    const me = instanceOf('IntegrationConnection', {
      integrationId: 'mcp',
      ownerType: 'user',
      ownerUserId: IDS.user,
    })
    const role = roleWhere(a => a.can('manage', me) && !a.can('update', mcpIntegration()))
    return role ? sessionFor(role) : null
  }
  const mcpIntegration = () => instanceOf('Integration', { integrationId: 'mcp' })

  async function open(session: NonNullable<ReturnType<typeof person>>, routes: object) {
    const fetchMock = stubFetch(routes as never)
    const view = renderWithProviders(<MyConnections />, { route: MY_CONNECTIONS_PATH, session })
    const mine = await screen.findByRole('listitem', { name: 'Acme tracker' })
    await within(mine).findByRole('region', { name: /^Tools/ })
    return { fetchMock, mine, ...view }
  }

  it('R2: the list is the admin’s own, a logo header and the two groups with one choice per tool, and offers all three unless the organisation turned it off', async ({
    skip,
  }) => {
    const session = person()
    if (!session) return skip('no role of this app lets a person manage only their own connection')
    const { routes } = own()
    const { mine } = await open(session, routes)
    // The logo header, then the groups the admin sees.
    expect(within(mine).getByRole('heading', { name: 'Acme tracker' })).toBeInTheDocument()
    expect(mine.querySelector(`img[src="${LOGO}"]`)).not.toBeNull()
    expect(within(mine).getByRole('list', { name: MCP_TOOL_GROUPS.read })).toBeInTheDocument()
    expect(within(mine).getByRole('list', { name: MCP_TOOL_GROUPS.write })).toBeInTheDocument()
    // Not the admin's: nothing to check for, nothing to correct.
    expect(within(mine).queryByRole('button', { name: 'Check for new tools' })).toBeNull()
    // All three, wherever the organisation started it.
    const choicesOf = (name: string) => {
      fireEvent.click(within(mine).getByRole('button', { name }))
      const menu = within(mine).getByRole('menu')
      const labels = within(menu)
        .getAllByRole('menuitemradio')
        .map(
          i =>
            `${i.querySelector('.font-medium')?.textContent}${(i as HTMLButtonElement).disabled ? ' (disabled)' : ''}`
        )
      fireEvent.keyDown(document, { key: 'Escape' })
      return { labels }
    }
    expect(choicesOf('Search issues: Always allow').labels).toEqual([
      'Always allow',
      'Needs approval',
      'Off',
    ])
    expect(choicesOf('Create issue: Needs approval').labels).toEqual([
      'Always allow',
      'Needs approval',
      'Off',
    ])
    // Where it chose Off: Off with a lock, its explanation the lock's name, and nothing to choose.
    expect(within(mine).queryByRole('button', { name: /^Purge everything:/ })).toBeNull()
    const lock = within(mine).getByRole('img', {
      name: `Purge everything: Off. ${LOCKED_BY_ORGANISATION_WORDS}`,
    })
    expect(lock).toHaveAttribute('tabindex', '0')
    expect(lock.closest('[data-tip]')).toHaveAttribute('data-tip', LOCKED_BY_ORGANISATION_WORDS)
    // A tool that follows the organisation's choice says nothing more: no label, no icon.
    expect(within(mine).queryByText(/Set by your organisation/)).toBeNull()
    const searchRow = within(mine)
      .getByRole('button', { name: 'Search issues: Always allow' })
      .closest('li') as HTMLElement
    expect(within(searchRow).queryAllByRole('img')).toHaveLength(0)
    expect(
      within(searchRow).queryByRole('button', { name: /^Back to your organisation/ })
    ).toBeNull()
  })

  it('R2: a choice sends that tool alone, and Back to your organisation’s setting is per tool and for all', async ({
    skip,
  }) => {
    const session = person()
    if (!session) return skip('no role of this app lets a person manage only their own connection')
    const { routes } = own()
    const { mine, fetchMock } = await open(session, routes)
    fireEvent.click(within(mine).getByRole('button', { name: 'Search issues: Always allow' }))
    fireEvent.click(within(mine).getByRole('menuitemradio', { name: /Needs approval/ }))
    await waitFor(() =>
      expect(requestBody(fetchMock, `PUT ${URL_OWN}`)).toEqual({
        tools: [{ name: 'search', approval: 'ask' }],
      })
    )
    fireEvent.click(
      await within(mine).findByRole('button', { name: 'Create issue: Needs approval' })
    )
    fireEvent.click(within(mine).getByRole('menuitemradio', { name: /Off/ }))
    await within(mine).findByRole('button', { name: 'Create issue: Off' })
    // Two tools are now the person's own: each shows a "your own choice" icon and its own way
    // back, naming the organisation's choice, and the list has one way back for all.
    const row = within(mine)
      .getByRole('button', { name: 'Search issues: Needs approval' })
      .closest('li') as HTMLElement
    const ownIcon = within(row).getByRole('img', { name: ownChoiceWords('allow') })
    expect(ownIcon.closest('[data-tip]')).toHaveAttribute('data-tip', ownChoiceWords('allow'))
    const createRow = within(mine)
      .getByRole('button', { name: 'Create issue: Off' })
      .closest('li') as HTMLElement
    expect(
      within(createRow).getByRole('button', { name: backToOrganisationWords('ask') })
    ).toBeInTheDocument()
    expect(
      within(mine).getByRole('button', { name: BACK_TO_ORGANISATION_LABEL })
    ).toBeInTheDocument()
    fireEvent.click(within(row).getByRole('button', { name: backToOrganisationWords('allow') }))
    await within(mine).findByRole('button', { name: 'Search issues: Always allow' })
    expect(sent(fetchMock).at(-1)).toEqual({ tools: [{ name: 'search', approval: null }] })
    expect(within(row).queryByRole('img', { name: ownChoiceWords('allow') })).toBeNull()
    // The one above the list, for all.
    fireEvent.click(within(mine).getByRole('button', { name: BACK_TO_ORGANISATION_LABEL }))
    await within(mine).findByRole('button', { name: 'Create issue: Needs approval' })
    expect(
      fetchMock.mock.calls.some(([u, i]) => String(u).endsWith(URL_OWN) && i?.method === 'DELETE')
    ).toBe(true)
    expect(within(mine).queryByRole('button', { name: /^Back to your organisation/ })).toBeNull()
  })

  it('R2: a group sets every tool in it the organisation left open, and never a tool it turned Off', async ({
    skip,
  }) => {
    const session = person()
    if (!session) return skip('no role of this app lets a person manage only their own connection')
    const { routes } = own()
    const { mine, fetchMock } = await open(session, routes)
    fireEvent.click(
      within(mine).getByRole('button', { name: 'Every tool that changes things: Needs approval' })
    )
    const menu = within(mine).getByRole('menu')
    fireEvent.click(within(menu).getByRole('menuitemradio', { name: /Off/ }))
    await waitFor(() =>
      expect(requestBody(fetchMock, `PUT ${URL_OWN}`)).toEqual({
        tools: [{ name: 'create_issue', approval: 'off' }],
      })
    )
  })

  it('R2: letting a tool that changes things run without asking is confirmed first', async ({
    skip,
  }) => {
    const session = person()
    if (!session) return skip('no role of this app lets a person manage only their own connection')
    const { routes } = own()
    const { mine, fetchMock } = await open(session, routes)
    fireEvent.click(within(mine).getByRole('button', { name: 'Create issue: Needs approval' }))
    fireEvent.click(within(mine).getByRole('menuitemradio', { name: /Always allow/ }))
    const dialog = await screen.findByRole('dialog')
    expect(sent(fetchMock)).toEqual([])
    fireEvent.click(within(dialog).getByRole('button', { name: /allow/i }))
    await within(mine).findByRole('button', { name: 'Create issue: Always allow' })
    expect(sent(fetchMock)).toEqual([{ tools: [{ name: 'create_issue', approval: 'allow' }] }])
  })

  it('R7: while every tool asks first the list says so, and an icon beside each tool set to Always allow explains it', async ({
    skip,
  }) => {
    const session = person()
    if (!session) return skip('no role of this app lets a person manage only their own connection')
    const { routes } = own({ policy: 'trusted_only' })
    const { mine } = await open(session, routes)
    expect(within(mine).getByText(policyOverrideNote('trusted_only') as string)).toBeInTheDocument()
    expect(within(mine).getAllByRole('img', { name: ASKS_ANYWAY_WORDS }).length).toBeGreaterThan(0)
  })

  it('R5: the choices follow the role matrix on the person’s own connection: a role that may only read it sees none', async ({
    skip,
  }) => {
    const me = instanceOf('IntegrationConnection', {
      integrationId: 'mcp',
      ownerType: 'user',
      ownerUserId: IDS.user,
    })
    const reader = roleWhere(a => a.can('read', me) && !a.can('update', me))
    if (!reader) return skip('no role of this app reads a connection it may not change')
    const { routes } = own()
    const fetchMock = stubFetch(routes as never)
    renderWithProviders(<MyConnections />, {
      route: MY_CONNECTIONS_PATH,
      session: sessionFor(reader),
    })
    await screen.findByRole('listitem', { name: 'Acme tracker' })
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(screen.queryByRole('region', { name: /^Tools/ })).toBeNull()
    expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith(URL_OWN))).toBe(false)
  })

  it('R6: the list says none of the technical words, with the choices opened and the tool described', async ({
    skip,
  }) => {
    const session = person()
    if (!session) return skip('no role of this app lets a person manage only their own connection')
    const { routes } = own()
    const { mine, container } = await open(session, routes)
    fireEvent.click(within(mine).getByRole('button', { name: 'More about Search issues' }))
    fireEvent.click(within(mine).getByRole('button', { name: 'Search issues: Always allow' }))
    expect(within(mine).getByText('Your organisation chose Always allow.')).toBeInTheDocument()
    expect(mainViewText(container)).not.toMatch(JARGON)
  })
})
