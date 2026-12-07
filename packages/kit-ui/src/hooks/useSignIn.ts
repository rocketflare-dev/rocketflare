/**
 * The sign-in page's actions: dev quick login (a refusal for `sso_required` lands back on the page
 * with that code and the method, so the SSO screen shows; one for `oidc_only` with its code, so the
 * page says this account signs in through single sign-on), `?as=`'s one automatic dev login (the
 * ref survives StrictMode's double effect), an OAuth provider (a full-page redirect carrying
 * `returnUrl`), and the magic link (validated with the shared schema, its refusal shown beside the
 * form, never toasted). `busy` names the one button working, so every other one is disabled.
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

export function useSignIn({
  returnUrl,
  setSearchParams,
  autoLoginEmail,
  authenticated,
}: {
  /** Where to land after signing in (already made safe). */
  returnUrl: string
  setSearchParams: SetURLSearchParams
  /** `?as=`'s email when the server offers dev login and the account is a seeded one, else null. */
  autoLoginEmail: string | null
  authenticated: boolean
}) {
  const [email, setEmail] = useState('')
  const [fieldError, setFieldError] = useState<string | undefined>()
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [sentTo, setSentTo] = useState<string | null>(null)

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
    setFieldError(undefined)
    setBusy('magic-link')
    try {
      await callRoute(
        requestMagicLinkRoute,
        { body: parsed.data satisfies MagicLinkRequest },
        { showErrorToast: false }
      )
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
    clearSent: () => setSentTo(null),
    devLogin,
    signInWith,
    requestMagicLink,
  }
}
