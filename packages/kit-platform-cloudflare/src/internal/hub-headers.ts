/**
 * The identity headers `accept` puts on the upgrade it forwards to the hub object. A leaf with no
 * runtime import, so `./realtime.ts` names them without loading the Durable Object class (and with
 * it `cloudflare:workers`) into every module graph that reaches the platform: scripts and the
 * plugin API reach it under plain Node.
 *
 * Folder-private: only `./realtime.ts`, `./notifications-hub.ts` and their tests may name them.
 */
export const HUB_HEADERS = {
  tenantId: 'X-Tenant-Id',
  userId: 'X-User-Id',
  sessionId: 'X-Session-Id',
} as const
