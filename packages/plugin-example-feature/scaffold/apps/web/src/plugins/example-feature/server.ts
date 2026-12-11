/**
 * `example-feature` — the reference plugin's SERVER ASSEMBLY (`plugin.json`
 * `scaffold.assembly.server`).
 *
 * The one file that imports both halves: the engine's unit (the package's `./server`, which names
 * no route)
 * and the scaffold's routers (`./api/`). `withRoutes` attaches the routers to the engine and hands
 * back the same `ServerPlugin` the server barrel has always listed. This file is scaffold: an app
 * may move a prefix, drop a router or gate one differently here, and an upgrade of the engine never
 * touches it. The engine never imports it back.
 *
 * Every authed mount is `/api/<id>` or below it and every public one `/api/hooks/<id>` or below
 * it; anywhere else does not compile.
 */
import { withRoutes } from '@rocketflare/kit-sdk/assembly'
import { requireFeature } from '@rocketflare/kit-sdk/auth'
import { EXAMPLE_FEATURE_FLAG } from '@rocketflare/plugin-example-feature/contracts'
import { exampleFeatureEngine } from '@rocketflare/plugin-example-feature/server'
import { exampleFeaturePublicRouter } from './api/public'

export const exampleFeatureServer = withRoutes(exampleFeatureEngine, {
  /**
   * **The flag gates the MOUNT, not each route**. One middleware beneath the whole prefix
   * means a surface that ships dark is dark as a whole, declared once like auth — and it answers
   * 404 `feature_disabled` rather than 403, because a 403 confirms the feature exists. It reads
   * `auth.features`, never the ability: a global admin's `manage all` covers `access` on every
   * `Feature:` subject, which is exactly how platform staff end up inside an unreleased surface.
   */
  mounts: [
    [
      '/api/example-feature',
      // Loaded on the first request under the prefix, so the routes and what they import cost
      // nothing at Worker startup (`@rocketflare/kit-core/http/lazy-router`).
      () => import('./api/routes').then(m => m.exampleFeatureRouter),
      requireFeature(EXAMPLE_FEATURE_FLAG),
    ],
  ],
  /**
   * **A public mount is the one door with no session behind it**: `/api/hooks/<id>` only,
   * no `authMiddleware`, no gate. Its handler proves who is calling (here a `verifyState` token)
   * and re-checks the flag itself, because `requireFeature` reads an `auth.features` that does not
   * exist without a session.
   */
  publicMounts: [['/api/hooks/example-feature', exampleFeaturePublicRouter]],
})
