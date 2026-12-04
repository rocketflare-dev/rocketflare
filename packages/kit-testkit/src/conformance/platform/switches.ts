/**
 * The CONFORMANCE suite for the public-site switches (`Platform.publicSiteSwitches`, a
 * `PublicSiteSwitches`, kit-only): one body, run against every implementation a runtime hands in
 * (`SwitchesImplementation`) — the Cloudflare one over its KV binding fake, the in-memory fake, and
 * any other runtime's. It imports no runtime and no app.
 *
 * The caller is `packages/kit-core/src/org/internal/public-site-switch.ts`: switching a unit off or on for any organisation
 * writes a fresh value (`bumpPublicSiteSwitch`), and every cacheable public request reads it
 * (`readPublicSiteSwitch`) into the cache key, `<generation>.<value>`, so a page stored before the
 * switch is never served after it. A read that answers `null` leaves the key the generation alone.
 *
 * The contract, each rule one sentence. PROMISED rules are asserted below (their ids head the
 * tests); the rest are a runtime's detail, tested where that runtime is.
 *
 * - W1 PROMISED: a unit never switched reads `null`.
 * - W2 PROMISED: after `write(unit, value)`, `read(unit)` answers that value verbatim (any string;
 *   the service writes base-36 time and hex).
 * - W3 PROMISED: the last write wins: writing another value changes what is read, and a read
 *   never answers an older value once a newer one has been read.
 * - W4 PROMISED: units are independent, whatever their ids share.
 * - W5 PROMISED: a value never expires: it is read back however long after it was written (a
 *   unit is switched rarely, and a value that lapsed back to `null` would serve the pages stored
 *   under the generation alone again).
 * - PROMISED, NOT CHECKED HERE: every instance of the app reads the new value soon after a write
 *   (Cloudflare: KV, about a minute in another location). Only a deployed store shows it.
 * - NOT PROMISED: a read in another instance seeing a write at once (eventually consistent is what
 *   the switch needs: the value only has to change, not to be the same everywhere at once); the
 *   order of two writes racing from two instances; any value format.
 *
 * Cloudflare details (`packages/kit-platform-cloudflare/tests/config/platform-public-site-switches.test.ts`, "Cloudflare: …"): the
 * `RATE_LIMIT_KV` namespace, `null` without it; each value under `public-site-switch:<unit id>`, a
 * stored format a deployed app's values were written under, with no TTL.
 */

import type { PublicSiteSwitches } from '@rocketflare/kit-core/platform/types'
import { expect, it } from 'vitest'
import { conformance } from '../index'

/** A fresh, empty store of switches, and the clock it reads. */
export interface SwitchesInstance {
  readonly switches: PublicSiteSwitches
  /** Move the store's clock forward by `ms`. */
  advance(ms: number): void
}

/** What a runtime hands the switches suite. */
export interface SwitchesImplementation {
  /** The runtime's name, in the suite's title. */
  readonly name: string
  create(): SwitchesInstance
}

const YEAR = 366 * 24 * 60 * 60 * 1000

export const describeSwitches = conformance(
  'platform:switches',
  (implementation: SwitchesImplementation) => `switches: ${implementation.name}`,
  implementation => {
    const create = () => implementation.create()

    it('W1 reads null for a unit never switched', async () => {
      const { switches } = create()
      expect(await switches.read('sites')).toBeNull()
    })

    it('W2 reads back the value written, verbatim', async () => {
      const { switches } = create()
      for (const value of ['mipz1k2a3f9c04e1', 'v1', ' spaced value ', 'ünïcødé', '0']) {
        await switches.write('sites', value)
        expect(await switches.read('sites')).toBe(value)
      }
    })

    it('W3 the last write wins', async () => {
      const { switches } = create()
      await switches.write('sites', 'first')
      await switches.write('sites', 'second')
      await switches.write('sites', 'third')
      expect(await switches.read('sites')).toBe('third')
      expect(await switches.read('sites')).toBe('third')
    })

    it('W4 keeps units apart', async () => {
      const { switches } = create()
      await switches.write('sites', 'a')
      await switches.write('sites-preview', 'b')
      expect(await switches.read('sites')).toBe('a')
      expect(await switches.read('sites-preview')).toBe('b')
      expect(await switches.read('site')).toBeNull()
      expect(await switches.read('SITES')).toBeNull()
    })

    it('W5 never expires a value', async () => {
      const { switches, advance } = create()
      await switches.write('sites', 'kept')
      advance(YEAR)
      expect(await switches.read('sites')).toBe('kept')
    })
  }
)
