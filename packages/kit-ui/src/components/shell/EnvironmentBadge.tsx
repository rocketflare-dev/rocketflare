import { BeakerIcon } from '@heroicons/react/24/solid'
import { useState } from 'react'
import { useAppInfo } from '../../hooks/useAppInfo'
import { getEnvironmentMarker } from './environment'

/**
 * "Dev" / "Staging" badge in the header on non-production deployments, driven by the `env`
 * field of `/api/health` — not the hostname, since the same bundle is served everywhere.
 * Click hides it for the tab's lifetime (clean screenshots); a reload restores it.
 */
export function EnvironmentBadge({ className = '' }: { className?: string }) {
  const { env } = useAppInfo()
  const [hidden, setHidden] = useState(false)
  const marker = getEnvironmentMarker(env)
  if (!marker || hidden) return null

  return (
    <button
      type="button"
      onClick={() => setHidden(true)}
      title={`${marker.label} environment — click to hide`}
      aria-label={`${marker.label} environment, hide`}
      className={`badge badge-sm ${marker.badgeClassName} touch-target gap-1 font-semibold uppercase tracking-wider cursor-pointer ${className}`}
      data-env={marker.env}
    >
      <BeakerIcon className="w-3 h-3" aria-hidden="true" />
      {/* Below `sm` the beaker alone, so a phone's top bar keeps its controls in one row. */}
      <span className="max-sm:sr-only">{marker.label}</span>
    </button>
  )
}
