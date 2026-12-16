/**
 * The build a deployment runs, on the wire: every `/api/*` answer carries it in `X-App-Build`
 * (kit-core's `appBuildHeader`), and `/api/health` answers it as `build`. The UI compares it with
 * the build it loaded and, once they differ, reloads into the new one at the next navigation
 * (`docs/CONCEPTS.md` §7, "Deploy skew").
 */

/** The header naming the build the Worker runs. */
export const APP_BUILD_HEADER = 'X-App-Build'

/** The build id of a dev server or an unbuilt Worker: a client never acts on it. */
export const DEV_BUILD_ID = 'dev'
