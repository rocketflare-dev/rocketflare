/**
 * The palette behind the top bar's search box: one field over a list, driven by the keyboard. Pages
 * and commands show at once, without a request (`destinations.ts`); everything found by name comes
 * under them once the typing pauses, so a row on screen never moves.
 *
 * "See all results" and "Ask in chat" sit below the scrolling list, where nothing pushes them. The
 * field is an ARIA combobox: focus stays in it and `aria-activedescendant` names the row Enter opens.
 */
import {
  ChatBubbleLeftRightIcon,
  ClockIcon,
  MagnifyingGlassIcon,
} from '@heroicons/react/24/outline'
import {
  type ComponentType,
  type KeyboardEvent,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useNavigate } from 'react-router'
import { useAuth } from '../../hooks/useAuth'
import { useDebounce } from '../../hooks/useDebounce'
import { SEARCH_MIN_QUERY, useSearchNames } from '../../hooks/useSearchEverything'
import { modalClosed, modalOpened } from '../shared/modal-stack'
import { type Destination, rankDestinations } from './destinations'
import { readRecentSearches, rememberSearch } from './recent-searches'
import {
  askInChatPath,
  findNote,
  kindIcon,
  listWords,
  Marked,
  searchPagePath,
} from './search-parts'
import { useDestinations } from './useDestinations'

const TYPING_PAUSE_MS = 250
const GO_TO_MAX = 5
const PER_KIND = 4

interface Option {
  key: string
  icon: ComponentType<{ className?: string }>
  title: string
  detail?: string | null
  note?: string | null
  /** Where Enter goes; a recent search has `words` for the field instead. */
  to?: string
  words?: string
}

interface Section {
  key: string
  label: string
  options: Option[]
}

