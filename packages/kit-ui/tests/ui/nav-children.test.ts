/**
 * Nested and drill children in the nav model, pure: filtering through children and templates,
 * the active target through them, the drilled level a location opens (`drillPathFor`), and the
 * walks the assembly and the badges make over them.
 */
import { CubeIcon, FolderIcon } from '@heroicons/react/24/outline'
import { testKitUi } from '@rocketflare/kit-testkit/integration'
import { describe, expect, it } from 'vitest'
import { type KitUiUnit, NavSourceError } from '../../src/kit-ui'
import {
  activeNavTarget,
  composeNav,
  filterNavConfig,
  isNavGroup,
  type NavConfig,
  type NavDrillItem,
  type NavGroup,
  type NavItem,
  type NavNestedItem,
  type NavRowsSource,
} from '../../src/navigation/nav-config'
import {
  drillPathFor,
  fillNavTemplate,
  firstNavTarget,
  mapNavGuards,
  navBadgeKeys,
  navTree,
  resolveDrillPath,
} from '../../src/navigation/nav-tree'

const HIDDEN = 'globalAdmin' as const
const allow = (guard: unknown) => guard !== HIDDEN
const link = (to: string, extra = {}) => ({ to, label: to, icon: CubeIcon, ...extra })
const projectRows = (extra: Partial<NavRowsSource> = {}): NavRowsSource =>
  ({
    queryKey: ['orders:projects'],
    path: '/api/orders/projects',
    select: (body: unknown) =>
      (body as { items: { id: string; name: string }[] }).items.map(p => ({
        id: p.id,
        to: `/projects/${p.id}`,
        label: p.name,
      })),
    icon: FolderIcon,
    more: { to: '/projects', label: 'All projects' },
    drill: {
      children: [
        {
          rows: {
            queryKey: ['orders:tasks', ':id'],
            path: '/api/orders/projects/:id/tasks',
            select: () => [],
            icon: FolderIcon,
          },
          items: [
            link('/projects/:id', { label: 'Overview' }),
            link('/projects/:id/tasks', { label: 'Tasks', activeOn: ['/projects/:id/board'] }),
            link('/projects/:id/admin', { label: 'Admin', guard: HIDDEN, badgeKey: 'orders:late' }),
          ],
        },
      ],
    },
    ...extra,
  }) as NavRowsSource

const settings: NavDrillItem = {
  to: '/settings',
  label: 'Settings',
  icon: CubeIcon,
  display: 'drill',
  children: [
    {
      label: 'General',
      items: [link('/settings', { label: 'Overview' }), link('/settings/people')],
    },
    {
      label: 'Billing',
      icon: CubeIcon,
      display: 'drill',
      notActiveOn: ['/settings/billing/public'],
      children: [link('/settings/billing/invoices'), link('/settings/billing/plans')],
    },
  ],
}

const tree: NavConfig = [
  { items: [link('/'), link('/settings/billing/public', { label: 'Public pricing' })] },
  { label: 'Work', rows: projectRows(), items: [link('/projects', { label: 'All' })] },
  settings,
  {
    label: 'Reports',
    icon: CubeIcon,
    children: [link('/reports/sales'), link('/reports/stock', { guard: HIDDEN })],
  },
]

