/**
 * The card every page OUTSIDE the shell renders in (login, invite, select-tenant, pending):
 * brand header + theme toggle on the canvas. Keeps the public pages visually one family.
 *
 * `split` (the sign-in page): the form on the left on a panel-white ground, and on the right a
 * tinted panel in the rail's tones — the app's drawing (`brand.LoginArt`, `ui/brand/`) alone, or
 * the app's name and tagline when the deployment's `LOGIN_PANEL_ART` is `type` (`useAppInfo`, which
 * falls back to the brand's). Below `lg` the panel folds away and the form takes the screen; with
 * `none` there is no panel at any width, the form alone, centred.
 *
 * The app replaces the frame with `brand.AuthFrame` (`ui/brand/`): every public page renders
 * through `AuthCard`, so one component restyles them all, and the pages stay the kit's. A
 * replacement may draw `KitAuthFrame` inside its own. `brand.authHeaderTagline` puts the tagline
 * beside the name in the kit frame's header, and `brand.AuthBrand` draws the mark and name there.
 */
import { ShieldCheckIcon } from '@heroicons/react/24/outline'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { useAppInfo } from '../../hooks/useAppInfo'
import { useBrand, useOrgWords } from '../../kit-ui'
import { LogoMark } from '../shared/LogoMark'
import ThemeToggle from '../shell/ThemeToggle'

export interface AuthCardProps {
  children: ReactNode
  /** `max-w-md` (default) or wider for lists */
  width?: 'md' | 'lg'
  /** Rendered under the card (e.g. "Signed in as … · Sign out") */
  footer?: ReactNode
  /** The sign-in layout: form left, tinted brand panel right */
  split?: boolean
}

/** The frame every public page renders in: the app's `brand.AuthFrame`, else the kit's. */
export function AuthCard(props: AuthCardProps) {
  const { AuthFrame } = useBrand()
  const Frame = AuthFrame ?? KitAuthFrame
  return <Frame {...props} />
}

/** The kit's frame: what `AuthCard` draws with no `brand.AuthFrame`. */
export function KitAuthFrame({ children, width = 'md', footer, split = false }: AuthCardProps) {
  const { name, loginPanelArt } = useAppInfo()
  if (split) {
    const panel = loginPanelArt !== 'none'
    return (
      <div
        className={`min-h-dvh grid bg-[color:var(--surface-panel)] ${panel ? 'lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]' : ''}`}
      >
        <div className="flex min-w-0 flex-col px-6 py-5 sm:px-10">
          <div className="flex h-12 items-center justify-between">
            <BrandHeading name={name} size="split" />
            <ThemeToggle />
          </div>
          <div className="flex flex-1 items-center justify-center py-10">
            <div className="w-full max-w-sm">{children}</div>
          </div>
          {footer && <div className="pb-2 text-center text-sm text-secondary">{footer}</div>}
        </div>
        {panel && <LoginPanel name={name} />}
      </div>
    )
  }
  return (
    <div className="min-h-screen main-gradient flex flex-col items-center justify-center px-4 py-10">
      <div className={`w-full ${width === 'lg' ? 'max-w-lg' : 'max-w-md'}`}>
        <div className="surface-panel !p-0 overflow-hidden">
          <div className="flex h-14 items-center justify-between px-6 border-b border-[color:var(--border-subtle)]">
            <BrandHeading name={name} size="card" />
            <ThemeToggle />
          </div>
          <div className="p-6 md:p-8">{children}</div>
        </div>
        {footer && <div className="mt-4 text-center text-sm text-secondary">{footer}</div>}
      </div>
    </div>
  )
}

/** The mark and the name, and the tagline beside them when the brand asks for it. */
function BrandHeading({ name, size }: { name: string; size: 'split' | 'card' }) {
  const { tagline } = useAppInfo()
  const { authHeaderTagline, AuthBrand } = useBrand()
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      {AuthBrand ? (
        <AuthBrand name={name} size={size} />
      ) : (
        <>
          <LogoMark />
          <span
            className={`shrink-0 font-semibold tracking-tight ${size === 'split' ? 'text-[15px]' : 'text-sm'}`}
          >
            {name}
          </span>
        </>
      )}
      {authHeaderTagline && tagline && (
        <span
          data-testid="auth-header-tagline"
          className="min-w-0 truncate border-l border-[color:var(--border-subtle)] pl-2.5 text-sm text-secondary"
        >
          {tagline}
        </span>
      )}
    </span>
  )
}

/** The sign-in page's right-hand panel: the drawing, or the name and tagline set large. */
function LoginPanel({ name }: { name: string }) {
  const { loginPanelArt: art, tagline } = useAppInfo()
  const { LoginArt } = useBrand()
  return (
    <aside
      data-testid="login-panel"
      data-art={art}
      className="rail-surface relative m-3 hidden overflow-hidden rounded-[var(--radius-panel)] lg:flex lg:flex-col lg:justify-end"
    >
      {art === 'rocket' && LoginArt && <LoginArt className="absolute inset-0 h-full w-full" />}
      {art === 'type' && (
        <div className="relative max-w-md p-10">
          <p className="font-heading mb-3 text-4xl font-semibold tracking-tight text-balance">
            {name}
          </p>
          {tagline && <p className="text-lg rail-muted text-pretty">{tagline}</p>}
        </div>
      )}
    </aside>
  )
}

/** "Signed in as X · Sign out" — the footer most no-tenant pages share. */
export function SignedInAs({ email, onSignOut }: { email: string; onSignOut: () => void }) {
  return (
    <span>
      Signed in as <span className="font-medium text-base-content">{email}</span>
      {' · '}
      <button type="button" className="link link-hover" onClick={onSignOut}>
        Sign out
      </button>
    </span>
  )
}

/**
 * A global admin parked on a no-tenant page can still run the platform: `/admin/*` needs no
 * membership (`ProtectedRoute`'s one exemption), and it is where they approve the next person.
 */
export function AdminAreaLink({ className = '' }: { className?: string }) {
  const words = useOrgWords()
  return (
    <div className={`surface-inset rounded-lg p-3 text-sm flex items-center gap-3 ${className}`}>
      <ShieldCheckIcon className="w-5 h-5 shrink-0 text-muted" />
      <span className="flex-1 text-secondary">
        You're a global administrator — the admin area works without {words.anOrganisation}.
      </span>
      <Link to="/admin" className="btn btn-primary btn-sm whitespace-nowrap">
        Open the admin area
      </Link>
    </div>
  )
}
