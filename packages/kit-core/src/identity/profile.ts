/**
 * The signed-in person's own profile and preferences — everything `routes/me.ts` answers. The
 * profile belongs to the PERSON (`users`), the preferences to the person-in-this-tenant
 * (`tenant_user_settings`). Every read and write names the CALLER — `auth.user.id`, and the auth
 * context's tenant for preferences — never an id from the request, so there is no one else's row
 * to reach and no permission to assert.
 */
import type { SessionResponse } from '@rocketflare/kit-contracts/identity/auth'
import type {
  TenantUserSettings,
  UpdateProfileRequest,
  UserPreferences,
} from '@rocketflare/kit-contracts/identity/user-settings'
import { eq } from 'drizzle-orm'
import type { KitDatabase } from '../db/client'
import { type User, users } from './tables/users'
import type { AuthContext } from '../http/types'
import { toPublicUser } from './admission'
import { getUserPreferences, updateUserPreferences } from '../org/tenants'

/** The caller and, when one is selected, the tenant they act in. */
export interface ProfileScope {
  db: KitDatabase
  /** `actor`: who asks — the answer is always their own profile. */
  auth: Pick<AuthContext, 'actor'> & { user: User; tenantId: string | null }
}

/** The caller and the tenant they act in — required for preferences. */
export interface PreferencesScope {
  db: KitDatabase
  tenantId: string
  /** `actor`: who asks — the answer is always their own preferences. */
  auth: Pick<AuthContext, 'actor'> & { user: { id: string } }
}

/**
 * The caller's profile with this tenant's preferences (`GET /api/me`); `{}` preferences with no
 * tenant selected, so a person with no membership still reads themselves.
 */
export async function getMyProfile(
  scope: ProfileScope
): Promise<SessionResponse['user'] & { preferences: UserPreferences }> {
  const { db, auth } = scope
  const { user, tenantId } = auth
  const preferences = tenantId ? (await getUserPreferences(db, tenantId, user.id)).preferences : {}
  return { ...toPublicUser(user), preferences }
}

/** Change the caller's name or avatar (`PATCH /api/me`); the fields omitted are left alone. */
export async function updateMyProfile(
  scope: ProfileScope,
  patch: UpdateProfileRequest
): Promise<SessionResponse['user']> {
  const { db, auth } = scope
  const [updated] = await db
    .update(users)
    .set({
      ...(patch.name !== undefined && { name: patch.name }),
      ...(patch.avatarUrl !== undefined && { avatarUrl: patch.avatarUrl }),
    })
    .where(eq(users.id, auth.user.id))
    .returning()
  return toPublicUser(updated ?? auth.user)
}

/** The caller's preferences in this tenant, the default row created on first read. */
export async function getMyPreferences(scope: PreferencesScope): Promise<TenantUserSettings> {
  const { db, tenantId, auth } = scope
  return getUserPreferences(db, tenantId, auth.user.id)
}

/** Shallow-merge the caller's preferences in this tenant; a key set to `null` is removed. */
export async function updateMyPreferences(
  scope: PreferencesScope,
  preferences: UserPreferences
): Promise<TenantUserSettings> {
  const { db, tenantId, auth } = scope
  return updateUserPreferences(db, tenantId, auth.user.id, preferences)
}
