// The test kit's fixture app: a snapshot of the kit's `apps/web/src/units/server.ts`. Do not edit: it is written from the kit's own file.
/**
 * Every unit's server half — the installed plugins, then the app's own domains — as ONE list.
 *
 * Every server registry iterates this rather than the plugin barrel: the mount table, the job
 * dispatch table, the agent, prompt and tool registries (chat, agents and MCP), crons, event
 * subscribers, email handlers, upload targets, grants, visibility, knowledge, the tenant hooks and
 * the seed. A plugin is wrapped as `kind: 'plugin'` with nothing about it changed; a domain arrives
 * already shaped by `defineDomain`. `id` is the key the namespaces — and, later, budgets, kill
 * switches and the inventory — are keyed by.
 *
 * One slot is translated on the way in: a unit's declared `uploadTargets` (the plugin API's
 * `PluginUploadTarget`) are adapted to the kit's `UploadTarget` by the SDK
 * (`adaptPluginUploadTarget`) and appended to its `uploadTargetHandlers`, the one slot the kit's
 * upload service reads. The adapter is handed this app's way to the raw bucket a `confirm` still
 * receives as `bucket` (Cloudflare's, `r2UploadBucket`).
 *
 * Plugins first, so a collision the boundary check refuses resolves the way it did before domains.
 */

import { type CoreUnit, checkedUnits } from '@rocketflare/kit-core/units/units'
import { r2UploadBucket } from '@rocketflare/kit-platform-cloudflare/storage'
import type { AnyServerPlugin, ServerUnit } from '@rocketflare/kit-sdk/plugin-types'
import { adaptPluginUploadTarget } from '@rocketflare/kit-sdk/upload-targets'
import { APP_DOMAINS } from '../app'
import { serverPlugins } from '../plugins/server'

export type { ServerUnit } from '@rocketflare/kit-sdk/plugin-types'

/**
 * One entry of the app's whole list (`kit.units`) as the shell reads it: a kit unit, which has
 * only the kit's slots, or a plugin or domain, whose every other slot is then optional here. What
 * the shell's own readers (the app's mounts, the seed) take; a kit package takes the narrower view
 * it reads.
 */
export type AppUnit = CoreUnit & Partial<Omit<ServerUnit, keyof CoreUnit>>

const wrapped = new WeakMap<object, ServerUnit>()

/** The unit with its declared `uploadTargets` adapted into `uploadTargetHandlers`. */
function withUploadHandlers(unit: ServerUnit & Pick<CoreUnit, 'uploadTargetHandlers'>): ServerUnit {
  if (!unit.uploadTargets?.length) return unit
  const adapted: ServerUnit & Pick<CoreUnit, 'uploadTargetHandlers'> = {
    ...unit,
    uploadTargetHandlers: [
      ...(unit.uploadTargetHandlers ?? []),
      ...unit.uploadTargets.map(declared =>
        adaptPluginUploadTarget(unit.id, declared, r2UploadBucket)
      ),
    ],
  }
  return adapted
}

/** A plugin as a unit: the same object's slots, with its id lifted beside them. One per plugin. */
export function pluginUnit(plugin: AnyServerPlugin): ServerUnit {
  let unit = wrapped.get(plugin)
  if (!unit) {
    unit = withUploadHandlers({ ...plugin, id: plugin.shared.id, kind: 'plugin' })
    wrapped.set(plugin, unit)
  }
  return unit
}

/** A domain as a unit: itself, unless it declares upload targets. One per domain. */
function domainUnit(domain: ServerUnit): ServerUnit {
  let unit = wrapped.get(domain)
  if (!unit) {
    unit = withUploadHandlers(domain)
    wrapped.set(domain, unit)
  }
  return unit
}

/**
 * Joined once, at import: a plugin or a domain imports the kit's packages, never the app's
 * assembly, so both barrels have evaluated by then. An entry still `undefined` (a module imported
 * a plugin or domain entry before its barrel) fails here, naming the barrel and the position
 * (`UnitListError`), rather than in whichever registry reads it first.
 */
export const serverUnits: readonly ServerUnit[] = [
  ...checkedUnits('serverPlugins (src/plugins/server.ts)', serverPlugins).map(pluginUnit),
  ...checkedUnits<ServerUnit>('APP_DOMAINS (src/app.ts)', APP_DOMAINS).map(domainUnit),
]
