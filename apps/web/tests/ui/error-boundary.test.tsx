import { render, screen } from '@testing-library/react'
import { testKitUi } from '@testkit/integration'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ErrorBoundary } from '@rocketflare/kit-ui/components/shell/ErrorBoundary'
import { KitUiProvider } from '@rocketflare/kit-ui/kit-ui'

function Bomb({ explode }: { explode: boolean }) {
  if (explode) throw new Error('kaboom')
  return <div>all good</div>
}

describe('ErrorBoundary', () => {
  beforeEach(() => {
    // React logs the caught error; keep the test output clean
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('renders children when nothing throws', () => {
    render(
      <ErrorBoundary>
        <Bomb explode={false} />
      </ErrorBoundary>
    )
    expect(screen.getByText('all good')).toBeInTheDocument()
  })

  it('shows the fallback with a reload button when a child throws', () => {
    const onError = vi.fn()
    render(
      <ErrorBoundary onError={onError}>
        <Bomb explode />
      </ErrorBoundary>
    )
    expect(screen.getByRole('alert')).toHaveTextContent('Something went wrong')
    expect(screen.getByRole('button', { name: /Reload/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
    expect(onError).toHaveBeenCalledWith(expect.any(Error), expect.anything())
  })

  it('shows the error’s message only in a development build (`<KitUiProvider dev>`)', () => {
    const { unmount } = render(
      <ErrorBoundary>
        <Bomb explode />
      </ErrorBoundary>
    )
    expect(screen.getByRole('alert')).toHaveTextContent('An unexpected error occurred.')
    expect(screen.getByRole('alert')).not.toHaveTextContent('kaboom')
    unmount()
    for (const dev of [false, true]) {
      const { unmount } = render(
        <KitUiProvider value={testKitUi()} dev={dev}>
          <ErrorBoundary>
            <Bomb explode />
          </ErrorBoundary>
        </KitUiProvider>
      )
      expect(screen.getByRole('alert')).toHaveTextContent(
        dev ? 'kaboom' : 'An unexpected error occurred.'
      )
      unmount()
    }
  })

  it('resets when resetKeys change', () => {
    const { rerender } = render(
      <ErrorBoundary resetKeys={['/a']}>
        <Bomb explode />
      </ErrorBoundary>
    )
    expect(screen.getByRole('alert')).toBeInTheDocument()

    rerender(
      <ErrorBoundary resetKeys={['/b']}>
        <Bomb explode={false} />
      </ErrorBoundary>
    )
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByText('all good')).toBeInTheDocument()
  })

  it('uses a custom fallback when provided', () => {
    render(
      <ErrorBoundary fallback={error => <p>custom: {error.message}</p>}>
        <Bomb explode />
      </ErrorBoundary>
    )
    expect(screen.getByText('custom: kaboom')).toBeInTheDocument()
  })
})
