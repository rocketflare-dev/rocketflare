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
} from '@rocketflare/kit-contracts/ai/internal/approval-card'
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import { hashToken } from '@rocketflare/kit-core/crypto/internal/hash'
import { stableStringify } from '@rocketflare/kit-core/crypto/internal/stable-stringify'
import { pgErrorCode } from '@rocketflare/kit-core/db/client'
import { READ_ONLY_VIOLATION } from '@rocketflare/kit-core/db/internal/read-only'
import { ApiError, BadRequestError } from '@rocketflare/kit-core/http/errors'
import type { Tool } from '../../tool-loop/agent-loop'

/** A value as `jsonb` holds it: what is stored, compared, shown and run are one value. */
export function asStoredJson(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value ?? null)) ?? null
}

/** `sha256:<hex>` over the canonical JSON: equal values, equal digests. */
export async function jsonDigest(value: unknown): Promise<string> {
  return `sha256:${await hashToken(stableStringify(asStoredJson(value)))}`
}

/** A card as it is shown, and the digest of the state its tool attached. */
export interface MadeCard {
  card: ApprovalCard
  stateDigest: string | null
}

/**
 * Characters that show as nothing, or change how what is around them reads: controls, bidi marks and
 * overrides, zero-width and tag characters, blank letters, half a surrogate pair. A joiner stays
 * between two letters that are not ASCII, where scripts and emoji need it.
 */
const UNSEEN =
  /(?![\n\u200c\u200d])[\p{Cc}\p{Cf}\p{Cs}\u115f\u1160\u2800\u3164\uffa0]|(?<=^|[\0-\x7f])[\u200c\u200d]|[\u200c\u200d](?=$|[\0-\x7f])/gu

/** `value` with each such character made visible, and every line break a plain one. Pure. */
export function plainText(value: string): string {
  return value
    .replace(/\r\n?|[\u0085\u2028\u2029]/g, '\n')
    .replace(/\t/g, ' ')
    .replace(UNSEEN, '\ufffd')
}

function plain(value: unknown): unknown {
  if (typeof value === 'string') return plainText(value)
  if (Array.isArray(value)) return value.map(plain)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, plain(v)]))
  }
  return value
}

/** Is there more in `value` than a card holds, wherever it stands? Pure. */
function tooMuch(value: unknown): boolean {
  if (typeof value === 'string') return value.length > APPROVAL_CARD_LIMITS.text
  if (!value || typeof value !== 'object') return false
  const parts = Object.values(value)
  return parts.length > APPROVAL_CARD_LIMITS.entries || parts.some(tooMuch)
}

/** The card `tool` makes of a parsed input, or null when it writes none. Throws what the tool throws. */
export async function makeApprovalCard(tool: Tool, input: unknown): Promise<MadeCard | null> {
  if (!tool.approvalCard) return null
  const { state, ...made } = await tool.approvalCard(input)
  const parsed = approvalCardSchema.safeParse(plain(made))
  if (!parsed.success) {
    if (tooMuch(made) || parsed.error.issues.every(issue => issue.code === 'too_big')) {
      throw new BadRequestError(
        `This is more than one approval card can show the person (${APPROVAL_CARD_LIMITS.total} characters, ${APPROVAL_CARD_LIMITS.rows} rows). Do it in smaller steps.`
      )
    }
    throw new Error(`The approval card of ${tool.name} is not one: ${parsed.error.message}`)
  }
  return {
    card: asStoredJson(parsed.data) as ApprovalCard,
    stateDigest: state === undefined ? null : await jsonDigest(state),
  }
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
 * Why no card could be made: the tool's own words, or a plain sentence where the error is not one a
 * tool wrote (a database error names queries, and a card that tried to change something is a fault
 * in the tool, not in what was asked).
 */
export function cardRefusal(tool: Pick<Tool, 'name'>, err: unknown): string {
  const code = pgErrorCode(err)
  if (
    code === READ_ONLY_VIOLATION ||
    (err instanceof ApiError && err.code === ERROR_CODES.readOnlyConnection)
  ) {
    return `${tool.name} could not say what it would do: working that out may only read, and it tried to change something.`
  }
  if (code !== undefined || !(err instanceof Error) || !err.message) {
    return `${tool.name} could not work out what it would do.`
  }
  return err.message
}
