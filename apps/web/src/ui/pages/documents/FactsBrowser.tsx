/**
 * The Knowledge page's Facts view (`/documents?view=facts`): the kinds of thing the documents talk
 * about and what links them (`KindsMap`), then the chosen kind as a table whose columns are that
 * kind's own facts, so a column can be read down. Each row opens the entity page, which shows what
 * that one is joined to. Counts and links come from the server over VISIBLE facts only
 * (`GET /api/knowledge/map`, `GET /api/knowledge/entities`).
 *
 * The URL is the state: `?ftype=` (the chosen kind), `?fsource=` (repeatable), `?needs=1`, `?fq=`,
 * `?fpage=`, named apart from the other views' params.
 */
import { CheckIcon, CubeIcon, ExclamationTriangleIcon } from '@heroicons/react/24/outline'
import {
  entityPath,
  type KnowledgeEntityList,
  type KnowledgeEntitySummary,
  type KnowledgeFacetValue,
} from '@rocketflare/kit-contracts/ai/knowledge-facts'
import { LINK_ROW, ROW_LINK } from '@rocketflare/kit-ui/components/agents/rowLink'
import {
  factKeyLabel,
  factLabel,
  factValueLabel,
  isOpenFact,
} from '@rocketflare/kit-ui/components/knowledge/FactParts'
import { KindsMap } from '@rocketflare/kit-ui/components/knowledge/KindsMap'
import {
  EmptyState,
  PaginationControls,
  SearchInput,
  SectionPanel,
  SkeletonRows,
} from '@rocketflare/kit-ui/components/shared'
import { formatDate } from '@rocketflare/kit-ui/display/format'
import { useKnowledgeEntities, useKnowledgeMap } from '@rocketflare/kit-ui/hooks/useKnowledge'
import {
  EDGE_TABLE,
  STACK_BODY,
  STACK_CELL,
  STACK_HEAD,
  STACK_HIDE,
  STACK_LEAD,
  STACK_ROW,
  STACK_TABLE,
} from '@rocketflare/kit-ui/styles/stacked-table'
import { Link, useSearchParams } from 'react-router'

/** The URL params this view owns. */
export const FACTS_VIEW_PARAMS = ['ftype', 'fsource', 'needs', 'fq', 'fpage'] as const
/** Of those, what narrows it: "Clear all" leaves the table's kind alone. */
const FILTER_PARAMS = ['fsource', 'needs', 'fq', 'fpage'] as const

const PAGE_SIZE = 25

