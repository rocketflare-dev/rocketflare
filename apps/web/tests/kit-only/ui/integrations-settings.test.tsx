/**
 * Settings → Integrations and My connections: one card per integration with ONE plain status and ONE
 * main button; every problem says what happened and carries the button that fixes it; technical
 * detail sits in "Technical details"; an API key is write-only. Who sees what follows the role matrix
 * (`Integration`, `IntegrationConnection`), never a role name, so an app changes it in its cells.
 */

import { CALLBACK_ERROR_CODES } from '@rocketflare/kit-integrations/callback'
import { roleThatCan, roleThatCannot } from '@rocketflare/kit-testkit/fixtures/roles'
import { IntegrationCards } from '@rocketflare/kit-ui/components/integrations/IntegrationCards'
import {
  CALLBACK_ERROR_WORDS,
  SHARE_ACCOUNT_LABEL,
  shareAccountWarning,
} from '@rocketflare/kit-ui/display/integrations'
import {
  ASKING_LEAVES_OTHER_APPS_WORDS,
  ASKS_IN_RUNS_WORDS,
  allowWritesWords,
  BACK_TO_ORGANISATION_LABEL,
} from '@rocketflare/kit-ui/display/mcp'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { Route, Routes, useLocation } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ADMIN_INTEGRATIONS_GUARD,
  INTEGRATIONS_SETTINGS_GUARD,
  MY_CONNECTIONS_GUARD,
} from '@/ui/pages/integrations-guards'
import MyConnections from '@/ui/pages/MyConnections'
import IntegrationsLanding from '@/ui/pages/settings/IntegrationsLanding'
import SettingsLayout from '@/ui/pages/settings/SettingsLayout'
import {
  makeSession,
  makeTenant,
  renderWithProviders,
  requestBody,
  rulesFor,
  stubFetch,
} from '../../ui/helpers/renderWithProviders'

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

const descriptor = (over: Record<string, unknown>) => ({
  id: 'calendar',
  unit: 'kit:integrations',
  title: 'Calendar',
  description: 'Keeps your calendars up to date.',
  iconUrl: null,
  auth: ['oauth2'],
  oauthFlows: ['auth_code'],
  ownership: 'both',
  many: false,
  credentialFields: [],
  permissions: ['Can read calendars'],
  available: true,
  baseUrl: null,
  ...over,
})

const installation = (integrationId: string, over: Record<string, unknown> = {}) => ({
  id: ID(900),
  integrationId,
  enabled: true,
  appMode: 'operator',
  hasOwnAppSecret: false,
  ownAppClientId: null,
  ownAppSecretExpiresAt: null,
  externalTenantId: null,
  baseUrl: null,
  policy: { allowUserConnections: true, extraScopes: [] },
  settings: {},
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:00Z',
  updatedByUserId: null,
  ...over,
})

const connection = (id: number, integrationId: string, over: Record<string, unknown> = {}) => ({
  id: ID(id),
  integrationId,
  installationId: ID(900),
  ownerType: 'org',
  ownerUserId: null,
  label: 'Acme workspace',
  externalAccountId: 'acct-77',
  state: 'healthy',
  scopes: ['Calendars.Read'],
  lastProblem: null,
  healthCheckedAt: '2026-12-22T08:00:00Z',
  lastUsedAt: null,
  credentialExpiresAt: null,
  createdAt: '2026-12-01T00:00:00Z',
  createdByUserId: null,
  ...over,
})

/** A working integration, a broken one, a key-based one and one nobody has connected. */
const overview = {
  items: [
    {
      integration: descriptor({ id: 'calendar', title: 'Calendar' }),
      installation: installation('calendar'),
      organisationConnections: [connection(1, 'calendar')],
      myConnections: [],
    },
    {
      integration: descriptor({
        id: 'mail365',
        title: 'Microsoft 365',
        permissions: ['Can read email'],
      }),
      installation: installation('mail365'),
      organisationConnections: [
        connection(2, 'mail365', {
          state: 'needs_reconnect',
          lastProblem: {
            code: 'invalid_grant',
            message: 'AADSTS70008 refresh token revoked',
            at: '2026-12-21T00:00:00Z',
          },
        }),
      ],
      myConnections: [],
    },
    {
      integration: descriptor({
        id: 'ledger',
        title: 'Ledger',
        auth: ['api_key'],
        oauthFlows: [],
        ownership: 'org',
        permissions: ['Can read invoices'],
        credentialFields: [
          {
            name: 'apiKey',
            label: 'API key',
            secret: true,
            help: 'Find it in your Ledger account.',
          },
        ],
      }),
      installation: null,
      organisationConnections: [],
      myConnections: [],
    },
    {
      integration: descriptor({ id: 'notes', title: 'Notes', ownership: 'user' }),
      installation: installation('notes'),
      organisationConnections: [],
      myConnections: [connection(4, 'notes', { ownerType: 'user', ownerUserId: ID(5) })],
    },
  ],
}

function stub(extra: Record<string, unknown> = {}) {
  return stubFetch({
    '/api/integrations': overview,
    ...extra,
  })
}

function manager() {
  return roleThatCan('manage', 'Integration')
}

function sessionFor(role: NonNullable<ReturnType<typeof manager>>) {
  return makeSession({
    tenant: makeTenant({ role }),
    features: ['integrations'],
    permissions: rulesFor(role, false, ['integrations']),
  })
}

/** Words that mean nothing to someone who has never heard how a sign-in works. */
const JARGON = /oauth|token|scope|webhook|endpoint|tenant|payload|api key|\bmcp\b|server|\bid\b/i

const TITLES: Record<string, string> = {
  calendar: 'Calendar',
  mail365: 'Microsoft 365',
  ledger: 'Ledger',
  notes: 'Notes',
}

/** One integration's page: `/settings/integrations/:id` lands on `?tab=integration-<id>`. */
async function renderAdminTab(
  role: NonNullable<ReturnType<typeof manager>>,
  id = 'calendar',
  title = TITLES[id]
) {
  const view = renderWithProviders(<SettingsLayout />, {
    route: `/settings?tab=integration-${id}`,
    session: sessionFor(role),
  })
  await screen.findByRole('heading', { name: title })
  return view
}

/** A card's main-row button: the first in the card, before the ones in its sections. */
const mainButton = (card: HTMLElement, name: string) =>
  within(card).getAllByRole('button', { name })[0] as HTMLElement

/** The page's plain words: everything but each card's "Technical details" section. */
function mainViewText(root: HTMLElement): string {
  const clone = root.cloneNode(true) as HTMLElement
  for (const h of clone.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
    if (h.textContent === 'Technical details') h.closest('[role="region"]')?.remove()
  }
  return clone.textContent ?? ''
}

