// The test kit's fixture app: a snapshot of the kit's `packages/shared/src/plugins/index.ts`. Do not edit: it is written from the kit's own file.
import type { SharedPlugin } from '@rocketflare/kit-contracts/plugins/types'

/** The fixture app installs no plugin. */
export const SHARED_PLUGINS = [] as const satisfies readonly SharedPlugin[]

export const sharedPlugins: readonly SharedPlugin[] = SHARED_PLUGINS

export type {
  AgentKeyOf,
  DeclaredBy,
  EventNameOf,
  EventPayloadOf,
  EventsOf,
  FeatureKeyOf,
  JobTypeOf,
  JobVariant,
  PromptKeyOf,
  SharedDomain,
  SharedPlugin,
  SubjectOf,
  UnitKind,
} from '@rocketflare/kit-contracts/plugins/types'
export {
  EVENT_NAME_RE,
  eventNameProblem,
  isPluginId,
  PLUGIN_ID_RE,
  pluginNamespace,
  RESERVED_UNIT_IDS,
} from '@rocketflare/kit-contracts/plugins/types'
