/**
 * `NavGuard { any }` (OR, where a list is AND) and `RequireGuard`'s `fallback` (rendered in place
 * of the redirect). Without either, guards and the route guard behave as before: pinned here.
 */
import { makeSession, makeTenant, renderWithProviders } from '@rocketflare/kit-testkit/integration'
import { screen, waitFor } from '@testing-library/react'
import { Route, Routes } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RequireGuard } from '../../src/components/guards/RequireGuard'
import { type NavGuard, useNavGuard } from '../../src/hooks/useNavGuard'

const GUARDS: Record<string, NavGuard> = {
  adminOrFeature: { any: ['admin', { feature: 'billing' }] },
  adminAndFeature: ['admin', { feature: 'billing' }],
  emptyAny: { any: [] },
  nested: { any: [['admin', { feature: 'billing' }], { feature: 'reports' }] },
}

function Probe() {
  const canAccess = useNavGuard()
  return (
    <ul>
      {Object.entries(GUARDS).map(([name, guard]) => (
        <li key={name} data-testid={name}>
          {String(canAccess(guard))}
        </li>
      ))}
    </ul>
  )
}

const session = (role: 'member' | 'admin', features: string[] = []) =>
  makeSession({ tenant: makeTenant({ role }), features })

async function expectGuards(expected: Record<string, boolean>) {
  await waitFor(() => expect(screen.getByTestId('adminOrFeature')).toBeInTheDocument())
  for (const [name, value] of Object.entries(expected)) {
    expect(screen.getByTestId(name), name).toHaveTextContent(String(value))
  }
}

describe('NavGuard { any }', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('passes when one of its guards passes, where a list needs all', async () => {
    renderWithProviders(<Probe />, { session: session('member', ['billing']) })
    await expectGuards({
      adminOrFeature: true,
      adminAndFeature: false,
      emptyAny: false,
      nested: false,
    })
  })

  it('passes for the other branch too, and nests inside a list or around one', async () => {
    renderWithProviders(<Probe />, { session: session('admin', ['billing']) })
    await expectGuards({ adminOrFeature: true, adminAndFeature: true, nested: true })
  })

  it('fails when none passes', async () => {
    renderWithProviders(<Probe />, { session: session('member') })
    await expectGuards({ adminOrFeature: false, adminAndFeature: false, nested: false })
  })
})

function guarded(guard: NavGuard, extra: { fallback?: React.ReactNode; redirectTo?: string } = {}) {
  return (
    <Routes>
      <Route
        path="/page"
        element={
          <RequireGuard guard={guard} {...extra}>
            <p>the page</p>
          </RequireGuard>
        }
      />
      <Route path="/" element={<p>home</p>} />
      <Route path="/elsewhere" element={<p>elsewhere</p>} />
    </Routes>
  )
}

describe('RequireGuard fallback', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('renders the fallback in place of the page for a reader who fails the guard', async () => {
    renderWithProviders(guarded('admin', { fallback: <p>Ask an admin for access</p> }), {
      session: session('member'),
      route: '/page',
    })
    expect(await screen.findByText('Ask an admin for access')).toBeInTheDocument()
    expect(screen.queryByText('the page')).not.toBeInTheDocument()
    expect(screen.queryByText('home')).not.toBeInTheDocument()
  })

  it('renders the page for a reader who passes, fallback or not', async () => {
    renderWithProviders(guarded('admin', { fallback: <p>Ask an admin for access</p> }), {
      session: session('admin'),
      route: '/page',
    })
    expect(await screen.findByText('the page')).toBeInTheDocument()
    expect(screen.queryByText('Ask an admin for access')).not.toBeInTheDocument()
  })

  it('without a fallback redirects as before: home, or redirectTo', async () => {
    const first = renderWithProviders(guarded('admin'), {
      session: session('member'),
      route: '/page',
    })
    expect(await screen.findByText('home')).toBeInTheDocument()
    first.unmount()
    renderWithProviders(guarded('admin', { redirectTo: '/elsewhere' }), {
      session: session('member'),
      route: '/page',
    })
    expect(await screen.findByText('elsewhere')).toBeInTheDocument()
  })
})
