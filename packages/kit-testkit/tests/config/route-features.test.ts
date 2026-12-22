/**
 * The deployment the route suites run as (`src/conformance/routes/route-features.ts`): the check
 * ships `mcp`, `integrations` and the app's own gated flags from `routeFeatures`, and refuses an entry that would
 * excuse nothing (#453).
 */
import { describe, expect, it } from 'vitest'
import {
  ROUTE_CHECK_FEATURES,
  routeFeatureProblems,
  routeFeaturesEnabled,
} from '../../src/conformance/routes/route-features'

const FLAGS = {
  mcp: { environmentGated: true },
  'kit-ai': { environmentGated: true },
  'orders-beta': { environmentGated: false },
}
const WHY = 'this deployment mounts the AI routes behind it'

describe('routeFeatures', () => {
  it("ships the app's gated flag beside mcp, once each", () => {
    expect(ROUTE_CHECK_FEATURES).toEqual(['mcp', 'integrations'])
    expect(routeFeaturesEnabled([])).toBe('mcp,integrations')
    expect(routeFeaturesEnabled(['kit-ai'])).toBe('mcp,integrations,kit-ai')
    expect(routeFeaturesEnabled(['kit-ai', 'mcp'])).toBe('mcp,integrations,kit-ai')
    expect(routeFeaturesEnabled(['kit-ai'], { withCheckFeatures: false })).toBe('kit-ai')
  })

  it('accepts an environmentGated flag the app declares', () => {
    expect(routeFeatureProblems({ 'kit-ai': WHY }, FLAGS)).toEqual([])
    expect(routeFeatureProblems({}, FLAGS)).toEqual([])
  })

  it('refuses an entry that excuses nothing', () => {
    expect(routeFeatureProblems({ mcp: WHY, 'kit-a1': WHY, 'orders-beta': WHY }, FLAGS)).toEqual([
      'routeFeatures › mcp: the route check ships it already — drop the entry',
      'routeFeatures › kit-a1: no feature flag of this app is called that',
      'routeFeatures › orders-beta: not environmentGated, so FEATURES_ENABLED does not decide it — drop the entry',
    ])
  })
})
