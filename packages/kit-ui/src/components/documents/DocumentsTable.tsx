/**
 * The knowledge base as a table, one line a document: its type and title, who added it, what was
 * read from it, when. A document says how it stands only when that is out of the ordinary:
 * indexing, failed (with the reason and Retry), or kept to some groups. What can be done to a row
 * shows as the pointer or the focus reaches it, and always on a touch screen. Below `sm` each row
 * stacks.
 */
import {
  ArrowDownIcon,
  ArrowDownTrayIcon,
  ArrowPathIcon,
  ArrowUpIcon,
  Bars3BottomLeftIcon,
  CodeBracketIcon,
  CpuChipIcon,
  DocumentIcon,
  DocumentTextIcon,
  ExclamationCircleIcon,
  LockClosedIcon,
  LockOpenIcon,
  TableCellsIcon,
  TrashIcon,
} from '@heroicons/react/24/outline'
import {
  type DocumentListItem,
  type DocumentSort,
  documentPath,
  documentSourceLabel,
  documentTypeLabel,
} from '@rocketflare/kit-contracts/ai/embeddings'
import { filePath } from '@rocketflare/kit-contracts/files'
import type { ComponentType, ReactNode, SVGProps } from 'react'
import { Link } from 'react-router'
import { formatDateTime, timeAgoShort } from '../../display/format'
import {
  EDGE_TABLE,
  STACK_BODY,
  STACK_CELL,
  STACK_END,
  STACK_HEAD,
  STACK_LEAD,
  STACK_ROW,
  STACK_TABLE,
} from '../../styles/stacked-table'
import { ABOVE_ROW, LINK_ROW, ROW_LINK } from '../agents/rowLink'
import { AccessBadge, Avatar } from '../shared'
import { FACTS_TO_READ, InProgress, ReadFactsButton } from './DocumentProgress'

type Icon = ComponentType<SVGProps<SVGSVGElement>>

const TYPE_ICONS: Record<string, Icon> = {
  PDF: DocumentTextIcon,
  Word: DocumentIcon,
  OpenDocument: DocumentIcon,
  Excel: TableCellsIcon,
  CSV: TableCellsIcon,
  HTML: CodeBracketIcon,
  XML: CodeBracketIcon,
  JSON: CodeBracketIcon,
}

const ROW_BUTTON = `btn btn-ghost btn-sm btn-square text-muted pointer-coarse:size-11 ${ABOVE_ROW}`
/**
 * Out of the way until the row is under the pointer or holds the focus, where there is a pointer.
 * On a narrow page they take no column of their own then, but lie over the row's end.
 */
const QUIET =
  'transition-opacity [@media(hover:hover)]:[tr:not(:hover):not(:focus-within)_&]:opacity-0 ' +
  '[@media(hover:hover)]:max-xl:absolute [@media(hover:hover)]:max-xl:inset-y-0 ' +
  '[@media(hover:hover)]:max-xl:right-0 [@media(hover:hover)]:max-xl:items-center ' +
  '[@media(hover:hover)]:max-xl:bg-base-200 [@media(hover:hover)]:max-xl:px-3'

export interface DocumentsTableProps {
  rows: readonly DocumentListItem[]
  sort: DocumentSort
  onSort: (sort: DocumentSort) => void
  /** May the reader change who sees it, and try it again? */
  canUpdate: (doc: DocumentListItem) => boolean
  canDelete: (doc: DocumentListItem) => boolean
  /** The document a retry is being asked for. */
  retrying?: string
  onRetry: (doc: DocumentListItem) => void
  onShare: (doc: DocumentListItem) => void
  onDelete: (doc: DocumentListItem) => void
}

