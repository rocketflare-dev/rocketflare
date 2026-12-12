import { act, cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import { showToast, ToastContainer, useToastStore } from '../../src/components/shared/Toast'

describe('Toast', () => {
  it('renders a toast via showToast and can be dismissed', () => {
    render(<ToastContainer />)

    act(() => {
      showToast('Saved successfully', 'success')
    })

    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent('Saved successfully')
    expect(alert).toHaveClass('alert-success')

    act(() => {
      const { toasts, removeToast } = useToastStore.getState()
      removeToast(toasts[0].id)
    })

    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('dismisses via the close button', () => {
    render(<ToastContainer />)
    act(() => {
      showToast('Heads up', 'warning', 0)
    })
    expect(screen.getByRole('alert')).toHaveClass('alert-warning')
    act(() => {
      screen.getByRole('button', { name: 'Dismiss' }).click()
    })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})

describe('Toast actions', () => {
  function Here() {
    return <p>{useLocation().pathname}</p>
  }

  function mount() {
    render(
      <MemoryRouter initialEntries={['/start']}>
        <Here />
        <ToastContainer />
      </MemoryRouter>
    )
  }

  it('a link action follows the in-app path and takes the toast with it', () => {
    mount()
    act(() => {
      showToast('Acme added', 'success', { action: { label: 'Open', to: '/companies/acme' } })
    })
    const link = screen.getByRole('link', { name: 'Open' })
    expect(link).toHaveAttribute('href', '/companies/acme')
    act(() => {
      link.click()
    })
    expect(screen.getByText('/companies/acme')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('a link action to anything but an in-app path renders no link, and the toast still shows', () => {
    for (const to of [
      'https://evil.example/phish',
      '//evil.example/phish',
      '/\\evil.example',
      'javascript:alert(1)',
      'mailto:someone@example.com',
      'companies/acme',
      ' /companies/acme',
      '',
    ]) {
      useToastStore.setState({ toasts: [] })
      mount()
      act(() => {
        showToast('Acme added', 'success', { action: { label: 'Open', to } })
      })
      expect(screen.getByRole('alert'), to).toHaveTextContent('Acme added')
      expect(screen.queryByRole('link', { name: 'Open' }), to).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Open' }), to).not.toBeInTheDocument()
      cleanup()
    }
  })

  it('a link action keeps an in-app path’s query and hash', () => {
    mount()
    act(() => {
      showToast('Saved', 'success', {
        action: { label: 'View', to: '/companies/acme?tab=notes#n1' },
      })
    })
    expect(screen.getByRole('link', { name: 'View' })).toHaveAttribute(
      'href',
      '/companies/acme?tab=notes#n1'
    )
  })

  it('a button action runs once and takes the toast with it', () => {
    mount()
    const undo = vi.fn()
    act(() => {
      showToast('Finding rejected', 'info', { action: { label: 'Undo', onClick: undo } })
    })
    act(() => {
      screen.getByRole('button', { name: 'Undo' }).click()
    })
    expect(undo).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('takes a duration in the options as well as bare, and 0 keeps it', () => {
    vi.useFakeTimers()
    try {
      mount()
      act(() => {
        showToast('Kept', 'warning', { duration: 0 })
        showToast('Short', 'info', { duration: 1000 })
        showToast('Bare', 'info', 2000)
      })
      act(() => {
        vi.advanceTimersByTime(1500)
      })
      expect(screen.queryByText('Short')).not.toBeInTheDocument()
      expect(screen.getByText('Bare')).toBeInTheDocument()
      act(() => {
        vi.advanceTimersByTime(1000)
      })
      expect(screen.queryByText('Bare')).not.toBeInTheDocument()
      expect(screen.getByText('Kept')).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('a new toast does not restart the timer of one already showing', () => {
    vi.useFakeTimers()
    try {
      mount()
      act(() => {
        showToast('First', 'info', 1000)
      })
      act(() => {
        vi.advanceTimersByTime(600)
        showToast('Second', 'info', 5000)
      })
      act(() => {
        vi.advanceTimersByTime(500)
      })
      expect(screen.queryByText('First')).not.toBeInTheDocument()
      expect(screen.getByText('Second')).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })
})
