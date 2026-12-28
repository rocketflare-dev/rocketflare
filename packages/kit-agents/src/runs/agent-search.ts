/** The agents a person may start, for the search box: by title, else by what the agent is for. */
import { SEARCH_KIND } from '@rocketflare/kit-contracts/search'
import { textRank } from '@rocketflare/kit-core/search/match'
import type { SearchList } from '@rocketflare/kit-core/search/search'
import { type AgentDirectory, agentDefinitions } from '../definition'
import { agentsOpenTo } from './run-actions'

export const agentSearchList = (agents: AgentDirectory): SearchList => ({
  kind: SEARCH_KIND.agent,
  label: 'Agents',
  order: 50,
  guard: { action: 'read', subject: 'AgentRun' },
  async find({ auth }, { q, limit }) {
    const mine = agentsOpenTo(
      auth,
      agents,
      agentDefinitions(agents).map(a => a.meta)
    )
    return mine
      .flatMap(meta => {
        const rank = textRank(meta.title, q) ?? (textRank(meta.description, q) === null ? null : 4)
        return rank === null ? [] : [{ meta, rank }]
      })
      .sort((a, b) => a.rank - b.rank || a.meta.title.localeCompare(b.meta.title))
      .slice(0, limit)
      .map(({ meta }) => ({
        id: meta.key,
        title: meta.title,
        detail: meta.description || null,
        href: `/agents?agentKey=${encodeURIComponent(meta.key)}`,
      }))
  },
})
