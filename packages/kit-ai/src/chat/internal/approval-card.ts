/**
 * The card a gated tool writes for the person (`Tool.approvalCard`): asked for when the call is
 * made, held to the contract's bounds, and asked for again when they approve, where any difference
 * means nothing runs.
 *
 * Its text is the tool's own, so it is not redacted: a marker in place of a long name is what made a
 * person approve something they could not read. It reaches the person who asked and the ask's row
 * (which holds the call's input already), never the model, a log, the audit record or a trace.
 */
import {
  APPROVAL_CARD_LIMITS,
  type ApprovalCard,
  approvalCardSchema,
  cardLength,
  type ShownApprovalCard,
  shownApprovalCardSchema,
} from '@rocketflare/kit-contracts/ai/internal/approval-card'
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import { hashToken } from '@rocketflare/kit-core/crypto/internal/hash'
import { stableStringify } from '@rocketflare/kit-core/crypto/internal/stable-stringify'
import { pgErrorCode } from '@rocketflare/kit-core/db/client'
import { QUERY_CANCELED, READ_ONLY_VIOLATION } from '@rocketflare/kit-core/db/internal/read-only'
import { ApiError, BadRequestError } from '@rocketflare/kit-core/http/errors'
import type { ApprovalCardState, Tool } from '../../tool-loop/agent-loop'

/** A value as `jsonb` holds it: what is stored, compared, shown and run are one value. */
export function asStoredJson(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value ?? null)) ?? null
}

/** `sha256:<hex>` over the canonical JSON: equal values, equal digests. */
export async function jsonDigest(value: unknown): Promise<string> {
  return `sha256:${await hashToken(stableStringify(asStoredJson(value)))}`
}

/** A card as it is shown, and the digest of what it was made from. */
export interface MadeCard {
  card: ShownApprovalCard
  /** The state its tool attached, as JSON; undefined where it attached none. */
  state?: ApprovalCardState
  /** Of that state and of the card as the tool wrote it: two cards may look the same once drawn. */
  stateDigest: string
}

/** Scripts whose letters a joiner between them shapes, so it is part of the word. */
const JOINED =
  '\\p{scx=Arab}\\p{scx=Syrc}\\p{scx=Mong}\\p{scx=Nkoo}\\p{scx=Deva}\\p{scx=Beng}\\p{scx=Guru}\\p{scx=Gujr}\\p{scx=Orya}\\p{scx=Taml}\\p{scx=Telu}\\p{scx=Knda}\\p{scx=Mlym}\\p{scx=Sinh}\\p{scx=Khmr}\\p{scx=Mymr}\\p{scx=Tibt}'

/** Emoji whole, with the selectors, joiners and tags they are written with, and one joiner in a word. */
const WRITING = [
  // England, Scotland and Wales: the only flags spelled with tag characters.
  '\\u{1F3F4}\\u{E0067}\\u{E0062}(?:\\u{E0065}\\u{E006E}\\u{E0067}|\\u{E0073}\\u{E0063}\\u{E0074}|\\u{E0077}\\u{E006C}\\u{E0073})\\u{E007F}',
  '[0-9#*]\\uFE0F?\\u20E3',
  '\\p{ExtPict}\\p{EMod}?[\\uFE0E\\uFE0F]?(?:\\u200D\\p{ExtPict}\\p{EMod}?\\uFE0F?){0,7}',
  `(?<=[${JOINED}])[\\u200C\\u200D](?=[${JOINED}])`,
].join('|')

/**
 * Shows as nothing, or changes how what is around it reads: controls, bidi marks and overrides,
 * whatever Unicode says to ignore (zero-width, tags, variation selectors, fillers), the blank braille
 * cell and note, half a surrogate pair.
 */
const HIDDEN = '(?:(?!\\n)[\\p{Cc}\\p{Cf}\\p{Cs}\\p{DI}\\u2800\\u{1D159}])+'
/** Marks past the fourth on one letter, which pile up over the lines around it. */
const PILED = '(?<=\\p{M}{4})\\p{M}+'
const WRITING_OR_HIDDEN = new RegExp(`(${WRITING})|${HIDDEN}|${PILED}`, 'gu')

const FSI = '\u2068'
const PDI = '\u2069'

/**
 * `text` cut at the isolates it may keep: a first-strong isolate closed on its own line, around
 * something that shows. They stop a name in another writing direction from turning round what
 * follows it. Any other one, the isolates that force a direction among them, is left to be marked.
 */
function atIsolates(text: string): string[] {
  const kept = new Set<number>()
  let open: number[] = []
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (char === '\n') open = []
    else if (char === FSI) open.push(i)
    else if (char === PDI) {
      const from = open.pop()
      if (from !== undefined && /[^\s\u2066-\u2069]/.test(text.slice(from, i)))
        kept.add(from).add(i)
    }
  }
  const parts: string[] = []
  let at = 0
  for (const i of [...kept].sort((a, b) => a - b)) {
    parts.push(text.slice(at, i), text[i] as string)
    at = i + 1
  }
  return [...parts, text.slice(at)]
}