describe('Settings → Integrations', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('R2: a working and a broken integration each show one status and one fixing button', async ({
    skip,
  }) => {
    const role = manager()
    if (!role) return skip('no role of this app manages integrations')
    stub()
    await renderAdminTab(role)
    const calendar = screen.getByRole('listitem', { name: 'Calendar' })
    expect(within(calendar).getByText('Connected')).toBeInTheDocument()
    expect(mainButton(calendar, 'Test connection')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('tab', { name: /Microsoft 365/ }))
    const mail = await screen.findByRole('listitem', { name: 'Microsoft 365' })
    expect(within(mail).getByText('Reconnect needed')).toBeInTheDocument()
    expect(
      within(mail).getByText(/Microsoft 365 stopped accepting our sign-in\. Reconnect to keep/)
    ).toBeInTheDocument()
    expect(mainButton(mail, 'Reconnect')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('tab', { name: /Ledger/ }))
    const ledger = await screen.findByRole('listitem', { name: 'Ledger' })
    expect(mainButton(ledger, 'Connect')).toBeInTheDocument()
  })

  it('an integration the code declares lists its tools, and a choice is saved for that tool', async () => {
    const role = manager()
    if (!role) return
    const tool = (name: string, over: Record<string, unknown> = {}) => ({
      name,
      title: null,
      description: null,
      readOnlyHint: false,
      approval: 'ask',
      sideEffects: null,
      effectiveSideEffects: 'write',
      agentName: `calendar_${name}`,
      problem: null,
      ...over,
    })
    const [calendar, ...rest] = overview.items
    const fetchMock = stub({
      '/api/integrations': {
        items: [
          {
            ...calendar,
            declaredTools: {
              policy: 'any',
              fetchedAt: '2026-12-26T10:00:00.000Z',
              missing: [],
              tools: [tool('create_event')],
            },
          },
          ...rest,
        ],
      },
      'PUT /api/integrations/calendar/installation': installation('calendar'),
    })
    await renderAdminTab(role)
    fireEvent.click(await screen.findByRole('button', { name: /^create.event: Needs approval/i }))
    fireEvent.click(screen.getByRole('menuitemradio', { name: /^Always allow/ }))
    // A tool that changes things is confirmed first.
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: /allow/i })
    )
    await waitFor(() =>
      expect(requestBody(fetchMock, 'PUT /api/integrations/calendar/installation')).toEqual({
        policy: { tools: { create_event: { approval: 'allow' } } },
      })
    )
    expect(screen.queryByRole('button', { name: /Check for new tools/ })).toBeNull()
  })

  it('says a tool asks in agent runs, and Always allow can be chosen again to end that', async () => {
    const role = manager()
    if (!role) return
    const PUT = 'PUT /api/integrations/calendar/installation'
    const [calendar, ...rest] = overview.items
    const tool = {
      name: 'create_event',
      title: null,
      description: null,
      readOnlyHint: false,
      approval: 'allow',
      asksInRuns: true,
      sideEffects: null,
      effectiveSideEffects: 'write',
      agentName: 'calendar_create_event',
      problem: null,
    }
    const declaredTools = { policy: 'any', fetchedAt: null, missing: [], tools: [tool] }
    const fetchMock = stub({
      '/api/integrations': { items: [{ ...calendar, declaredTools }, ...rest] },
      [PUT]: installation('calendar'),
    })
    await renderAdminTab(role)
    expect(await screen.findByRole('img', { name: ASKS_IN_RUNS_WORDS })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /^create.event: Always allow/i }))
    fireEvent.click(screen.getByRole('menuitemradio', { name: /^Always allow/ }))
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: /allow/i })
    )
    await waitFor(() =>
      expect(requestBody(fetchMock, PUT)).toEqual({
        policy: { tools: { create_event: { approval: 'allow' } } },
      })
    )
  })

  describe('whether it is on', () => {
    const PUT = 'PUT /api/integrations/files/installation'
    const files = (over: object, installed: unknown) => ({
      integration: descriptor({ id: 'files', title: 'Files', ownership: 'user', ...over }),
      installation: installed,
      organisationConnections: [],
      myConnections: [],
    })
    const strip = () => screen.findByRole('group', { name: 'On or off' })
    const open = async (item: unknown) => {
      const role = manager()
      if (!role) throw new Error('no role of this app manages integrations')
      const fetchMock = stub({
        '/api/integrations': { items: [item] },
        [PUT]: installation('files'),
      })
      await renderAdminTab(role, 'files', 'Files')
      return fetchMock
    }

    it('is said in words beside the button that changes it', async () => {
      await open(files({}, installation('files')))
      expect(await strip()).toHaveTextContent(/^On.*Each person connects their own account/)
      expect(within(await strip()).getByRole('button', { name: 'Turn off' })).toBeInTheDocument()
    })

    it('is off until an admin turns it on', async () => {
      const fetchMock = await open(files({}, installation('files', { enabled: false })))
      expect(await strip()).toHaveTextContent(/^Off.*Nobody can use it/)
      fireEvent.click(within(await strip()).getByRole('button', { name: 'Turn on' }))
      await waitFor(() => expect(requestBody(fetchMock, PUT)).toEqual({ enabled: true }))
    })

    it('with no app from the operator, asks for one first and offers nothing it cannot do', async () => {
      const fetchMock = await open(files({ available: false, needsOwnApp: true }, null))
      expect(await strip()).toHaveTextContent(/^Not set up.*Add your Files app below/)
      expect(screen.queryByRole('button', { name: 'Turn on' })).toBeNull()
      const first = screen.getByRole('region', { name: 'First, add your Files app' })
      expect(first).toHaveTextContent(/cannot be turned on without one/)
      expect(within(first).queryByRole('button', { name: 'Cancel' })).toBeNull()
      fireEvent.change(within(first).getByLabelText('App ID'), { target: { value: 'ours' } })
      fireEvent.change(within(first).getByLabelText('App secret'), { target: { value: 's' } })
      fireEvent.click(within(first).getByRole('button', { name: 'Save' }))
      await waitFor(() =>
        expect(requestBody(fetchMock, PUT)).toMatchObject({
          appMode: 'own_app',
          ownApp: { clientId: 'ours', clientSecret: 's' },
        })
      )
    })

    it('with that app saved, never offers a provided one', async () => {
      const own = {
        enabled: false,
        appMode: 'own_app',
        hasOwnAppSecret: true,
        ownAppClientId: 'ours',
      }
      await open(files({ needsOwnApp: true }, installation('files', own)))
      expect(within(await strip()).getByRole('button', { name: 'Turn on' })).toBeInTheDocument()
      expect(screen.getByRole('region', { name: 'Your Files app' })).toHaveTextContent('ours')
      expect(screen.queryByRole('button', { name: 'Use the provided app again' })).toBeNull()
    })
  })

  describe('an integration with the app’s own tools', () => {
    const PUT = 'PUT /api/integrations/calendar/installation'
    const tool = (name: string, over: Record<string, unknown> = {}) => ({
      name,
      title: null,
      description: null,
      readOnlyHint: true,
      approval: 'allow',
      sideEffects: null,
      effectiveSideEffects: 'read',
      agentName: `calendar_${name}`,
      problem: null,
      ...over,
    })
    const item = (over: Record<string, unknown> = {}) => ({
      ...overview.items[0],
      declaredTools: {
        policy: 'any',
        appTools: true,
        fetchedAt: null,
        missing: [],
        tools: [
          tool('list_events'),
          tool('send_invite', {
            approval: 'ask',
            asksSometimes: true,
            readOnlyHint: false,
            effectiveSideEffects: 'write',
          }),
        ],
      },
      ...over,
    })

    it('saves a choice, says what asking means for other apps, and has nothing to correct', async () => {
      const role = manager()
      if (!role) return
      const fetchMock = stub({
        '/api/integrations': { items: [item()] },
        [PUT]: installation('calendar'),
      })
      await renderAdminTab(role)
      expect(
        await screen.findByText(new RegExp(ASKING_LEAVES_OTHER_APPS_WORDS))
      ).toBeInTheDocument()
      // It starts by asking for some uses: Needs approval may be chosen, for every use.
      fireEvent.click(screen.getByRole('button', { name: /^send.invite: Needs approval/i }))
      fireEvent.click(screen.getByRole('menuitemradio', { name: /^Needs approval/ }))
      await waitFor(() =>
        expect(requestBody(fetchMock, PUT)).toEqual({
          policy: { tools: { send_invite: { approval: 'ask' } } },
        })
      )
      for (const row of screen.getAllByRole('button', { expanded: false })) fireEvent.click(row)
      expect(await screen.findByText('It only reads.')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /only reads|change things/i })).toBeNull()
      expect(screen.queryByRole('button', { name: /Check for new tools/ })).toBeNull()
    })

    it('shows a tool’s own warning, under the kit’s words, before an admin chooses Always allow', async () => {
      const role = manager()
      if (!role) return
      const fetchMock = stub({
        '/api/integrations': {
          items: [
            item({
              declaredTools: {
                ...item().declaredTools,
                tools: [
                  // One that only reads is asked about too, for its warning.
                  tool('read_mail', { approval: 'ask', warning: 'Mail can carry a trick.' }),
                  tool('send_mail', {
                    approval: 'ask',
                    warning: 'It writes to anybody.',
                    readOnlyHint: false,
                    effectiveSideEffects: 'write',
                  }),
                ],
              },
            }),
          ],
        },
        [PUT]: installation('calendar'),
      })
      await renderAdminTab(role)
      const choose = async (name: RegExp) => {
        fireEvent.click(await screen.findByRole('button', { name }))
        fireEvent.click(screen.getByRole('menuitemradio', { name: /^Always allow/ }))
        return within(await screen.findByRole('dialog'))
      }
      const send = await choose(/^send.mail: Needs approval/i)
      expect(send.getByText('It writes to anybody.')).toBeInTheDocument()
      expect(
        send.getByText(allowWritesWords('Calendar', 'send_mail').message, { exact: false })
      ).toBeInTheDocument()
      fireEvent.click(send.getByRole('button', { name: 'Cancel' }))
      const read = await choose(/^read.mail: Needs approval/i)
      expect(read.getByText('Mail can carry a trick.')).toBeInTheDocument()
      expect(requestBody(fetchMock, PUT)).toBeUndefined()
      fireEvent.click(read.getByRole('button', { name: 'Always allow' }))
      await waitFor(() =>
        expect(requestBody(fetchMock, PUT)).toEqual({
          policy: { tools: { read_mail: { approval: 'allow' } } },
        })
      )
    })

    it('shares the organisation’s account only after saying what that opens, and stops in one click', async () => {
      const role = manager()
      if (!role) return
      let shared = false
      const fetchMock = stub({
        '/api/integrations': () => ({
          items: [
            item({
              installation: installation('calendar', {
                policy: {
                  allowUserConnections: true,
                  extraScopes: [],
                  shareOrganisationAccount: shared,
                },
              }),
            }),
          ],
        }),
        [PUT]: (init: RequestInit | undefined) => {
          shared = JSON.parse(String(init?.body)).policy.shareOrganisationAccount
          return installation('calendar')
        },
      })
      await renderAdminTab(role)
      const toggle = () => screen.findByRole('checkbox', { name: SHARE_ACCOUNT_LABEL })
      fireEvent.click(screen.getByRole('tab', { name: 'Configuration' }))
      expect(await toggle()).not.toBeChecked()
      fireEvent.click(await toggle())
      const words = shareAccountWarning('Calendar')
      const dialog = await screen.findByRole('dialog')
      expect(within(dialog).getByText(words.message)).toBeInTheDocument()
      expect(requestBody(fetchMock, PUT)).toBeUndefined()
      fireEvent.click(within(dialog).getByRole('button', { name: words.confirm }))
      await waitFor(async () => expect(await toggle()).toBeChecked())
      expect(requestBody(fetchMock, PUT)).toEqual({ policy: { shareOrganisationAccount: true } })
      fireEvent.click(await toggle())
      await waitFor(async () => expect(await toggle()).not.toBeChecked())
      expect(words.message).not.toMatch(JARGON)
    })

    it('has nothing to share where only people or only the organisation connect', async () => {
      const role = manager()
      if (!role) return
      stub({ '/api/integrations': { items: [overview.items[3]] } })
      await renderAdminTab(role, 'notes')
      expect(screen.queryByRole('checkbox', { name: SHARE_ACCOUNT_LABEL })).toBeNull()
    })
  })

  describe('an integration with several products', () => {
    const PUT = 'PUT /api/integrations/notes/installation'
    const tool = (name: string) => ({
      name,
      title: null,
      description: null,
      readOnlyHint: true,
      approval: 'allow',
      sideEffects: null,
      effectiveSideEffects: 'read',
      agentName: null,
      problem: null,
    })
    const product = (key: string, title: string, on: boolean) => ({
      key,
      title,
      permissions: [`Can read ${key}`],
      on,
      fetchedAt: null,
    })
    const item = (
      over: Record<string, unknown> = {},
      installed: unknown = installation('notes')
    ) => ({
      integration: descriptor({
        id: 'notes',
        title: 'Notes',
        ownership: 'user',
        permissions: [],
        limitsAccounts: true,
      }),
      installation: installed,
      organisationConnections: [],
      myConnections: [],
      declaredTools: {
        policy: 'any',
        fetchedAt: null,
        missing: [],
        tools: [tool('pages.list'), tool('files.list')],
      },
      products: [product('pages', 'Pages', true), product('files', 'Files', false)],
      ...over,
    })

    it('has a switch for each and the tools of those that are on, with nobody connected', async () => {
      const role = manager()
      if (!role) return
      const fetchMock = stub({
        '/api/integrations': { items: [item()] },
        [PUT]: installation('notes'),
      })
      await renderAdminTab(role, 'notes')
      fireEvent.click(await screen.findByRole('tab', { name: 'Tools' }))
      expect(screen.getByRole('region', { name: /^Pages tools/ })).toBeInTheDocument()
      expect(screen.queryByRole('region', { name: /^Files tools/ })).toBeNull()
      // One product is on: there is no other to choose.
      expect(screen.queryByRole('combobox', { name: 'Product' })).toBeNull()
      expect(screen.queryByText('Not connected')).toBeNull()
      fireEvent.click(screen.getByRole('tab', { name: 'Products' }))
      expect(screen.getByText('Can read pages')).toBeInTheDocument()
      fireEvent.click(screen.getByRole('checkbox', { name: 'Files' }))
      await waitFor(() =>
        expect(requestBody(fetchMock, PUT)).toEqual({ policy: { servers: { files: true } } })
      )
    })

    describe('while AI tool connections are off for the organisation', () => {
      const POLICY = 'PUT /api/integrations/mcp/policy'
      const what = /Nobody can use Notes’s tools yet/
      const withPolicy = (policy: string, enabled = true) =>
        item(
          { declaredTools: { ...item().declaredTools, policy } },
          installation('notes', { enabled })
        )

      it('says over every tab that nobody can use the tools, and turns them on', async () => {
        const role = manager()
        if (!role) return
        const items = [withPolicy('off')]
        const fetchMock = stub({
          '/api/integrations': () => ({ items }),
          [POLICY]: () => {
            items[0] = withPolicy('any')
            return {
              mcpServers: 'any',
              toolsCacheMinutes: 60,
              updatedAt: null,
              updatedByUserId: null,
            }
          },
        })
        await renderAdminTab(role, 'notes')
        const notice = await screen.findByRole('group', { name: what })
        expect(screen.getByRole('tab', { name: 'Products', selected: true })).toBeInTheDocument()
        expect(notice.textContent).not.toMatch(JARGON)
        fireEvent.click(screen.getByRole('tab', { name: 'Tools' }))
        expect(screen.getByRole('group', { name: what })).toBeInTheDocument()
        // Said once.
        expect(screen.queryByText(/so agents use none of these tools/)).toBeNull()
        fireEvent.click(within(notice).getByRole('button', { name: 'Turn on AI tool connections' }))
        await waitFor(() => expect(requestBody(fetchMock, POLICY)).toEqual({ mcpServers: 'any' }))
        await waitFor(() => expect(screen.queryByRole('group', { name: what })).toBeNull())
      })

      it('says whom to ask, with no button, to whoever may not change that setting', async () => {
        const role = manager()
        if (!role) return
        stub({ '/api/integrations': { items: [withPolicy('off')] } })
        const session = sessionFor(role)
        renderWithProviders(<IntegrationCards scope="org" returnTo="/settings" only="notes" />, {
          session: {
            ...session,
            permissions: [
              ...(session.permissions ?? []),
              ['update', 'Integration', { integrationId: 'mcp' }, 1],
            ] as never,
          },
        })
        const notice = await screen.findByRole('group', { name: what })
        expect(notice).toHaveTextContent('Ask someone who manages AI tool connections')
        expect(within(notice).queryByRole('button')).toBeNull()
      })

      it('says nothing while they are on, asking first or not, nor to a person on My connections', async () => {
        const role = manager()
        if (!role) return
        // The last is an integration that is itself off: its own button comes first.
        for (const shown of [
          withPolicy('any'),
          withPolicy('trusted_only'),
          withPolicy('off', false),
        ]) {
          stub({ '/api/integrations': { items: [shown] } })
          const view = await renderAdminTab(role, 'notes')
          expect(screen.queryByRole('group', { name: what })).toBeNull()
          view.unmount()
        }
        const mine = {
          ...withPolicy('off'),
          myConnections: [connection(9, 'notes', { ownerType: 'user', ownerUserId: ID(1) })],
        }
        stub({ '/api/integrations': { items: [mine] } })
        renderWithProviders(
          <IntegrationCards scope="mine" returnTo="/connections" only="notes" />,
          {
            session: sessionFor(role),
          }
        )
        fireEvent.click(await screen.findByRole('tab', { name: 'Tools' }))
        expect(screen.getByText(/Ask an admin to turn them on/)).toBeInTheDocument()
        expect(screen.queryByRole('button', { name: 'Turn on AI tool connections' })).toBeNull()
      })
    })

    it('opens on its products, keeps the rest in tabs, and shows one product’s tools at a time', async () => {
      const role = manager()
      if (!role) return
      const both = [product('pages', 'Pages', true), product('files', 'Files', true)]
      stub({ '/api/integrations': { items: [item({ products: both })] } })
      await renderAdminTab(role, 'notes')
      expect((await screen.findAllByRole('tab', { selected: true })).at(-1)).toHaveTextContent(
        'Products'
      )
      expect(screen.getByRole('region', { name: 'Products' })).toBeInTheDocument()
      expect(screen.queryByRole('region', { name: 'Technical details' })).toBeNull()
      fireEvent.click(screen.getByRole('tab', { name: 'Tools' }))
      expect(screen.queryByRole('region', { name: 'Products' })).toBeNull()
      fireEvent.change(screen.getByRole('combobox', { name: 'Product' }), {
        target: { value: 'files' },
      })
      expect(screen.getByRole('region', { name: /^Files tools/ })).toBeInTheDocument()
      expect(screen.queryByRole('region', { name: /^Pages tools/ })).toBeNull()
      fireEvent.click(screen.getByRole('tab', { name: 'Configuration' }))
      expect(screen.getByRole('region', { name: 'Who can connect' })).toBeInTheDocument()
      expect(screen.getByRole('region', { name: 'Technical details' })).toBeInTheDocument()
    })

    it('says where to turn a product on when none is', async () => {
      const role = manager()
      if (!role) return
      const none = [product('pages', 'Pages', false)]
      stub({ '/api/integrations': { items: [item({ products: none })] } })
      await renderAdminTab(role, 'notes')
      fireEvent.click(await screen.findByRole('tab', { name: 'Tools' }))
      expect(screen.getByText('No product is on')).toBeInTheDocument()
    })

    it('saves a tool’s choice under its product', async () => {
      const role = manager()
      if (!role) return
      const fetchMock = stub({
        '/api/integrations': { items: [item()] },
        [PUT]: installation('notes'),
      })
      await renderAdminTab(role, 'notes')
      fireEvent.click(await screen.findByRole('tab', { name: 'Tools' }))
      fireEvent.click(screen.getByRole('button', { name: /^list: Always allow/ }))
      fireEvent.click(screen.getByRole('menuitemradio', { name: /^Off/ }))
      await waitFor(() =>
        expect(requestBody(fetchMock, PUT)).toEqual({
          policy: { tools: { 'pages.list': { approval: 'off' } } },
        })
      )
    })

    it('is turned on with no sign-in when only people connect it', async () => {
      const role = manager()
      if (!role) return
      const fetchMock = stub({
        '/api/integrations': { items: [item({}, null)] },
        [PUT]: installation('notes'),
      })
      await renderAdminTab(role, 'notes')
      expect(screen.queryByRole('button', { name: 'Connect' })).toBeNull()
      const turnOn = await screen.findByRole('button', { name: 'Turn on' })
      expect(screen.queryByRole('button', { name: 'Turn off' })).toBeNull()
      fireEvent.click(turnOn)
      await waitFor(() => expect(requestBody(fetchMock, PUT)).toEqual({ enabled: true }))
    })

    it('takes the domains accounts may come from, and refuses what is not one', async () => {
      const role = manager()
      if (!role) return
      const fetchMock = stub({
        '/api/integrations': { items: [item()] },
        [PUT]: installation('notes'),
      })
      await renderAdminTab(role, 'notes')
      const field = await screen.findByLabelText('Only allow accounts from')
      const save = () => fireEvent.submit(field.closest('form') as HTMLFormElement)
      fireEvent.change(field, { target: { value: 'not a domain' } })
      save()
      expect(await screen.findByText(/^not is not a domain/)).toBeInTheDocument()
      fireEvent.change(field, { target: { value: '@Acme.com, acme.com other.org' } })
      save()
      await waitFor(() =>
        expect(requestBody(fetchMock, PUT)).toEqual({
          policy: { allowedDomains: ['acme.com', 'other.org'] },
        })
      )
    })

    it('tells the person which product to reconnect for, or that their account is not allowed', async () => {
      const role = manager()
      if (!role) return
      const START = 'POST /api/integrations/notes/connections'
      const show = (over: Record<string, unknown>, domains: string[] = []) => {
        const fetchMock = stub({
          '/api/integrations': {
            items: [
              item(
                {
                  myConnections: [
                    connection(4, 'notes', { ownerType: 'user', ownerUserId: ID(5), ...over }),
                  ],
                },
                installation('notes', {
                  policy: { allowUserConnections: true, extraScopes: [], allowedDomains: domains },
                })
              ),
            ],
          },
          [START]: { kind: 'redirect', url: 'https://login.example.test/go' },
        })
        const view = renderWithProviders(<MyConnections />, {
          route: '/my-connections?tab=service-notes',
          session: sessionFor(role),
        })
        return { fetchMock, view }
      }
      vi.stubGlobal('location', { ...window.location, assign: vi.fn() })
      const first = show({ needsPermission: ['Files'] })
      expect(await screen.findByText(/^Files needs your permission\. Reconnect/)).toBeVisible()
      fireEvent.click(screen.getByRole('button', { name: 'Reconnect' }))
      await waitFor(() =>
        expect(requestBody(first.fetchMock, START)).toMatchObject({ connectionId: ID(4) })
      )
      first.view.unmount()
      show({ accountNotAllowed: true }, ['acme.com'])
      expect(
        await screen.findByText(
          /does not allow this Notes account\. Reconnect with one from acme\.com/
        )
      ).toBeVisible()
    })
  })

  it('R2: Connect turns on an integration nobody ever set up, then starts the sign-in', async ({
    skip,
  }) => {
    const role = manager()
    if (!role) return skip('no role of this app manages integrations')
    const assign = vi.fn()
    vi.stubGlobal('location', { ...window.location, assign })
    const fresh = {
      integration: descriptor({ id: 'fresh', title: 'Fresh' }),
      installation: null,
      organisationConnections: [],
      myConnections: [],
    }
    const fetchMock = stub({
      '/api/integrations': { items: [...overview.items, fresh] },
      'PUT /api/integrations/fresh/installation': installation('fresh'),
      'POST /api/integrations/fresh/connections': {
        kind: 'redirect',
        url: 'https://login.example.test/go',
      },
    })
    await renderAdminTab(role, 'fresh', 'Fresh')
    fireEvent.click(mainButton(screen.getByRole('listitem', { name: 'Fresh' }), 'Connect'))
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://login.example.test/go'))
    expect(requestBody(fetchMock, 'PUT /api/integrations/fresh/installation')).toEqual({
      enabled: true,
    })
  })

  it('R2: Reconnect starts a sign-in for that connection and follows the address it answers', async ({
    skip,
  }) => {
    const role = manager()
    if (!role) return skip('no role of this app manages integrations')
    const assign = vi.fn()
    vi.stubGlobal('location', { ...window.location, assign })
    const fetchMock = stub({
      'POST /api/integrations/mail365/connections': {
        kind: 'redirect',
        url: 'https://login.example.test/go',
      },
    })
    await renderAdminTab(role, 'mail365')
    const mail = screen.getByRole('listitem', { name: 'Microsoft 365' })
    fireEvent.click(mainButton(mail, 'Reconnect'))
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://login.example.test/go'))
    expect(requestBody(fetchMock, 'POST /api/integrations/mail365/connections')).toMatchObject({
      method: 'oauth2',
      owner: 'org',
      connectionId: ID(2),
      returnTo: '/settings/integrations/mail365',
    })
  })

  it('R2: each integration is its own item in the Integrations group and opens only its card', async ({
    skip,
  }) => {
    const role = manager()
    if (!role) return skip('no role of this app manages integrations')
    stub()
    renderWithProviders(<SettingsLayout />, { session: sessionFor(role) })
    // Wait for the integrations to load: an installed plugin's tab can fill the group before them.
    await screen.findByRole('tab', { name: /^Calendar/ })
    const group = screen.getByRole('tablist', { name: 'Integrations' })
    for (const title of ['Calendar', 'Microsoft 365', 'Ledger', 'Notes']) {
      expect(within(group).getByRole('tab', { name: new RegExp(`^${title}`) })).toBeInTheDocument()
    }
    // The one overview item is gone: nothing is called "Integrations" but the group's heading.
    expect(screen.queryByRole('tab', { name: 'Integrations' })).toBeNull()
    fireEvent.click(within(group).getByRole('tab', { name: /Microsoft 365/ }))
    const card = await screen.findByRole('listitem', { name: 'Microsoft 365' })
    expect(within(card).getByRole('heading', { name: 'Microsoft 365' })).toBeInTheDocument()
    expect(screen.queryByRole('listitem', { name: 'Calendar' })).toBeNull()
    expect(screen.queryByRole('listitem', { name: 'Ledger' })).toBeNull()
  })

  it('R2: an integration that needs attention is marked in the sidebar', async ({ skip }) => {
    const role = manager()
    if (!role) return skip('no role of this app manages integrations')
    stub()
    renderWithProviders(<SettingsLayout />, { session: sessionFor(role) })
    expect(
      await screen.findByRole('tab', { name: /Microsoft 365.*needs attention/ })
    ).toBeInTheDocument()
    // A working one, and one nobody connected, carry no mark.
    expect(screen.getByRole('tab', { name: 'Calendar' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Ledger' })).toBeInTheDocument()
  })

  it('R6: a plugin that declares an integration and a settings tab shows once', async ({
    skip,
  }) => {
    const role = manager()
    if (!role) return skip('no role of this app manages integrations')
    const crm = {
      integration: descriptor({ id: 'crm', unit: 'rocketcrm', title: 'RocketCRM' }),
      installation: installation('crm'),
      organisationConnections: [connection(6, 'crm')],
      myConnections: [],
    }
    stub({ '/api/integrations': { items: [...overview.items, crm] } })
    const plugins = [
      {
        kind: 'plugin' as const,
        shared: { id: 'rocketcrm' },
        settingsTabs: () => [
          { id: 'crm-settings', label: 'CRM options', content: <p>Pipeline stages</p> },
          // Kept only so its old address leads to the integration's page.
          { id: 'crm-old', label: 'Old CRM page', content: null },
        ],
      },
      {
        kind: 'plugin' as const,
        shared: { id: 'search' },
        settingsTabs: () => [{ id: 'search', label: 'Search', content: <p>Search options</p> }],
      },
    ]
    renderWithProviders(<SettingsLayout plugins={plugins} />, {
      route: '/settings?tab=crm-settings',
      session: sessionFor(role),
    })
    // The old link lands on the integration's page: the card on top, the unit's own settings below.
    const card = await screen.findByRole('listitem', { name: 'RocketCRM' })
    const own = screen.getByText('Pipeline stages')
    expect(card.compareDocumentPosition(own) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByRole('tab', { name: 'RocketCRM' })).toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: /CRM options/ })).toBeNull()
    expect(screen.getByRole('region', { name: 'CRM options' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Old CRM page' })).toBeNull()
    // A unit with no integration keeps its own item.
    expect(screen.getByRole('tab', { name: 'Search' })).toBeInTheDocument()
  })

  it('R2: /settings/integrations opens the first integration, or says there are none', async ({
    skip,
  }) => {
    const role = manager()
    const no = roleThatCannot('manage', 'Integration')
    if (!role || !no) return skip("the app's roles do not split on Integration")
    stub()
    const Here = () => <p data-testid="here">{useLocation().pathname}</p>
    const open = (r: NonNullable<typeof role>) =>
      renderWithProviders(
        <Routes>
          <Route path="/settings/integrations" element={<IntegrationsLanding />} />
          <Route path="*" element={<Here />} />
        </Routes>,
        { route: '/settings/integrations?connected=mail365', session: sessionFor(r) }
      )
    const view = open(role)
    await waitFor(() =>
      expect(screen.getByTestId('here')).toHaveTextContent('/settings/integrations/calendar')
    )
    view.unmount()
    open(no)
    expect(await screen.findByText('Nothing to connect yet')).toBeInTheDocument()
  })

  it("R2: Turn off asks first, then turns that connection off and, the organisation's last, the integration too", async ({
    skip,
  }) => {
    const role = manager()
    if (!role) return skip('no role of this app manages integrations')
    const fetchMock = stub({
      [`POST /api/integrations/connections/${ID(1)}/disconnect`]: connection(1, 'calendar', {
        state: 'disconnected',
      }),
      'PUT /api/integrations/calendar/installation': installation('calendar'),
    })
    await renderAdminTab(role)
    const calendar = screen.getByRole('listitem', { name: 'Calendar' })
    fireEvent.click(mainButton(calendar, 'Turn off'))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/turned off for everyone/)).toBeInTheDocument()
    fireEvent.click(mainButton(dialog, 'Turn off'))
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) => String(url).endsWith(`${ID(1)}/disconnect`) && init?.method === 'POST'
        )
      ).toBe(true)
    )
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) =>
            String(url).endsWith('/calendar/installation') &&
            init?.method === 'PUT' &&
            JSON.parse(String(init.body)).enabled === false
        )
      ).toBe(true)
    )
  })

  it("R2: an API key is sent once from the integration's own fields and never shown again", async ({
    skip,
  }) => {
    const role = manager()
    if (!role) return skip('no role of this app manages integrations')
    const fetchMock = stub({
      'PUT /api/integrations/ledger/installation': installation('ledger'),
      'POST /api/integrations/ledger/connections': {
        kind: 'connected',
        connection: connection(6, 'ledger'),
      },
    })
    await renderAdminTab(role, 'ledger')
    const ledger = screen.getByRole('listitem', { name: 'Ledger' })
    fireEvent.click(mainButton(ledger, 'Connect'))
    const field = (await screen.findByLabelText('API key')) as HTMLInputElement
    expect(field.type).toBe('password')
    expect(screen.getByText('Find it in your Ledger account.')).toBeInTheDocument()
    fireEvent.change(field, { target: { value: 'sk-secret-123' } })
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Connect' }))
    await waitFor(() =>
      expect(requestBody(fetchMock, 'POST /api/integrations/ledger/connections')).toMatchObject({
        method: 'api_key',
        owner: 'org',
        fields: { apiKey: 'sk-secret-123' },
      })
    )
    expect(document.body.textContent).not.toContain('sk-secret-123')
  })

  it('R2: an administrator brings their own app: the App ID is shown, the secret is sent once and never shown again', async ({
    skip,
  }) => {
    const role = manager()
    if (!role) return skip('no role of this app manages integrations')
    const fetchMock = stub({
      'PUT /api/integrations/calendar/installation': installation('calendar', {
        appMode: 'own_app',
        hasOwnAppSecret: true,
        ownAppClientId: 'org-app-id',
        ownAppSecretExpiresAt: '2027-03-01T00:00:00Z',
      }),
    })
    await renderAdminTab(role)
    const calendar = screen.getByRole('listitem', { name: 'Calendar' })
    fireEvent.click(within(calendar).getByRole('button', { name: 'Use your own Calendar app' }))
    const dialog = await screen.findByRole('listitem', { name: 'Calendar' })
    const secret = within(dialog).getByLabelText('App secret') as HTMLInputElement
    expect(secret.type).toBe('password')
    fireEvent.change(within(dialog).getByLabelText('App ID'), { target: { value: 'org-app-id' } })
    fireEvent.change(secret, { target: { value: 'super-secret-value' } })
    fireEvent.change(within(dialog).getByLabelText('Secret ends on (optional)'), {
      target: { value: '2027-03-01' },
    })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(requestBody(fetchMock, 'PUT /api/integrations/calendar/installation')).toMatchObject({
        appMode: 'own_app',
        ownApp: { clientId: 'org-app-id', clientSecret: 'super-secret-value' },
      })
    )
    await waitFor(() => expect(screen.queryByLabelText('App secret')).not.toBeInTheDocument())
    expect(document.body.textContent).not.toContain('super-secret-value')
  })

  it('R2: with their own app saved, the card shows the App ID, "Saved" and when it ends, and offers the way back', async ({
    skip,
  }) => {
    const role = manager()
    if (!role) return skip('no role of this app manages integrations')
    const own = installation('calendar', {
      appMode: 'own_app',
      hasOwnAppSecret: true,
      ownAppClientId: 'org-app-id',
      ownAppSecretExpiresAt: '2027-03-01T00:00:00Z',
    })
    const fetchMock = stubFetch({
      '/api/integrations': { items: [{ ...overview.items[0], installation: own }] },
      'PUT /api/integrations/calendar/installation': installation('calendar'),
    })
    await renderAdminTab(role)
    const calendar = screen.getByRole('listitem', { name: 'Calendar' })
    expect(within(calendar).getByText('org-app-id')).toBeInTheDocument()
    expect(within(calendar).getByText('Saved')).toBeInTheDocument()
    expect(within(calendar).getByText('Ends on')).toBeInTheDocument()
    fireEvent.click(within(calendar).getByRole('button', { name: 'Use the provided app again' }))
    await waitFor(() =>
      expect(requestBody(fetchMock, 'PUT /api/integrations/calendar/installation')).toEqual({
        appMode: 'operator',
      })
    )
  })

  it('R2: a test that works says so in the card, in a live region, and shows no toast', async ({
    skip,
  }) => {
    const role = manager()
    if (!role) return skip('no role of this app manages integrations')
    const fetchMock = stub({
      [`POST /api/integrations/connections/${ID(1)}/test`]: {
        state: 'healthy',
        checkedAt: new Date().toISOString(),
        problem: null,
        durationMs: 420,
      },
    })
    await renderAdminTab(role)
    const calendar = screen.getByRole('listitem', { name: 'Calendar' })
    fireEvent.click(mainButton(calendar, 'Test connection'))
    await waitFor(() =>
      expect(within(calendar).getByText(/^Working\. Calendar answered/)).toBeVisible()
    )
    expect(within(calendar).getByText(/answered just now, in under a second\./)).toBeInTheDocument()
    expect(within(calendar).getByRole('status')).toHaveAttribute('aria-live', 'polite')
    expect(within(calendar).getByText('Checked just now')).toBeInTheDocument()
    expect(document.querySelector('[data-sonner-toast], .toast, [role="alert"]')).toBeNull()
    expect(
      fetchMock.mock.calls.filter(([url]) => String(url).endsWith(`${ID(1)}/test`))
    ).toHaveLength(1)
  })

  it('R2: while a test runs the button says Testing and is disabled', async ({ skip }) => {
    const role = manager()
    if (!role) return skip('no role of this app manages integrations')
    const base = stub()
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) =>
      String(input).endsWith('/test') ? new Promise<Response>(() => {}) : base(input, init)
    )
    await renderAdminTab(role)
    const calendar = screen.getByRole('listitem', { name: 'Calendar' })
    fireEvent.click(mainButton(calendar, 'Test connection'))
    const busy = await within(calendar).findByRole('button', { name: 'Testing…' })
    expect(busy).toBeDisabled()
  })

  it('R2: a test that fails says what happened and offers the button that fixes it', async ({
    skip,
  }) => {
    const role = manager()
    if (!role) return skip('no role of this app manages integrations')
    stub({
      [`POST /api/integrations/connections/${ID(1)}/test`]: {
        state: 'needs_reconnect',
        checkedAt: new Date().toISOString(),
        problem: { code: 'invalid_grant', message: 'refused', at: new Date().toISOString() },
      },
    })
    await renderAdminTab(role)
    const calendar = screen.getByRole('listitem', { name: 'Calendar' })
    fireEvent.click(mainButton(calendar, 'Test connection'))
    expect(
      await within(calendar).findByText(/Calendar stopped accepting our sign-in\. Reconnect/)
    ).toBeInTheDocument()
    expect(within(calendar).getAllByRole('button', { name: 'Reconnect' })).toHaveLength(1)
    expect(within(calendar).getByText('Reconnect needed')).toBeInTheDocument()
    expect(within(calendar).queryByText(/^Working\./)).toBeNull()
  })

  it('R2: one connection shows its actions once; several get a row each', async ({ skip }) => {
    const role = manager()
    if (!role) return skip('no role of this app manages integrations')
    stub()
    const view = await renderAdminTab(role)
    const calendar = screen.getByRole('listitem', { name: 'Calendar' })
    expect(within(calendar).getAllByRole('button', { name: 'Test connection' })).toHaveLength(1)
    expect(within(calendar).getAllByRole('button', { name: 'Turn off' })).toHaveLength(1)
    expect(within(calendar).queryByText(/Last checked/)).toBeNull()
    expect(within(calendar).getByText('Who can connect')).toBeInTheDocument()
    view.unmount()
    const first = overview.items[0] as (typeof overview.items)[number]
    stubFetch({
      '/api/integrations': {
        items: [
          {
            ...first,
            integration: descriptor({ id: 'calendar', title: 'Calendar', many: true }),
            organisationConnections: [
              connection(1, 'calendar', { label: 'Sales' }),
              connection(7, 'calendar', { label: 'Support' }),
            ],
          },
        ],
      },
    })
    await renderAdminTab(role)
    const many = screen.getByRole('listitem', { name: 'Calendar' })
    expect(within(many).getAllByRole('button', { name: 'Test connection' })).toHaveLength(2)
    expect(within(many).getAllByRole('button', { name: 'Turn off' })).toHaveLength(2)
  })

  it('R6: the bring-your-own-app screen uses plain words: App ID and App secret, no OAuth, token, scope or client jargon', async ({
    skip,
  }) => {
    const role = manager()
    if (!role) return skip('no role of this app manages integrations')
    stub()
    await renderAdminTab(role)
    const calendar = screen.getByRole('listitem', { name: 'Calendar' })
    // Its own section, visible under its heading; the form opens from its button.
    expect(
      within(calendar).getByRole('heading', { name: 'Use your own Calendar app' })
    ).toBeInTheDocument()
    fireEvent.click(within(calendar).getByRole('button', { name: 'Use your own Calendar app' }))
    await screen.findByLabelText('App secret')
    const words = calendar.textContent ?? ''
    expect(words).toContain('Use your own Calendar app')
    expect(words).toContain('App ID')
    expect(words).toContain('App secret')
    expect(words).not.toMatch(/oauth|token|scope|client[ _-]?(id|secret|credentials)/i)
  })

  it('R2: the sign-in redirect says what happened, with the button to try again', async ({
    skip,
  }) => {
    const role = manager()
    if (!role) return skip('no role of this app manages integrations')
    stub()
    renderWithProviders(<SettingsLayout />, {
      route: '/settings?tab=integration-calendar&integration_error=access_denied',
      session: sessionFor(role),
    })
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /cancelled, so nothing was connected/
    )
  })

  it('R2: every code the sign-in redirect can carry has a sentence in plain words', () => {
    for (const code of CALLBACK_ERROR_CODES) {
      expect(CALLBACK_ERROR_WORDS[code]?.text, code).toBeTruthy()
    }
  })

  it('R5: each integration item shows for whoever the matrix lets manage it, and for nobody else', async ({
    skip,
  }) => {
    const yes = manager()
    const no = roleThatCannot('manage', 'Integration')
    if (!yes || !no) return skip("the app's roles do not split on Integration")
    stub()
    const view = renderWithProviders(<SettingsLayout />, { session: sessionFor(yes) })
    for (const title of Object.values(TITLES)) {
      expect(await screen.findByRole('tab', { name: new RegExp(`^${title}`) })).toBeInTheDocument()
    }
    view.unmount()
    renderWithProviders(<SettingsLayout />, { session: sessionFor(no) })
    await screen.findByRole('tab', { name: /general/i })
    for (const title of Object.values(TITLES)) {
      expect(screen.queryByRole('tab', { name: new RegExp(`^${title}`) })).toBeNull()
    }
    // The group's heading may stay: an installed plugin's own tabs live in it too.
  })

  it('R5: the items are dark where the deployment does not ship integrations', async ({ skip }) => {
    const role = manager()
    if (!role) return skip('no role of this app manages integrations')
    stub()
    renderWithProviders(<SettingsLayout />, {
      session: makeSession({ tenant: makeTenant({ role }), permissions: rulesFor(role) }),
    })
    await screen.findByRole('tab', { name: /general/i })
    expect(screen.queryByRole('tab', { name: 'Calendar' })).toBeNull()
    // The group's heading may stay: an installed plugin's own tabs live in it too.
  })

  it('R5: the guards are data over the feature and the abilities, never a role name', () => {
    const text = JSON.stringify([
      INTEGRATIONS_SETTINGS_GUARD,
      MY_CONNECTIONS_GUARD,
      ADMIN_INTEGRATIONS_GUARD,
    ])
    expect(text).toContain('Integration')
    expect(text).toContain('IntegrationConnection')
    expect(text).not.toMatch(/"(owner|admin|member|support)"/)
  })

  it('R5: an app words a sign-in error its own way without touching a page', async ({ skip }) => {
    const role = manager()
    if (!role) return skip('no role of this app manages integrations')
    stub()
    const { IntegrationCards } = await import(
      '@rocketflare/kit-ui/components/integrations/IntegrationCards'
    )
    renderWithProviders(
      <IntegrationCards
        scope="org"
        returnTo="/settings/integrations"
        errorWords={{ access_denied: { text: 'Ask Dana in IT to approve it.' } }}
      />,
      { route: '/x?integration_error=access_denied', session: sessionFor(role) }
    )
    expect(await screen.findByRole('alert')).toHaveTextContent('Ask Dana in IT to approve it.')
  })

  it('R6: the main view uses none of the technical words; they sit in Technical details', async ({
    skip,
  }) => {
    const role = manager()
    if (!role) return skip('no role of this app manages integrations')
    stub()
    const { container } = await renderAdminTab(role, 'mail365')
    const main = mainViewText(container)
    expect(main).toMatch(/Reconnect needed/)
    // One integration, one card: the others are sidebar items, not on this page.
    expect(screen.getAllByRole('listitem', { name: /./ })).toHaveLength(1)
    expect(main).not.toMatch(
      /oauth|token|scope|webhook|endpoint|mcp|tenant|payload|AADSTS|invalid_grant|Calendars\.Read/i
    )
    // The technical part is visible, in its own section at the bottom of the card.
    const mail = screen.getByRole('listitem', { name: 'Microsoft 365' })
    const technical = within(mail).getByRole('region', { name: 'Technical details' })
    expect(technical.textContent).toContain('invalid_grant')
  })

  it('R6: each problem state names what happened and what to do, without technical words', async () => {
    const { problemSentence } = await import('@rocketflare/kit-ui/display/integrations')
    for (const state of ['needs_reconnect', 'degraded', 'error', 'disconnected'] as const) {
      const text = problemSentence('Xero', state)
      expect(text, state).toMatch(/Xero/)
      expect(text, state).not.toMatch(/oauth|token|scope|webhook|endpoint|mcp|tenant|payload/i)
    }
    for (const [code, words] of Object.entries(CALLBACK_ERROR_WORDS)) {
      expect(words.text, code).not.toMatch(/oauth|token|scope|webhook|endpoint|mcp|tenant|payload/i)
    }
  })
})

