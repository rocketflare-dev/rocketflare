/** The words a person is shown for one call (`Tool.label`): made from its input alone, on one line. */
import type { Tool } from './agent-loop'
import { plainText } from './plain-text'

/** The longest a label made from an input may be, in characters. */
export const TOOL_LABEL_MAX_CHARS = 120

const FSI = '\u2068'
const PDI = '\u2069'

/** `text` cut to `max` characters, never inside one, a name set apart in it closed again. */
function cut(text: string, max: number): string {
  const chars = [...text]
  if (chars.length <= max) return text
  const kept = chars
    .slice(0, max - 1)
    .join('')
    .trimEnd()
  const open = kept.split(FSI).length - kept.split(PDI).length
  return `${kept}\u2026${PDI.repeat(Math.max(0, open))}`
}

/**
 * `tool`'s words for a call with `input`, or undefined where it has none for it: no label, or a
 * function given an input that does not parse, that throws, or that answers anything but words. The
 * reader then names the call as it names any other. Pure: a label looks nothing up.
 */
export function toolCallLabel(
  tool: Pick<Tool, 'label' | 'schema'> | undefined,
  input: unknown
): string | undefined {
  const label = tool?.label
  if (typeof label !== 'function') return label?.trim() || undefined
  try {
    const parsed = tool?.schema.safeParse(input)
    const words: unknown = parsed?.success ? label(parsed.data) : undefined
    // An async one gives no words here, and its failure is nobody's to hear.
    if (words instanceof Promise) words.catch(() => {})
    if (typeof words !== 'string') return undefined
    // Cut before it is drawn plain, too: an input may be very long.
    const line = cut(
      words
        .slice(0, 4 * TOOL_LABEL_MAX_CHARS)
        .replace(/\s+/g, ' ')
        .trim(),
      TOOL_LABEL_MAX_CHARS
    )
    return plainText(line).text.trim() || undefined
  } catch {
    return undefined
  }
}
