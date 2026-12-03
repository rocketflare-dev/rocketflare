/**
 * "Check your email". Rendered inline by Login after a successful request and at
 * `/magic-link/sent?email=` for deep links. The emailed link lands on `/magic-link/confirm`.
 */

import { AuthCard } from '@rocketflare/kit-ui/components/identity/AuthCard'
import { MagicLinkSentCard } from '@rocketflare/kit-ui/components/identity/MagicLinkSentCard'
import { useSearchParams } from 'react-router'

export default function MagicLinkSent() {
  const [searchParams] = useSearchParams()
  return (
    <AuthCard>
      <MagicLinkSentCard email={searchParams.get('email')} />
    </AuthCard>
  )
}
