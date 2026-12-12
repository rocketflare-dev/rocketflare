/**
 * `SectionPanel`: the anchor a contents list links to, and the header's actions keeping the right
 * end when they wrap under a long title.
 */
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { SectionPanel } from '../../src/components/shared/SectionPanel'

describe('SectionPanel', () => {
  it('carries the id a #fragment link lands on', () => {
    render(
      <SectionPanel id="open-orders" title="Open orders">
        <p>body</p>
      </SectionPanel>
    )
    const section = screen.getByRole('heading', { name: 'Open orders' }).closest('section')
    expect(section).toHaveAttribute('id', 'open-orders')
  })

  it('renders no id when none is given', () => {
    render(
      <SectionPanel title="Plain">
        <p>body</p>
      </SectionPanel>
    )
    const section = screen.getByRole('heading', { name: 'Plain' }).closest('section')
    expect(section).not.toHaveAttribute('id')
  })

  it('keeps the actions at the right end, wrapped or not', () => {
    render(
      <SectionPanel
        title="A title long enough to push the actions under it"
        actions={<button type="button">Add</button>}
      >
        <p>body</p>
      </SectionPanel>
    )
    const actions = screen.getByRole('button', { name: 'Add' }).parentElement
    expect(actions).toHaveClass('ml-auto', 'justify-end', 'flex-wrap')
  })
})
