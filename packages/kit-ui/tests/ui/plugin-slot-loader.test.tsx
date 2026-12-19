/**
 * A Home card or header item given `load` (`SlotCode`): the host starts every visible entry's
 * module together, before any of them renders, and renders one still loading as nothing WITHOUT
 * suspending, so a slow entry never holds a fast one (React's Suspense reveal throttle never
 * enters); a module already in renders on the first pass; a load that fails costs only its own
 * entry, logged by its error boundary, as a `lazy()` whose import rejected does (#461).
 */
import { renderWithProviders } from '@rocketflare/kit-testkit/integration'
import { act, screen } from '@testing-library/react'
import { lazy } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { PluginHeaderSlot } from '../../src/components/plugins/PluginHeaderSlot'
import { PluginHomeCards } from '../../src/components/plugins/PluginHomeCards'
import type { PluginHomeCard, SlotLoader } from '../../src/components/plugins/plugin-slots'
import { startSlotLoad } from '../../src/components/plugins/slot-code'

/** A loader whose module lands only when the test says so. */
function deferredCard(label: string) {
  let land: () => void = () => {}
  let fail: (error: unknown) => void = () => {}
  const load = vi.fn<SlotLoader>(
    () =>
      new Promise((resolve, reject) => {
        land = () => resolve({ default: () => <p>{label}</p> })
        fail = reject
      })
  )
  return {
    load,
    land: () => act(async () => land()),
    fail: (error: unknown) => act(async () => fail(error)),
  }
}

const loaded = (label: string): SlotLoader => {
  const module = { default: () => <p>{label}</p> }
  return () => Promise.resolve(module)
}

const plugin = (id: string, homeCards: PluginHomeCard[]) => ({ shared: { id }, homeCards })

const cardTexts = () =>
  [
    ...(screen.queryByRole('region', { name: 'What needs doing' })?.querySelectorAll('p') ?? []),
  ].map(p => p.textContent)

describe('PluginHomeCards with load', () => {
  it('starts every visible card’s load before any card has rendered, and skips a hidden one', async () => {
    const a = deferredCard('A')
    const b = deferredCard('B')
    const hidden = deferredCard('Hidden')
    renderWithProviders(
      <PluginHomeCards
        plugins={[
          plugin('alpha', [
            { id: 'a', load: a.load },
            { id: 'hidden', guard: { feature: 'never-shipped' }, load: hidden.load },
          ]),
          plugin('beta', [{ id: 'b', load: b.load }]),
        ]}
      />
    )
    expect(a.load).toHaveBeenCalledOnce()
    expect(b.load).toHaveBeenCalledOnce()
    expect(hidden.load).not.toHaveBeenCalled()
    // Both on their way: the section is there, the cards render nothing yet.
    expect(cardTexts()).toEqual([])
    await b.land()
    expect(cardTexts()).toEqual(['B'])
    await a.land()
    expect(cardTexts()).toEqual(['A', 'B'])
  })

  it('renders a card whose module is in on the first pass, beside a slow one still loading', async () => {
    const ready = loaded('Fast card')
    await startSlotLoad(ready)
    // Settle the module's promise chain: the store holds it once its `then` ran.
    await act(async () => {})
    const slow = deferredCard('Slow card')
    renderWithProviders(
      <PluginHomeCards
        plugins={[
          plugin('alpha', [{ id: 'slow', load: slow.load }]),
          plugin('beta', [{ id: 'fast', load: ready }]),
        ]}
      />
    )
    // No `findBy`: present on the first commit, with no Suspense to reveal.
    expect(screen.getByText('Fast card')).toBeInTheDocument()
    expect(screen.queryByText('Slow card')).not.toBeInTheDocument()
    await slow.land()
    expect(cardTexts()).toEqual(['Slow card', 'Fast card'])
  })

  it('shows a fast card at once while a slow one, loader or lazy, is still loading', async () => {
    const slow = deferredCard('Slow loader')
    const fast = deferredCard('Fast card')
    let landLazy: () => void = () => {}
    const SlowLazy = lazy(
      () =>
        new Promise<{ default: () => React.JSX.Element }>(resolve => {
          landLazy = () => resolve({ default: () => <p>Slow lazy</p> })
        })
    )
    renderWithProviders(
      <PluginHomeCards
        plugins={[
          plugin('alpha', [
            { id: 'slow', load: slow.load },
            { id: 'slow-lazy', Component: SlowLazy },
          ]),
          plugin('beta', [{ id: 'fast', load: fast.load }]),
        ]}
      />
    )
    await fast.land()
    expect(cardTexts()).toEqual(['Fast card'])
    await slow.land()
    await act(async () => landLazy())
    expect(await screen.findByText('Slow lazy')).toBeInTheDocument()
    expect(cardTexts()).toEqual(['Slow loader', 'Slow lazy', 'Fast card'])
  })

  it('isolates a card whose load fails, or throws, or has no default export: logged, neighbours kept', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const rejected = deferredCard('Never')
    const throwing: SlotLoader = () => {
      throw new Error('loader threw')
    }
    const empty = (() => Promise.resolve({})) as unknown as SlotLoader
    renderWithProviders(
      <PluginHomeCards
        plugins={[
          plugin('broken', [
            { id: 'rejects', load: rejected.load },
            { id: 'throws', load: throwing },
            { id: 'empty', load: empty },
          ]),
          plugin('fine', [{ id: 'ok', load: loaded('Still here') }]),
        ]}
      />
    )
    await rejected.fail(new Error('chunk gone'))
    expect(await screen.findByText('Still here')).toBeInTheDocument()
    expect(cardTexts()).toEqual(['Still here'])
    const logged = (key: string) =>
      error.mock.calls.some(call => String(call[0]).includes(`[plugin home card] ${key} failed`))
    expect(logged('broken:rejects')).toBe(true)
    expect(logged('broken:throws')).toBe(true)
    expect(logged('broken:empty')).toBe(true)
    error.mockRestore()
  })

  it('runs a loader once however many times the section renders', async () => {
    const card = deferredCard('Once')
    const plugins = [plugin('alpha', [{ id: 'a', load: card.load }])]
    const view = renderWithProviders(<PluginHomeCards plugins={plugins} />)
    view.rerender(<PluginHomeCards plugins={plugins} />)
    await card.land()
    view.rerender(<PluginHomeCards plugins={plugins} />)
    expect(screen.getByText('Once')).toBeInTheDocument()
    expect(card.load).toHaveBeenCalledOnce()
  })
})

describe('PluginHeaderSlot with load', () => {
  it('renders a loaded item beside a lazy one, and nothing for one still loading', async () => {
    const slow = deferredCard('Slow item')
    const Lazy = lazy(async () => ({ default: () => <p>Lazy item</p> }))
    renderWithProviders(
      <PluginHeaderSlot
        placement="end"
        plugins={[
          {
            shared: { id: 'alpha' },
            header: [
              { id: 'fast', load: loaded('Fast item') },
              { id: 'slow', load: slow.load },
              { id: 'lazy', Component: Lazy },
            ],
          },
        ]}
      />
    )
    expect(await screen.findByText('Fast item')).toBeInTheDocument()
    expect(await screen.findByText('Lazy item')).toBeInTheDocument()
    expect(screen.queryByText('Slow item')).not.toBeInTheDocument()
    await slow.land()
    expect(screen.getByText('Slow item')).toBeInTheDocument()
  })
})
