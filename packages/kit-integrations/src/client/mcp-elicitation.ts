/**
 * MCP form elicitation (2026-07-28): a server answers `tools/call` with `input_required`, its
 * question and an opaque `requestState`; the client asks the person and sends the same call again
 * with their answer. Nothing here knows a vendor: the key, the field, the choices and the words are
 * whatever the server sent, held to the kit's bounds.
 *
 * Only a question one press can answer is taken: a form with one pick-one field (`enum`, with
 * `enumNames`, or `oneOf` with titles), or with no field at all (yes or no). Free text, several
 * fields or questions, and `url` mode are not: {@link readQuestion} answers null, and the call is
 * said to need a confirmation this app cannot show.
 */

import { plainText } from '@rocketflare/kit-ai/chat/internal/approval-card'
import type { ToolQuestion } from '@rocketflare/kit-ai/tool-loop/internal/question'
import { approvalQuestionSchema } from '@rocketflare/kit-contracts/ai/internal/approval-card'
import { z } from 'zod'

/** The most of a server's `requestState` that is kept. */
const MAX_STATE_CHARS = 32_000
/** The one choice of a form with no field. */
const YES = 'accept'

const resumeSchema = z.object({
  key: z.string(),
  field: z.string().nullable(),
  state: z.string().nullable(),
})

const formSchema = z.object({
  method: z.literal('elicitation/create'),
  params: z.object({
    mode: z.literal('form').optional(),
    message: z.string(),
    requestedSchema: z
      .object({
        properties: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
      })
      .optional(),
  }),
})

/** A value that means no. Unrecognised, it stays a choice the person may pick. */
const REFUSAL = /^(deny|decline|reject|refuse|cancel|no)(?=_|-|$)/i

/** Shows as nothing and changes nothing around it: a zero-width space, a word joiner, a BOM. */
const INVISIBLE = /[\u200b\u2060\ufeff]/g

/**
 * A server's Markdown as plain text: marks off, escapes undone, and what is still hidden marked. A
 * link keeps its address unless its words are already in it, so none can say one thing and be another.
 */
export function readable(markdown: string): string {
  const literal: string[] = []
  const text = markdown
    .replace(INVISIBLE, '')
    .replace(/[\ue000\ue001]/g, '\ufffd')
    // An escaped character is text: set aside so no rule below reads it as a mark.
    .replace(/\\([!-/:-@[-`{-~])/g, (_, char: string) => `\ue000${literal.push(char) - 1}\ue001`)
    .replace(/(?: {2,}|\\)\n/g, '\n')
    .replace(
      /!?\[([^\]\n]*)\]\(<?([^)\s>]*)>?(?: "[^"\n]*")?\)/g,
      (_, words: string, url: string) =>
        words && url.includes(words) ? words : `${words} (${url})`.trim()
    )
    .replace(/^ {0,3}#{1,6} +/gm, '')
    .replace(/^( *)[*+-] +/gm, '$1• ')
    .replace(/(\*\*|__)(?=\S)(.+?)(?<=\S)\1/g, '$2')
    .replace(/(?<![\w*])\*(?=[^\s*])([^*\n]+?)(?<=\S)\*(?![\w*])/g, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/\ue000(\d+)\ue001/g, (_, i: string) => literal[Number(i)] ?? '')
  return plainText(text).text.trim()
}

/** The question in an `input_required` result, or null for one this app cannot ask. */
export function readQuestion(result: Record<string, unknown>, server: string): ToolQuestion | null {
  const requests = Object.entries((result.inputRequests ?? {}) as Record<string, unknown>)
  const [only] = requests
  const state = result.requestState ?? null
  if (requests.length !== 1 || !only) return null
  if (state !== null && (typeof state !== 'string' || state.length > MAX_STATE_CHARS)) return null
  const form = formSchema.safeParse(only[1])
  if (!form.success) return null
  const { message, requestedSchema } = form.data.params
  const fields = Object.entries(requestedSchema?.properties ?? {})
  if (fields.length > 1) return null
  const [field] = fields
  const choices = field ? choicesOf(field[1]) : [{ value: YES, label: 'Allow' }]
  if (!choices) return null
  const refusal = choices.find(c => REFUSAL.test(c.value))
  const title = field && typeof field[1].title === 'string' ? field[1].title : ''
  const shown = approvalQuestionSchema.safeParse({
    title: readable(title) || `${server} asks you to confirm`,
    text: readable(message),
    choices: choices.filter(c => c !== refusal),
    ...(refusal && { declineLabel: refusal.label }),
  })
  if (!shown.success) return null
  return { shown: shown.data, resume: { key: only[0], field: field?.[0] ?? null, state } }
}

function choicesOf(field: Record<string, unknown>): { value: string; label: string }[] | null {
  const { enum: values, enumNames: names, oneOf } = field
  const pairs: [unknown, unknown][] | null = Array.isArray(values)
    ? values.map((value, i) => [value, Array.isArray(names) ? names[i] : undefined])
    : Array.isArray(oneOf)
      ? oneOf.map(o => [(o as { const?: unknown })?.const, (o as { title?: unknown })?.title])
      : null
  if (!pairs?.every(([value]) => typeof value === 'string')) return null
  return pairs.map(([value, label]) => ({
    value: value as string,
    label: readable(typeof label === 'string' && label.trim() ? label : (value as string)),
  }))
}

/** The fields the repeated `tools/call` carries for the person's `choice`. */
export function answerParams(resume: unknown, choice: string): Record<string, unknown> {
  const { key, field, state } = resumeSchema.parse(resume)
  return {
    ...(state !== null && { requestState: state }),
    inputResponses: { [key]: { action: 'accept', content: field ? { [field]: choice } : {} } },
  }
}
