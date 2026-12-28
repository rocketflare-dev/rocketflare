import { useEffect, useMemo } from 'react'
import { useNavGuard } from '../../hooks/useNavGuard'
import { useNavigationEntries } from '../../hooks/useNavigationEntries'
import { CHAT_GUARD } from '../../navigation/kit-nav'
import { useUiExtensionSources, useUiExtensions } from '../plugins/plugin-extensions'
import {
  type Destination,
  KIT_SEARCH_COMMANDS,
  pageDestinations,
  readSearchCommands,
  SEARCH_COMMANDS_EXTENSION,
} from './destinations'

/**
 * The pages and the commands this reader is offered: the kit's, then the units'. A kit command, and
 * "Ask in chat", need their page in the app: an app may leave chat or the knowledge base out.
 */
export function useDestinations(): {
  pages: Destination[]
  commands: Destination[]
  mayAsk: boolean
} {
  const entries = useNavigationEntries()
  const canAccess = useNavGuard()
  const contributed = useUiExtensions(SEARCH_COMMANDS_EXTENSION)
  const sources = useUiExtensionSources(SEARCH_COMMANDS_EXTENSION)
  // The lists are new arrays every render; the units they come from are not.
  const units = readSearchCommands(contributed, sources)
  const problems = units.problems.join('; ')
  useEffect(() => {
    if (problems) console.error(`[search] left out of '${SEARCH_COMMANDS_EXTENSION}': ${problems}`)
  }, [problems])
  const pages = useMemo(() => pageDestinations(entries), [entries])
  const has = (page: string) => entries.some(e => e.to === page)
  const kit = KIT_SEARCH_COMMANDS.filter(c => c.to.startsWith('/settings') || has(pageOf(c.to)))
  const commands = [...kit, ...units.commands].filter(c => canAccess(c.guard))
  return { pages, commands, mayAsk: canAccess(CHAT_GUARD) && has('/chat') }
}

const pageOf = (to: string) => to.split('?')[0]
