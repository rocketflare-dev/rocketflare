/**
 * A tenant's API keys as a person administers them — everything `routes/keys.ts` answers. Each
 * entry point asserts `manage ApiKey` (admin+; a member has `read` only and is refused) from the
 * `auth.ability` it is handed, before any query, then a raw path id's shape (`requireUuid`), so
 * the 403 comes before the 404. Every query names the auth context's tenant. Creating a key also
 * needs a signed-in session (`assertAccountSession`): a key never mints another key, whose scopes
 * and expiry would be its own.
 *
 * **The plaintext leaves exactly once**, in {@link createApiKeyAs}'s answer. Every other read is
 * {@link toApiKeyDto} — the prefix, never the hash, never the key. Revoking is soft (`revokedAt`),
 * never a delete. Each write records its activity row through the caller's `defer`.
 */
import type {
  ApiKey as ApiKeyDto,
  CreateApiKeyRequest,
  CreateApiKeyResponse,
} from '@rocketflare/kit-contracts/identity/api-keys'
import type { PaginationQuery } from '@rocketflare/kit-contracts/pagination'
import { and, count, desc, eq } from 'drizzle-orm'
import { recordActivityAs } from '../../activity/activity'
import type { CoreConfig } from '../../config'
import type { KitDatabase } from '../../db/client'
import { NotFoundError } from '../../http/errors'
import type { Defer } from '../../http/route-helpers'
import type { AuthContext } from '../../http/types'
import { assertCan, requireUuid } from '../../permissions/internal/assert-can'
import { type ApiKey, apiKeys } from '../tables/api-keys'
import { assertAccountSession } from './internal/api-key-session'
import { mintApiKey } from './internal/api-keys'

/** Who acts, in which tenant. `tenantId` is the auth context's, never the request's. */
export interface ApiKeyAdminScope {
  db: KitDatabase
  tenantId: string
  /** Only its `ability` (asserted) and, for the creator and the activity rows, `user.id`. */
  auth: Pick<AuthContext, 'ability' | 'actor'> & { user: { id: string } }
}

/** A create or revoke: the activity row's `defer`. */
export interface ApiKeyWriteDeps extends ApiKeyAdminScope {
  defer: Defer
}

/** A create: also the slug a new key's prefix is derived from, and the session (never a key). */
export interface ApiKeyCreateDeps extends ApiKeyWriteDeps {
  cfg: Pick<CoreConfig, 'APP_SLUG'>
  auth: ApiKeyAdminScope['auth'] & Pick<AuthContext, 'session'>
}

/** A key as it may leave the server after its creation: the prefix, never the hash or the key. */
function toApiKeyDto(row: ApiKey): ApiKeyDto {
  return {
    id: row.id,
    name: row.name,
    keyPrefix: row.keyPrefix,
    scopes: row.scopes as ApiKeyDto['scopes'],
    createdByUserId: row.createdByUserId,
    lastUsedAt: row.lastUsedAt,
    expiresAt: row.expiresAt,
    revokedAt: row.revokedAt,
    createdAt: row.createdAt,
  }
}

/** The tenant's keys, newest first, one page of them, revoked ones included (`GET /`). */
export async function listApiKeys(
  scope: ApiKeyAdminScope,
  query: PaginationQuery
): Promise<{ items: ApiKeyDto[]; total: number }> {
  const { db, tenantId, auth } = scope
  assertCan(auth.ability, 'manage', 'ApiKey')
  const { page, pageSize } = query
  const where = eq(apiKeys.tenantId, tenantId)
  const [rows, [totalRow]] = await Promise.all([
    db
      .select()
      .from(apiKeys)
      .where(where)
      .orderBy(desc(apiKeys.createdAt))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db.select({ total: count() }).from(apiKeys).where(where),
  ])
  return { items: rows.map(toApiKeyDto), total: totalRow?.total ?? 0 }
}

/**
 * Mint a key for the caller in this tenant (`POST /`) — the ONE answer that carries `key`. From a
 * signed-in session only: a request made with an API key is 403 `insufficient_scope`.
 */
export async function createApiKeyAs(
  deps: ApiKeyCreateDeps,
  input: CreateApiKeyRequest
): Promise<CreateApiKeyResponse> {
  const { db, cfg, tenantId, auth, defer } = deps
  assertCan(auth.ability, 'manage', 'ApiKey')
  assertAccountSession(auth)
  const { row, plaintext } = await mintApiKey(db, cfg, {
    tenantId,
    createdByUserId: auth.user.id,
    name: input.name,
    scopes: input.scopes,
    expiresAt: input.expiresAt ?? null,
  })
  defer(() =>
    recordActivityAs(
      db,
      {
        tenantId,
        userId: auth.user.id,
        type: 'api_key.created',
        subjectType: 'ApiKey',
        subjectId: row.id,
        metadata: { name: row.name, scopes: row.scopes },
      },
      auth.actor
    )
  )
  return { ...toApiKeyDto(row), key: plaintext }
}

/**
 * Revoke one of the tenant's keys (`DELETE /:id`), whoever created it: soft, `revokedAt` stamped.
 * Another tenant's id is the same 404 `API key not found` as an absent one.
 */
export async function revokeApiKeyAs(deps: ApiKeyWriteDeps, keyId: string | undefined) {
  const { db, tenantId, auth, defer } = deps
  assertCan(auth.ability, 'manage', 'ApiKey')
  const id = requireUuid(keyId, 'id')
  const [row] = await db
    .update(apiKeys)
    .set({ revokedAt: new Date() })
    .where(and(eq(apiKeys.id, id), eq(apiKeys.tenantId, tenantId)))
    .returning()
  if (!row) throw new NotFoundError('API key not found')
  defer(() =>
    recordActivityAs(
      db,
      {
        tenantId,
        userId: auth.user.id,
        type: 'api_key.revoked',
        subjectType: 'ApiKey',
        subjectId: row.id,
        metadata: { name: row.name },
      },
      auth.actor
    )
  )
}