describe('filterNavConfig through children', () => {
  it('drops a hidden nested child, keeps an untouched parent as it was', () => {
    const [, , , reports] = filterNavConfig(tree, allow)
    expect((reports as NavNestedItem).children.map(c => c.to)).toEqual(['/reports/sales'])
    const untouched = { label: 'R', icon: CubeIcon, children: [link('/r/a')] }
    expect(filterNavConfig([untouched], allow)[0]).toBe(untouched)
  })

  it('hides a parent whose children all go and which has no page; keeps one with a page, as a link', () => {
    const gone = { label: 'R', icon: CubeIcon, children: [link('/r/a', { guard: HIDDEN })] }
    expect(filterNavConfig([gone], allow)).toEqual([])
    const kept = filterNavConfig([{ ...gone, to: '/r' }], allow)[0] as NavItem
    expect(kept).toMatchObject({ to: '/r', label: 'R' })
    expect(kept.children).toBeUndefined()
    const drill: NavDrillItem = {
      label: 'D',
      icon: CubeIcon,
      display: 'drill',
      children: [{ label: 'G', items: [link('/d/a', { guard: HIDDEN })] }],
    }
    expect(filterNavConfig([drill], allow)).toEqual([])
    expect((filterNavConfig([{ ...drill, to: '/d' }], allow)[0] as NavItem).display).toBeUndefined()
  })

  it('filters drill panels and drilling templates; an emptied template stops drilling', () => {
    const visible = filterNavConfig(tree, allow)
    const work = visible[1] as NavGroup
    const template = work.rows?.drill?.children[0] as NavGroup
    expect(template.items.map(i => i.label)).toEqual(['Overview', 'Tasks'])
    const allHidden = projectRows({
      drill: { children: [{ items: [link('/projects/:id', { guard: HIDDEN })] }] },
    } as Partial<NavRowsSource>)
    const [group] = filterNavConfig([{ rows: allHidden, items: [] }], allow) as NavGroup[]
    expect(group?.rows?.drill).toBeUndefined()
  })
})

describe('activeNavTarget through children', () => {
  it('weighs nested children and drill panels as targets, and a parent without a page as none', () => {
    const at = (pathname: string) =>
      activeNavTarget(
        { pathname },
        tree.flatMap(n => (isNavGroup(n) ? n.items : [n]))
      )
    expect(at('/reports/sales/2')).toBe('/reports/sales')
    expect(at('/reports')).toBeUndefined()
    expect(at('/settings/people')).toBe('/settings/people')
    expect(at('/settings/billing/plans')).toBe('/settings/billing/plans')
    expect(at('/settings/billing')).toBe('/settings')
  })
})

describe('drillPathFor', () => {
  const visible = filterNavConfig(tree, allow)
  const path = (pathname: string, config = visible) =>
    drillPathFor(config, { pathname }).map(step => step.label)

  it('opens nothing on a top-level page, and a drill item on its own page and its children', () => {
    expect(path('/')).toEqual([])
    expect(path('/projects')).toEqual([])
    expect(path('/settings')).toEqual(['Settings'])
    expect(path('/settings/people/4')).toEqual(['Settings'])
  })

  it('opens the deepest level that covers the page', () => {
    expect(path('/settings/billing/plans')).toEqual(['Settings', 'Billing'])
  })

  it('leaves a page a deeper sibling owns, or a notActiveOn excludes, to its own level', () => {
    // The top-level "Public pricing" link is deeper than the Settings item's own path.
    expect(path('/settings/billing/public')).toEqual([])
    const other = filterNavConfig(
      [link('/'), { ...settings, notActiveOn: ['/settings/legacy'] }],
      allow
    )
    expect(path('/settings/legacy', other)).toEqual([])
  })

  it('falls back to the nearest visible level when a level is hidden', () => {
    const hidden = filterNavConfig(
      [
        {
          ...settings,
          children: [
            link('/settings', { label: 'Overview' }),
            { ...(settings.children[1] as NavDrillItem), guard: HIDDEN },
          ],
        },
      ],
      allow
    )
    expect(path('/settings/billing/plans', hidden)).toEqual(['Settings'])
  })

  it('drills into a data row from the location, filling :id', () => {
    const [step] = drillPathFor(visible, { pathname: '/projects/42/board' })
    expect(step).toMatchObject({ id: '42', label: 'All projects' })
    const [group] = (step?.panel ?? []) as NavGroup[]
    expect(group?.items.map(i => i.to)).toEqual(['/projects/42', '/projects/42/tasks'])
    expect(group?.items[1]?.activeOn).toEqual(['/projects/42/board'])
    expect(group?.rows).toMatchObject({
      path: '/api/orders/projects/42/tasks',
      queryKey: ['orders:tasks', '42'],
    })
    expect(path('/projects/42')).toEqual(['All projects'])
    // "/projects" itself is the top level's own link.
    expect(path('/projects')).toEqual([])
  })

  it('decodes the id from the path and encodes it again in the filled template', () => {
    const [step] = drillPathFor(visible, { pathname: '/projects/a%20b/tasks' })
    expect(step?.id).toBe('a b')
    const [group] = (step?.panel ?? []) as NavGroup[]
    expect(group?.items[1]?.to).toBe('/projects/a%20b/tasks')
  })

  it('resolves a peeked path by keys, stopping at the first key no longer there', () => {
    const full = drillPathFor(visible, { pathname: '/settings/billing/plans' })
    const keys = full.map(step => step.key)
    expect(resolveDrillPath(visible, keys).map(s => s.label)).toEqual(['Settings', 'Billing'])
    expect(resolveDrillPath(visible, [keys[0] ?? '', 'gone', keys[1] ?? ''])).toHaveLength(1)
    const row = drillPathFor(visible, { pathname: '/projects/7' })[0]
    expect(resolveDrillPath(visible, [row?.key ?? '']).map(s => s.id)).toEqual(['7'])
  })
})

