/**
 * The restrictable resources are every unit's, read from the list the caller holds: a unit's
 * resource is found only on a list that carries the unit, in unit order — never from a registry
 * read at import. The kit's documents are kit-ai's unit's, so kit-core alone knows none.
 */

import { kitKnowledgeUnit } from '@rocketflare/kit-ai/knowledge/unit'
import {
  type VisibilityResource,
  type VisibilityUnit,
  visibilityResourceFor,
  visibilityResources,
} from '@rocketflare/kit-core/permissions/internal/access'
import { describe, expect, it } from 'vitest'

const resource = (key: string) =>
  ({ key, noun: key, usageKey: key }) as unknown as VisibilityResource
const unit = (...keys: string[]): VisibilityUnit => ({ visibilityResources: keys.map(resource) })

describe('visibilityResources(units)', () => {
  it("is each unit's in order, and kit-core alone has none", () => {
    expect(visibilityResources([])).toEqual([])
    const keys = visibilityResources([unit('a:one'), unit(), unit('b:two', 'b:three')]).map(
      r => r.key
    )
    expect(keys).toEqual(['a:one', 'b:two', 'b:three'])
  })

  it("carries the documents on kit-ai's knowledge unit", () => {
    expect(visibilityResources([kitKnowledgeUnit, unit('a:one')]).map(r => r.key)).toEqual([
      'document',
      'a:one',
    ])
  })

  it("finds a unit's resource only on a list that carries the unit", () => {
    expect(visibilityResourceFor([unit('a:one')], 'a:one').key).toBe('a:one')
    expect(() => visibilityResourceFor([], 'a:one')).toThrow(/no visibility resource named 'a:one'/)
  })
})
