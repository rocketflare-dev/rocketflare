/**
 * Settings → AI tool connections (remote MCP servers) and My connections: each connection is one
 * item in the Integrations group with the integration card's design (one status, Test connection
 * answering inline, Connect or Reconnect for its sign-in, Turn off, Remove); an admin adds one with
 * a short form, chooses two plain levels of trust, picks which tools agents are offered, and sets the
 * organisation's rule. A member links their own account. Who sees what follows the role matrix on the
 * reserved `mcp` integration, never a role name. The tests are robust to an installed plugin adding
 * its own tabs: they look an item up by name inside the Integrations group.
 */

import { packRules } from '@casl/ability/extra'
import { roleThatCan, roleThatCannot } from '@rocketflare/kit-testkit/fixtures/roles'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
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

const server = (n: number, over: Record<string, unknown> = {}) => ({
  id: ID(n),
  slug: 'tracker',
  title: 'Acme tracker',
  url: 'https://mcp.acme.example/mcp',
  auth: { kind: 'oauth2' },
  ownership: 'org',
  trust: 'untrusted',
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
  exposed: false,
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
    tools: init.tools ?? [
      tool('search', { exposed: true, title: 'Search issues' }),
      tool('create_issue', {
        readOnlyHint: false,
        effectiveSideEffects: 'write',
        description: 'Opens a new issue.',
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
      updatedAt: null,
      updatedByUserId: null,
    }),
    '/api/integrations/connections': () => ({
      items: state.connections,
      pagination: { page: 1, pageSize: 200, total: state.connections.length, totalPages: 1 },
    }),
    'PUT /api/integrations/mcp/policy': (init: RequestInit | undefined) => {
      state.policy = body(init).mcpServers
      return { mcpServers: state.policy, updatedAt: NOW, updatedByUserId: null }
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
                exposed: change.exposed,
                sideEffects: change.sideEffects,
                effectiveSideEffects: change.sideEffects ?? (t.readOnlyHint ? 'read' : 'write'),
              }
            : t
        )
      }
      return toolsAnswer()
    }
    routes[`POST /api/integrations/mcp/servers/${s}/tools/refresh`] = () => toolsAnswer()
    routes[`PUT /api/integrations/mcp/servers/${s}/trust`] = (init: RequestInit | undefined) => {
      state.servers = state.servers.map(x => (x.id === s ? { ...x, trust: body(init).trust } : x))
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

/** The page as a reader sees it before opening anything: no `Details` content. */
function mainViewText(root: HTMLElement): string {
  const clone = root.cloneNode(true) as HTMLElement
  for (const d of clone.querySelectorAll('details')) {
    for (const child of [...d.children]) if (child.tagName !== 'SUMMARY') child.remove()
  }
  // What the form's fields hold (a typed address) is the person's own text, not the screen's.
  for (const input of clone.querySelectorAll('input, select, textarea')) input.remove()
  return clone.textContent ?? ''
}

const JARGON = /\b(mcp|server|token|endpoint|oauth|scope|slug|webhook|payload|tenant)\b/i

describe('Settings → AI tool connections', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('R2: each connection is its own item in the Integrations group, with a dot when it needs attention, and AI tool connections sits with AI', async ({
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
    // Where they are managed sits with the AI settings, apart from the connections themselves.
    expect(within(group).queryByRole('tab', { name: 'AI tool connections' })).toBeNull()
    expect(
      within(screen.getByRole('tablist', { name: 'AI' })).getByRole('tab', {
        name: 'AI tool connections',
      })
    ).toBeInTheDocument()
    expect(within(group).getByRole('tab', { name: 'Acme tracker' })).toBeInTheDocument()
    expect(
      within(group).getByRole('tab', { name: /Team notes.*needs attention/ })
    ).toBeInTheDocument()
    fireEvent.click(within(group).getByRole('tab', { name: /Team notes/ }))
    const notes = await screen.findByRole('listitem', { name: 'Team notes' })
    expect(within(notes).getByText('Reconnect needed')).toBeInTheDocument()
    expect(screen.queryByRole('listitem', { name: 'Acme tracker' })).toBeNull()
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
        ownership: 'org',
        trust: 'untrusted',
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
    expect(within(c).getByText('Agents are offered 1 of its 3 tools.')).toBeInTheDocument()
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

  it('R2: trust is two plain choices, and changing it asks first', async ({ skip }) => {
    const role = admin()
    if (!role) return skip('no role of this app manages integrations')
    const w = world()
    const fetchMock = stub(w)
    await renderServerTab(role)
    const c = card()
    const ask = within(c).getByRole('radio', { name: /Ask before each use/ })
    const run = within(c).getByRole('radio', { name: /Allowed to run without asking/ })
    expect(ask).toBeChecked()
    expect(
      within(c).getByText('Anything it does that changes data still asks first.', { exact: false })
    ).toBeInTheDocument()
    fireEvent.click(run)
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/Let Acme tracker run without asking\?/)).toBeInTheDocument()
    expect(
      requestBody(fetchMock, `PUT /api/integrations/mcp/servers/${ID(1)}/trust`)
    ).toBeUndefined()
    // Cancel leaves it as it was.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(ask).toBeChecked()
    fireEvent.click(run)
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: 'Allow without asking',
      })
    )
    await waitFor(() =>
      expect(requestBody(fetchMock, `PUT /api/integrations/mcp/servers/${ID(1)}/trust`)).toEqual({
        trust: 'trusted',
      })
    )
    await waitFor(() =>
      expect(
        within(card()).getByRole('radio', { name: /Allowed to run without asking/ })
      ).toBeChecked()
    )
  })

  it('R2: the tool picker lists each tool with its description, whether it reads or changes things, and an Allowed switch; a tool that cannot be allowed is greyed with the reason', async ({
    skip,
  }) => {
    const role = admin()
    if (!role) return skip('no role of this app manages integrations')
    const w = world()
    const fetchMock = stub(w)
    await renderServerTab(role)
    const c = card()
    const search = await within(c).findByRole('checkbox', {
      name: 'Let chat and agents use Search issues',
    })
    expect(search).toBeChecked()
    // A row is the tool's name and its switch; what it does opens from the (i).
    expect(within(c).queryByText('Does search for you.')).toBeNull()
    fireEvent.click(within(c).getByRole('button', { name: 'About Search issues' }))
    fireEvent.click(within(c).getByRole('button', { name: 'About create_issue' }))
    expect(within(c).getByText('Does search for you.')).toBeInTheDocument()
    expect(within(c).getByText('Opens a new issue.')).toBeInTheDocument()
    // Grouped by what each does: the read in Only read, the write in Can change things.
    expect(
      within(within(c).getByRole('list', { name: 'Only read' })).getByText('Does search for you.')
    ).toBeInTheDocument()
    expect(
      within(within(c).getByRole('list', { name: 'Can change things' })).getByText(
        'Opens a new issue.'
      )
    ).toBeInTheDocument()
    // A tool that has a problem: greyed, with a plain reason, and nothing to switch.
    expect(within(c).getByText(/Another tool has almost the same name/)).toBeInTheDocument()
    expect(within(c).queryByRole('checkbox', { name: /Let chat and agents use broken/ })).toBeNull()
    // Offering one tool sends that tool alone.
    fireEvent.click(
      within(c).getByRole('checkbox', { name: 'Let chat and agents use create_issue' })
    )
    await waitFor(() =>
      expect(requestBody(fetchMock, `PUT /api/integrations/mcp/servers/${ID(1)}/tools`)).toEqual({
        tools: [{ name: 'create_issue', exposed: true, sideEffects: null }],
      })
    )
    // The admin's word over the service's, from the row's menu: it moves to the other group.
    fireEvent.click(within(c).getByRole('button', { name: 'Treat as changing things' }))
    await waitFor(() =>
      expect(
        JSON.parse(
          String(fetchMock.mock.calls.filter(([, i]) => i?.method === 'PUT').at(-1)?.[1]?.body)
        )
      ).toEqual({ tools: [{ name: 'search', exposed: true, sideEffects: 'write' }] })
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

  it('R2: tools are grouped, those that only read before those that can change things, each A to Z', async ({
    skip,
  }) => {
    const role = admin()
    if (!role) return skip('no role of this app manages integrations')
    stub(world())
    await renderServerTab(role)
    const c = card()
    await within(c).findByRole('checkbox', { name: 'Let chat and agents use Search issues' })
    const lists = within(c).getAllByRole('list', {
      name: /Only read|Can change things|Cannot be used/,
    })
    expect(lists.map(l => l.getAttribute('aria-label'))).toEqual(
      ['Only read', 'Can change things', 'Cannot be used'].filter(label =>
        lists.some(l => l.getAttribute('aria-label') === label)
      )
    )
    for (const list of lists) {
      const names = [...list.querySelectorAll(':scope > li')].map(
        li => li.querySelector('p')?.textContent ?? ''
      )
      expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)))
    }
  })

  it('R2: one switch per group turns every tool in it on or off at once, never a tool that cannot be used', async ({
    skip,
  }) => {
    const role = admin()
    if (!role) return skip('no role of this app manages integrations')
    const w = world()
    const fetchMock = stub(w)
    await renderServerTab(role)
    const c = card()
    await within(c).findByRole('checkbox', { name: 'Let chat and agents use Search issues' })
    const lastPut = () => {
      const calls = fetchMock.mock.calls.filter(([, i]) => i?.method === 'PUT')
      return JSON.parse(String(calls.at(-1)?.[1]?.body)) as {
        tools: { name: string; exposed: boolean }[]
      }
    }
    fireEvent.click(
      within(c).getByRole('checkbox', { name: 'Turn on every tool that can change things' })
    )
    await waitFor(() => expect(lastPut().tools.map(t => t.name)).toContain('create_issue'))
    expect(lastPut().tools.every(t => t.exposed)).toBe(true)
    expect(lastPut().tools.map(t => t.name)).not.toContain('broken')
    // Every read is on already, so its switch turns them all off.
    fireEvent.click(
      within(c).getByRole('checkbox', { name: 'Turn off every tool that only reads' })
    )
    await waitFor(() => expect(lastPut().tools.every(t => !t.exposed)).toBe(true))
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
    const off = await screen.findByRole('radio', { name: /Turned off/ })
    await waitFor(() => expect(off).toBeChecked())
    expect(
      screen.getByRole('radio', { name: /Only those allowed to run without asking/ })
    ).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: /^All/ })).toBeInTheDocument()
    expect(screen.getByText(/Nothing is available until you choose here/)).toBeInTheDocument()
    // Off: nothing can be added.
    expect(screen.getByRole('button', { name: 'Add an AI tool connection' })).toBeDisabled()
    fireEvent.click(screen.getByRole('radio', { name: /Only those allowed to run without asking/ }))
    await waitFor(() =>
      expect(requestBody(fetchMock, 'PUT /api/integrations/mcp/policy')).toEqual({
        mcpServers: 'trusted_only',
      })
    )
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Add an AI tool connection' })).toBeEnabled()
    )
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
    expect(await within(c).findByText('Turned off')).toBeInTheDocument()
    expect(within(c).getByText(/AI tool connections are turned off/)).toBeInTheDocument()
    expect(within(c).queryByText('What agents can use')).toBeNull()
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
    await screen.findByRole('radio', { name: /Turned off/ })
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

  it('R6: the main view of the list, a connection, its tools and the add form uses none of the technical words', async ({
    skip,
  }) => {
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
    const overview = view.container.querySelector('[role="tabpanel"]') as HTMLElement
    expect(mainViewText(overview)).not.toMatch(JARGON)
    fireEvent.click(screen.getByRole('button', { name: 'Add an AI tool connection' }))
    await screen.findByRole('heading', { name: 'Add an AI tool connection' })
    expect(
      mainViewText(view.container.querySelector('[role="tabpanel"]') as HTMLElement)
    ).not.toMatch(JARGON)
    view.unmount()
    const page = await renderServerTab(role)
    await screen.findByRole('checkbox', { name: 'Let chat and agents use Search issues' })
    const main = mainViewText(page.container.querySelector('[role="tabpanel"]') as HTMLElement)
    expect(main).toMatch(/Reconnect needed/)
    expect(main).not.toMatch(JARGON)
    // The technical part is there, one click away.
    const details = within(card()).getByText('Details').closest('details') as HTMLElement
    expect(details.textContent).toContain('https://mcp.acme.example/mcp')
    expect(details.textContent).toContain('tracker_')
    expect(details.textContent).toContain('invalid_token from the mcp endpoint')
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
      returnTo: MY_CONNECTIONS_PATH,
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
