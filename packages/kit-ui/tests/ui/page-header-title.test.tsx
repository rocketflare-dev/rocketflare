/**
 * A page title wraps, at every width, and nothing in the header is cut off. On a narrow screen a
 * long title (an organisation's or a document's name) was cut to a few characters and an ellipsis,
 * with no way to read the rest; from `sm` up it was cut to one line. The badges and the actions are
 * rows of their own that wrap under the title when there is no room. jsdom has no layout, so this
 * checks the classes that decide it.
 */
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import { PageHeader } from '../../src/components/shared/PageHeader'

const classesOf = (el: HTMLElement) => el.className.split(/\s+/)

describe('PageHeader title', () => {
  it('wraps at every width, never cut to an ellipsis', () => {
    render(
      <MemoryRouter>
        <PageHeader title="Quarterly operations review for the northern region" />
      </MemoryRouter>
    )
    const classes = classesOf(screen.getByRole('heading', { level: 1 }))
    expect(classes).not.toContain('truncate')
    expect(classes).not.toContain('sm:truncate')
    expect(classes).toContain('break-words')
    expect(classes).toContain('min-w-0')
  })

  it('puts the badges and the actions in rows that wrap, the actions kept at the right end', () => {
    render(
      <MemoryRouter>
        <PageHeader
          title="An order"
          badge={
            <>
              <span>Open</span>
              <span>Priority</span>
            </>
          }
          actions={
            <>
              <button type="button">Edit</button>
              <button type="button">Archive</button>
            </>
          }
        />
      </MemoryRouter>
    )
    const badges = screen.getByText('Open').parentElement as HTMLElement
    expect(badges).toContainElement(screen.getByText('Priority'))
    expect(classesOf(badges)).toContain('flex-wrap')
    const actions = classesOf(
      screen.getByRole('button', { name: 'Edit' }).parentElement as HTMLElement
    )
    expect(actions).toEqual(expect.arrayContaining(['ml-auto', 'flex-wrap', 'max-w-full']))
  })
})
