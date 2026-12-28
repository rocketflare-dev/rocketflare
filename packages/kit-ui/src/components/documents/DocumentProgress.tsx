/**
 * How a document's indexing and the reading of its facts stand, said the same way wherever it
 * shows. What happens now is a small turning mark and the words, never a percentage: nothing
 * reports how far one document is.
 */
import { ArrowPathIcon } from '@heroicons/react/24/outline'
import type {
  DocumentFactsStatus,
  DocumentsProgress as Progress,
} from '@rocketflare/kit-contracts/ai/embeddings'
import { useQueryClient } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { queryKeys } from '../../api/query-keys'
import { useReadDocumentAgain } from '../../hooks/useKnowledge'

/** What a document whose facts need reading says, and why. */
export const FACTS_TO_READ: Partial<
  Record<DocumentFactsStatus['state'], { label: string; why: string }>
> = {
  unread: { label: 'Not read', why: 'No facts have been read from this document yet.' },
  outdated: {
    label: 'Read again to update',
    why: 'The document, the AI model or the kinds of facts collected have changed since this was read. These facts still work.',
  },
  unfinished: {
    label: "Last reading didn't finish",
    why: 'This document was to be read again, and that did not finish. The facts from before still work.',
  },
}

/**
 * Ask for a document's facts to be read, or read again. Only for whoever may edit the document. It
 * costs model calls, a few for most documents.
 */
export function ReadFactsButton({
  documentId,
  title,
  className,
  children,
}: {
  documentId: string
  /** The document's title, when the words on the button do not say which document. */
  title?: string
  className: string
  children?: ReactNode
}) {
  const queryClient = useQueryClient()
  const read = useReadDocumentAgain(documentId)
  return (
    <button
      type="button"
      className={className}
      aria-label={title && `Read facts in ${title} again`}
      title="Read the facts again. Those a person confirmed or rejected stay as they are"
      disabled={read.isPending}
      onClick={() =>
        read.mutate(undefined, {
          onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.documents.all }),
        })
      }
    >
      <ArrowPathIcon className="w-4 h-4" aria-hidden="true" />
      {children}
    </button>
  )
}

/** One thing being worked on. The mark is still for a reader who asked for less motion. */
export function InProgress({
  children,
  className = '',
}: {
  children: ReactNode
  className?: string
}) {
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-sm text-secondary ${className}`}
    >
      <ArrowPathIcon className="w-3.5 h-3.5 shrink-0 motion-safe:animate-spin" aria-hidden="true" />
      {children}
    </span>
  )
}

/**
 * The work under way over the whole list, across its pages; nothing while there is none. The live
 * region itself stays, or a screen reader would miss the first count put in it.
 */
export function DocumentsProgress({
  progress,
  onShow,
}: {
  progress: Progress
  onShow: (show: 'indexing' | 'reading') => void
}) {
  const { indexing, reading } = progress
  const part = (show: 'indexing' | 'reading', words: string) => (
    <button
      type="button"
      className="link link-hover touch-target tabular-nums"
      onClick={() => onShow(show)}
    >
      {words}
    </button>
  )
  return (
    <div role="status" aria-label="Work in progress">
      {indexing + reading > 0 && (
        <InProgress className="px-5 pb-3">
          {indexing > 0 &&
            part('indexing', `Indexing ${indexing} ${indexing === 1 ? 'document' : 'documents'}`)}
          {indexing > 0 && reading > 0 && <span aria-hidden="true">·</span>}
          {reading > 0 &&
            part(
              'reading',
              `Reading facts from ${reading}${indexing > 0 ? '' : reading === 1 ? ' document' : ' documents'}`
            )}
        </InProgress>
      )}
    </div>
  )
}
