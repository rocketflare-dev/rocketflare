/**
 * New-version banner: shown once the server answers with a build other than the one this tab
 * loaded (`useAppStale`, `api/app-version.ts`). It offers the reload and never forces it, so
 * nothing typed is lost; the next in-app navigation is a full page load anyway
 * (`NavigationBridge`). `Layout` mounts it above the page.
 */
import { ArrowPathIcon } from '@heroicons/react/24/outline'
import { useAppStale } from '../../api/app-version'

export function UpdateBanner({ className = '' }: { className?: string }) {
  const stale = useAppStale()
  if (!stale) return null
  return (
    <div role="status" className={`alert alert-info alert-soft py-2 text-sm ${className}`}>
      <span>A new version is available.</span>
      <button
        type="button"
        className="btn btn-sm btn-ghost gap-1.5 pointer-coarse:min-h-11"
        onClick={() => window.location.reload()}
      >
        <ArrowPathIcon className="w-4 h-4" />
        Reload
      </button>
    </div>
  )
}
