/**
 * kit-ai's parts of the signed-in Home (`services/home.ts`), carried on its unit
 * (`kit-unit.ts`): whether chat is ready, the knowledge base, and AI spend against the daily
 * budgets (`home-spend.ts`). Each answers `null` when the reader may not see it, by the same rule
 * as the endpoint that owns the data.
 */
import type { HomeSections } from '@rocketflare/kit-core/home/home'
import { homeKnowledge } from '../knowledge/home-knowledge'
import { readiness } from '../models/internal/resolve'
import { homeSpend } from '../spend/home-spend'

export const aiHomeSections: HomeSections = {
  async chat({ db, cfg, platform, auth }) {
    if (!auth.ability.can('read', 'Conversation')) return null
    const ready = await readiness(db, cfg, platform, auth.tenantId)
    return { ready: ready.chat.ready }
  },
  knowledge: ({ db, auth }) => homeKnowledge(db, auth),
  spend: homeSpend,
}
