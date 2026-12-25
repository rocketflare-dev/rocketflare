/**
 * The chat unit's schema slice (`./unit.ts`, `kit:chat`): the kit chat's conversations and their
 * messages. The app's schema barrel lists it while the chat unit is registered; a copy without
 * chat drops the line and its migration drops the two tables.
 */

export * from './tables/conversations'
export * from './tables/messages'
export * from './tables/runs'
export * from './tables/tool-approvals'
