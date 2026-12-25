/**
 * The card a tool writes for its own approval (`Tool.approvalCard`): what the call will do, worked
 * out on the server. Data only. The kit's chat renders every field as plain text, whole and wrapped.
 *
 * Bounded, and nothing is ever cut to fit: a card over a limit is no card, so nobody approves
 * something they could not read.
 */
import { z } from 'zod'

/** What one card may hold, in characters unless it says otherwise. */
export const APPROVAL_CARD_LIMITS = Object.freeze({
  title: 200,
  label: 80,
  /** One value, one entry of a list, one warning, or the way to undo it. */
  text: 2_000,
  confirmLabel: 40,
  /** How many rows. */
  rows: 40,
  /** How many entries in one row's list. */
  entries: 200,
  /** How many warnings. */
  warnings: 10,
  /** The whole card. */
  total: 12_000,
})

const line = (max: number) => z.string().trim().min(1).max(max)
const text = z.string().max(APPROVAL_CARD_LIMITS.text)

/** One labelled row: a value (or a list, one entry a line), or what it is now and what it becomes. */
export const approvalCardRowSchema = z.union([
  z.strictObject({
    label: line(APPROVAL_CARD_LIMITS.label),
    value: z.union([text, z.array(text).max(APPROVAL_CARD_LIMITS.entries)]),
  }),
  z.strictObject({
    label: line(APPROVAL_CARD_LIMITS.label),
    /** `null`: there is none now. */
    before: text.nullable(),
    /** `null`: there will be none. */
    after: text.nullable(),
  }),
])
export type ApprovalCardRow = z.infer<typeof approvalCardRowSchema>

/** What the person reads before they approve. */
export const approvalCardSchema = z
  .strictObject({
    /** The question, in the reader's words: `Publish “Spring prices” on the partner site?` */
    title: line(APPROVAL_CARD_LIMITS.title),
    rows: z.array(approvalCardRowSchema).max(APPROVAL_CARD_LIMITS.rows).optional(),
    warnings: z
      .array(line(APPROVAL_CARD_LIMITS.text))
      .max(APPROVAL_CARD_LIMITS.warnings)
      .optional(),
    /** How to undo it afterwards, or `false` when nothing can. Every card says. */
    undo: z.union([line(APPROVAL_CARD_LIMITS.text), z.literal(false)]),
    /** The button's words (`Publish`). Absent: Approve. */
    confirmLabel: line(APPROVAL_CARD_LIMITS.confirmLabel).optional(),
  })
  .superRefine((card, ctx) => {
    if (cardLength(card) <= APPROVAL_CARD_LIMITS.total) return
    ctx.addIssue({
      code: 'too_big',
      origin: 'string',
      maximum: APPROVAL_CARD_LIMITS.total,
      message: 'The whole card is too long',
    })
  })
export type ApprovalCard = z.infer<typeof approvalCardSchema>

/** A card as the kit stores and answers it: what the tool wrote, its text made plain. */
export const shownApprovalCardSchema = z.strictObject({
  ...approvalCardSchema.shape,
  /** The kit replaced or shortened something in its text (a hidden character, a long run of breaks). */
  altered: z.literal(true).optional(),
})
export type ShownApprovalCard = z.infer<typeof shownApprovalCardSchema>

/** The characters of every string in it. */
export function cardLength(value: unknown): number {
  if (typeof value === 'string') return value.length
  if (!value || typeof value !== 'object') return 0
  return Object.values(value).reduce<number>((sum, part) => sum + cardLength(part), 0)
}
