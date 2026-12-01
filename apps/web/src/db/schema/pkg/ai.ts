/**
 * kit-ai's schema slice: chat, documents, knowledge, model configuration and usage. A kit-ai file
 * imports its tables from here and kit-core's from `./core` (`files` among them: an uploaded
 * original is core's), never from the app's barrel. Its `many()` fields on `users` and `tenants`
 * are `./ai-relations.ts`. `pkg/core.ts` explains the layout.
 */
export * from '../agent-models'
export * from '../ai-configs'
export * from '../ai-usage'
export * from '../autonomy-limits'
export * from '../chunks'
export * from '../conversations'
export * from '../document-groups'
export * from '../documents'
export * from '../knowledge-entities'
export * from '../knowledge-facts'
export * from '../knowledge-value-judgements'
export * from '../messages'
export * from '../prompt-overrides'
