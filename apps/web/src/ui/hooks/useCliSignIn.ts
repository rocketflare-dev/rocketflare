/**
 * The CLI's browser sign-in (`/cli/confirm`): nothing is created until `approve`, whose POST mints
 * the key and answers the loopback URL the browser then goes to; `cancel` creates nothing.
 */
import { cliConfirmResponseSchema } from '@rocketflare/shared/auth'
import { useState } from 'react'
import { api } from '@/ui/lib/api-client'
import { hardNavigate } from '@/ui/lib/navigation'

export type CliSignInPhase = 'idle' | 'working' | 'cancelled' | 'failed'

/** The port of a loopback callback, or null when the URL is not one. */
export function loopbackPort(redirectUri: string | null): string | null {
  if (!redirectUri) return null
  try {
    const url = new URL(redirectUri)
    return url.protocol === 'http:' &&
      (url.hostname === '127.0.0.1' || url.hostname === 'localhost')
      ? url.port || '80'
      : null
  } catch {
    return null
  }
}

export function useCliSignIn(request: {
  redirectUri: string | null
  hostname: string | undefined
  state: string | undefined
}) {
  const [phase, setPhase] = useState<CliSignInPhase>('idle')
  const { redirectUri, hostname, state } = request

  const approve = async () => {
    setPhase('working')
    try {
      const { redirectTo } = await api.post(
        '/auth/cli/confirm',
        { redirectUri, hostname, state },
        { schema: cliConfirmResponseSchema }
      )
      hardNavigate(redirectTo)
    } catch {
      setPhase('failed')
    }
  }

  return { phase, approve, cancel: () => setPhase('cancelled') }
}
