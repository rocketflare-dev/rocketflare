/**
 * The ids of the kit's own units, alone in a leaf module: a schema barrel's SQL supplements are
 * keyed by them, and a schema reaches only tables and leaves like this one (`units.ts`, which
 * re-exports it, would pull the whole unit contract into every program that reads `KitSchema`).
 */
export const KIT_UNIT_IDS = Object.freeze({
  core: 'kit:core',
  ai: 'kit:ai',
  chat: 'kit:chat',
  knowledge: 'kit:knowledge',
  agents: 'kit:agents',
  integrations: 'kit:integrations',
  mcp: 'kit:mcp',
} as const)
