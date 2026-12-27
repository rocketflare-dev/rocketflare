/**
 * Over an integration's tools on its Settings page, while the organisation has AI tool connections
 * turned off: the integration may be on and connected, and still nobody gets a tool. It says so, with
 * the button that turns them on for whoever the role matrix lets change that setting (the reserved
 * `mcp` integration), and whom to ask for anyone else.
 */
import { ExclamationTriangleIcon } from '@heroicons/react/24/outline'
import { MCP_INTEGRATION_ID } from '@rocketflare/kit-contracts/integrations'
import { TURN_ON_TOOLS_LABEL, toolsTurnedOffWords } from '../../display/mcp'
import { useUpdateMcpPolicy } from '../../hooks/useMcpServers'
import { usePermissions } from '../../hooks/usePermissions'
import { instanceOf } from '../permissions/AbilityContext'

export function ToolsTurnedOff({ title }: { title: string }) {
  const { can } = usePermissions()
  const update = useUpdateMcpPolicy()
  const mayChange = can('update', instanceOf('Integration', { integrationId: MCP_INTEGRATION_ID }))
  const words = toolsTurnedOffWords(title)
  return (
    <div
      role="group"
      aria-label={words.what}
      className="surface-inset flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-[var(--radius-control)] px-4 py-3"
    >
      <div className="flex min-w-0 flex-1 basis-60 items-start gap-3 text-sm">
        <ExclamationTriangleIcon className="mt-0.5 size-5 shrink-0 text-warning" aria-hidden />
        <div className="max-w-prose space-y-1">
          <p className="font-medium">{words.what}</p>
          <p className="text-secondary">{mayChange ? words.turnOn : words.ask}</p>
        </div>
      </div>
      {mayChange && (
        <button
          type="button"
          className="btn btn-sm btn-primary pointer-coarse:min-h-11"
          disabled={update.isPending}
          onClick={() => update.mutate('any')}
        >
          {TURN_ON_TOOLS_LABEL}
        </button>
      )}
    </div>
  )
}
