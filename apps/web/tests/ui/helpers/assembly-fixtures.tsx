/**
 * A fixture unit offering every door a UI unit can — a route, a nav item, a Home link and card, a
 * header item and a settings tab — each labelled with the unit's id, for the assembly tests
 * (`assembly-units.test.tsx`). One guard object is shared by the route, the nav item and the link,
 * as a real unit does.
 */
import { CubeIcon } from '@heroicons/react/24/outline'
import { lazy } from 'react'
import type { NavGuard } from '@rocketflare/kit-ui/hooks/useNavGuard'

const page = (id: string) =>
  lazy(async () => ({ default: () => <div data-testid={`page-${id}`}>{id} page</div> }))
const button = (label: string) =>
  lazy(async () => ({ default: () => <button type="button">{label}</button> }))
const card = (label: string) => lazy(async () => ({ default: () => <p>{label}</p> }))

export function fixtureUnit(
  id: string,
  opts: {
    group?: { label: string; before?: string }
    guard?: NavGuard
    extensions?: Record<string, unknown[]>
    publicRoute?: string
    noTenantRoute?: string
  } = {}
) {
  const guard = opts.guard
  return {
    shared: { id, label: id },
    routes: [
      { path: `/${id}`, Component: page(id), ...(guard ? { guard } : {}) },
      ...(opts.publicRoute
        ? [{ path: opts.publicRoute, tier: 'public', Component: page(opts.publicRoute.slice(1)) }]
        : []),
      ...(opts.noTenantRoute
        ? [
            {
              path: opts.noTenantRoute,
              tier: 'noTenant',
              Component: page(opts.noTenantRoute.slice(1)),
            },
          ]
        : []),
    ],
    nav: [
      {
        ...opts.group,
        items: [
          {
            to: `/${id}`,
            label: id.charAt(0).toUpperCase() + id.slice(1),
            icon: CubeIcon,
            ...(guard ? { guard } : {}),
          },
        ],
      },
    ],
    homeLinks: [
      {
        to: `/${id}`,
        label: `${id} link`,
        description: `Open ${id}`,
        icon: CubeIcon,
        ...(guard ? { guard } : {}),
      },
    ],
    homeCards: [{ id: 'card', Component: card(`${id} card`) }],
    header: [{ id: 'header', Component: button(`${id} header`) }],
    settingsTabs: () => [{ id: `${id}-tab`, label: `${id} tab`, content: null }],
    extensions: opts.extensions,
  }
}
