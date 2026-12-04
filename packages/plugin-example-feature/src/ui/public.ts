/**
 * The door the plugin's UI SCAFFOLD (its page) reaches its UI ENGINE through (`./ui/public`): the
 * hooks that call the server and own the cache. A page imports them from here, never from
 * `./hooks/` directly, so the page stays in the app while the hooks stay sealed in the package. Reached only from a lazy page, so it ships in that page's chunk, never the main bundle.
 */
export {
  useCreateExampleNote,
  useDeleteExampleNote,
  useExampleNotes,
  usePingExampleQueue,
} from './hooks/useExampleNotes'
