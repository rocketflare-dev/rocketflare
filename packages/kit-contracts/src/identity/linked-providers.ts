/**
 * `GET /auth/providers`: the sign-in providers linked to the signed-in person. Apart from `auth.ts`
 * because the app's first page reads that module and never this one.
 */
import { z } from 'zod'

/** Each linked provider with when it was linked (read tolerantly: a server may omit the date). */
export const linkedProvidersSchema = z.object({
  providers: z.array(
    z.object({ provider: z.string(), createdAt: z.coerce.date().nullable().optional() })
  ),
})
export type LinkedProviders = z.infer<typeof linkedProvidersSchema>
