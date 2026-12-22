/**
 * The kit's closed contract sets, pinned across the move of the composers onto one contracts
 * object: which agent keys, job types, CASL subjects, feature keys and realtime roots each unit
 * contributes, and the composed lists in their order. The fixture was generated from the composers
 * BEFORE the move, so a difference here is a behaviour change, never a refactor. Kit-only: it pins
 * the kit's own makeup (the example plugin), read without the
 * plugins kit.yml's CI job adds (`./added-plugins.ts`). Updated since, on purpose, for the core job
 * `integrations.inbox` (a received webhook delivery, kit:integrations).
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import type { ContractUnit } from '@rocketflare/kit-contracts/registry/units'
import { AGENT_KEYS, agentKeySchema } from '@rocketflare/shared/ai/agents'
import { FEATURE_FLAGS, FEATURE_KEYS, featureNameSchema } from '@rocketflare/shared/features'
import { JOB_TYPES, jobEnvelopeSchema, jobInputSchema } from '@rocketflare/shared/jobs'
import { FEATURES } from '@rocketflare/shared/permissions'
import { invalidationsFor, REALTIME_INVALIDATIONS } from '@rocketflare/shared/realtime'
import { CONTRACT_UNITS } from '@rocketflare/shared/units'
import { describe, expect, it } from 'vitest'
import {
  ADDED_FEATURE_KEYS,
  ADDED_PLUGINS,
  shippedUnits,
  withoutMovedExamples,
} from './added-plugins'

interface UnitContribution {
  id: string
  agentKeys: string[]
  jobs: string[]
  subjects: string[]
  features: string[]
  realtimeRoots: string[]
}

interface Composition {
  units: UnitContribution[]
  agentKeys: string[]
  jobTypes: string[]
  features: string[]
  featureKeys: string[]
  flags: Record<string, unknown>
  invalidations: Record<string, string[][]>
}

/** The record, less the example domains the kit's app no longer composes (`./added-plugins.ts`). */
const before: Composition = withoutMovedExamples(
  JSON.parse(
    readFileSync(
      path.join(import.meta.dirname, 'fixtures/contracts-composition-before.json'),
      'utf8'
    )
  )
)

// A plugin namespaces a key with its id: `<id>.x`, or the id itself (one agent named after it).
const added = (key: string) => [...ADDED_PLUGINS].some(id => key === id || key.startsWith(`${id}.`))
const addedRoot = (root: readonly string[]) =>
  [...ADDED_PLUGINS].some(id => String(root[0]).startsWith(`${id}:`))

/** One composition, read from the given lists; the added plugins' share is left out. */
function compositionOf(lists: {
  agentKeys: readonly string[]
  jobTypes: readonly string[]
  features: readonly string[]
  featureKeys: readonly string[]
  flags: Readonly<Record<string, unknown>>
  invalidations: Readonly<Record<string, readonly (readonly string[])[]>>
}): Composition {
  return {
    units: shippedUnits<ContractUnit>(CONTRACT_UNITS).map(unit => ({
      id: unit.id,
      agentKeys: [...(unit.agentKeys ?? [])],
      jobs: (unit.jobs ?? []).map(v =>
        String((v.shape.type as unknown as { value: unknown }).value)
      ),
      subjects: [...(unit.subjects ?? [])],
      features: Object.keys(unit.features ?? {}),
      realtimeRoots: [...(unit.realtimeRoots ?? [])],
    })),
    agentKeys: lists.agentKeys.filter(k => !added(k)),
    jobTypes: lists.jobTypes.filter(k => !added(k)),
    features: lists.features.filter(k => !ADDED_FEATURE_KEYS.has(k)),
    featureKeys: lists.featureKeys.filter(k => !ADDED_FEATURE_KEYS.has(k)),
    flags: Object.fromEntries(
      Object.entries(lists.flags).filter(([k]) => !ADDED_FEATURE_KEYS.has(k))
    ),
    invalidations: Object.fromEntries(
      Object.entries(lists.invalidations).map(([event, roots]) => [
        event,
        roots.filter(r => !addedRoot(r)).map(r => [...r]),
      ])
    ),
  }
}

/** What the composers export today. */
const composed = () =>
  compositionOf({
    agentKeys: AGENT_KEYS,
    jobTypes: JOB_TYPES,
    features: FEATURES,
    featureKeys: FEATURE_KEYS,
    flags: FEATURE_FLAGS,
    invalidations: REALTIME_INVALIDATIONS,
  })

describe('the kit’s closed contract sets', () => {
  it('each unit contributes the same keys, types, subjects, flags and roots', () => {
    expect(composed().units).toEqual(before.units)
  })

  it('the composers list them in the same order', () => {
    const now = composed()
    expect(now.agentKeys).toEqual(before.agentKeys)
    expect(now.jobTypes).toEqual(before.jobTypes)
    expect(now.features).toEqual(before.features)
    expect(now.featureKeys).toEqual(before.featureKeys)
    expect(JSON.parse(JSON.stringify(now.flags))).toEqual(before.flags)
    expect(now.invalidations).toEqual(before.invalidations)
  })

  it('the schemas accept exactly those members', () => {
    for (const key of before.agentKeys)
      expect(agentKeySchema.safeParse(key).success, key).toBe(true)
    expect(agentKeySchema.safeParse('no-such-agent').success).toBe(false)
    for (const key of before.features)
      expect(featureNameSchema.safeParse(key).success, key).toBe(true)
    expect(featureNameSchema.safeParse('no-such-flag').success).toBe(false)
    const variants = (schema: typeof jobInputSchema | typeof jobEnvelopeSchema) =>
      schema.options.map(o => String(o.shape.type.value)).filter(k => !added(k))
    expect(variants(jobInputSchema)).toEqual(before.jobTypes)
    expect(variants(jobEnvelopeSchema)).toEqual(before.jobTypes)
    expect(invalidationsFor({ type: 'access.changed', payload: {} } as never)).toEqual(
      REALTIME_INVALIDATIONS['access.changed']
    )
  })
})
