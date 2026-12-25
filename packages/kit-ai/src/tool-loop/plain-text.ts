/**
 * A tool's words made safe to draw: what a person cannot see is marked, and a name set apart so it
 * cannot turn round the words beside it. For an approval card and for a call's label.
 */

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
