/**
 * Every prefix the composed units own answers the JSON envelope, never the SPA, a kit check. It is
 * asserted over `apiPrefixes(units)` rather than a list of literals, because the kit cannot know
 * what the app composes, and because the point is structural: a unit's prefix missing from that
 * list is silently served `index.html`, which reads as "the route works" until somebody parses it.
 *
 * A path under a unit's prefix is an envelope, never HTML. Whether it is 401 (a mount behind
 * `authMiddleware`), 404 (a prefix with no route there) or a document the unit serves there is the
 * unit's business; each is JSON, an error in the envelope, and that is what this checks. The kit's own prefixes (`/api`, `/auth`, `/ws`) are kit-core's
 * test.
 */
import { apiPrefixes } from '@rocketflare/kit-core/http/api-prefixes'
import { describe, expect, it } from 'vitest'
import { testHost } from '../../src/fixtures/entry-points'
import { json, request } from '../../src/fixtures/request'

describe('the units’ API prefixes', () => {
  it('every prefix apiPrefixes(units) names answers an envelope, not the SPA', async () => {
    const unitPrefixes = apiPrefixes(testHost.units).filter(
      p => !['/api', '/auth', '/ws'].includes(p)
    )
    for (const prefix of unitPrefixes) {
      for (const path of [prefix, `${prefix}/nope`]) {
        const res = await request(path)
        expect(res.headers.get('content-type'), `${path} answered no JSON envelope`).toContain(
          'application/json'
        )
        // An error is the envelope; a success (a discovery document the unit serves) is its JSON.
        const body = await json<Record<string, unknown>>(res)
        if (res.status >= 400) expect(body, path).toMatchObject({ statusCode: res.status })
        else expect(body, path).toEqual(expect.any(Object))
      }
    }
  })
})
