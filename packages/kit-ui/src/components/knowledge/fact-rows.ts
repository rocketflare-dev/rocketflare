/**
 * The entity page's facts as overview rows: one per key, equal values from several documents
 * folded into one. Pure.
 *
 * Which value leads is the server's rule, read from where it is declared (`leadingFact`);
 * this file adds none.
 */
import {
  type Fact,
  type FactState,
  leadingFact,
} from '@rocketflare/kit-contracts/ai/knowledge-facts'
import { factLabel, factValueLabel, isOpenFact } from './FactParts'

/** Current first: the order a key's facts are listed in. History follows, newest first. */
const CURRENT: readonly FactState[] = ['conflicting', 'unconfirmed', 'accepted']
const HISTORY: readonly FactState[] = ['superseded', 'rejected']

export interface KeyGroup {
  key: string
  current: Fact[]
  history: Fact[]
}

/** Facts grouped by key (keys in first-seen order), each group split into current and history. */
export function groupFactsByKey(facts: readonly Fact[]): KeyGroup[] {
  const groups = new Map<string, KeyGroup>()
  for (const fact of facts) {
    const group = groups.get(fact.key) ?? { key: fact.key, current: [], history: [] }
    if (HISTORY.includes(fact.state)) group.history.push(fact)
    else group.current.push(fact)
    groups.set(fact.key, group)
  }
  const newest = (a: Fact, b: Fact) => b.observedAt.getTime() - a.observedAt.getTime()
  for (const g of groups.values()) {
    g.current.sort((a, b) => CURRENT.indexOf(a.state) - CURRENT.indexOf(b.state) || newest(a, b))
    g.history.sort(newest)
  }
  return [...groups.values()]
}

/** One value of a key, with every fact that says it. */
export interface ValueGroup {
  text: string
  facts: Fact[]
  conflicting: boolean
}

/** The decision a key's value stands on: one that typed it, or chose it over another. */
export interface FactDecided {
  factId: string
  name: string
  /** Null once they have left. */
  userId: string | null
  at: Date
}

export interface FactRow {
  key: string
  label: string
  /** The leading value first; empty when only history is left. */
  values: ValueGroup[]
  history: Fact[]
  /** Why it needs a person, or null for the ordinary row. */
  doubt: 'conflicting' | 'unconfirmed' | null
  /** A person confirmed the leading value. */
  confirmed: boolean
  /** Who set the value, or said that nobody knows it; null when the documents alone say it. */
  setBy: FactDecided | null
  /** How many documents say the current value; a value a person typed is in none. */
  documents: number
  /** The newest document behind it. */
  seen: Date | null
}

const documentsOf = (facts: readonly Fact[]) =>
  new Set(facts.filter(f => f.source.kind !== 'person').map(f => f.source.documentId)).size

/** Typed by a person, or left standing by the decision that set another value aside. */
function decidedOf(lead: Fact | undefined, history: readonly Fact[]): FactDecided | null {
  // With no value left, the last decision is the one that said so.
  const latest = (a: Fact, b: Fact) =>
    (b.decision?.at.getTime() ?? 0) - (a.decision?.at.getTime() ?? 0)
  const fact = lead ?? [...history].sort(latest)[0]
  const decision = fact?.decision
  if (!fact || !decision) return null
  const setAside = history.some(f => f !== fact && f.decision?.id === decision.id)
  if (lead && lead.source.kind !== 'person' && !setAside) return null
  return {
    factId: fact.id,
    name: decision.by?.name ?? 'someone who has left',
    userId: decision.by?.id ?? null,
    at: decision.at,
  }
}

function newestOf(facts: readonly Fact[]): Date | null {
  return facts.reduce<Date | null>(
    (latest, f) => (!latest || f.observedAt > latest ? f.observedAt : latest),
    null
  )
}

/**
 * Facts by the value they give, each value once, in the order given. Two people of one name who
 * disagree are two values.
 */
export function valuesOf(facts: readonly Fact[]): ValueGroup[] {
  const values = new Map<string, ValueGroup>()
  for (const fact of facts) {
    const text = factValueLabel(fact)
    const key = fact.state === 'conflicting' ? `${text}|${fact.valueEntity?.id ?? ''}` : text
    const value = values.get(key) ?? { text, facts: [], conflicting: false }
    value.facts.push(fact)
    value.conflicting ||= fact.state === 'conflicting'
    values.set(key, value)
  }
  return [...values.values()]
}

export function factRow(group: KeyGroup): FactRow {
  const lead = leadingFact(
    group.current.map(fact => ({
      fact,
      observedAt: fact.observedAt,
      sourceKind: fact.source.kind,
      state: fact.state,
      confirmedAt: fact.confirmedAt,
    }))
  )?.fact
  const ordered = valuesOf(group.current).sort(
    (a, b) => Number(lead && b.facts.includes(lead)) - Number(lead && a.facts.includes(lead))
  )
  const states = new Set(group.current.map(f => f.state))
  const any = group.current[0] ?? group.history[0]
  const shown = group.current.length > 0 ? group.current : group.history
  return {
    key: group.key,
    label: any ? factLabel(any) : group.key,
    values: ordered,
    history: group.history,
    doubt: states.has('conflicting')
      ? 'conflicting'
      : states.has('unconfirmed')
        ? 'unconfirmed'
        : null,
    confirmed: ordered[0]?.facts.some(f => f.confirmedAt !== null) ?? false,
    setBy: states.has('conflicting') ? null : decidedOf(lead, group.history),
    documents: documentsOf(shown),
    seen: newestOf(shown),
  }
}

/** The row selected at the start: the first that needs a person, else the first. */
export function firstRow(rows: readonly FactRow[]): string | undefined {
  return (rows.find(r => r.doubt) ?? rows[0])?.key
}

export interface FactsSummary {
  facts: number
  confirmed: number
  needsLook: number
  documents: number
  changed: Date | null
}

/** What the strip over the list counts: keys with a current value, not single readings. */
export function summarise(groups: readonly KeyGroup[], rows: readonly FactRow[]): FactsSummary {
  const current = groups.flatMap(g => g.current)
  const all = [...current, ...groups.flatMap(g => g.history)]
  const held = rows.filter(r => r.values.length > 0)
  return {
    facts: held.length,
    confirmed: held.filter(r => r.confirmed && !r.doubt).length,
    needsLook: current.some(f => isOpenFact(f.state)) ? held.filter(r => r.doubt).length : 0,
    documents: documentsOf(current),
    changed: all.reduce<Date | null>(
      (latest, f) => (!latest || f.updatedAt > latest ? f.updatedAt : latest),
      null
    ),
  }
}
