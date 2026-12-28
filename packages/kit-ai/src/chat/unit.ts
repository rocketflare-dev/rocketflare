/**
 * The chat unit (`kit:chat`): the kit chat's compaction job, its part of Home and its two prompts
 * (`chat`, `chat-compaction`, listed in the prompt registry only while this unit is). Its tables
 * are `./schema.ts`. The app registers it with one line in `src/kit.ts` beside the AI base unit
 * (`../unit.ts`), and drops that line, with the chat scaffold, to remove chat.
 *
 * What stays without it: the chat MODULES (the turn, AG-UI, history) are code the rest of the kit
 * and a plugin's own conversation (`streamChat`) use; only the kit's conversations are this unit's.
 */
import type { CoreJobType } from '@rocketflare/kit-contracts/registry/jobs'
import type { JobHandler } from '@rocketflare/kit-core/jobs/internal/consumer'
import { type CoreUnit, KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { handleChatCompact } from './chat-compact'
import { chatSearchList } from './chat-search'
import { chatHomeSections } from './internal/home-sections'

/** The core job types the chat unit handles. */
type KitChatJobType = Extract<CoreJobType, 'chat.compact'>

const jobHandlers: { [T in KitChatJobType]: JobHandler<T> } = {
  'chat.compact': handleChatCompact,
}

export const kitChatUnit = {
  id: KIT_UNIT_IDS.chat,
  kind: 'kit',
  dependsOn: [KIT_UNIT_IDS.ai],
  jobHandlers,
  homeSections: chatHomeSections,
  searchLists: [chatSearchList],
} as const satisfies CoreUnit