export function FactsBrowser() {
  const [params, setParams] = useSearchParams()
  const sourceKinds = params.getAll('fsource').filter(Boolean)
  const needsLook = params.get('needs') === '1'
  const q = params.get('fq') ?? ''
  const page = Math.max(1, Number(params.get('fpage') ?? 1) || 1)

  const map = useKnowledgeMap({ sourceKinds, needsLook, q })
  const kinds = (map.data?.types ?? []).filter(t => t.total > 0)
  const asked = params.get('ftype')
  const kind = kinds.find(k => k.type === asked) ?? kinds[0]
  const list = useKnowledgeEntities(
    { page, pageSize: PAGE_SIZE, types: kind ? [kind.type] : [], sourceKinds, needsLook, q },
    kind !== undefined
  )

  const update = (edit: (next: URLSearchParams) => void, keepPage = false) =>
    setParams(
      p => {
        const next = new URLSearchParams(p)
        edit(next)
        if (!keepPage) next.delete('fpage')
        return next
      },
      { replace: true, preventScrollReset: true }
    )
  const put = (name: string, value: string | null, keepPage = false) =>
    update(next => {
      if (value) next.set(name, value)
      else next.delete(name)
    }, keepPage)
  const active = sourceKinds.length + (needsLook ? 1 : 0) + (q ? 1 : 0)
  const clear = () =>
    update(next => {
      for (const name of FILTER_PARAMS) next.delete(name)
    })

  return (
    <div className="space-y-4">
      <aside aria-label="Fact filters" className="flex flex-wrap items-center gap-x-6 gap-y-2.5">
        <div className="flex flex-wrap items-center gap-2 max-sm:w-full">
          <SearchInput
            value={q}
            onChange={value => put('fq', value)}
            placeholder="Find a name"
            aria-label="Find a name"
            size="sm"
            className="w-full sm:w-72"
          />
          <FilterChip
            label="Needs a look"
            checked={needsLook}
            onChange={on => put('needs', on ? '1' : null)}
          />
        </div>
        <FacetGroup
          legend="Source"
          values={withSelected(list.data?.facets.sourceKinds ?? [], sourceKinds)}
          selected={sourceKinds}
          onToggle={(value, on) =>
            update(next => {
              const kept = next.getAll('fsource').filter(v => v !== value)
              next.delete('fsource')
              for (const v of on ? [...kept, value] : kept) next.append('fsource', v)
            })
          }
        />
        {active > 0 && (
          <button
            type="button"
            className="btn btn-ghost btn-sm pointer-coarse:min-h-11"
            onClick={clear}
          >
            Clear all
          </button>
        )}
      </aside>

      {map.isLoading ? (
        <SectionPanel>
          <SkeletonRows rows={8} />
        </SectionPanel>
      ) : map.isError || !map.data ? (
        <SectionPanel>
          <p className="text-sm text-error" role="alert">
            Facts could not be loaded.
          </p>
        </SectionPanel>
      ) : !kind ? (
        <SectionPanel>
          <NothingYet filtered={active > 0} onClear={clear} />
        </SectionPanel>
      ) : (
        <>
          <SectionPanel flush>
            <KindsMap map={map.data} selected={kind.type} onSelect={type => put('ftype', type)} />
          </SectionPanel>
          <SectionPanel flush>
            {list.isError ? (
              <p className="p-5 text-sm text-error" role="alert">
                Facts could not be loaded.
              </p>
            ) : !list.data ? (
              <div className="p-5">
                <SkeletonRows rows={6} />
              </div>
            ) : (
              <>
                <EntityTable list={list.data} label={kind.label} />
                <div className="px-5 pb-5">
                  <PaginationControls
                    pagination={list.data.pagination}
                    onPageChange={next => put('fpage', next > 1 ? String(next) : null, true)}
                    isLoading={list.isFetching}
                  />
                </div>
              </>
            )}
          </SectionPanel>
        </>
      )}
    </div>
  )
}

function NothingYet({ filtered, onClear }: { filtered: boolean; onClear: () => void }) {
  return (
    <EmptyState
      icon={CubeIcon}
      message={filtered ? 'Nothing matches these filters' : 'No facts yet'}
      description={
        filtered
          ? undefined
          : 'Add a document that names something this workspace keeps track of, and what it says shows here.'
      }
      action={
        filtered ? (
          <button type="button" className="btn btn-sm" onClick={onClear}>
            Clear filters
          </button>
        ) : (
          <Link to="/documents" className="btn btn-sm">
            Go to documents
          </Link>
        )
      }
    />
  )
}

/** Narrower screens drop the later columns; the entity page has every fact. */
const COLUMN_FROM = ['', '', 'max-lg:hidden', 'max-xl:hidden', 'max-2xl:hidden']

