/**
 * The settings frame around Agents, which is a settings section that keeps its own addresses. A layout
 * route in `App.tsx`, so the section navigation stays put while those pages change beneath it.
 * Somebody who may not open Settings, but follows a link to a run of theirs, gets the page alone.
 */
import { LoadingIndicator } from '@rocketflare/kit-ui/components/shell/LoadingIndicator'
import { useNavGuard } from '@rocketflare/kit-ui/hooks/useNavGuard'
import { Suspense } from 'react'
import { Outlet } from 'react-router'
import SettingsLayout from './SettingsLayout'
import { SETTINGS_PAGE_GUARD } from './tabs'

export default function SettingsFrame() {
  const canAccess = useNavGuard()
  const page = (
    <Suspense fallback={<LoadingIndicator fullPage />}>
      <Outlet />
    </Suspense>
  )
  if (!canAccess(SETTINGS_PAGE_GUARD)) return page
  return <SettingsLayout framed={{ tab: 'agents', children: page }} />
}
