/**
 * The knowledge unit's schema slice (`./unit.ts`, `kit:knowledge`): documents, their chunks and
 * groups, and knowledge facts with their entities and value judgements. The app's schema barrel
 * lists it while the knowledge unit is registered; a copy without knowledge drops the line and its
 * migration drops the six tables.
 */

export * from './tables/chunks'
export * from './tables/document-groups'
export * from './tables/documents'
export * from './tables/knowledge-entities'
export * from './tables/knowledge-facts'
export * from './tables/knowledge-value-judgements'
