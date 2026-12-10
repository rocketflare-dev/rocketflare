// A Google avatar refuses a request that sends a referrer.
import {
  makeSession,
  makeUser,
  renderWithProviders,
  stubFetch,
} from '@rocketflare/kit-testkit/integration'
import { fireEvent, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AvatarStack } from '../../src/components/shared/AvatarStack'
import { UserMenu } from '../../src/components/shell/UserMenu'

const AVATAR = 'https://lh3.googleusercontent.com/a/avatar'

afterEach(() => {
  vi.unstubAllGlobals()
})

function renderUserMenu() {
  stubFetch({})
  const session = makeSession({ user: makeUser({ name: 'Olive Owner', avatarUrl: AVATAR }) })
  renderWithProviders(<UserMenu />, { session })
  return screen.getByLabelText('Your account')
}

describe('the user menu avatar', () => {
  it('is fetched without a referrer', () => {
    const summary = renderUserMenu()
    expect(summary.querySelector('img')).toHaveAttribute('referrerpolicy', 'no-referrer')
  })

  it('falls back to the initials when the image does not load', () => {
    const summary = renderUserMenu()
    fireEvent.error(summary.querySelector('img') as HTMLImageElement)
    expect(summary.querySelector('img')).toBeNull()
    expect(summary).toHaveTextContent('OO')
  })
})

describe('an avatar in a stack', () => {
  it('is fetched without a referrer', () => {
    const { container } = renderWithProviders(
      <AvatarStack people={[{ id: 'olive', name: 'Olive Owner', avatarUrl: AVATAR }]} />
    )
    expect(container.querySelector('img')).toHaveAttribute('referrerpolicy', 'no-referrer')
  })
})
