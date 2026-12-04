/**
 * The plugin's query family: its keys byte for byte (the notes page's cache and the server's
 * `entity.changed` nudge meet on the root, `EXAMPLE_NOTES_ENTITY`), and merged by a UI assembly as
 * the same object with its own type, whatever else is installed (`testKitUi` from the test kit).
 */
import { testKitUi } from '@rocketflare/kit-testkit/integration'
import { describe, expect, expectTypeOf, it } from 'vitest'
import { exampleFeatureUiEngine } from '../../src/ui'
import { exampleFeatureQueryKeys, exampleNotesKeys } from '../../src/ui/query-keys'

describe('example-feature’s query family', () => {
  it('pins its keys, byte for byte', () => {
    expect(Object.keys(exampleFeatureQueryKeys)).toEqual(['example-feature:notes'])
    expect(exampleNotesKeys.all).toStrictEqual(['example-feature:notes'])
    expect(exampleNotesKeys.list(2)).toStrictEqual(['example-feature:notes', 'list', 2])
  })

  it('is merged by an assembly as its own object, with its own type', () => {
    const kitUi = testKitUi({
      units: [{ ...exampleFeatureUiEngine, routes: [], id: 'example-feature' }] as const,
    })
    expect(kitUi.queryKeys['example-feature:notes']).toBe(exampleNotesKeys)
    expectTypeOf(kitUi.queryKeys['example-feature:notes']).toEqualTypeOf<typeof exampleNotesKeys>()
  })
})
