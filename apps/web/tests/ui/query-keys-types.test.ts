/**
 * The query-key TYPES (checked by `pnpm typecheck`; the runtime cases only keep vitest happy): a
 * kit family and a unit's keep their exact tuple types through the merge, and a family nobody
 * declares is a compile error rather than `unknown`.
 */
import { describe, expectTypeOf, it } from 'vitest'
import type { leadKeys } from '@/example-sales/ui/query-keys'
import type { exampleNotesKeys } from '@/plugins/example-feature/ui/query-keys'
import { queryKeys } from '@/ui/lib/query-keys'

const merged = queryKeys

describe('the merged query keys, typed', () => {
  it('keeps a kit family’s exact type', () => {
    expectTypeOf(merged.agentRuns.all).toEqualTypeOf<readonly ['agent-run']>()
    expectTypeOf(merged.members.list).returns.toEqualTypeOf<readonly ['members', 'list', object]>()
  })

  it('keeps a unit’s family exactly as the unit declared it', () => {
    expectTypeOf(merged['example-feature:notes']).toEqualTypeOf<typeof exampleNotesKeys>()
  })

  it('on the base, loses a domain’s family: `defineDomainUi` erases it', () => {
    // @ts-expect-error the domain's family is not in the merged type
    expectTypeOf(merged['example-sales:leads']).toEqualTypeOf<typeof leadKeys>()
  })

  it('refuses a family nobody declares', () => {
    // @ts-expect-error not a family of the kit or of any unit
    void merged['nope:missing']
    // @ts-expect-error not a kit family
    void merged.notAFamily
  })
})
