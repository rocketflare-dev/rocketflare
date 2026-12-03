import { brandingSchema } from '@rocketflare/kit-contracts/branding'
import { getHealthRoute } from '@rocketflare/kit-contracts/routes/health'
import { useQuery } from '@tanstack/react-query'
import { z } from 'zod'
import { queryKeys } from '../api/query-keys'
import { callRoute } from '../api/route-call'
import { type AppEnv, isAppEnv } from '../components/shell/environment'
import { useBrand } from '../kit-ui'

/**
 * `GET /api/health` (`getHealthRoute`): `{ status: 'ok', version, env, ...Branding }`, read
 * through a view of its own that is tolerant on purpose — a missing `env` shows NO badge rather than a wrong one, a missing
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
    queryFn: () => callRoute(getHealthRoute, {}, { schema: appInfoSchema }),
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