export default function SearchPalette({ onClose }: { onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const id = useId()
  const navigate = useNavigate()
  const { user, tenant } = useAuth()
  const { pages, commands, mayAsk } = useDestinations()

  const [text, setText] = useState('')
  // The row the person moved to; until they do, it is the first.
  const [moved, setMoved] = useState<string | null>(null)
  const query = text.trim()
  const recent = useMemo(
    () => (tenant && user ? readRecentSearches(tenant.id, user.id) : []),
    [tenant, user]
  )

  const asked = useDebounce(query, TYPING_PAUSE_MS)
  const asks = Boolean(tenant) && query.length >= SEARCH_MIN_QUERY
  const names = useSearchNames({ q: asked, limit: PER_KIND, enabled: asks, keepPrevious: true })
  const found = asks ? names.data : undefined

  const goTo = (list: readonly Destination[]): Section[] =>
    list.length === 0
      ? []
      : [
          {
            key: 'go',
            label: 'Go to',
            options: list.map(d => ({
              key: `go ${d.id}`,
              icon: kindIcon('page'),
              title: d.label,
              note: d.detail ?? null,
              to: d.to,
            })),
          },
        ]
  const sections: Section[] = query
    ? [
        ...goTo(rankDestinations(query, [...pages, ...commands], GO_TO_MAX)),
        ...(found?.groups ?? []).map(group => ({
          key: group.kind,
          label: group.label,
          options: group.items.map(item => ({
            key: `${group.kind} ${item.id}`,
            icon: kindIcon(group.kind),
            title: item.title,
            detail: item.detail,
            note: findNote(group.kind, item),
            to: item.href,
          })),
        })),
      ]
    : [
        ...(recent.length > 0
          ? [
              {
                key: 'recent',
                label: 'Recent searches',
                options: recent.map(words => ({
                  key: `recent ${words}`,
                  icon: ClockIcon,
                  title: words,
                  words,
                })),
              },
            ]
          : []),
        ...goTo([...pages.slice(0, GO_TO_MAX), ...commands]),
      ]
  const last: Option[] = query
    ? [
        {
          key: 'all',
          icon: MagnifyingGlassIcon,
          title: `See all results for “${query}”`,
          to: searchPagePath(query),
        },
        ...(mayAsk
          ? [
              {
                key: 'ask',
                icon: ChatBubbleLeftRightIcon,
                title: `Ask “${query}” in chat`,
                to: askInChatPath(query),
              },
            ]
          : []),
      ]
    : []

  const options = [...sections.flatMap(s => s.options), ...last]
  const at = Math.max(
    0,
    options.findIndex(o => o.key === moved)
  )
  const current = options[at]
  const optionId = (index: number) => `${id}-option-${index}`

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (typeof dialog.showModal === 'function') dialog.showModal()
    else dialog.setAttribute('open', '')
    modalOpened(dialog)
    inputRef.current?.focus()
    return () => modalClosed(dialog)
  }, [])

  const move = (index: number) => {
    const next = options[(index + options.length) % options.length]
    if (!next) return
    setMoved(next.key)
    document.getElementById(optionId(options.indexOf(next)))?.scrollIntoView?.({ block: 'nearest' })
  }

  const choose = (option: Option) => {
    if (option.words !== undefined) {
      setText(option.words)
      setMoved(null)
      inputRef.current?.focus()
      return
    }
    if (tenant && user) rememberSearch(tenant.id, user.id, query)
    onClose()
    if (option.to) navigate(option.to)
  }

  const onKeyDown = (e: KeyboardEvent) => {
    // Enter and the arrows belong to an input method while it is composing a word.
    if (e.nativeEvent.isComposing) return
    if (e.key === 'Escape') {
      e.preventDefault()
      onClose()
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      move(at + 1)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      move(at - 1)
    } else if (e.key === 'Enter' && e.target === inputRef.current && current) {
      e.preventDefault()
      choose(current)
    }
  }

  const row = (option: Option) => {
    const index = options.indexOf(option)
    const Icon = option.icon
    return (
      <div
        key={option.key}
        id={optionId(index)}
        role="option"
        tabIndex={-1}
        aria-selected={index === at}
        // The field keeps the focus.
        onMouseDown={e => e.preventDefault()}
        onMouseMove={() => index !== at && setMoved(option.key)}
        onClick={() => choose(option)}
        className={`flex cursor-pointer items-center gap-3 rounded-[var(--radius-control)] px-2.5 py-1.5 max-sm:min-h-12 pointer-coarse:min-h-11 ${index === at ? 'bg-[color:var(--surface-active)]' : ''}`}
      >
        <Icon className="w-4 h-4 shrink-0 text-muted" aria-hidden="true" />
        <span className="min-w-0 flex-1 text-sm">
          <span className="block truncate">
            {option.words === undefined && option.to && !last.includes(option) ? (
              <Marked text={option.title} query={query} />
            ) : (
              option.title
            )}
          </span>
          {option.detail && (
            <span className="block truncate text-xs text-secondary">
              <Marked text={option.detail} query={query} />
            </span>
          )}
        </span>
        {option.note && <span className="shrink-0 text-xs text-muted">{option.note}</span>}
      </div>
    )
  }

  const waiting = asks && (query !== asked || names.isFetching)
  const silent = found?.unanswered ?? []
  const problem =
    asks && names.isError
      ? 'Names could not be searched.'
      : silent.length > 0
        ? `${listWords(silent)} did not answer.`
        : null
  const count = options.length - last.length
  const listId = `${id}-list`

  return (
    <dialog
      ref={dialogRef}
      className="modal modal-top"
      aria-label="Search"
      onCancel={e => {
        e.preventDefault()
        onClose()
      }}
      onClose={onClose}
      onKeyDown={onKeyDown}
    >
      <div
        className={`modal-box popover-surface mx-auto flex w-full max-w-[680px] flex-col overflow-hidden p-0 max-sm:h-dvh max-sm:max-h-none max-sm:rounded-none max-sm:border-0 sm:mt-[9vh] sm:max-h-[76vh] sm:w-[calc(100vw-1.5rem)] sm:rounded-[var(--radius-panel)] ${query ? 'sm:h-[640px]' : ''}`}
      >
        <div className="flex h-13 shrink-0 items-center gap-2.5 border-b border-[color:var(--border-default)] px-4 max-sm:h-14 max-sm:pr-1">
          <MagnifyingGlassIcon className="w-5 h-5 shrink-0 text-muted" aria-hidden="true" />
          {/* ui-allow hand-built-search: the palette's combobox over its own list, not a list filter */}
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-label="Search or ask"
            aria-expanded={options.length > 0}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={current ? optionId(at) : undefined}
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="go"
            placeholder="Search or ask"
            className="min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted"
            value={text}
            onChange={e => {
              setText(e.target.value)
              setMoved(null)
            }}
          />
          {waiting && (
            <span className="loading loading-spinner loading-xs text-muted" aria-hidden="true" />
          )}
          <kbd className="kbd kbd-sm max-sm:hidden">Esc</kbd>
          <button
            type="button"
            className="btn btn-ghost min-h-11 px-3 text-sm sm:hidden"
            onClick={onClose}
          >
            Close
          </button>
        </div>
        <div
          id={listId}
          role="listbox"
          aria-label="Results"
          className="flex min-h-0 flex-1 flex-col"
        >
          <div
            role="presentation"
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5"
          >
            {sections.map(section => (
              <div key={section.key} role="group" aria-labelledby={`${id}-${section.key}`}>
                <div
                  id={`${id}-${section.key}`}
                  className="px-2.5 pt-2 pb-1 text-xs font-semibold text-muted"
                >
                  {section.label}
                </div>
                {section.options.map(row)}
              </div>
            ))}
            {asks && count === 0 && !waiting && !problem && (
              <p className="px-2.5 py-6 text-center text-sm text-muted">
                Nothing is called “{query}”.
              </p>
            )}
          </div>
          {last.length > 0 && (
            <div
              role="presentation"
              className="shrink-0 border-t border-[color:var(--border-subtle)] p-1.5"
            >
              {last.map(row)}
            </div>
          )}
        </div>
        <div
          className={`flex shrink-0 items-center gap-4 border-t border-[color:var(--border-default)] px-4 py-2 text-xs text-muted ${problem ? '' : 'max-sm:hidden'}`}
        >
          <span className="max-sm:hidden">↑↓ to move</span>
          <span className="max-sm:hidden">↵ to open</span>
          <span role="status" className="ml-auto truncate">
            {problem}
            <span className="sr-only">
              {query && !waiting && ` ${count} ${count === 1 ? 'result' : 'results'}`}
            </span>
          </span>
        </div>
      </div>
      <div className="modal-backdrop">
        <button type="button" tabIndex={-1} aria-label="Close search" onClick={onClose} />
      </div>
    </dialog>
  )
}
