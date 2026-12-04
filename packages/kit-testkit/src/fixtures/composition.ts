/**
 * What the app under test composes: the ids of its units, read from the unit list it hands the test
 * kit (`kit.units`, through `provideTestApp`). The one way an app test, a conformance suite or a
 * fixture asks whether a unit is there, so a test of a copy that removed chat or knowledge asserts
 * over what the copy has, never over a list of what the kit ships.
 *
 * Both load the app themselves, so they work anywhere: in a test, a hook, a seed, and while a file
 * is being collected (a `describe` callback may be async: the conformance suites gate on a unit
 * that way, `../conformance/index.ts`).
 *
 * A unit id is a kit unit's (`kit:chat`, `kit:knowledge`, … from `KIT_UNIT_IDS`), a plugin's or a
 * domain's. Asking about an id that is neither a kit unit's nor composed throws: a misspelt id would
 * otherwise read as "not composed" and turn off what it gates without a word.
 */
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { loadTestApp } from './test-app'

const KIT_UNITS = new Set<string>(Object.values(KIT_UNIT_IDS))

function ids(units: readonly { readonly id: string }[]): readonly string[] {
  return units.map(unit => unit.id)
}

function answer(composed: readonly string[], unitId: string): boolean {
  if (composed.includes(unitId)) return true
  if (KIT_UNITS.has(unitId)) return false
  throw new Error(
    `No unit "${unitId}": it is not a kit unit (${[...KIT_UNITS].join(', ')}) and the app ` +
      `composes no unit by that id (${composed.join(', ')}). Name the unit exactly.`
  )
}

/** The ids of the units the app under test composes, in its order: the kit's, plugins, domains. */
export async function composedUnits(): Promise<readonly string[]> {
  return ids((await loadTestApp()).kit.units)
}

/** Whether the app under test composes the unit `unitId`. Loads the app. */
export async function composes(unitId: string): Promise<boolean> {
  return answer(await composedUnits(), unitId)
}
