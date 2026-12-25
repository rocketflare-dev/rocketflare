/**
 * `/native/confirm`: where `GET /auth/native` lands a signed-in person who is signing in to a phone
 * or desktop app. It always asks, naming the app, the account and the organisation, because the
 * browser may be somebody else's: "Use a different account" signs it out and comes back here.
 * Nothing is created until Continue, which hands the browser a one-time code for the app.
 */
import { DevicePhoneMobileIcon } from '@heroicons/react/24/outline'
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import { AuthCard } from '@rocketflare/kit-ui/components/identity/AuthCard'
import { SkeletonRows } from '@rocketflare/kit-ui/components/shared'
import type { OrgWords } from '@rocketflare/kit-ui/display/words'
import { useNativeSignIn } from '@rocketflare/kit-ui/hooks/useNativeSignIn'
import { useOrgWords } from '@rocketflare/kit-ui/kit-ui'
import { useState } from 'react'
import { useSearchParams } from 'react-router'

const LINK_REFUSED = new Set<string>([
  ERROR_CODES.notFound,
  ERROR_CODES.validationFailed,
  'invalid_redirect_uri',
])

/** Why this account cannot be signed in to the app, in words; null for a failure worth retrying. */
function refusalCopy(code: string, words: OrgWords): string | null {
  switch (code) {
    case ERROR_CODES.ssoRequired:
      return `Your ${words.organisation} requires single sign-on. Sign in with it to continue.`
    case ERROR_CODES.signInAgain:
      return 'You signed in to this browser a while ago. Sign in again to continue.'
    case ERROR_CODES.actingSession:
      return `You are visiting this ${words.organisation} as support. Leave it first, or use your own account.`
    case ERROR_CODES.tenantSuspended:
      return `This ${words.organisation} is suspended.`
    case ERROR_CODES.domainUnavailable:
      return `This app is turned off for your ${words.organisation}.`
    case ERROR_CODES.roleConfined:
    case ERROR_CODES.noTenant:
    case ERROR_CODES.blocked:
    case ERROR_CODES.emailDomainNotAllowed:
      return 'This account cannot sign in to the app.'
    default:
      return null
  }
}

export default function NativeConfirm() {
  const [params] = useSearchParams()
  const words = useOrgWords()
  const [leaving, setLeaving] = useState(false)
  const { details, refusal, confirmError, phase, approve, retry, changeAccount } = useNativeSignIn({
    redirectUri: params.get('redirect_uri') ?? '',
    challenge: params.get('challenge') ?? '',
    state: params.get('state') ?? '',
  })

  const leave = async () => {
    setLeaving(true)
    // Signing out leaves this page, also when the request fails.
    await changeAccount().catch(() => setLeaving(false))
  }

  // A refusal found on Continue stands in for the page as one found on arrival does.
  const code = refusal ?? (confirmError === ERROR_CODES.sessionChanged ? null : confirmError)
  const refused = code && refusalCopy(code, words)

  if (code && LINK_REFUSED.has(code)) {
    return (
      <Card title="This link is not valid">
        <p className="text-sm text-secondary">Go back to the app and sign in again.</p>
      </Card>
    )
  }
  if (refused) {
    return (
      <Card title="Can't sign in to the app">
        <p className="text-sm text-secondary mb-5">{refused}</p>
        <button type="button" className="btn btn-primary w-full" disabled={leaving} onClick={leave}>
          Sign in again
        </button>
      </Card>
    )
  }
  if (refusal) {
    return (
      <Card title="Can't reach the server">
        <p className="text-sm text-secondary mb-5">Check your connection and try again.</p>
        <button type="button" className="btn btn-primary w-full" onClick={retry}>
          Try again
        </button>
      </Card>
    )
  }
  if (!details) {
    return (
      <AuthCard>
        <SkeletonRows rows={3} />
      </AuthCard>
    )
  }
  if (phase === 'sent') {
    return (
      <Card title={`Continue in ${details.app.name}`}>
        <p className="text-sm text-secondary">
          You can close this page. If the app did not open, go back to it and sign in again.
        </p>
      </Card>
    )
  }
  return (
    <Card title={`Sign in to ${details.app.name}?`}>
      <p className="text-sm text-secondary mb-5">
        The app will be signed in as{' '}
        <strong className="text-base-content break-words">{details.user.email}</strong> in{' '}
        <strong className="text-base-content break-words">{details.tenant.name}</strong>. Only
        continue if you just opened it on this device.
      </p>
      {confirmError && (
        <p role="alert" className="text-sm text-error mb-3">
          {confirmError === ERROR_CODES.sessionChanged
            ? 'The account signed in here has changed. Check it, then continue.'
            : 'Could not sign in to the app. Try again.'}
        </p>
      )}
      <button
        type="button"
        className="btn btn-primary w-full"
        disabled={phase === 'working' || leaving}
        onClick={approve}
      >
        {phase === 'working' ? 'Signing in…' : 'Continue'}
      </button>
      <button
        type="button"
        className="btn btn-ghost w-full mt-2"
        disabled={phase === 'working' || leaving}
        onClick={leave}
      >
        Use a different account
      </button>
    </Card>
  )
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <AuthCard>
      <div className="text-center">
        <DevicePhoneMobileIcon className="w-10 h-10 mx-auto mb-3 text-primary" />
        <h1 className="text-lg font-semibold mb-1">{title}</h1>
        {children}
      </div>
    </AuthCard>
  )
}
