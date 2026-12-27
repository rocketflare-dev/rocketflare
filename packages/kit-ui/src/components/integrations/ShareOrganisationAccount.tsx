/**
 * The switch that lets agents use the organisation's account for people who have not connected their
 * own, on an integration or an AI tool connection that takes either kind. It starts off. Turning it on
 * says first what it opens; turning it off is one click.
 */
import { useState } from 'react'
import {
  SHARE_ACCOUNT_HELP,
  SHARE_ACCOUNT_LABEL,
  shareAccountWarning,
} from '../../display/integrations'
import { ConfirmModal, SettingToggle } from '../shared'

export function ShareOrganisationAccount({
  id,
  title,
  shared,
  busy,
  onSave,
}: {
  id: string
  title: string
  shared: boolean
  busy: boolean
  onSave: (shared: boolean) => Promise<unknown>
}) {
  const [confirming, setConfirming] = useState(false)
  const words = shareAccountWarning(title)
  return (
    <>
      {/* First: a row that is last in its section has no line under it. */}
      <ConfirmModal
        isOpen={confirming}
        title={words.title}
        message={words.message}
        confirmText={words.confirm}
        confirmButtonClass="btn-warning"
        isLoading={busy}
        onCancel={() => setConfirming(false)}
        onConfirm={() =>
          void onSave(true).then(
            () => setConfirming(false),
            () => {}
          )
        }
      />
      <SettingToggle
        id={id}
        label={SHARE_ACCOUNT_LABEL}
        description={SHARE_ACCOUNT_HELP}
        checked={shared}
        disabled={busy}
        // A refusal is said by the hook that saves.
        onChange={on => (on ? setConfirming(true) : void onSave(false).catch(() => {}))}
      />
    </>
  )
}