describe('My connections', () => {
  afterEach(() => vi.unstubAllGlobals())

  /** The person's services: Notes is connected and Calendar is not, with an organisation-only Ledger. */
  const mine = (...ids: string[]) => ({
    items: ids.map(id => overview.items.find(i => i.integration.id === id) as never),
  })
  const member = () => roleThatCan('manage', 'IntegrationConnection')
  const nav = () => screen.getByRole('navigation', { name: 'My connections sections' })

  it('R2: the nav lists the services a person may connect, each with its name and a dot when one needs connecting', async ({
    skip,
  }) => {
    const role = member()
    if (!role) return skip('no role of this app manages connections')
    stub()
    renderWithProviders(<MyConnections />, { route: '/my-connections', session: sessionFor(role) })
    await screen.findByRole('heading', { name: 'My connections' })
    const calendar = await within(
      await screen.findByRole('navigation', { name: 'My connections sections' })
    ).findByRole('tab', { name: /Calendar/ })
    const notes = within(nav()).getByRole('tab', { name: /Notes/ })
    // Not connected yet: a dot, said in words for a screen reader. Connected: none.
    expect(within(calendar).getByText(', needs connecting')).toBeInTheDocument()
    expect(within(notes).queryByText(', needs connecting')).toBeNull()
    // An organisation-only integration is not offered here.
    expect(within(nav()).queryByRole('tab', { name: /Ledger/ })).toBeNull()
  })

  it('R2: a person can turn off their own account, and is not shown the organisation’s switch', async ({
    skip,
  }) => {
    const role = roleThatCan('create', 'IntegrationConnection')
    if (!role) return skip('no role of this app connects accounts')
    stub({ '/api/integrations': { items: [overview.items[3]] } })
    renderWithProviders(<MyConnections />, { route: '/my-connections', session: sessionFor(role) })
    const notes = await screen.findByRole('listitem', { name: 'Notes' })
    expect(within(notes).getByRole('button', { name: 'Turn off' })).toBeInTheDocument()
    expect(within(notes).queryByRole('group', { name: 'On or off' })).toBeNull()
  })

  it('chooses for the tools of the account they connected, and goes back to the organisation’s', async ({
    skip,
  }) => {
    const role = roleThatCan('create', 'IntegrationConnection')
    if (!role) return skip('no role of this app connects accounts')
    const tool = {
      name: 'create_page',
      title: null,
      description: 'Makes a page',
      readOnlyHint: false,
      approval: 'ask',
      sideEffects: null,
      effectiveSideEffects: 'write',
      agentName: 'notes_create_page',
      problem: null,
      warning: 'Everybody can read its pages.',
    }
    let mine: string | null = null
    const PUT = 'PUT /api/integrations/notes/my-tools'
    const fetchMock = stub({
      '/api/integrations': () => ({
        items: [
          {
            ...overview.items[3],
            declaredTools: {
              policy: 'any',
              fetchedAt: null,
              missing: [],
              tools: [{ ...tool, mine }],
            },
          },
        ],
      }),
      [PUT]: (init: RequestInit | undefined) => {
        mine = JSON.parse(String(init?.body)).tools[0].approval
        return new Response(null, { status: 204 })
      },
    })
    renderWithProviders(<MyConnections />, { route: '/my-connections', session: sessionFor(role) })
    fireEvent.click(await screen.findByRole('button', { name: /^create.page: Needs approval/i }))
    fireEvent.click(screen.getByRole('menuitemradio', { name: /^Always allow/ }))
    const dialog = within(await screen.findByRole('dialog'))
    expect(dialog.getByText('Everybody can read its pages.')).toBeInTheDocument()
    fireEvent.click(dialog.getByRole('button', { name: /allow/i }))
    await screen.findByRole('button', { name: /^create.page: Always allow/i })
    expect(requestBody(fetchMock, PUT)).toEqual({
      tools: [{ name: 'create_page', approval: 'allow' }],
    })
    fireEvent.click(screen.getByRole('button', { name: BACK_TO_ORGANISATION_LABEL }))
    await screen.findByRole('button', { name: /^create.page: Needs approval/i })
    expect(screen.getByRole('tab', { name: 'Details' })).toBeInTheDocument()
  })

  it('R2: an item opens only its card, and the person connects their own account from it', async ({
    skip,
  }) => {
    const role = member()
    if (!role) return skip('no role of this app manages connections')
    const fetchMock = stub({
      'POST /api/integrations/calendar/connections': {
        kind: 'redirect',
        url: 'https://login.example.test/me',
      },
    })
    const assign = vi.fn()
    vi.stubGlobal('location', { ...window.location, assign })
    renderWithProviders(<MyConnections />, { route: '/my-connections', session: sessionFor(role) })
    const calendar = await screen.findByRole('listitem', { name: 'Calendar' })
    expect(screen.queryByRole('listitem', { name: 'Notes' })).toBeNull()
    fireEvent.click(within(nav()).getByRole('tab', { name: /Notes/ }))
    expect(await screen.findByRole('listitem', { name: 'Notes' })).toBeInTheDocument()
    expect(screen.queryByRole('listitem', { name: 'Calendar' })).toBeNull()
    fireEvent.click(within(nav()).getByRole('tab', { name: /Calendar/ }))
    fireEvent.click(
      mainButton(await screen.findByRole('listitem', { name: 'Calendar' }), 'Connect')
    )
    await waitFor(() => expect(assign).toHaveBeenCalled())
    // The sign-in brings the person back to this item, not to the top of the page.
    expect(requestBody(fetchMock, 'POST /api/integrations/calendar/connections')).toMatchObject({
      method: 'oauth2',
      owner: 'user',
      returnTo: '/my-connections?tab=service-calendar',
    })
    expect(calendar).toBeDefined()
  })

  it('R2: the landing opens the first item that needs connecting, else the first', async ({
    skip,
  }) => {
    const role = member()
    if (!role) return skip('no role of this app manages connections')
    // Notes (connected) comes first, Calendar (not connected) second: Calendar opens.
    stub({ '/api/integrations': mine('notes', 'calendar') })
    const view = renderWithProviders(<MyConnections />, {
      route: '/my-connections',
      session: sessionFor(role),
    })
    expect(await screen.findByRole('listitem', { name: 'Calendar' })).toBeInTheDocument()
    expect(screen.queryByRole('listitem', { name: 'Notes' })).toBeNull()
    view.unmount()
    // Everything connected: the first opens.
    stub({ '/api/integrations': mine('notes') })
    renderWithProviders(<MyConnections />, { route: '/my-connections', session: sessionFor(role) })
    expect(await screen.findByRole('listitem', { name: 'Notes' })).toBeInTheDocument()
  })

  it('R2: with nothing to connect, a plain message says so', async ({ skip }) => {
    const role = member()
    if (!role) return skip('no role of this app manages connections')
    stub({ '/api/integrations': mine('ledger') })
    renderWithProviders(<MyConnections />, { route: '/my-connections', session: sessionFor(role) })
    expect(await screen.findByText('Nothing to connect yet')).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'My connections sections' })).toBeNull()
  })

  it('R2: a return from sign-in lands on the item it started from and says it is connected', async ({
    skip,
  }) => {
    const role = member()
    if (!role) return skip('no role of this app manages connections')
    stub()
    renderWithProviders(<MyConnections />, {
      route: '/my-connections?tab=service-notes&connected=notes',
      session: sessionFor(role),
    })
    expect(await screen.findByRole('listitem', { name: 'Notes' })).toBeInTheDocument()
    expect(screen.queryByRole('listitem', { name: 'Calendar' })).toBeNull()
    expect(await screen.findByText('Notes is connected.')).toBeInTheDocument()
  })

  it('R2: a test in My connections answers in the card too', async ({ skip }) => {
    const role = member()
    if (!role) return skip('no role of this app manages connections')
    stub({
      [`POST /api/integrations/connections/${ID(4)}/test`]: {
        state: 'healthy',
        checkedAt: new Date().toISOString(),
        problem: null,
      },
    })
    renderWithProviders(<MyConnections />, {
      route: '/my-connections?tab=service-notes',
      session: sessionFor(role),
    })
    const notes = await screen.findByRole('listitem', { name: 'Notes' })
    fireEvent.click(mainButton(notes, 'Test connection'))
    expect(await within(notes).findByText(/^Working\. Notes answered just now\.$/)).toBeVisible()
  })

  it('R6: the page uses none of the technical words, in the nav or on a card', async ({ skip }) => {
    const role = member()
    if (!role) return skip('no role of this app manages connections')
    stub()
    const { container } = renderWithProviders(<MyConnections />, {
      route: '/my-connections',
      session: sessionFor(role),
    })
    await screen.findByRole('listitem', { name: 'Calendar' })
    expect(mainViewText(container)).not.toMatch(JARGON)
  })

  it('R2: a service an installed plugin declares joins the nav with no change to the page', async ({
    skip,
  }) => {
    const role = member()
    if (!role) return skip('no role of this app manages connections')
    const plugin = {
      integration: descriptor({ id: 'zz-plugin', unit: 'plugin:zz', title: 'Plugin tool' }),
      installation: installation('zz-plugin'),
      organisationConnections: [],
      myConnections: [],
    }
    stub({ '/api/integrations': { items: [...overview.items, plugin] } })
    renderWithProviders(<MyConnections />, { route: '/my-connections', session: sessionFor(role) })
    fireEvent.click(
      await within(
        await screen.findByRole('navigation', { name: 'My connections sections' })
      ).findByRole('tab', {
        name: /Plugin tool/,
      })
    )
    expect(await screen.findByRole('listitem', { name: 'Plugin tool' })).toBeInTheDocument()
  })
})