export function DocumentsTable(props: DocumentsTableProps) {
  const { rows, sort, onSort, canUpdate, canDelete, retrying, onRetry, onShare, onDelete } = props
  // Rows carry `facts` only where facts are on and something reads them.
  const showFacts = rows.some(row => row.facts)
  return (
    <div className="overflow-x-auto">
      <table
        className={`data-table [--row-height:2.75rem] ${EDGE_TABLE} ${STACK_TABLE}`}
        aria-label="Documents"
      >
        <thead className={STACK_HEAD}>
          <tr>
            <SortHeader label="Title" up="title" down="-title" sort={sort} onSort={onSort} />
            <th>Added by</th>
            {showFacts && <th className="text-right!">Facts</th>}
            <SortHeader
              label="Added"
              up="createdAt"
              down="-createdAt"
              downFirst
              sort={sort}
              onSort={onSort}
            />
            <th>
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody className={STACK_BODY}>
          {rows.map(doc => (
            <tr key={doc.id} className={`${LINK_ROW} ${STACK_ROW}`}>
              <td className={`w-full max-w-0 sm:min-w-[16rem] max-sm:max-w-none ${STACK_LEAD}`}>
                <TitleCell
                  doc={doc}
                  retry={
                    canUpdate(doc) ? (
                      <button
                        type="button"
                        className={`btn btn-ghost btn-xs shrink-0 pointer-coarse:min-h-11 ${ABOVE_ROW}`}
                        aria-label={`Retry ${doc.title}`}
                        title="Index this document again"
                        disabled={retrying === doc.id}
                        onClick={() => onRetry(doc)}
                      >
                        <ArrowPathIcon className="w-3.5 h-3.5" aria-hidden="true" />
                        <span className="sm:max-xl:sr-only">Retry</span>
                      </button>
                    ) : null
                  }
                />
              </td>
              <td className={`whitespace-nowrap max-sm:text-sm ${STACK_CELL}`}>
                <AddedBy doc={doc} />
              </td>
              {showFacts && (
                <td
                  className={`text-right whitespace-nowrap max-sm:text-sm ${doc.facts ? '' : 'max-sm:hidden!'} ${STACK_CELL}`}
                >
                  <FactsCell doc={doc} />
                </td>
              )}
              <td
                className={`whitespace-nowrap text-secondary tabular-nums max-sm:text-sm ${STACK_CELL}`}
                title={formatDateTime(doc.createdAt)}
              >
                {timeAgoShort(doc.createdAt)}
              </td>
              <td className={`text-right whitespace-nowrap max-xl:px-0! max-sm:-my-2 ${STACK_END}`}>
                <div className={`inline-flex ${QUIET}`}>
                  {doc.facts && FACTS_TO_READ[doc.facts.state] && canUpdate(doc) && (
                    <ReadFactsButton
                      documentId={doc.id}
                      title={doc.title}
                      className={`${ROW_BUTTON} hover:text-base-content`}
                    />
                  )}
                  {canUpdate(doc) && (
                    <button
                      type="button"
                      className={`${ROW_BUTTON} hover:text-base-content`}
                      aria-label={`Who can see ${doc.title}`}
                      title={
                        doc.visibility === 'tenant'
                          ? 'Visible to everyone — change who can see this'
                          : 'Restricted — change who can see this'
                      }
                      onClick={() => onShare(doc)}
                    >
                      {doc.visibility === 'tenant' ? (
                        <LockOpenIcon className="w-4 h-4" />
                      ) : (
                        <LockClosedIcon className="w-4 h-4" />
                      )}
                    </button>
                  )}
                  {doc.fileId && (
                    <a
                      className={`${ROW_BUTTON} hover:text-base-content`}
                      href={filePath(doc.fileId)}
                      download
                      aria-label={`Download ${doc.title}`}
                      title="Download the original file"
                    >
                      <ArrowDownTrayIcon className="w-4 h-4" />
                    </a>
                  )}
                  {canDelete(doc) && (
                    <button
                      type="button"
                      className={`${ROW_BUTTON} hover:text-error`}
                      aria-label={`Delete ${doc.title}`}
                      title="Delete"
                      onClick={() => onDelete(doc)}
                    >
                      <TrashIcon className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** A column the list can be ordered by: the first click takes its usual way round. */
function SortHeader({
  label,
  up,
  down,
  downFirst = false,
  sort,
  onSort,
}: {
  label: string
  up: DocumentSort
  down: DocumentSort
  downFirst?: boolean
  sort: DocumentSort
  onSort: (sort: DocumentSort) => void
}) {
  const direction = sort === up ? 'ascending' : sort === down ? 'descending' : undefined
  const [first, second] = downFirst ? [down, up] : [up, down]
  const Arrow = direction === 'ascending' ? ArrowUpIcon : ArrowDownIcon
  return (
    <th aria-sort={direction ?? 'none'}>
      <button
        type="button"
        className="group/sort inline-flex cursor-pointer items-center gap-1 hover:text-base-content"
        onClick={() => onSort(sort === first ? second : first)}
      >
        {label}
        <Arrow
          className={`w-3 h-3 ${direction ? '' : 'opacity-0 group-hover/sort:opacity-60'}`}
          aria-hidden="true"
        />
      </button>
    </th>
  )
}

function TitleCell({ doc, retry }: { doc: DocumentListItem; retry: ReactNode }) {
  const type = documentTypeLabel(doc.contentType)
  const TypeIcon = TYPE_ICONS[type] ?? Bars3BottomLeftIcon
  return (
    <div className="flex min-w-0 items-center gap-x-2.5 gap-y-1 max-sm:flex-wrap">
      <span className="shrink-0 text-muted" title={type}>
        <TypeIcon className="w-4 h-4" aria-hidden="true" />
        <span className="sr-only">{type}</span>
      </span>
      {/* An indexing or failed document opens too: a PDF reads before its text has converted. */}
      <Link
        to={documentPath(doc.id)}
        title={doc.title}
        className={`link link-hover min-w-20 truncate font-medium max-sm:flex-1 ${ROW_LINK}`}
      >
        {doc.title}
      </Link>
      {doc.visibility !== 'tenant' && (
        <span
          className="flex shrink-0 gap-1 whitespace-nowrap text-xs text-muted"
          title={doc.groups.map(g => g.name).join(', ') || undefined}
        >
          <AccessBadge visibility={doc.visibility} groups={doc.groups.slice(0, 1)} />
          {doc.groups.length > 1 && `+${doc.groups.length - 1}`}
        </span>
      )}
      {doc.status === 'pending' && <InProgress>Indexing</InProgress>}
      {doc.status === 'failed' && (
        <span className="flex min-w-40 items-center gap-1.5 text-sm text-error max-sm:w-full xl:min-w-72">
          <ExclamationCircleIcon className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span className="shrink-0">Failed</span>
          {doc.error && (
            <span
              className="min-w-0 truncate text-secondary max-sm:whitespace-normal sm:max-xl:sr-only"
              title={doc.error}
            >
              {doc.error}
            </span>
          )}
          {retry}
        </span>
      )}
    </div>
  )
}

/** The person, or where it came from when no person added it. */
function AddedBy({ doc }: { doc: DocumentListItem }) {
  if (!doc.owner && !doc.source) return <span className="text-muted">—</span>
  const label = doc.owner?.name ?? documentSourceLabel(doc.source ?? '')
  return (
    <span className="flex items-center gap-2" title={label}>
      {doc.owner ? (
        <span className="max-sm:hidden">
          <Avatar person={doc.owner} size="sm" />
        </span>
      ) : (
        <span className="inline-flex size-7 max-sm:hidden shrink-0 items-center justify-center text-muted">
          <CpuChipIcon className="w-4 h-4" aria-hidden="true" />
        </span>
      )}
      <span className="max-w-32 truncate xl:max-w-44">{label}</span>
    </span>
  )
}

/** What was read from a document, linking to its Facts tab; only what waits on a person is coloured. */
function FactsCell({ doc }: { doc: DocumentListItem }) {
  const { facts } = doc
  if (!facts) return <span className="text-muted">—</span>
  const { state, count, review } = facts
  const toRead = FACTS_TO_READ[state]
  const counted = state !== 'waiting' && state !== 'unread'
  return (
    <Link
      to={documentPath(doc.id, { tab: 'facts' })}
      className={`inline-flex items-center gap-2 align-middle link link-hover touch-target ${ABOVE_ROW}`}
      aria-label={`Facts in ${doc.title}`}
      aria-describedby={`facts-${doc.id}`}
    >
      <span id={`facts-${doc.id}`} className="inline-flex items-center gap-2">
        {state === 'waiting' && <InProgress>Reading facts</InProgress>}
        {toRead && (
          <span className="text-muted" title={toRead.why}>
            {toRead.label}
          </span>
        )}
        {counted && review > 0 && (
          <span className="font-medium text-warning tabular-nums">{review} to review</span>
        )}
        {counted && (
          <span className={`tabular-nums ${count > 0 ? '' : 'text-muted'}`}>
            {count}
            <span className="sm:hidden">{count === 1 ? ' fact' : ' facts'}</span>
          </span>
        )}
      </span>
    </Link>
  )
}
