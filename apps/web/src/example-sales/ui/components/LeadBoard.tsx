/**
 * The pipeline as a board: one column per stage, a card per lead, a count at each column's head,
 * `lost` last and quieter. A lead moves two ways, both through the one `onMove` the page hands in
 * (a `PATCH` of its stage): dragged onto another column (the browser's own drag events, no
 * library), or from the card's "Move" menu, which a keyboard and a touch screen reach.
 */

import { ArrowsRightLeftIcon } from '@heroicons/react/24/outline'
import {
  LEAD_STAGE_LABELS,
  type LeadListItem,
  type LeadStage,
} from '@rocketflare/shared/example-sales/index'
import { type DragEvent, useRef, useState } from 'react'
import { Link } from 'react-router'
import { type BoardColumn, LEAD_DRAG_TYPE, moveTargets } from '../board'
import { OwnerAvatar } from './OwnerAvatar'

export interface LeadBoardProps {
  columns: BoardColumn[]
  onMove: (lead: LeadListItem, stage: LeadStage) => void
  /** False for a reader who may not change leads: no drag, no menu. */
  canMove: boolean
}

export function LeadBoard({ columns, onMove, canMove }: LeadBoardProps) {
  const leadsById = new Map(columns.flatMap(c => c.leads).map(lead => [lead.id, lead]))
  const dropOn = (stage: LeadStage, id: string) => {
    const lead = leadsById.get(id)
    if (lead && lead.stage !== stage) onMove(lead, stage)
  }
  return (
    <div className="grid auto-cols-[minmax(13rem,1fr)] grid-flow-col gap-3 overflow-x-auto pb-2">
      {columns.map(column => (
        <LeadColumn key={column.stage} column={column} canMove={canMove} onDrop={dropOn}>
          {column.leads.map(lead => (
            <LeadBoardCard key={lead.id} lead={lead} canMove={canMove} onMove={onMove} />
          ))}
        </LeadColumn>
      ))}
    </div>
  )
}

function LeadColumn({
  column,
  canMove,
  onDrop,
  children,
}: {
  column: BoardColumn
  canMove: boolean
  onDrop: (stage: LeadStage, id: string) => void
  children: React.ReactNode
}) {
  const [over, setOver] = useState(false)
  const quiet = column.stage === 'lost'
  const titleId = `lead-column-${column.stage}`
  const accepts = (event: DragEvent) =>
    canMove && Array.from(event.dataTransfer.types).includes(LEAD_DRAG_TYPE)
  return (
    <section
      aria-labelledby={titleId}
      data-stage={column.stage}
      className={`flex min-h-48 flex-col rounded-[var(--radius-panel)] border p-2 transition-colors ${
        over
          ? 'border-[color:var(--border-strong)] bg-[var(--surface-active)]'
          : quiet
            ? 'border-dashed border-[color:var(--border-default)]'
            : 'border-[color:var(--border-subtle)] bg-[var(--surface-inset)]'
      }`}
      onDragOver={event => {
        if (!accepts(event)) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'move'
        setOver(true)
      }}
      onDragLeave={event => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false)
      }}
      onDrop={event => {
        setOver(false)
        if (!accepts(event)) return
        event.preventDefault()
        onDrop(column.stage, event.dataTransfer.getData(LEAD_DRAG_TYPE))
      }}
    >
      <h3 id={titleId} className="flex items-center justify-between gap-2 px-1 pb-2 pt-1">
        <span className={`text-sm font-semibold ${quiet ? 'text-muted' : ''}`}>
          {LEAD_STAGE_LABELS[column.stage]}
        </span>
        <span className="text-xs text-muted tabular-nums">
          {column.leads.length}
          <span className="sr-only"> {column.leads.length === 1 ? 'lead' : 'leads'}</span>
        </span>
      </h3>
      {column.leads.length === 0 ? (
        <p className="px-1 py-4 text-xs text-muted">
          {canMove
            ? `No leads here. Drag a card here, or use a card’s Move menu.`
            : 'No leads here.'}
        </p>
      ) : (
        <ul className="flex flex-col gap-2">{children}</ul>
      )}
    </section>
  )
}

function LeadBoardCard({
  lead,
  canMove,
  onMove,
}: {
  lead: LeadListItem
  canMove: boolean
  onMove: (lead: LeadListItem, stage: LeadStage) => void
}) {
  const quiet = lead.stage === 'lost'
  return (
    <li
      draggable={canMove}
      data-lead={lead.id}
      onDragStart={event => {
        event.dataTransfer.setData(LEAD_DRAG_TYPE, lead.id)
        event.dataTransfer.setData('text/plain', lead.name)
        event.dataTransfer.effectAllowed = 'move'
      }}
      className={`rounded-[var(--radius-control)] border border-[color:var(--border-subtle)] bg-[var(--surface-panel)] p-3 transition-colors hover:border-[color:var(--border-strong)] ${
        canMove ? 'cursor-grab active:cursor-grabbing' : ''
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <Link
            to={`/example-sales/${lead.id}`}
            className={`block truncate text-sm font-medium hover:underline ${quiet ? 'text-secondary' : ''}`}
          >
            {lead.name}
          </Link>
          <p className="truncate text-xs text-muted">{lead.company || 'No company'}</p>
        </div>
        {canMove && <MoveMenu lead={lead} onMove={onMove} />}
      </div>
      <div className="mt-3 flex items-center justify-between gap-2">
        <OwnerAvatar owner={lead.owner} />
        {lead.score !== null && (
          <span className="text-xs text-muted tabular-nums" title="Qualify score">
            Score {lead.score}
          </span>
        )}
      </div>
    </li>
  )
}

/** The keyboard's and the touch screen's way to move a card: a menu of the other stages. */
function MoveMenu({
  lead,
  onMove,
}: {
  lead: LeadListItem
  onMove: (lead: LeadListItem, stage: LeadStage) => void
}) {
  const details = useRef<HTMLDetailsElement>(null)
  return (
    <details ref={details} className="dropdown dropdown-end shrink-0">
      <summary
        className="btn btn-ghost btn-xs btn-square pointer-coarse:min-h-11 pointer-coarse:min-w-11"
        aria-label={`Move ${lead.name}`}
        title="Move to…"
      >
        <ArrowsRightLeftIcon className="h-4 w-4" aria-hidden="true" />
      </summary>
      <ul className="dropdown-content menu z-10 mt-1 w-44 rounded-box bg-[var(--surface-raised)] p-1 shadow-[var(--shadow-popover)]">
        <li className="menu-title text-xs text-muted opacity-100">Move to</li>
        {moveTargets(lead.stage).map(stage => (
          <li key={stage}>
            <button
              type="button"
              className="pointer-coarse:min-h-11"
              onClick={() => {
                if (details.current) details.current.open = false
                onMove(lead, stage)
              }}
            >
              {LEAD_STAGE_LABELS[stage]}
            </button>
          </li>
        ))}
      </ul>
    </details>
  )
}
