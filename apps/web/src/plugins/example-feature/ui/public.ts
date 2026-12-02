/**
 * The door the plugin's UI SCAFFOLD (its page) reaches its UI ENGINE through (`plugin.json`
 * `entries.ui`): the hooks that call the server and own the cache. A page imports them from here,
 * never from `./hooks/` directly, so the page can be copied into an app while the hooks stay
 * behind. Reached only from a lazy page, so it ships in that page's chunk, never the main bundle.
 */
export {
  useCreateExampleNote,
  useDeleteExampleNote,
  useExampleNotes,
  usePingExampleQueue,
} from './hooks/useExampleNotes'
