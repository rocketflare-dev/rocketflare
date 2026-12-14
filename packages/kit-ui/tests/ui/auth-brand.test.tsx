/**
 * The sign-in frame's brand (`KitBrand.AuthBrand`): unset, the kit's mark and the app's name;
 * set, the app's component in their place in the kit frame's header, handed the name and which
 * header it sits in (`split`, the sign-in page; `card`, the other public pages). The tagline
 * beside it (`authHeaderTagline`) and the theme switch stay the kit's.
 */
import { renderWithProviders, stubFetch, testKitUi } from '@rocketflare/kit-testkit/integration'
import { screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { KitAuthFrame } from '../../src/components/identity/AuthCard'
import type { KitBrand } from '../../src/kit-ui'

const FixtureMark = ({ className }: { className?: string }) => (
  <svg data-testid="fixture-mark" viewBox="0 0 10 10" className={className} aria-hidden="true" />
)
const FixtureAuthBrand = ({ name, size }: { name: string; size: 'split' | 'card' }) => (
  <span data-testid="fixture-auth-brand" data-size={size} className="tracking-wide">
    {name}
  </span>
)

function renderFrame(brand: KitBrand, split: boolean) {
  vi.stubGlobal('fetch', stubFetch({ '/api/health': { status: 'ok', name: 'Fixture App' } }))
  return renderWithProviders(
    <KitAuthFrame split={split}>
      <p>Form</p>
    </KitAuthFrame>,
    { session: null, kitUi: testKitUi({ brand }) }
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('the sign-in frame’s brand', () => {
  it.each([true, false])('without AuthBrand: the mark and the name (split %s)', async split => {
    renderFrame({ name: 'Fixture App', Mark: FixtureMark }, split)
    await waitFor(() => expect(screen.getAllByText('Fixture App').length).toBeGreaterThan(0))
    expect(screen.getByTestId('fixture-mark')).toBeInTheDocument()
    expect(screen.queryByTestId('fixture-auth-brand')).toBeNull()
  })

  it.each([
    [true, 'split'],
    [false, 'card'],
  ] as const)(
    'with AuthBrand: the app’s in place of the mark and name (split %s)',
    async (split, size) => {
      renderFrame(
        {
          name: 'Fixture App',
          tagline: 'A tagline',
          Mark: FixtureMark,
          AuthBrand: FixtureAuthBrand,
          authHeaderTagline: true,
        },
        split
      )
      const brand = await screen.findByTestId('fixture-auth-brand')
      await waitFor(() => expect(brand).toHaveTextContent('Fixture App'))
      expect(brand).toHaveAttribute('data-size', size)
      expect(screen.queryByTestId('fixture-mark')).toBeNull()
      // The rest of the header stays the kit's: the tagline beside it and the theme switch.
      expect(screen.getByTestId('auth-header-tagline')).toHaveTextContent('A tagline')
      expect(screen.getByRole('button', { name: /Switch to/ })).toBeInTheDocument()
      expect(screen.getByText('Form')).toBeInTheDocument()
    }
  )
})
