/**
 * What an invitation says it is for ("Acme Ltd, as an administrator"): a plugin's words, with a name
 * in them that an outside person may have chosen. It is printed in mail the organisation sends and on
 * the page a link opens, so it is made one short line that can neither leave the quotation marks it is
 * always printed in nor be read as a link: mail programs turn a bare `evil.example` into one, so a dot
 * inside a word goes, as does the `@` of an address. Private to kit-core.
 */
import { ValidationError } from '../../http/errors'

/** In characters, once cleaned. */
export const INVITATION_DESCRIPTION_MAX = 160
/** Far past any that could be cleaned down to the limit by accident. */
const RAW_MAX = 4096

const refuse = (message: string) => new ValidationError([{ path: ['description'], message }])

/** The text as it may be stored and shown (escaped); null when there is none. */
export function parseInvitationDescription(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'string') throw refuse('Not text')
  if (raw.length > RAW_MAX) throw refuse(`Longer than ${INVITATION_DESCRIPTION_MAX} characters`)
  const text = raw
    // Direction overrides, zero-width characters and whatever else is there and not seen: first, so
    // nothing below can be hidden from.
    .replace(/[\p{Cf}\p{Default_Ignorable_Code_Point}\0]/gu, '')
    .replace(/[\p{C}\p{Z}]/gu, ' ')
    .replace(/["“”„‟″‶〝〞＂]/gu, "'")
    .replace(/[@＠﹫]/gu, ' ')
    .replace(/[/\\／＼⁄∕]{2,}/gu, ' ')
    .replace(/[:：﹕](?=\S)/gu, ': ')
    // "J.P. Morgan" and "3.5" keep theirs: no top-level domain is one letter, or begins with a digit.
    .replace(/[.․。．｡﹒]+(?=\p{L}[\p{L}\p{M}\p{N}-])/gu, ' ')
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
