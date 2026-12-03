/**
 * `SearchInput` hands its page a search the API accepts, and a value the page sets wins. Every list
 * query's `q` is `z.string().trim().min(1)`, so whitespace alone was a 400; and a debounce still
 * pending when the page reset the box (a "clear filters" link) fired afterwards and put the old
 * text back.
 */
import { act, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SearchInput } from '../../../../packages/kit-ui/src/components/shared/SearchInput'

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('SearchInput', () => {
  it('sends a trimmed search, and none at all for whitespace', () => {
    const onChange = vi.fn()
    render(<SearchInput value="" onChange={onChange} />)
    const box = screen.getByRole('searchbox')
    fireEvent.change(box, { target: { value: '   ' } })
    act(() => vi.advanceTimersByTime(300))
    expect(onChange).toHaveBeenLastCalledWith('')
    fireEvent.change(box, { target: { value: '  acme ' } })
    act(() => vi.advanceTimersByTime(300))
    expect(onChange).toHaveBeenLastCalledWith('acme')
    // The box keeps what the person typed, spaces included.
    expect(box).toHaveValue('  acme ')
  })

  it('a value set from outside cancels the pending debounce', () => {
    const seen: string[] = []
    function Page() {
      const [q, setQ] = useState('')
      return (
        <>
          <SearchInput
            value={q}
            onChange={next => {
              seen.push(next)
              setQ(next)
            }}
          />
          <button type="button" onClick={() => setQ('')}>
            Clear filters
          </button>
        </>
      )
    }
    render(<Page />)
    const box = screen.getByRole('searchbox')
    fireEvent.change(box, { target: { value: 'old' } })
    act(() => vi.advanceTimersByTime(300))
    fireEvent.change(box, { target: { value: 'older' } })
    act(() => vi.advanceTimersByTime(100))
    // The page resets the search before the debounce fires…
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    act(() => vi.advanceTimersByTime(500))
    // …and the stale text never comes back.
    expect(seen).toEqual(['old'])
    expect(box).toHaveValue('')
  })

  it('keeps a trailing space while the person types when the page echoes the trimmed value', () => {
    function Page() {
      const [q, setQ] = useState('')
      return <SearchInput value={q} onChange={setQ} />
    }
    render(<Page />)
    const box = screen.getByRole('searchbox')
    fireEvent.change(box, { target: { value: 'acme ' } })
    act(() => vi.advanceTimersByTime(300))
    expect(box).toHaveValue('acme ')
  })
})
