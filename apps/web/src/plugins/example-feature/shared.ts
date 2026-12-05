/**
 * Constants both halves of the plugin need and neither owns.
 *
 * `EXAMPLE_NOTES_ENTITY` is the one string that has to mean the same thing in three places: the
 * server's `entity.changed` nudge, the UI's query-key family root, and — through
 * `invalidationsFor()` — what `WebSocketProvider` invalidates when that nudge arrives. Writing it
 * once is what makes the core convention ("the `entity` of a nudge IS a query-key family root")
 * true by construction rather than by review.
 */

import { EXAMPLE_FEATURE_ID } from '@rocketflare/shared/plugins/example-feature/index'

/** The plugin's query-key family root and its `entity.changed` entity. `<id>:<thing>`. */
export const EXAMPLE_NOTES_ENTITY = 'example-feature:notes'

/**
 * The `signState` purpose of the ping link. Part of the signed body, so a token minted for
 * this flow can never be replayed into another one — which is why it names the plugin AND the flow.
 */
export const EXAMPLE_PING_LINK_PURPOSE = 'example-feature:ping-link'

/** How long a ping link stays valid. Short: it is a capability, and anybody holding it may use it. */
export const EXAMPLE_PING_LINK_TTL_SECONDS = 600

/** The `signState` purpose of the example SSO's pretend assertion (`api/sso.ts`). */
export const EXAMPLE_SSO_PURPOSE = 'example-feature:sso-assertion'

/** How long that assertion is good for: a real IdP's are minutes, and replay is the threat. */
export const EXAMPLE_SSO_TTL_SECONDS = 300

/**
 * Where the login page's "Example SSO" button goes (`ServerPlugin.loginMethods` in `./index.ts`):
 * the start of the dev-only pretend IdP in `api/sso.ts`. Here rather than beside that route, so
 * the engine's declaration names it without importing the scaffold.
 */
export const EXAMPLE_SSO_START_PATH = `/api/hooks/${EXAMPLE_FEATURE_ID}/sso/start`
