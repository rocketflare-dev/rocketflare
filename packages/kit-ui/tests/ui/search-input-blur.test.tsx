/**
 * `SearchInput` beyond its debounce: leaving the box reports what it holds at once (a click
 * elsewhere acts on the search as typed), `inputRef` reaches the `<input>` (a caller putting the
 * cursor back after "Clear filters"), and the frame is DaisyUI 5's: the `.input` is the label, the
 * icon and the bare `.search-input-field` its children, so the icon is not painted over.
 */
import { act, fireEvent, render, screen } from '@testing-library/react'
import { createRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SearchInput } from '../../src/components/shared/SearchInput'

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('SearchInput: blur, ref and frame', () => {
  it('reports a pending search when the box loses focus, once', () => {
    const onChange = vi.fn()
    render(<SearchInput value="" onChange={onChange} />)
    const box = screen.getByRole('searchbox')
    fireEvent.change(box, { target: { value: ' acme ' } })
    fireEvent.blur(box)
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenLastCalledWith('acme')
    // The debounce it replaced never fires a second report.
    act(() => vi.advanceTimersByTime(1000))
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it('reports nothing on blur when nothing is pending', () => {
    const onChange = vi.fn()
    render(<SearchInput value="acme" onChange={onChange} />)
    fireEvent.blur(screen.getByRole('searchbox'))
    expect(onChange).not.toHaveBeenCalled()
  })

  it('hands the input to inputRef', () => {
    const ref = createRef<HTMLInputElement>()
    render(<SearchInput value="" onChange={() => {}} inputRef={ref} />)
    expect(ref.current).toBe(screen.getByRole('searchbox'))
  })

  it('frames the icon and the field in one .input label', () => {
    render(<SearchInput value="x" onChange={() => {}} size="sm" />)
    const box = screen.getByRole('searchbox')
    expect(box).toHaveClass('search-input-field')
    expect(box).not.toHaveClass('input')
    const frame = box.closest('label')
    expect(frame).toHaveClass('input', 'input-sm')
    expect(frame?.querySelector('svg')).not.toBeNull()
    expect(frame).toContainElement(screen.getByRole('button', { name: 'Clear search' }))
  })
})
