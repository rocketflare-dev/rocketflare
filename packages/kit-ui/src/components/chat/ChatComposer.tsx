/**
 * The chat's message box: one rounded field the message grows in, Send or Stop at its end. Enter
 * sends, Shift+Enter starts a new line. The caller holds the draft, so a send that was refused can
 * give the words back.
 */
import { PaperAirplaneIcon, StopIcon } from '@heroicons/react/24/outline'
import { type FormEvent, type KeyboardEvent, type RefObject, useId } from 'react'

export interface ChatComposerProps {
  draft: string
  onDraft: (draft: string) => void
  disabled: boolean
  /** A reply is being written: Stop takes Send's place. */
  streaming: boolean
  /** Stop was pressed and the reply has not ended yet. */
  stopping?: boolean
  onSend: (content: string) => void
  onStop: () => void
  id?: string
  placeholder?: string
  /** For a side panel: tighter, and the hint under the box is one short line. */
  compact?: boolean
  inputRef?: RefObject<HTMLTextAreaElement | null>
}

export function ChatComposer({
  draft,
  onDraft,
  disabled,
  streaming,
  stopping = false,
  onSend,
  onStop,
  id,
  placeholder = 'Reply…',
  compact = false,
  inputRef,
}: ChatComposerProps) {
  const ownId = useId()
  const fieldId = id ?? ownId
  const canSend = !disabled && !streaming && draft.trim().length > 0

  const submit = (e?: FormEvent) => {
    e?.preventDefault()
    if (canSend) onSend(draft.trim())
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      submit()
    }
  }

  return (
    <form onSubmit={submit} className={compact ? 'px-3 pt-2 pb-3' : 'px-4 pt-2 pb-3'}>
      <div
        className={`flex items-end gap-2 rounded-2xl border border-[color:var(--border-subtle)] bg-[color:var(--surface-raised)] pr-2 focus-within:border-[color:var(--border-strong)] ${compact ? 'pl-3 py-1.5' : 'pl-4 py-2'}`}
      >
        <label htmlFor={fieldId} className="sr-only">
          Message
        </label>
        <textarea
          id={fieldId}
          ref={inputRef}
          className={`w-full resize-none field-sizing-content min-h-7 bg-transparent py-1.5 outline-none placeholder:text-muted ${compact ? 'max-h-40 text-base leading-6 md:text-sm md:leading-6' : 'max-h-60 text-base leading-7'}`}
          rows={1}
          placeholder={placeholder}
          value={draft}
          disabled={disabled}
          onChange={e => onDraft(e.target.value)}
          onKeyDown={onKeyDown}
        />
        {streaming ? (
          <button
            type="button"
            className="btn btn-sm btn-circle btn-outline shrink-0 pointer-coarse:btn-md"
            onClick={onStop}
            disabled={stopping}
            aria-label={stopping ? 'Stopping' : 'Stop'}
          >
            {stopping ? (
              <span className="loading loading-spinner loading-xs" />
            ) : (
              <StopIcon className="w-4 h-4" />
            )}
          </button>
        ) : (
          <button
            type="submit"
            className="btn btn-sm btn-circle btn-primary shrink-0 pointer-coarse:btn-md"
            disabled={!canSend}
            aria-label="Send"
          >
            <PaperAirplaneIcon className="w-4 h-4" />
          </button>
        )}
      </div>
      <p className={`mt-1.5 text-xs text-muted ${compact ? 'px-1' : 'px-4'}`}>
        {compact
          ? 'AI can make mistakes: check what matters.'
          : 'Enter to send, Shift+Enter for a new line. AI can make mistakes: check what matters.'}
      </p>
    </form>
  )
}
