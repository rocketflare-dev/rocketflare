/**
 * `URLSectionNav`: sections grouped under headings, each group a vertical tab list named by its
 * heading; the active section lives in `?tab=` as with `URLTabs`, and the narrow-screen select
 * holds the same groups. `groupTabs` orders headings by first appearance and files a tab with no
 * group under the fallback.
 */
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import { groupTabs, URLSectionNav } from '../../src/components/shared/URLSectionNav'

const groups = groupTabs(
  [
    { id: 'general', label: 'General', content: <p>General here</p>, group: 'Workspace' },
    { id: 'ai', label: 'AI', content: <p>AI here</p>, group: 'AI' },
    { id: 'people', label: 'People', content: <p>People here</p>, group: 'Workspace' },
    { id: 'inbox', label: 'Inbox', content: <p>Inbox here</p> },
  ],
  'Integrations'
)

function mount(entry = '/settings') {
  render(
    <MemoryRouter initialEntries={[entry]}>
      <URLSectionNav label="Settings sections" groups={groups} defaultTab="general" />
    </MemoryRouter>
  )
}

describe('URLSectionNav', () => {
  it('groups in order of first appearance, an ungrouped tab under the fallback', () => {
    expect(groups.map(g => [g.label, g.tabs.map(t => t.id)])).toEqual([
      ['Workspace', ['general', 'people']],
      ['AI', ['ai']],
      ['Integrations', ['inbox']],
    ])
  })

  it('draws each group as a vertical tab list named by its heading', () => {
    mount()
    const workspace = screen.getByRole('tablist', { name: 'Workspace' })
    expect(workspace).toHaveAttribute('aria-orientation', 'vertical')
    expect(
      within(workspace)
        .getAllByRole('tab')
        .map(t => t.textContent)
    ).toEqual(['General', 'People'])
    expect(screen.getByRole('tab', { name: 'General' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByText('General here')).toBeInTheDocument()
  })

  it('opens the section a link names and switches on a click', () => {
    mount('/settings?tab=ai')
    expect(screen.getByText('AI here')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('tab', { name: 'Inbox' }))
    expect(screen.getByText('Inbox here')).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Inbox' })).toHaveAttribute('aria-selected', 'true')
  })

  it('offers the same groups as one select on a narrow screen', () => {
    mount()
    const select = screen.getByRole('combobox', { name: 'Settings sections' })
    expect(
      within(select)
        .getAllByRole('group')
        .map(g => g.getAttribute('label'))
    ).toEqual(['Workspace', 'AI', 'Integrations'])
    fireEvent.change(select, { target: { value: 'people' } })
    expect(screen.getByText('People here')).toBeInTheDocument()
  })
})
