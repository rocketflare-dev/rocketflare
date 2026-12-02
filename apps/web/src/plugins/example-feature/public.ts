/**
 * The door the plugin's SCAFFOLD reaches its ENGINE through (`plugin.json` `entries.server`).
 *
 * The manifest sorts every file: the routes (`api/**`), the page (`ui/pages/**`), the nav and
 * route table (`ui/routes.ts`), the CLI commands and the tests that drive them are SCAFFOLD — the
 * example an app is handed to rewrite when plugins move into packages. Everything else is ENGINE,
 * the part that becomes the sealed package. A scaffold file imports the engine only from here (or
 * `ui/public.ts`, or the shared contracts), and the engine imports the scaffold only through the
 * two mounts (`api/mount.ts`, `ui/routes.ts`); `pnpm plugin check` warns on any other edge.
 *
 * So this file lists what the example is allowed to call: the services a route calls with the
 * request context whole, the constants its public routes sign with, and what its tests read.
 * It is not the door OTHER units use — that is the plugin's server entry, `./index.ts`.
 */

export { exampleNotes } from './db/schema'
export { EXAMPLE_NOTE_CREATED_ACTIVITY } from './events/note-created'
export {
  createExampleNoteAs,
  deleteExampleNoteAs,
  getExampleNoteAs,
  listExampleNotesAs,
  mintExamplePingLinkAs,
  pingExampleQueueAs,
  updateExampleNoteAs,
} from './services/notes'
export { EXAMPLE_PING_LINK_PURPOSE, EXAMPLE_SSO_PURPOSE, EXAMPLE_SSO_TTL_SECONDS } from './shared'