describe('the walks', () => {
  it('finds a parent’s first page through nested children and panels', () => {
    expect(firstNavTarget([{ label: 'R', icon: CubeIcon, children: [link('/r/a')] }])).toBe('/r/a')
    expect(firstNavTarget(settings.children)).toBe('/settings')
    expect(firstNavTarget([{ rows: projectRows(), items: [] }])).toBeUndefined()
  })

  it('finds badge keys inside nested children, drill panels and templates', () => {
    const keys = navBadgeKeys([
      { label: 'R', icon: CubeIcon, children: [link('/r', { badgeKey: 'a:nested' })] },
      { ...settings, children: [link('/s', { badgeKey: 'a:drill' })] },
      { rows: projectRows(), items: [] },
    ])
    expect([...keys].sort()).toEqual(['a:drill', 'a:nested', 'orders:late'])
  })

  it('fills a template, leaving a deeper drilling template for its own rows', () => {
    const inner = projectRows({ queryKey: ['orders:sub', ':id'] } as Partial<NavRowsSource>)
    const [group] = fillNavTemplate([{ rows: inner, items: [link('/p/:id')] }], '9') as NavGroup[]
    expect(group?.rows?.queryKey).toEqual(['orders:sub', '9'])
    const template = group?.rows?.drill?.children[0] as NavGroup | undefined
    expect(template?.items[0]?.to).toBe('/projects/:id')
  })

  it('gates every guard, children and templates included', () => {
    const gated = mapNavGuards<NavGroup>({ rows: projectRows(), items: [settings] }, () => 'admin')
    expect(navTree([gated]).every(item => item.guard === 'admin')).toBe(true)
    expect(gated.rows?.guard).toBe('admin')
  })
})

describe('units with children', () => {
  const unit = (id: string, extra: Partial<KitUiUnit> = {}): KitUiUnit => ({
    id,
    shared: { id },
    routes: [],
    ...extra,
  })

  it('keeps a unit item’s children through composeNav and ANDs the unit’s domain into them', () => {
    const kitUi = testKitUi({
      nav: [{ label: 'Organisation', items: [] }],
      units: [unit('orders', { nav: [{ label: 'Orders', items: [settings] }] })],
    })
    const orders = kitUi.nav.find(n => isNavGroup(n) && n.label === 'Orders') as NavGroup
    const [drill] = orders.items
    expect(drill?.display).toBe('drill')
    expect(navTree(orders.items).every(i => JSON.stringify(i.guard).includes('orders'))).toBe(true)
    expect(composeNav([], [{ items: [settings] }])[0]).toEqual({ items: [settings] })
  })

  it('refuses a rows source inside a drill template keyed outside the unit', () => {
    const foreign = projectRows({
      drill: {
        children: [
          {
            rows: { queryKey: ['agent-run'], path: '/x', select: () => [], icon: FolderIcon },
            items: [link('/projects/:id')],
          },
        ],
      },
    } as Partial<NavRowsSource>)
    expect(() =>
      testKitUi({ units: [unit('orders', { nav: [{ rows: foreign, items: [] }] })] })
    ).toThrow(NavSourceError)
  })
})
