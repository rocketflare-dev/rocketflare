/**
 * New-version bar: shown once the server answers with a build other than the one this tab
 * loaded (`useAppStale`, `api/app-version.ts`). `Layout` puts it above the top bar, across the
 * content column: a thin strip in the brand colour, recessed by an inner shadow (no border: one edge treatment), with a plain sentence and a Refresh button
 * (the sentence shortens below `sm`). It offers the reload and never forces it, so nothing typed
 * is lost; the next in-app navigation is a full page load anyway (`NavigationBridge`).
 */
import { ArrowPathIcon } from '@heroicons/react/24/outline'
import { useAppStale } from '../../api/app-version'

export function UpdateBanner({ className = '' }: { className?: string }) {
  const stale = useAppStale()
  if (!stale) return null
  return (
    <div
      role="status"
      className={`flex shrink-0 items-center justify-center gap-3 bg-primary px-3 py-2 text-sm text-primary-content inset-shadow-sm inset-shadow-base-content/40 ${className}`}
    >
      <ArrowPathIcon className="update-nudge hidden sm:block w-4 h-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0">
        <span className="font-medium">An update to the app is ready.</span>
        <span className="hidden sm:inline"> Refresh to get the latest version.</span>
      </span>
      <button
        type="button"
        className="btn btn-xs shrink-0 border-0 bg-base-100 text-base-content hover:bg-base-200 pointer-coarse:min-h-11"
        onClick={() => window.location.reload()}
      >
        Refresh now
      </button>
    </div>
  )
}
