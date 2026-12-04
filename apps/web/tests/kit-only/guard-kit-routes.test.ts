/**
 * The guard's `kit-routes` steer rule names the route files the kit ships, by name, so an app's own
 * `api/routes/<feature>.ts` is never steered. This pins the list to the kit's own directory, in
 * both directions: a route the kit adds is steered, and a name it drops leaves the list.
 *
 * Kit-only: in an app the directory is the app's, and the app adds and removes routes (a removed
 * feature takes its route with it), so the list and the directory part ways by design.
 */
import { readdirSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { GUARD_RULES } from '../../../../packages/kit-tools/src/guard/internal/kit-guard-rules.mjs'

const REPO_ROOT = path.resolve(__dirname, '../../../..')

describe("the guard's kit-routes rule", () => {
  it("lists every route the kit ships, and nothing that isn't one", () => {
    const routes = readdirSync(path.join(REPO_ROOT, 'apps/web/src/api/routes'))
      .filter(f => f.endsWith('.ts'))
      .map(f => `apps/web/src/api/routes/${f}`)
      .sort()
    const rule = GUARD_RULES.find(r => r.id === 'kit-routes')
    expect([...(rule?.paths ?? [])].sort()).toEqual(routes)
  })
})
