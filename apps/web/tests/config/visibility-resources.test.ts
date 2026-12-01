/**
 * The restrictable resources are the kit's own plus every unit's, read from the list the caller
 * holds: a unit's resource is found only on a list that carries the unit, after the kit's, in unit
 * order — never from a registry read at import.
 */
import { describe, expect, it } from 'vitest'
import {
  type VisibilityResource,
  type VisibilityUnit,
  visibilityResourceFor,
  visibilityResources,
} from '@/api/services/access'

const resource = (key: string) =>
  ({ key, noun: key, usageKey: key }) as unknown as VisibilityResource
const unit = (...keys: string[]): VisibilityUnit => ({ visibilityResources: keys.map(resource) })

describe('visibilityResources(units)', () => {
  it("is the kit's resources, then each unit's in order", () => {
    const core = visibilityResources([]).map(r => r.key)
    expect(core).toContain('document')
    const keys = visibilityResources([unit('a:one'), unit(), unit('b:two', 'b:three')]).map(
      r => r.key
    )
    expect(keys).toEqual([...core, 'a:one', 'b:two', 'b:three'])
  })

  it("finds a unit's resource only on a list that carries the unit", () => {
    expect(visibilityResourceFor([unit('a:one')], 'a:one').key).toBe('a:one')
    expect(() => visibilityResourceFor([], 'a:one')).toThrow(/no visibility resource named 'a:one'/)
  })
})
