/**
 * The server plugin barrel — ONE line per installed plugin, written by
 * `pnpm plugin add|remove`, never by hand:
 *
 *     import { approvalsServer } from './approvals'
 *     export const SERVER_PLUGINS = [approvalsServer] as const satisfies readonly AnyServerPlugin[]
 *
 * Read by `api/index.ts` (mounts), `utils/routes/api-prefixes.ts`, `utils/db/tenant-helpers.ts`,
 * `services/access.ts`, `services/groups.ts`, `units/sso.ts` (`ssoPolicy`),
 * `scripts/seed.ts`, and the jobs, agents, prompts, permissions and scheduled registries.
 *
 * `SERVER_PLUGINS` is an `as const` TUPLE so those type-level derivations can read it; an EMPTY
 * tuple indexes to `never`, and `never.mounts` is a type error, so everything that only iterates
 * reads the widened `serverPlugins` beside it.
 */

import type { AnyServerPlugin } from '@rocketflare/kit-sdk/plugin-types'
import { exampleFeatureServer } from './example-feature/server'

export const SERVER_PLUGINS = [exampleFeatureServer] as const satisfies readonly AnyServerPlugin[]

/** The barrel as a plain list. Iterate this; `SERVER_PLUGINS` is for type derivation. */
export const serverPlugins: readonly AnyServerPlugin[] = SERVER_PLUGINS

export type { AnyServerPlugin, ServerPlugin } from '@rocketflare/kit-sdk/plugin-types'
