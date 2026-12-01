/**
 * The hosted models and document converter behind a plugin context's knowledge and chat helpers
 * (`ingestDocument`, `ingestDocumentFile`, `searchKnowledge`, `chatModelAvailable`…).
 *
 * Plugin contexts do not carry the platform yet, so both are built from the context's bindings
 * here (`modelsOf`), the one place this entry reaches the Cloudflare platform for AI — the same
 * objects the request's or the batch's `platform.ai` / `platform.converter` are. When the contexts
 * carry the platform, `modelsOf` reads `ctx.platform` instead. A missing binding keeps its
 * meaning: no Workers AI tier in the resolver, and a binary upload is 503
 * `conversion_not_configured`.
 */
import { cloudflareAi, cloudflareConverter } from '../../platform/cloudflare/ai'
import type { Platform } from '../../platform/types'
import type { PluginBindings } from './types'

/** The hosted models and converter for a plugin context's bindings; each `null` without one. */
export function modelsOf(env: PluginBindings): Pick<Platform, 'ai' | 'converter'> {
  return { ai: cloudflareAi(env), converter: cloudflareConverter(env) }
}
