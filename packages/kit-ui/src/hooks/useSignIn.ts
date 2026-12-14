/**
 * The sign-in page's actions: dev quick login (a refusal for `sso_required` lands back on the page
 * with that code and the method, so the SSO screen shows; one for `oidc_only` with its code, so the
 * page says this account signs in through single sign-on), `?as=`'s one automatic dev login (the
 * ref survives StrictMode's double effect), an OAuth provider (a full-page redirect carrying
 * `returnUrl`), and the magic link (validated with the shared schema, its refusal shown beside the
 * form, never toasted). `busy` names the one button working, so every other one is disabled.
 *
 * `allowedEmailDomains` (`/auth/methods`, from `ALLOWED_EMAIL_DOMAINS`) gives `domainHint` and
 * stops the first request for an address in another domain with a field error, since the server
 * would send that link nowhere. Pressing again with the same address sends it: the page is a hint,
 * the server is the control, and a `BOOTSTRAP_ADMIN_EMAILS` address may sign in from any domain.
 * The server answers that request 202 whether it sent a link or not (a refusal only for the
 * address outside the domains would name the bootstrap admins), so `sentOutsideOf` tells the page
 * not to claim one was sent: for almost every such address, none was.
 */

import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import {
  type MagicLinkRequest,
  magicLinkRequestSchema,
} from '@rocketflare/kit-contracts/identity/auth'
import { pathOf } from '@rocketflare/kit-contracts/routes/contract'
import {
  devLoginRoute,
  requestMagicLinkRoute,
  startOAuthRoute,
} from '@rocketflare/kit-contracts/routes/session'
import { type FormEvent, useEffect, useRef, useState } from 'react'
import type { SetURLSearchParams } from 'react-router'
import { ApiError } from '../api/api-client'
import { callRoute } from '../api/route-call'
import { fieldErrorFor } from '../components/shared'
import { hardNavigate } from '../navigation/navigation'

/** Dev login's 403 for a person whose rights come from the identity provider: OIDC only. */
const OIDC_ONLY = 'oidc_only'

/** `['acme.com', 'acme.co.uk']` → `@acme.com or @acme.co.uk`. */
function domainList(domains: readonly string[]): string {
  return domains.map(d => `@${d}`).join(' or ')
}

export function useSignIn({
  returnUrl,
  setSearchParams,
  autoLoginEmail,
  authenticated,
  allowedEmailDomains = [],
}: {
  /** Where to land after signing in (already made safe). */
  returnUrl: string
  setSearchParams: SetURLSearchParams
  /** `?as=`'s email when the server offers dev login and the account is a seeded one, else null. */
  autoLoginEmail: string | null
  authenticated: boolean
  /** `/auth/methods`' `allowedEmailDomains`: the domains the server signs in (none = any). */
  allowedEmailDomains?: readonly string[]
}) {
  const [email, setEmail] = useState('')
  const [fieldError, setFieldError] = useState<string | undefined>()
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [sentTo, setSentTo] = useState<string | null>(null)
  /** The allowed domains, when `sentTo` is outside them: the server may well have sent nothing. */
  const [sentOutsideOf, setSentOutsideOf] = useState<readonly string[] | null>(null)
  /** The address last stopped for its domain: pressing again with it sends it. */
  const [warnedFor, setWarnedFor] = useState<string | null>(null)

  const redirectTo = returnUrl === '/' ? undefined : returnUrl

  const devLogin = async (devEmail: string) => {
    setBusy(`dev:${devEmail}`)
    try {
      await callRoute(devLoginRoute, { body: { email: devEmail, redirectTo } })
      hardNavigate(returnUrl)
    } catch (error) {
      setBusy(null)
      if (error instanceof ApiError && error.code === ERROR_CODES.ssoRequired) {
        const method = (error.details as { method?: unknown } | undefined)?.method
        const next = new URLSearchParams({ error: ERROR_CODES.ssoRequired })
        if (typeof method === 'string') next.set('method', method)
        if (redirectTo) next.set('returnUrl', redirectTo)
        setSearchParams(next, { replace: true })
      } else if (error instanceof ApiError && error.code === OIDC_ONLY) {
        const next = new URLSearchParams({ error: OIDC_ONLY })
        if (redirectTo) next.set('returnUrl', redirectTo)
        setSearchParams(next, { replace: true })
      }
    }
  }

  const autoLoginFired = useRef(false)
  // biome-ignore lint/correctness/useExhaustiveDependencies: devLogin is recreated every render; the effect keys on the email only
  useEffect(() => {
    if (!autoLoginEmail || authenticated || autoLoginFired.current) return
    autoLoginFired.current = true
    void devLogin(autoLoginEmail)
  }, [autoLoginEmail, authenticated])

  const signInWith = (provider: string) => {
    setBusy(provider)
    // The query written by hand, not `routeUrl`: a space is `%20` here, as it always was.
    hardNavigate(
      `${pathOf(startOAuthRoute, { provider })}?returnUrl=${encodeURIComponent(returnUrl)}`
    )
  }

  const requestMagicLink = async (e: FormEvent) => {
    e.preventDefault()
    setSubmitError(null)
    const parsed = magicLinkRequestSchema.safeParse({ email, redirectTo })
    if (!parsed.success) {
      setFieldError(fieldErrorFor(parsed.error.issues, 'email') ?? 'Enter a valid email address')
      return
    }
    const address = parsed.data.email
    const domain = address.slice(address.lastIndexOf('@') + 1)
    const outside = allowedEmailDomains.length > 0 && !allowedEmailDomains.includes(domain)
    if (outside && warnedFor !== address) {
      setWarnedFor(address)
      setFieldError(
        `This app signs in ${domainList(allowedEmailDomains)} addresses only. Use your work address, or press again to send anyway.`
      )
      return
    }
    setFieldError(undefined)
    setBusy('magic-link')
    try {
      await callRoute(
        requestMagicLinkRoute,
        { body: parsed.data satisfies MagicLinkRequest },
        { showErrorToast: false }
      )
      setSentOutsideOf(outside ? allowedEmailDomains : null)
      setSentTo(parsed.data.email)
    } catch (error) {
      setSubmitError(error instanceof ApiError ? error.message : 'Could not send the link')
    } finally {
      setBusy(null)
    }
  }

  return {
    email,
    setEmail,
    fieldError,
    submitError,
    busy,
    setBusy,
    sentTo,
    /** The allowed domains when `sentTo` is outside them (no claim a link was sent), else null. */
    sentOutsideOf,
    clearSent: () => {
      setSentTo(null)
      setSentOutsideOf(null)
    },
    /** `Use your @acme.com email address.` when the server names its domains, else null. */
    domainHint:
      allowedEmailDomains.length > 0
        ? `Use your ${domainList(allowedEmailDomains)} email address.`
        : null,
    devLogin,
    signInWith,
    requestMagicLink,
  }
}
