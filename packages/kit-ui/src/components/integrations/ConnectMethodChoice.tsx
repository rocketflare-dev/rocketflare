/**
 * How to connect, for a service that takes either a sign-in or a key: asked before a connect or a
 * reconnect, of the organisation's account or a person's own, only when both can be used now
 * (`connectMethods`). One that takes a single way never shows this.
 */
import type { ConnectMethod } from '../../display/integrations'
import { Modal } from '../shared'

const WORDS: Record<ConnectMethod, { title: (service: string) => string; help: string }> = {
  oauth2: {
    title: service => `Sign in to ${service}`,
    help: 'You sign in on their page and allow access.',
  },
  api_key: {
    title: () => 'Use a key',
    help: 'You paste a key you made in their settings.',
  },
  none: { title: () => 'Connect', help: 'Nothing to sign in to.' },
}

export function ConnectMethodChoice({
  open,
  title,
  methods,
  onClose,
  onChoose,
}: {
  open: boolean
  /** The service's name. */
  title: string
  methods: readonly ConnectMethod[]
  onClose: () => void
  onChoose: (method: ConnectMethod) => void
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Connect ${title}`}
      description="Choose how to connect."
      actions={
        <button type="button" className="btn btn-ghost" onClick={onClose}>
          Cancel
        </button>
      }
    >
      <ul className="space-y-2">
        {methods.map(method => (
          <li key={method}>
            <button
              type="button"
              className="btn btn-outline h-auto w-full justify-start py-3 text-left"
              onClick={() => onChoose(method)}
            >
              <span>
                <span className="block font-medium">{WORDS[method].title(title)}</span>
                <span className="block text-sm font-normal text-muted">{WORDS[method].help}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Modal>
  )
}
