/**
 * kit-ai's schema: every table the package owns, as its three units' slices — the AI base's
 * (`./models/schema.ts`), chat's (`./chat/schema.ts`) and knowledge's (`./knowledge/schema.ts`).
 * A kit-ai file imports its tables from here or from the table's own file, and kit-core's from
 * kit-core, never from the app's barrel. The app's barrel lists the three slices, one line per
 * registered unit, so a copy that leaves a unit out leaves its tables out. Its `many()` fields on
 * `users` and `tenants` are `./relations.ts`.
 */

export * from './chat/schema'
export * from './knowledge/schema'
export * from './models/schema'
