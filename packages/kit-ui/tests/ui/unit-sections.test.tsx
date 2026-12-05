/**
 * `UiPlugin.sections` and `<UnitSections>`: a named slot on a unit's page that other units fill
 * with lazy sections. The host passes the slot and the record's type and id only; each section is
 * isolated (a throw costs only that section); an empty slot renders nothing, so a host page with
 * no contributor is unchanged; the assembly refuses a malformed slot or a duplicate section id at
 * start, and ANDs the unit's domain into each section's guard.
 */
import {
  makeSession,
  makeTenant,
  renderWithProviders,
  testKitUi,
} from '@rocketflare/kit-testkit/integration'
import { screen } from '@testing-library/react'
import { lazy } from 'react'
import { describe, expect, it, vi } from 'vitest'
import {
  slotOwner,
  type UnitSection,
  type UnitSectionProps,
  unitSlotProblem,
} from '../../src/components/plugins/plugin-slots'
import { UnitSections, unitSectionsFor } from '../../src/components/plugins/UnitSections'
import { createKitUi, KitUiProvider, type KitUiUnit, NavSourceError } from '../../src/kit-ui'
import { KIT_NAV } from '../../src/navigation/kit-nav'

const base = {
  nav: [{ items: [KIT_NAV.home] }],
  quickLinks: [],
  settings: { guard: 'admin' as const, tabs: [] },
  contracts: testKitUi().contracts,
}

const section = (id: string, slot: string, label: string, extra: Partial<UnitSection> = {}) => ({
  id,
  slot,
  Component: lazy(async () => ({
    default: (p: UnitSectionProps) => (
      <p>
        {label} {p.recordType}/{p.recordId} in {p.slot}
      </p>
    ),
  })),
  ...extra,
})

const unit = (id: string, sections?: UnitSection[]): KitUiUnit => ({
  id,
  shared: { id },
  routes: [],
  ...(sections && { sections }),
})

function renderSlot(units: KitUiUnit[], session = makeSession()) {
  const kitUi = createKitUi({ ...base, units })
  return renderWithProviders(
    <KitUiProvider value={kitUi}>
      <div data-testid="host">
        <UnitSections slot="hr.leave" recordType="hr:leave" recordId="r1" />
      </div>
    </KitUiProvider>,
    { session }
  )
}

describe('slot names', () => {
  it('reads the owner, and refuses a slot not named <unit id>.<name>', () => {
    expect(slotOwner('example-hr.leave-request')).toBe('example-hr')
    expect(unitSlotProblem('example-hr.leave-request')).toBeNull()
    expect(unitSlotProblem('leave')).toMatch(/must be '<unit id>.<name>'/)
    expect(unitSlotProblem('HR.leave')).not.toBeNull()
  })

  it('orders a slot’s sections by order, unit id, section id, and leaves other slots out', () => {
    const placed = unitSectionsFor(
      [
        { shared: { id: 'zeta' }, sections: [section('a', 'hr.leave', 'z')] },
        {
          shared: { id: 'alpha' },
          sections: [
            section('b', 'hr.leave', 'b'),
            section('first', 'hr.leave', 'f', { order: -1 }),
            section('other', 'hr.other', 'o'),
          ],
        },
      ],
      'hr.leave'
    )
    expect(placed.map(s => s.key)).toEqual(['alpha:first', 'alpha:b', 'zeta:a'])
  })
})

describe('<UnitSections>', () => {
  it('renders each section with the slot and the record’s type and id', async () => {
    renderSlot([unit('hr'), unit('sales', [section('s', 'hr.leave', 'Sales says')])])
    expect(await screen.findByText('Sales says hr:leave/r1 in hr.leave')).toBeInTheDocument()
  })

  it('renders nothing when no unit fills the slot: the host page is unchanged', () => {
    renderSlot([unit('hr'), unit('sales')])
    expect(screen.getByTestId('host')).toBeEmptyDOMElement()
  })

  it('isolates a section that throws: its neighbour still renders', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const Broken = lazy(async () => ({
      default: (): never => {
        throw new Error('section exploded')
      },
    }))
    renderSlot([
      unit('hr'),
      unit('broken', [{ id: 'boom', slot: 'hr.leave', Component: Broken }]),
      unit('sales', [section('s', 'hr.leave', 'Still here')]),
    ])
    expect(await screen.findByText(/Still here/)).toBeInTheDocument()
    expect(error.mock.calls.some(call => String(call[0]).includes('broken:boom'))).toBe(true)
    error.mockRestore()
  })

  it('hides a section whose guard fails, and one of a unit the reader may not open', async () => {
    const member = makeSession({ tenant: makeTenant({ role: 'member' }), domains: ['hr', 'sales'] })
    renderSlot(
      [
        unit('hr'),
        unit('sales', [
          section('open', 'hr.leave', 'Open'),
          section('admin', 'hr.leave', 'Admin', { guard: 'admin' }),
        ]),
        unit('closed', [section('c', 'hr.leave', 'Closed unit')]),
      ],
      member
    )
    expect(await screen.findByText(/^Open/)).toBeInTheDocument()
    expect(screen.queryByText(/^Admin/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Closed unit/)).not.toBeInTheDocument()
  })
})

describe('createKitUi and sections', () => {
  it('ANDs the unit’s domain into each section’s guard', () => {
    const [u] = createKitUi({
      ...base,
      units: [unit('sales', [section('s', 'hr.leave', 'x', { guard: 'admin' })])],
    }).units
    expect(u?.sections?.[0]?.guard).toEqual([{ domain: 'sales' }, 'admin'])
  })

  it('stops at start on a malformed slot, and on a section id declared twice', () => {
    expect(() =>
      createKitUi({ ...base, units: [unit('sales', [section('s', 'leave', 'x')])] })
    ).toThrow(NavSourceError)
    expect(() =>
      createKitUi({
        ...base,
        units: [unit('sales', [section('s', 'hr.a', 'x'), section('s', 'hr.b', 'y')])],
      })
    ).toThrow(/declared twice/)
  })
})
