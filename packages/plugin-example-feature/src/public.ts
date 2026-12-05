/**
 * The door the plugin's SCAFFOLD reaches its ENGINE through (`./public`).
 *
 * The scaffold is what `plugin.json` `scaffold` lists, copied into the app once and the app's from
 * then on: the routes (`api/**`), the page (`ui/pages/**`), the two assembly files that attach them
 * to the engine (`server.ts`, `ui.ts`, with the route table and nav), the CLI commands and the
 * tests that drive them. Everything under `src/` is ENGINE, sealed in an app. A scaffold file
 * imports the engine only from here (or `./ui/public`, or `./contracts`); the assembly files alone
 * import the engine's units (`./server`, `./ui`). The engine imports no scaffold file:
 * `pnpm plugin check` fails one that does.
 *
 * So this file lists what the example is allowed to call: the services a route calls with the
 * request context whole, the constants its public routes sign with, and what its tests read.
 * It is not the door OTHER units use — that is the plugin's server entry, `./server`.
 */

export { EXAMPLE_NOTE_CREATED_ACTIVITY } from './events/note-created'
export { exampleNotes } from './schema'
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
