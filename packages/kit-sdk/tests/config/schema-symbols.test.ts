/**
 * A plugin keys its own tables to a connection with a composite foreign key, so the SDK's schema
 * symbols export the installation and connection tables, and never the ones that hold a secret.
 */

import {
  integrationConnections,
  integrationInstallations,
} from '@rocketflare/kit-integrations/schema'
import * as symbols from '@rocketflare/kit-sdk/schema-symbols'
import { describe, expect, it } from 'vitest'

describe('schema symbols for integrations', () => {
  it('exports the installation and connection tables, the same objects the kit uses', () => {
    expect(symbols.integrationConnections).toBe(integrationConnections)
    expect(symbols.integrationInstallations).toBe(integrationInstallations)
  })

  it('never exports credentials, claims, counters, notices or consents', () => {
    const exported = Object.keys(symbols).filter(k => /^integration/i.test(k))
    expect(exported.sort()).toEqual(['integrationConnections', 'integrationInstallations'])
  })
})
