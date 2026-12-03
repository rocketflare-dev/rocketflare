/**
 * kit-ai's schema slice: chat, documents, knowledge, model configuration and usage. A kit-ai file
 * imports its tables from here and kit-core's from `./core` (`files` among them: an uploaded
 * original is core's), never from the app's barrel. Its `many()` fields on `users` and `tenants`
 * are `./ai-relations.ts`. `pkg/core.ts` explains the layout.
 */

export * from './chat/tables/conversations'
export * from './chat/tables/messages'
export * from './knowledge/tables/chunks'
export * from './knowledge/tables/document-groups'
export * from './knowledge/tables/documents'
export * from './knowledge/tables/knowledge-entities'
export * from './knowledge/tables/knowledge-facts'
export * from './knowledge/tables/knowledge-value-judgements'
export * from './models/tables/agent-models'
export * from './models/tables/ai-configs'
export * from './prompts/tables/prompt-overrides'
export * from './spend/tables/ai-usage'
export * from './tool-loop/tables/autonomy-limits'
