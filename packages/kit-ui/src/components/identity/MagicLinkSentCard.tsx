/**
 * "Check your email": inline in Login after a request, and the `/magic-link/sent` page's body.
 *
 * `outsideOf` (the allowed domains, when the address requested is outside them — `useSignIn`'s
 * `sentOutsideOf`): the server answered the same 202 but almost certainly sent nothing, so the card
 * says a link goes there only if the address is allowed, never that one was sent.
 */
import { CheckCircleIcon, ExclamationTriangleIcon } from '@heroicons/react/24/outline'
import { Link } from 'react-router'

export function MagicLinkSentCard({
  email,
  onReset,
  outsideOf,
}: {
  email: string | null
  onReset?: () => void
  outsideOf?: readonly string[] | null
}) {
  const address = email ? <span className="font-medium text-base-content">{email}</span> : null
  if (outsideOf && outsideOf.length > 0) {
    return (
      <div className="text-center">
        <ExclamationTriangleIcon className="w-10 h-10 mx-auto mb-3 text-warning" />
        <h1 className="text-lg font-semibold mb-1">Only allowed addresses get a link</h1>
        <p className="text-sm text-secondary">
          This app signs in {outsideOf.map(d => `@${d}`).join(' or ')} addresses only. A sign-in
          link goes to {address ?? 'this address'} only if it may sign in from another domain.
        </p>
        <p className="text-xs text-muted mt-4">
          Nothing arrived?{' '}
          {onReset ? (
            <button type="button" className="link link-hover" onClick={onReset}>
              Use another address
            </button>
          ) : (
            <Link to="/login" className="link link-hover">
              Use another address
            </Link>
          )}
          .
        </p>
      </div>
    )
  }
  return (
    <div className="text-center">
      <CheckCircleIcon className="w-10 h-10 mx-auto mb-3 text-success" />
      <h1 className="text-lg font-semibold mb-1">Check your email</h1>
      <p className="text-sm text-secondary">
        We sent a sign-in link
        {address ? <> to {address}</> : null}. It expires shortly — open it on this device.
      </p>
      <p className="text-xs text-muted mt-4">
        Nothing arrived? Check spam, or{' '}
        {onReset ? (
          <button type="button" className="link link-hover" onClick={onReset}>
            try another address
          </button>
        ) : (
          <Link to="/login" className="link link-hover">
            request a new link
          </Link>
        )}
        .
      </p>
    </div>
  )
}
