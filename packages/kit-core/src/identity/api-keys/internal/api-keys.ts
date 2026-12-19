/**
 * Tenant API keys: `Authorization: Bearer <key>` on `/api/*`. Validation is one query (key →
 * creator → creator's membership in the key's tenant → tenant), then `revokedAt`/`expiresAt`,
 * creator blocked, membership gone, tenant suspended.
 * `lastUsedAt` is stamped at most every 5 minutes, through `waitUntil`.
 */
import type { MembershipRole, TenantStatus } from '@rocketflare/kit-contracts/org/tenants'
import { and, eq, isNull, lt, or, sql } from 'drizzle-orm'
import type { CoreConfig } from '../../../config'
import { apiKeyPrefix, generateApiKey, hashToken } from '../../../crypto/internal/hash'
import type { KitDatabase } from '../../../db/client'
import { type ApiKey, apiKeys, tenants, tenantUsers, type User, users } from '../../../schema'

export type ApiKeyValidation =
  | {
      ok: true
      key: Pick<ApiKey, 'id' | 'tenantId' | 'scopes' | 'lastUsedAt'>
      user: User
      role: MembershipRole
      tenant: { id: string; name: string; slug: string; status: TenantStatus }
      /** When the key's organisation was last used (`touchTenantAccess`). */
      tenantLastAccessedAt: Date | null
    }
  | { ok: false; reason: 'invalid' | 'revoked' | 'expired' | 'no_membership' }

export async function validateApiKey(
  db: KitDatabase,
  plaintext: string
): Promise<ApiKeyValidation> {
  if (!plaintext || plaintext.length > 256) return { ok: false, reason: 'invalid' }
  const keyHash = await hashToken(plaintext)
  const [row] = await db
    .select({
      key: {
        id: apiKeys.id,
        tenantId: apiKeys.tenantId,
        scopes: apiKeys.scopes,
        lastUsedAt: apiKeys.lastUsedAt,
        revokedAt: apiKeys.revokedAt,
        expiresAt: apiKeys.expiresAt,
      },
      user: users,
      role: tenantUsers.role,
      tenant: { id: tenants.id, name: tenants.name, slug: tenants.slug, status: tenants.status },
      tenantLastAccessedAt: tenants.lastAccessedAt,
    })
    .from(apiKeys)
    .innerJoin(users, eq(users.id, apiKeys.createdByUserId))
    .innerJoin(tenants, eq(tenants.id, apiKeys.tenantId))
    .leftJoin(
      tenantUsers,
      and(
        eq(tenantUsers.tenantId, apiKeys.tenantId),
        eq(tenantUsers.userId, apiKeys.createdByUserId)
      )
    )
    .where(eq(apiKeys.keyHash, keyHash))
    .limit(1)
  if (!row) return { ok: false, reason: 'invalid' }
  if (row.key.revokedAt) return { ok: false, reason: 'revoked' }
  if (row.key.expiresAt && row.key.expiresAt.getTime() < Date.now()) {
    return { ok: false, reason: 'expired' }
  }
  if (!row.role) return { ok: false, reason: 'no_membership' }
  return {
    ok: true,
    key: {
      id: row.key.id,
      tenantId: row.key.tenantId,
      scopes: row.key.scopes,
      lastUsedAt: row.key.lastUsedAt,
    },
    user: row.user,
    role: row.role,
    tenant: row.tenant,
    tenantLastAccessedAt: row.tenantLastAccessedAt,
  }
}

/** How often a key records its use: at most once in five minutes. */
export const API_KEY_TOUCH_INTERVAL_MS = 5 * 60 * 1000

/** Stamp `last_used_at` — the predicate makes it a no-op within 5 minutes of the last stamp. */
export async function touchApiKeyUsage(db: KitDatabase, keyId: string): Promise<void> {
  await db
    .update(apiKeys)
    .set({ lastUsedAt: new Date() })
    .where(
      and(
        eq(apiKeys.id, keyId),
        or(isNull(apiKeys.lastUsedAt), lt(apiKeys.lastUsedAt, sql`now() - interval '5 minutes'`))
      )
    )
}

export interface MintApiKeyInput {
  tenantId: string
  createdByUserId: string
  name: string
  scopes: string[]
  expiresAt?: Date | null
}

/**
 * The ONE way a key comes into existence — `POST /api/keys` and `POST /auth/cli/confirm` use it.
 * The key carries the app's prefix (`apiKeyPrefix(cfg)`, from `APP_SLUG`).
 */
export async function mintApiKey(
  db: KitDatabase,
  cfg: Pick<CoreConfig, 'APP_SLUG'>,
  input: MintApiKeyInput
) {
  const generated = await generateApiKey(apiKeyPrefix(cfg))
  const [row] = await db
    .insert(apiKeys)
    .values({
      tenantId: input.tenantId,
      createdByUserId: input.createdByUserId,
      name: input.name,
      keyHash: generated.keyHash,
      keyPrefix: generated.keyPrefix,
      scopes: input.scopes,
      expiresAt: input.expiresAt ?? null,
    })
    .returning()
  if (!row) throw new Error('mintApiKey: insert returned no row')
  return { row, plaintext: generated.key }
}