/**
 * `name` for the middle of a sentence on a card (its title, a label, a warning, how to undo it): set
 * apart, so one written right to left cannot turn round the words and numbers after it, and one
 * that would break out of it cannot. Pure.
 */
export function isolateName(name: string): string {
  const inside = name.replace(/\s+/g, ' ').replace(/[\u202a-\u202e\u2066-\u2069]/g, '\ufffd')
  return inside.trim() ? `${FSI}${inside}${PDI}` : inside
}

/**
 * `value` as it can be drawn with nothing hidden and nothing pushed out of sight, and whether that
 * changed more than the kind of a space or a line break. What is replaced leaves a mark where it
 * stood: `U+FFFD`, or how many characters, spaces or empty lines there were. Pure.
 */
export function plainText(value: string): { text: string; altered: boolean } {
  let altered = false
  const mark = (text: string) => {
    altered = true
    return text
  }
  const seen = (part: string) =>
    part.replace(WRITING_OR_HIDDEN, (found: string, writing?: string) => {
      if (writing !== undefined) return found
      const count = [...found].length
      return mark(count > 3 ? `\ufffd[${count} hidden characters]` : '\ufffd'.repeat(count))
    })
  const spaced = value.replace(/\r\n?|[\v\f\u0085\u2028\u2029]/g, '\n').replace(/[\t\p{Zs}]/gu, ' ')
  // The isolates that stay are every second part.
  const text = atIsolates(spaced)
    .map((part, i) => (i % 2 ? part : seen(part)))
    .join('')
    .replace(/ {9,}/g, found => mark(` [${found.length} spaces] `))
    .replace(/\n(?: *\n){2,}/g, found => mark(`\n[${found.split('\n').length - 2} empty lines]\n`))
  return { text, altered }
}

/** What a tool wrote, each text made plain; one on a line of its own holds no break. */
function shown(card: ApprovalCard): ShownApprovalCard {
  let altered = false
  const many = (value: string) => {
    const plain = plainText(value)
    altered ||= plain.altered
    return plain.text
  }
  const one = (value: string) => many(value.replace(/\s+/g, ' '))
  const { title, rows, warnings, undo, confirmLabel } = card
  const made: ShownApprovalCard = {
    title: one(title),
    ...(rows && {
      rows: rows.map(row =>
        'value' in row
          ? {
              label: one(row.label),
              value: typeof row.value === 'string' ? many(row.value) : row.value.map(many),
            }
          : {
              label: one(row.label),
              before: row.before === null ? null : many(row.before),
              after: row.after === null ? null : many(row.after),
            }
      ),
    }),
    ...(warnings && { warnings: warnings.map(many) }),
    undo: undo === false ? false : many(undo),
    ...(confirmLabel !== undefined && { confirmLabel: one(confirmLabel) }),
  }
  return altered ? { ...made, altered } : made
}

/** Is there more in `value` than a card holds, wherever it stands? Pure. */
function tooMuch(value: unknown): boolean {
  if (typeof value === 'string') return value.length > APPROVAL_CARD_LIMITS.text
  if (!value || typeof value !== 'object') return false
  const parts = Object.values(value)
  return parts.length > APPROVAL_CARD_LIMITS.entries || parts.some(tooMuch)
}

/** What a card draws on one line, each with a limit of its own. */
const ONE_LINE = new Set(['title', 'label', 'confirmLabel'])

/** How deep a state may go: a loop in one ends here. */
const STATE_DEPTH = 32

/**
 * Where `state` holds something JSON would drop or blur, so two different ones would compare equal;
 * null when it is plain. Pure.
 */
export function notPlain(value: unknown, at = 'state', depth = 0): string | null {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return null
  if (typeof value === 'number') return Number.isFinite(value) ? null : at
  if (typeof value !== 'object' || depth > STATE_DEPTH) return at
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? at : null
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const found = notPlain(value[i], `${at}[${i}]`, depth + 1)
      if (found) return found
    }
    return null
  }
  const proto = Object.getPrototypeOf(value)
  if (proto !== null && Object.getPrototypeOf(proto) !== null) return at
  if (Object.getOwnPropertySymbols(value).length > 0) return at
  for (const [key, part] of Object.entries(value)) {
    // A key with no value is no key, there and here.
    const found = part === undefined ? null : notPlain(part, `${at}.${key}`, depth + 1)
    if (found) return found
  }
  return null
}

/** How long a card may take: its person is waiting for the reply, or for Approve. */
export const APPROVAL_CARD_MS = 10_000

class CardTooSlowError extends BadRequestError {
  constructor() {
    super('Working out what this would do took too long. Try again later.')
  }
}

