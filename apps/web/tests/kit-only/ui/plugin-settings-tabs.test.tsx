/**
 * A plugin settings tab's `guard`: the host checks it with the REAL `useNavGuard`, so a tab behind
 * `{ feature }` is hidden in an organisation without the feature, even from an owner whose `can`
 * would pass — a plugin's grants hold in every organisation, which is why `can` alone is not enough.
 */

import type { AnyUiPlugin } from '@rocketflare/kit-sdk/plugin-types'
import { screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import SettingsLayout from '@/ui/pages/settings/SettingsLayout'
import { makeSession, renderWithProviders, stubFetch } from '../../ui/helpers/renderWithProviders'

const plugins = [
  {
    shared: { id: 'hotel', label: 'Hotel' },
    routes: [],
    settingsTabs: () => [
      { id: 'taxes', label: 'Taxes', content: null, guard: { feature: 'hotel' } },
      { id: 'front-desk', label: 'Front desk', content: null },
    ],
  },
] as unknown as readonly AnyUiPlugin[]

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('plugin settings tab guard', () => {
  it('hides a feature-guarded tab where the organisation lacks the feature', async () => {
    stubFetch()
    renderWithProviders(<SettingsLayout plugins={plugins} />, {
      session: makeSession({ features: [] }),
    })
    expect(await screen.findByRole('tab', { name: /Front desk/ })).toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: /Taxes/ })).not.toBeInTheDocument()
  })

  it('shows it where the feature is on', async () => {
    stubFetch()
    renderWithProviders(<SettingsLayout plugins={plugins} />, {
      session: makeSession({ features: ['hotel'] }),
    })
    expect(await screen.findByRole('tab', { name: /Taxes/ })).toBeInTheDocument()
  })
})

describe('unit settings tabs in the settings nav', () => {
  const units = [
    {
      kind: 'plugin',
      shared: { id: 'mail', label: 'Mail' },
      routes: [],
      settingsTabs: () => [
        { id: 'mailbox', label: 'Mailbox', content: null },
        { id: 'models', label: 'Mail models', content: null, group: 'AI' },
      ],
    },
    {
      kind: 'domain',
      shared: { id: 'receipts', label: 'Receipts' },
      routes: [],
      settingsTabs: () => [{ id: 'receipts', label: 'Receipts', content: null }],
    },
  ] as unknown as readonly AnyUiPlugin[]

  it("files a plugin's tab under Integrations, a domain's under App, and a named core group joins it", async () => {
    stubFetch()
    renderWithProviders(<SettingsLayout plugins={units} />, { session: makeSession() })
    await screen.findByRole('tab', { name: /Mailbox/ })
    const names = (group: string) =>
      within(screen.getByRole('tablist', { name: group }))
        .getAllByRole('tab')
        .map(t => t.textContent)
    expect(names('Integrations')).toEqual(['API keys', 'Mailbox'])
    expect(names('App')).toEqual(['Receipts'])
    const headings = screen
      .getAllByRole('tablist')
      .map(list => list.getAttribute('aria-labelledby'))
    expect(document.getElementById(headings.at(-1) ?? '')).toHaveTextContent('Integrations')
    expect(names('AI')).toContain('Mail models')
    expect(names('Workspace')[0]).toBe('General')
  })
})
