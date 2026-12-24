/**
 * What an invitation says it is for ("Acme Ltd, as an administrator"): a plugin's words, with a name
 * in them that an outside person may have chosen. It is printed in mail the organisation sends and on
 * the page a link opens, so it is made one short line that can neither leave the quotation marks it is
 * always printed in nor be read as a link: mail programs turn a bare `evil.example` into one, so a dot
 * inside a word goes, as does the `@` of an address.
 *
 * What may stay is listed, not what may not: letters, marks and digits of any script, that script's own
 * punctuation, and the common signs names are written with. Private to kit-core.
 */
import { ValidationError } from '../../http/errors'

/** In characters, once cleaned. */
export const INVITATION_DESCRIPTION_MAX = 160
/** Far past any that could be cleaned down to the limit by accident. */
const RAW_MAX = 4096

const refuse = (message: string) => new ValidationError([{ path: ['description'], message }])

/**
 * Drawn as a double quotation mark; the first group is one between two Hebrew letters, which
 * abbreviates ("בע״מ", "Ltd") and closes nothing.
 */
const DOUBLE_QUOTES = /((?<=\p{sc=Hebrew})["״](?=\p{sc=Hebrew}))|["“”„‟″‶‴‷⁗〝〞〟〃＂❝❞❠«»ʺˮ˝״]/gu
const SINGLE_QUOTES = /[`´＇′‵‛‚‹›❛❜❟]/gu
/** Any two of these side by side are a double one: those above, and what names are written with. */
const QUOTE_PAIR = /['’‘ʹ-ʿˈˊˋꞌ׳՚ߴߵ]{2,}/gu

/** Compatibility forms made plain (`ⓒⓞⓜ`, `１`, `．`), but for signs that would read as something else. */
const plain = (text: string) => text.replace(/[^™℠ำຳ]+/gu, part => part.normalize('NFKC'))

/** Joiners are part of the spelling in Persian ("می‌خواهم") and Sinhala ("ශ්‍රී"); elsewhere they only hide. */
const IDLE_JOINER = /(?<![\p{sc=Arabic}\p{M}])[\u200c\u200d]|[\u200c\u200d](?!\p{Lo})/gu

const LISTED = /[\u200c\u200d]|[\p{L}\p{M}\p{Nd}\p{Nl}\p{Sc}'’‘.,:;!?&+()/%#*~°·•…©®™℠‐‑–—-]/u
/** The Arabic comma, the danda, the tsheg between Tibetan syllables: of a script, not of all. */
const OF_A_SCRIPT = /(?=\p{P})\P{scx=Common}/u
const allowed = (char: string) => LISTED.test(char) || OF_A_SCRIPT.test(char)

/** The text as it may be stored and shown (escaped); null when there is none. */
export function parseInvitationDescription(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'string') throw refuse('Not text')
  if (raw.length > RAW_MAX) throw refuse(`Longer than ${INVITATION_DESCRIPTION_MAX} characters`)
  const seen = plain(
    raw
      .replace(DOUBLE_QUOTES, (_mark, between) => (between ? '״' : "'"))
      .replace(SINGLE_QUOTES, "'")
  )
    // Zero-width characters, direction overrides and whatever else is there and not seen: before
    // anything is judged by what is next to it.
    .replace(/(?![\u200c\u200d])[\p{Cf}\p{Default_Ignorable_Code_Point}\0]/gu, '')
    .replace(IDLE_JOINER, '')
    .replace(/[⁄∕]/gu, '/')
    .replace(/./gsu, char => (allowed(char) ? char : ' '))
    // A mark on nothing.
    .replace(/(?<![\p{L}\p{M}\p{N}\u200c\u200d])\p{M}+/gu, '')
  const text = seen
    .replace(QUOTE_PAIR, "'")
    .replace(/\/{2,}/gu, ' ')
    .replace(/:(?=\S)/gu, ': ')
    // An address in digits, whatever base they are in; "24.12.2026" and "2.0" are none.
    .replace(/\p{N}[\p{L}\p{N}]*(?:[.。]+\p{N}[\p{L}\p{N}]*){3,}/gu, digits =>
      digits.replace(/[.。]+/gu, ' ')
    )
    // "J.P. Morgan" and "3.5" keep theirs: no top-level domain is one letter, or begins with a digit.
    .replace(/[.。]+(?=\p{L}[\p{L}\p{M}\p{N}-])/gu, ' ')
    .replace(/ {2,}/g, ' ')
    .trim()
  if ([...text].length > INVITATION_DESCRIPTION_MAX) {
    throw refuse(`Longer than ${INVITATION_DESCRIPTION_MAX} characters`)
  }
  return text || null
}

/** The one sentence it is ever printed in by the kit. The caller escapes it. */
export const describedAs = (description: string) =>
  `The invitation is described as: “${description}”`
