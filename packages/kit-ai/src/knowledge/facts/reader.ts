/**
 * What would read facts from this organisation's documents now: the model `knowledge-extract`
 * resolves to, and with the registered fact types the mark a reading leaves (`readingWith`).
 */
import type { Platform } from '@rocketflare/kit-core/platform/types'
import type { AiConfig } from '../../config'
import { plannedChatModel } from '../../models/internal/resolve'
import { promptPlatformModel } from '../../prompts/internal/registry'
import type { AiKnowledgeDatabase } from '../internal/database'
import { type EntityTypeUnit, knowledgeEntityTypes } from './internal/registry'
import { readingWith } from './unread'

/** Null when no chat model answers. */
export async function currentReader(scope: {
  db: AiKnowledgeDatabase
  cfg: AiConfig
  platform: Pick<Platform, 'ai'>
  host: { units: readonly EntityTypeUnit[] }
  tenantId: string
}) {
  const { db, cfg, platform, host, tenantId } = scope
  const chat = await plannedChatModel(db, cfg, platform, tenantId, {
    promptKey: 'knowledge-extract',
    platformModel: promptPlatformModel(host.units, 'knowledge-extract'),
  })
  return chat && { chat, using: await readingWith(chat, knowledgeEntityTypes(host.units)) }
}
