/**
 * The chat unit's part of the signed-in Home (`kit-core/home`), carried on its unit (`./unit.ts`):
 * whether chat is ready for the reader. `null` when the reader may not chat, by the same rule as
 * the chat route. The knowledge part is the knowledge unit's (`../../knowledge/home-knowledge.ts`),
 * the spend part the AI base unit's (`../../spend/home-spend.ts`).
 */
import type { HomeSections } from '@rocketflare/kit-core/home/home'
import { readiness } from '../../models/internal/resolve'

export const chatHomeSections: HomeSections = {
  async chat({ db, cfg, platform, auth }) {
    if (!auth.ability.can('read', 'Conversation')) return null
    const ready = await readiness(db, cfg, platform, auth.tenantId)
    return { ready: ready.chat.ready }
  },
}
