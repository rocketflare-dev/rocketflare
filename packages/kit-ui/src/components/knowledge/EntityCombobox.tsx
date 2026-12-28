/**
 * The field for a fact that names somebody or something we keep facts about: type to find one, or
 * add the name when it is not there. Adding asks for nothing more; the server makes the entity.
 *
 * The menu is a native popover, placed under the field: its two homes, the fact's pane and the kit's
 * side panel, both scroll and would cut off anything that is not in the top layer. It opens once
 * something is typed. Keyboard as an ARIA combobox: arrows, Enter, Escape.
 */
import { PlusIcon } from '@heroicons/react/24/outline'
import type { Fact } from '@rocketflare/kit-contracts/ai/knowledge-facts'
import { type KeyboardEvent, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { useDebounce } from '../../hooks/useDebounce'
import { useKnowledgeEntities } from '../../hooks/useKnowledge'
import { factValueLabel } from './FactParts'

/** Who the name means: one we know, or one to add. */
export type EntityChoice = NonNullable<Fact['valueEntity']> | 'new'

export function EntityCombobox({
  entityType,
  label,
  value,
  onChange,
}: {
  entityType: string
  label: string
  value: string
  /** The name, and null while it is only typed: half a name must not become an entity. */
  onChange: (name: string, choice: EntityChoice | null) => void
}) {
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const [typing, setTyping] = useState(false)
  const name = value.trim()
  const q = useDebounce(typing ? name : '', 250)
  const found = useKnowledgeEntities({ types: [entityType], q, pageSize: 6 }, typing && q !== '')
  useEffect(() => {
    input.current?.focus()
    input.current?.select()
  }, [])

  const items = (typing && found.data?.items) || []
  const settled = !found.isFetching && q === name
  const known = items.map(({ entity, keyFacts }) => ({
    key: entity.id,
    name: entity.name,
    // Only to tell two of one name apart.
    note:
      keyFacts[0] && items.some(i => i.entity !== entity && i.entity.name === entity.name)
        ? factValueLabel(keyFacts[0])
        : '',
    choice: { kind: entity.kind, type: entity.type, id: entity.id } as EntityChoice,
  }))
  const same = known.filter(row => row.name.toLowerCase() === name.toLowerCase())
  const rows = [
    ...known,
    ...(typing && name && settled && same.length === 0
      ? [{ key: 'add', name, note: '', choice: 'new' as EntityChoice }]
      : []),
  ]
  const shown = open && rows.length > 0
  const menu = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const box = menu.current
    if (!shown || !box) return
    const place = () => {
      const field = input.current?.getBoundingClientRect()
      if (!field) return
      const below = window.innerHeight - field.bottom
      const above = below < box.offsetHeight + 8 && field.top > below
      box.style.width = `${field.width}px`
      box.style.left = `${field.left}px`
      box.style.top = `${above ? field.top - box.offsetHeight - 6 : field.bottom + 6}px`
    }
    // Set here, not in the markup: a browser without popovers would keep the menu hidden.
    if (typeof box.showPopover === 'function') {
      box.popover = 'manual'
      box.showPopover()
    }
    place()
    const resized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place)
    resized?.observe(box)
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => {
      resized?.disconnect()
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
    }
  }, [shown])
  const rowId = (index: number) => `${id}-${index}`

  // The whole of one known name, typed out, needs no picking.
  const exact = typing && settled && same.length === 1 ? same[0] : undefined
  useEffect(() => {
    if (!exact) return
    onChange(exact.name, exact.choice)
    setTyping(false)
  }, [exact, onChange])

  const close = () => {
    setOpen(false)
    setActive(-1)
  }
  const pick = (index: number) => {
    const row = rows[index]
    if (!row) return
    onChange(row.name, row.choice)
    setTyping(false)
    close()
  }
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      setOpen(true)
      const step = e.key === 'ArrowDown' ? 1 : -1
      if (rows.length > 0)
        setActive(at =>
          at < 0 && step < 0 ? rows.length - 1 : (at + step + rows.length) % rows.length
        )
    } else if (e.key === 'Enter' && shown && active >= 0) {
      e.preventDefault()
      pick(active)
    } else if (e.key === 'Escape' && shown) {
      // The list's, not the panel's around it.
      e.preventDefault()
      e.stopPropagation()
      close()
    }
  }

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: closes the list when focus leaves both parts
    <div
      onBlur={e => {
        if (!e.currentTarget.contains(e.relatedTarget)) close()
      }}
    >
      <input
        ref={input}
        type="text"
        role="combobox"
        aria-label={label}
        aria-expanded={shown}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={shown && active >= 0 ? rowId(active) : undefined}
        className="input input-sm w-full pointer-coarse:min-h-11"
        value={value}
        maxLength={200}
        autoComplete="off"
        onKeyDown={onKeyDown}
        onChange={e => {
          onChange(e.target.value, null)
          setTyping(true)
          setOpen(true)
          setActive(-1)
        }}
      />
      {shown && (
        <div
          id={`${id}-list`}
          role="listbox"
          aria-label="Names"
          ref={menu}
          className="popover-surface fixed inset-auto m-0 max-h-96 overflow-y-auto p-1 text-base-content"
        >
          {rows.map((row, i) => (
            <div
              key={row.key}
              id={rowId(i)}
              role="option"
              tabIndex={-1}
              aria-selected={i === active}
              className={`flex cursor-pointer items-center gap-2 rounded-[var(--radius-control)] px-2.5 py-1.5 text-sm pointer-coarse:min-h-11 ${
                i === active ? 'bg-[var(--surface-active)]' : 'hover:bg-[var(--surface-hover)]'
              }`}
              onPointerDown={e => e.preventDefault()}
              onClick={() => pick(i)}
            >
              {row.choice !== 'new' ? (
                <>
                  <span className="truncate">{row.name}</span>
                  <span className="ml-auto truncate text-xs text-muted">{row.note}</span>
                </>
              ) : (
                <>
                  <PlusIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">Add “{row.name}”</span>
                </>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
