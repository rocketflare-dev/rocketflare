/**
 * `/api/health` — the deployment answering, its release and environment, and its branding
 * (`route:health`). Public.
 */
import { z } from 'zod'
import { defineRoute } from './contract'

/**
 * What a health answer promises: `status` (`ok`), the release, the environment and the build when
 * the deployment says, and its branding beside them (`brandingSchema`), which a caller reads with its
 * own fallbacks. Moved here from the CLI's `status` command, its first reader.
 */
export const healthResponseSchema = z
  .object({
    status: z.string(),
    version: z.string().optional(),
    env: z.string().optional(),
    /** The build the Worker runs (`X-App-Build`'s value, `@rocketflare/kit-contracts/app-build`). */
    build: z.string().optional(),
  })
  .passthrough()

/** `GET /api/health`: no session, no database. */
export const getHealthRoute = defineRoute({
  id: 'health.get',
  method: 'GET',
  path: '/api/health',
  auth: 'public',
  response: healthResponseSchema,
})
