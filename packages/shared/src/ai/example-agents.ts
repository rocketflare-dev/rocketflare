/**
 * The example agents' keys, as a unit. The agents the kit ships are EXAMPLES the app owns (the
 * `example-agent-*` surfaces in `.rocketflare.json`), so their keys reach the kit's builders the
 * way any plugin's or domain's do: `../units.ts` puts this unit first in `CONTRACT_UNITS`, which is
 * why they lead `AGENT_KEYS`.
 *
 * A leaf: `../units.ts` imports it, so it imports nothing a composer imports — and, as for any
 * unit, nothing derived from the kit's registry.
 */

/** Stable identifier for each example agent. Append LAST; delete a line with its example. */
export const CORE_AGENT_KEYS = ['summarize-text', 'research-topic', 'triage-research'] as const

/** The examples as a contract unit; `app` is the reserved id for the app's own lists. */
export const exampleAgentsUnit = { id: 'app', agentKeys: CORE_AGENT_KEYS } as const
