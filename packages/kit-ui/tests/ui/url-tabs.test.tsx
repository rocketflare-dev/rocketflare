/**
 * `URLTabs`: the active tab lives in `?tab=`; `keepMounted` keeps every tab's content (an unsaved
 * edit survives a look at another tab); a badge is a count drawn as a small badge, or a node that
 * draws itself.
 */
import { act, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import { URLTabs } from '../../src/components/shared/URLTabs'

function Draft() {
  return <input aria-label="Draft" defaultValue="" />
}

const tabs = [
  { id: 'body', label: 'Body', content: <Draft /> },
  { id: 'terms', label: 'Terms', content: <p>Terms here</p>, badge: 3 },
  {
    id: 'checks',
    label: 'Checks',
    content: <p>Checks here</p>,
    badge: <span data-testid="own-badge">2 to do</span>,
  },
]

function mount(keepMounted?: boolean) {
  render(
    <MemoryRouter initialEntries={['/p']}>
      <URLTabs tabs={tabs} keepMounted={keepMounted} />
    </MemoryRouter>
  )
}

describe('URLTabs', () => {
  it('renders only the active tab by default, so a switch drops what the other held', () => {
    mount()
    const draft = screen.getByRole('textbox', { name: 'Draft' }) as HTMLInputElement
    act(() => {
      draft.value = 'unsaved'
    })
    act(() => screen.getByRole('tab', { name: /Terms/ }).click())
    expect(screen.queryByRole('textbox', { name: 'Draft' })).not.toBeInTheDocument()
    act(() => screen.getByRole('tab', { name: /Body/ }).click())
    expect((screen.getByRole('textbox', { name: 'Draft' }) as HTMLInputElement).value).toBe('')
  })

  it('keepMounted keeps every tab mounted and hides the inactive ones: an unsaved edit survives', () => {
    mount(true)
    const draft = screen.getByRole('textbox', { name: 'Draft' }) as HTMLInputElement
    act(() => {
      draft.value = 'unsaved'
    })
    act(() => screen.getByRole('tab', { name: /Terms/ }).click())
    expect(screen.getByText('Terms here')).toBeVisible()
    expect(screen.getByText('Checks here').closest('[role="tabpanel"]')).toHaveAttribute('hidden')
    act(() => screen.getByRole('tab', { name: /Body/ }).click())
    expect((screen.getByRole('textbox', { name: 'Draft' }) as HTMLInputElement).value).toBe(
      'unsaved'
    )
  })

  it('draws a count as a small badge, and a node badge as itself', () => {
    mount()
    expect(screen.getByText('3')).toHaveClass('badge', 'badge-sm')
    const own = screen.getByTestId('own-badge')
    expect(own.parentElement).toHaveAttribute('role', 'tab')
    expect(own).not.toHaveClass('badge')
  })

  it('names a tab by its label and its badge, a word apart; a tab with no badge by its label alone', () => {
    mount()
    expect(screen.getByRole('tab', { name: 'Body' })).toHaveTextContent(/^Body$/)
    expect(screen.getByRole('tab', { name: 'Terms 3' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Checks 2 to do' })).toBeInTheDocument()
  })
})
