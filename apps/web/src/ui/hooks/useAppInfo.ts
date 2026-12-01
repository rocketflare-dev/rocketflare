import { brandingSchema } from '@rocketflare/shared/branding'
import { useQuery } from '@tanstack/react-query'
import { z } from 'zod'
import { api } from '@/ui/lib/api-client'
import { type AppEnv, isAppEnv } from '@/ui/lib/environment'
import { useBrand } from '@/ui/lib/kit-ui'
import { queryKeys } from '@/ui/lib/query-keys'

/**
 * Contract with `GET /api/health` (src/api/routes/health.ts):
 *   `{ status: 'ok', version: RELEASE_VERSION, env: APP_ENV, ...Branding }`
 * Tolerant on purpose — a missing `env` shows NO badge rather than a wrong one, a missing
 * `version` shows "dev", and an unusable branding field falls back to the bundled one.
 */
const branding = brandingSchema.shape

export const appInfoSchema = z
  .object({
    status: z.string().optional(),
    name: z.string().optional(),
    tagline: branding.tagline.catch(undefined),
    loginPanelArt: branding.loginPanelArt.catch(undefined),
    logoUrl: branding.logoUrl.catch(undefined),
    faviconUrl: branding.faviconUrl.catch(undefined),
    version: z.string().default('dev'),
    env: z.unknown().transform((v): AppEnv => (isAppEnv(v) ? v : 'production')),
  })
  .passthrough()

export type AppInfo = z.infer<typeof appInfoSchema>

export function appInfoQueryOptions() {
  return {
    queryKey: queryKeys.appInfo.all,
    queryFn: () => api.get('/api/health', { schema: appInfoSchema }),
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: Number.POSITIVE_INFINITY,
  }
}

/**
 * Version + environment for the shell (EnvironmentBadge, SideNav footer, tab title, Home).
 * Undefined fields while loading; components render nothing rather than a placeholder. The
 * branding fields fall back to the app's brand (`useBrand()`, `ui/brand/`) until the deployment's
 * answer arrives, and if it never does; with no brand mounted, to the neutral one.
 */
export function useAppInfo() {
  const query = useQuery(appInfoQueryOptions())
  const brand = useBrand()
  return {
    name: query.data?.name ?? brand.name,
    tagline: query.data?.tagline ?? brand.tagline,
    loginPanelArt: query.data?.loginPanelArt ?? brand.loginPanelArt ?? 'none',
    logoUrl: query.data?.logoUrl,
    faviconUrl: query.data?.faviconUrl,
    version: query.data?.version,
    env: query.data?.env,
    isLoading: query.isLoading,
    isError: query.isError,
  }
}