/** Did making the card end for its time: the kit's own limit, or a query's under it? */
export function cardTookTooLong(err: unknown): boolean {
  return err instanceof CardTooSlowError || pgErrorCode(err) === QUERY_CANCELED
}

/** `work`, or a refusal once `ms` have passed or `signal` aborts; what it started is left to end. */
async function inTime<T>(
  work: Promise<T>,
  { signal, ms = APPROVAL_CARD_MS }: { signal?: AbortSignal; ms?: number }
): Promise<T> {
  let stop = () => {}
  const late = new Promise<never>((_, reject) => {
    const cancelled = () => reject(new BadRequestError('The chat was stopped.'))
    const timer = setTimeout(() => reject(new CardTooSlowError()), ms)
    signal?.addEventListener('abort', cancelled)
    if (signal?.aborted) cancelled()
    stop = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', cancelled)
    }
  })
  try {
    return await Promise.race([work, late])
  } finally {
    stop()
  }
}

/**
 * The card `tool` makes of a parsed input, or null when it writes none. Throws what the tool throws,
 * and an error whose message is for the log alone where the tool wrote no card or state at all.
 */
export async function makeApprovalCard(
  tool: Tool,
  input: unknown,
  limits: { signal?: AbortSignal; ms?: number } = {}
): Promise<MadeCard | null> {
  if (!tool.approvalCard) return null
  const written = await inTime(Promise.resolve(tool.approvalCard(input)), limits)
  const { state, ...rest } = written
  const parsed = approvalCardSchema.safeParse(rest)
  const card = parsed.success ? shownApprovalCardSchema.safeParse(shown(parsed.data)) : parsed
  if (!card.success || cardLength(card.data) > APPROVAL_CARD_LIMITS.total) {
    const issues = card.error?.issues ?? []
    const long = issues.find(i => i.code === 'too_big' && ONE_LINE.has(String(i.path.at(-1))))
    if (long) {
      throw new BadRequestError(
        `The approval card of ${tool.name} has a ${String(long.path.at(-1))} that is too long to show. A shorter name in it may help; doing less at once does not.`
      )
    }
    if (tooMuch(rest) || issues.every(issue => issue.code === 'too_big')) {
      throw new BadRequestError(
        `This is more than one approval card can show the person (${APPROVAL_CARD_LIMITS.total} characters, ${APPROVAL_CARD_LIMITS.rows} rows). Do it in smaller steps.`
      )
    }
    throw new Error(`The approval card of ${tool.name} is not one: ${card.error?.message}`)
  }
  const odd = state === undefined ? null : notPlain(state)
  if (odd) {
    throw new Error(`The approval card of ${tool.name}: ${odd} is not plain JSON or a date`)
  }
  const made = { card: asStoredJson(card.data) as ShownApprovalCard }
  if (state === undefined) return { ...made, stateDigest: await jsonDigest({ card: rest }) }
  // A copy: what the tool does to its own object afterwards is not what was matched.
  const kept = asStoredJson(state) as ApprovalCardState
  return { ...made, state: kept, stateDigest: await jsonDigest({ card: rest, state: kept }) }
}

/**
 * Is `now`, worked out in the handler, the state the person approved (`ToolCallInfo.approvedState`)?
 * As JSON, whatever the order of its keys, a date being its ISO string. False where nothing was
 * approved, and for a state no card could hold. Pure.
 */
export function sameApprovalState(
  approved: ApprovalCardState | undefined,
  now: ApprovalCardState
): boolean {
  // `undefined`, on either side, is not plain.
  if (notPlain(approved) || notPlain(now)) return false
  return stableStringify(asStoredJson(approved)) === stableStringify(asStoredJson(now))
}

/** Would the person read the same card today, over the same state? Pure. */
export function sameCard(
  shown: { card: unknown; cardState: string | null },
  now: MadeCard | null
): boolean {
  if (!now || !shown.card) return !now && !shown.card
  return (
    stableStringify(shown.card) === stableStringify(now.card) && shown.cardState === now.stateDigest
  )
}

/**
 * Why no card could be made, for the model and the person: the words of an `ApiError`, which are
 * written to be read, and of nothing else (any other error may name a query, a host or a value).
 */
export function cardRefusal(tool: Pick<Tool, 'name'>, err: unknown): string {
  if (cardTookTooLong(err)) return new CardTooSlowError().message
  const code = pgErrorCode(err)
  if (
    code === READ_ONLY_VIOLATION ||
    (err instanceof ApiError && err.code === ERROR_CODES.readOnlyConnection)
  ) {
    return `${tool.name} could not say what it would do: working that out may only read, and it tried to change something.`
  }
  if (code === undefined && err instanceof ApiError && err.message) return err.message
  return `${tool.name} could not work out what it would do.`
}
