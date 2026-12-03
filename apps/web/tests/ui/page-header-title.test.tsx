/**
 * A page title wraps on a phone and truncates from `sm` up. On a narrow screen a long title (an
 * organisation's or a document's name) was cut to a few characters and an ellipsis, with no way to
 * read the rest. jsdom has no layout, so this checks the classes that decide it; it was not looked
 * at on a real phone here.
 */
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import { PageHeader } from '../../../../packages/kit-ui/src/components/shared/PageHeader'

const classesOf = (el: HTMLElement) => el.className.split(/\s+/)

describe('PageHeader title', () => {
  it('wraps on a phone and truncates only from sm up', () => {
    render(
      <MemoryRouter>
        <PageHeader title="Quarterly operations review for the northern region" />
      </MemoryRouter>
    )
    const classes = classesOf(screen.getByRole('heading', { level: 1 }))
    expect(classes).not.toContain('truncate')
    expect(classes).toContain('sm:truncate')
    expect(classes).toContain('break-words')
  })
})
