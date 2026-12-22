/** `defineDomain` without its shared half says what is missing and where it goes. */
import { describe, expect, it } from 'vitest'
import { defineDomain, defineDomainUi } from '../../src/domain'

describe('a domain with no shared half', () => {
  it('R1: defineDomain names the missing `shared` and where it lives, not a property of undefined', () => {
    const call = () => defineDomain({ id: 'crm-link' } as never)
    expect(call).toThrow(/defineDomain: the domain 'crm-link' has no `shared` half/)
    expect(call).toThrow(/packages\/shared\/src\/crm-link\/index\.ts/)
    expect(call).not.toThrow(/undefined \(reading/)
  })

  it('R1: defineDomainUi says the same', () => {
    expect(() => defineDomainUi({ id: 'crm-link' } as never)).toThrow(
      /defineDomainUi: the domain 'crm-link' has no `shared` half/
    )
  })
})
