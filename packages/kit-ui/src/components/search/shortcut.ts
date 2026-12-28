/** What the top bar's box and the search page share: loaded with the app, so nothing else is here. */

export const SEARCH_PATH = '/search'

/** ⌘K, or Ctrl-K: both work everywhere. */
export const isSearchShortcut = (
  e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>
): boolean => (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k'
