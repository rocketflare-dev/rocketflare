/**
 * No chat provider: "Configure AI" for `manage AiConfig` holders, "ask an administrator" for everyone
 * else. `inline` is the strip that stands in for the composer under a readable thread.
 */
import { SparklesIcon } from '@heroicons/react/24/outline'
import { Link } from 'react-router'
import { usePermissions } from '../../hooks/usePermissions'
import { EmptyState } from '../shared'

export function ChatNotConfigured({ inline = false }: { inline?: boolean }) {
  const canConfigure = usePermissions().can('manage', 'AiConfig')
  const description = canConfigure
    ? 'Add a chat provider so this workspace can answer.'
    : 'Ask an administrator to add a chat provider in Settings → AI.'
  const action = canConfigure ? (
    <Link to="/settings?tab=ai" className="btn btn-primary btn-sm">
      Configure AI
    </Link>
  ) : undefined
  if (!inline) {
    return (
      <EmptyState
        icon={SparklesIcon}
        message="AI is not configured"
        description={description}
        action={action}
      />
    )
  }
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 items-start gap-2.5">
        <SparklesIcon className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
        <div className="min-w-0">
          <p className="text-sm font-medium">AI is not configured</p>
          <p className="text-sm text-secondary">{description}</p>
        </div>
      </div>
      {action}
    </div>
  )
}