/** One kind of thing: its commonest facts as columns, in the order the kind declares them. */
function EntityTable({ list, label }: { list: KnowledgeEntityList; label: string }) {
  const common = new Set(
    [...list.columns]
      .sort((a, b) => b.count - a.count)
      .slice(0, COLUMN_FROM.length)
      .map(c => c.key)
  )
  const columns = list.columns.filter(c => common.has(c.key))
  const cellOf = (item: KnowledgeEntitySummary, key: string) =>
    item.keyFacts.find(f => f.key === key)
  const heading = (key: string) => {
    const fact = list.items.map(item => cellOf(item, key)).find(Boolean)
    return fact ? factLabel(fact) : factKeyLabel(key)
  }
  return (
    <div className="overflow-x-auto">
      <table
        className={`data-table [--row-height:2.5rem] ${EDGE_TABLE} ${STACK_TABLE}`}
        aria-label={label}
      >
        <thead className={STACK_HEAD}>
          <tr>
            <th>Name</th>
            {columns.map((c, i) => (
              <th key={c.key} className={COLUMN_FROM[i]}>
                {heading(c.key)}
              </th>
            ))}
            <th className="text-right">Facts</th>
            <th className="max-lg:hidden">Last seen</th>
          </tr>
        </thead>
        <tbody className={STACK_BODY}>
          {list.items.map(item => (
            <tr
              key={`${item.entity.kind}:${item.entity.id}`}
              className={`${LINK_ROW} ${STACK_ROW}`}
            >
              <td className={`py-1.5! sm:min-w-[14rem] ${STACK_LEAD}`}>
                <span className="flex items-center gap-2">
                  <Link
                    to={entityPath(item.entity.type, item.entity.id)}
                    className={`link link-hover font-medium ${ROW_LINK}`}
                  >
                    {item.entity.name}
                  </Link>
                  {item.needsLook > 0 && (
                    <span className="status-badge shrink-0" data-status="awaiting-review">
                      {item.needsLook} to check
                    </span>
                  )}
                </span>
              </td>
              {columns.map((c, i) => {
                const fact = cellOf(item, c.key)
                return (
                  <td
                    key={c.key}
                    className={`max-w-56 ${fact ? STACK_CELL : STACK_HIDE} ${COLUMN_FROM[i]}`}
                  >
                    {fact ? (
                      <span className="flex min-w-0 items-center gap-1.5 max-sm:text-sm">
                        <span className="shrink-0 text-muted sm:hidden">{factLabel(fact)}</span>
                        <span className="truncate" title={factValueLabel(fact)}>
                          {factValueLabel(fact)}
                        </span>
                        {isOpenFact(fact.state) && (
                          <>
                            <ExclamationTriangleIcon
                              className="h-4 w-4 shrink-0 text-warning"
                              aria-hidden="true"
                            />
                            <span className="sr-only">Needs a look</span>
                          </>
                        )}
                      </span>
                    ) : (
                      <span className="text-muted">—</span>
                    )}
                  </td>
                )
              })}
              <td className={`text-right text-secondary tabular-nums ${STACK_HIDE}`}>
                {item.facts}
              </td>
              <td className={`whitespace-nowrap text-secondary max-lg:hidden ${STACK_HIDE}`}>
                {formatDate(item.lastObservedAt)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** The facet's values, plus any value the URL holds that it no longer lists (so it can be cleared). */
function withSelected(values: KnowledgeFacetValue[], selected: string[]): KnowledgeFacetValue[] {
  const missing = selected
    .filter(v => !values.some(f => f.value === v))
    .map(v => ({ value: v, label: v, count: 0 }))
  return [...values, ...missing]
}

/** One facet as a line of chips, left out while there is nothing to choose between. */
function FacetGroup({
  legend,
  values,
  selected,
  onToggle,
}: {
  legend: string
  values: KnowledgeFacetValue[]
  selected: string[]
  onToggle: (value: string, on: boolean) => void
}) {
  if (values.length < 2 && selected.length === 0) return null
  return (
    <fieldset className="flex min-w-0 items-center gap-x-3">
      <legend className="sr-only">{legend}</legend>
      <span className="w-12 shrink-0 text-sm text-secondary sm:w-auto" aria-hidden="true">
        {legend}
      </span>
      <div className="-m-1 flex min-w-0 gap-2 p-1 max-sm:overflow-x-auto max-sm:[scrollbar-width:none] sm:flex-wrap">
        {values.map(v => (
          <FilterChip
            key={v.value}
            label={v.label}
            count={v.count}
            checked={selected.includes(v.value)}
            onChange={on => onToggle(v.value, on)}
          />
        ))}
      </div>
    </fieldset>
  )
}

/** A filter that is on or off: a real checkbox drawn as a chip. */
function FilterChip({
  label,
  count,
  checked,
  onChange,
}: {
  label: string
  count?: number
  checked: boolean
  onChange: (on: boolean) => void
}) {
  return (
    <label
      className={`btn btn-sm shrink-0 gap-1.5 font-normal pointer-coarse:min-h-11 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--focus-ring)] ${
        checked
          ? 'border-primary bg-[var(--tone-primary-surface)] text-primary'
          : 'btn-ghost border-[color:var(--border-control)]'
      }`}
    >
      <input
        type="checkbox"
        className="sr-only"
        checked={checked}
        onChange={e => onChange(e.target.checked)}
      />
      {checked && <CheckIcon className="w-3.5 h-3.5" aria-hidden="true" />}
      {label}
      {count !== undefined && <span className="tabular-nums opacity-80">{count}</span>}
    </label>
  )
}
