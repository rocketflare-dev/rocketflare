/**
 * The message box before there is a conversation, holding words brought from elsewhere (`/chat?q=`,
 * the search box's "Ask in chat"). They are the person's to send: sending opens the conversation and
 * hands it the message, and nothing here does so by itself.
 */
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { useCreateConversation } from '../../hooks/useChat'
import { chatHandOverState } from '../../hooks/useHandOver'
import { ChatComposer } from './ChatComposer'

export function NewChat({ message, composerId }: { message: string; composerId?: string }) {
  const [draft, setDraft] = useState(message)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const create = useCreateConversation()
  const navigate = useNavigate()
  useEffect(() => {
    setDraft(message)
    const box = inputRef.current
    box?.focus()
    box?.setSelectionRange(message.length, message.length)
  }, [message])
  return (
    <>
      <div className="flex flex-1 items-center justify-center p-6 text-sm text-muted">
        Your question is in the box below. Change it if you like, then send it.
      </div>
      <ChatComposer
        {...(composerId && { id: composerId })}
        draft={draft}
        onDraft={setDraft}
        disabled={create.isPending}
        streaming={false}
        onSend={content =>
          create.mutate(
            {},
            {
              onSuccess: created =>
                navigate(`/chat/${created.id}`, { state: chatHandOverState(content) }),
            }
          )
        }
        onStop={() => {}}
        placeholder="Ask something…"
        inputRef={inputRef}
      />
    </>
  )
}
