// The test kit's fixture app: a snapshot of the kit's `apps/web/src/db/registered-schema.ts`. Do not edit: it is written from the kit's own file.
/**
 * The app's schema VALUE as the kit's code is typed against it (`Database`, `src/env.ts`): the
 * barrel (`./schema`), whose kit-ai part holds only the slices of the units `src/kit.ts` registers,
 * under the type that carries every kit-ai table. Every database opener is handed this, so its
 * handle is the app's `Database` whether or not the app registers chat and knowledge. In an app
 * with both, the two are the same.
 */
import type { RegisteredSchema } from '@rocketflare/kit-core/db/client'
import * as barrel from './schema'

export const registeredSchema: RegisteredSchema = barrel as RegisteredSchema
