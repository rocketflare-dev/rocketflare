import { useState } from 'react'
import { useAppInfo } from '@/ui/hooks/useAppInfo'
import { useBrand } from '@/ui/lib/kit-ui'

/**
 * The app's logo: the deployment's `APP_LOGO_URL` as `<img data-brand-logo>` (the stable styling
 * hook), else the app's mark (`brand.Mark`, from `ui/brand/`), and back to the mark if the image
 * fails to load. With no mark (no assembly mounted, or a brand without one) an empty box of the
 * same size, so the layout around it holds.
 */
export function LogoMark({ className = 'w-7 h-7' }: { className?: string }) {
  const { logoUrl } = useAppInfo()
  const { Mark } = useBrand()
  const [failedUrl, setFailedUrl] = useState<string>()
  if (logoUrl && logoUrl !== failedUrl) {
    return (
      <img
        data-brand-logo
        src={logoUrl}
        alt=""
        aria-hidden="true"
        className={`flex-none object-contain ${className}`}
        onError={() => setFailedUrl(logoUrl)}
      />
    )
  }
  if (Mark) return <Mark className={className} />
  return <span aria-hidden="true" className={`inline-block flex-none ${className}`} />
}
